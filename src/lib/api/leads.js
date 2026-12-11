/**
 * CRM API — leads: CRUD, forward-only stage machinery, activities,
 * stale/follow-up/pipeline queries, staleness calc, assignment, and the
 * dashboard aggregate.
 */

import { supabase } from '../supabase.js'
import { normalizeLinkedInUrl, linkedInProfileSlug } from '../linkedin.js'
import { cacheGet, cacheSet, cacheClear, fireTTEvent, istDateStr, getDaysBetween, fetchAllRows } from './core.js'
import { getCRMSettings } from './misc.js'
import { getCoveredOwnerIds } from './cover.js'
import { AWAITING_STATUSES } from '../outreachStatus.js'
import { DEFAULT_FOLLOW_UP_DAYS, DEFAULT_FOLLOW_UP_NOTE, getsDefaultReminder, DEAD_REMINDER_RESET } from '../followUpPolicy.js'
import { istToday, istAddDays } from '../dateUtils.js'

// ============================================================================
// LEADS API
// ============================================================================

// Pipeline stage progression. Forward-only automation: replies and stage
// syncs may move a lead RIGHT along this list, never left. 'passed' is
// terminal and outside the order — automation never touches passed leads.
// 'outreach' merges the old new_lead + cold_outreach (first-touch through
// no-reply); 'meeting_booked' sits right after 'responded' and means the
// lead has AGREED to meet, not that the meeting happened — the meeting
// itself moves the lead on into 'warm_active' (old warm_lead + active_conversation).
// 'accepted' (Dev, 2026-12-11) sits between 'outreach' and 'responded': they
// accepted our LinkedIn request but have not replied yet. Not engaged, so it
// stays off Today, reminders and the engaged counts, like 'outreach'.
const STAGE_ORDER = ['outreach', 'accepted', 'responded', 'meeting_booked', 'warm_active', 'client']
const stageRank = (stage) => STAGE_ORDER.indexOf(stage)

/**
 * Who owns this lead, for filtering and for the owner label.
 *
 * The scoped list queries below match on `created_by OR assigned_to` — you see
 * a lead if you made it or if it was given to you — but the surfaces that
 * NAME the owner read assigned_to alone. An analyst's own leads therefore
 * appeared inside their own book labelled "Unassigned", and the reasonable
 * conclusion was that the CRM had lost them. 132 leads were in that state
 * (41% of the table had no assigned_to at all).
 *
 * Migration 050 backfilled assigned_to from created_by, so the stored data is
 * now consistent. This keeps the two in agreement if they diverge again —
 * `PATCH /api/leads` accepts `assigned_to: null`, which is one call away from
 * recreating the whole problem.
 *
 * Returns null only when the database records neither, which is the honest
 * answer for the ~203 June/July 2026 imports that named no actor. Those are
 * genuinely unowned and belong in the unowned bucket, not attributed to a guess.
 */
export function leadOwnerId(lead) {
  return lead?.assigned_to ?? lead?.created_by ?? null
}

/**
 * Append a stage transition to the audit trail.
 *
 * crm_leads.stage only holds where a lead is NOW — the old value is
 * overwritten — so without this, "how many leads moved forward this week"
 * cannot be answered at all. Called from the three paths that change a
 * stage: updateLead, moveLead and advanceLeadStage.
 *
 * Never throws. A missing audit row must not fail the stage change the user
 * actually asked for; it's a metric, not the transaction.
 */
export async function recordStageChange(leadId, fromStage, toStage, currentPersonId = null) {
  if (!leadId || !toStage || fromStage === toStage) return
  try {
    const { error } = await supabase.from('crm_lead_stage_events').insert({
      lead_id: leadId,
      from_stage: fromStage ?? null,
      to_stage: toStage,
      changed_by: currentPersonId ?? null
    })
    if (error) throw error
  } catch (e) {
    console.error('recordStageChange failed (stage change itself succeeded):', e)
  }
}

/**
 * Did this transition move the lead FORWARD along STAGE_ORDER?
 *
 * Two stages sit outside STAGE_ORDER and both rank -1 via indexOf, so they
 * need deciding explicitly rather than by accident:
 *  - `passed` is terminal and dead. Moving INTO it is a loss, and moving OUT
 *    of it is housekeeping — un-passing six stale leads on a Friday must not
 *    read as six leads advanced, which is what a bare `to > from` did.
 *  - `reach_out_later` is parked, not dead. Picking a parked lead back up is
 *    genuine forward motion, as is a brand-new lead entering the pipeline.
 */
export function isForwardMove(fromStage, toStage) {
  const to = stageRank(toStage)
  if (to < 0) return false            // into passed/unknown is never forward
  if (fromStage === 'passed') return false
  const from = stageRank(fromStage)
  return to > from                    // from === -1 (new/parked) counts as forward
}

/**
 * Move a lead forward to targetStage only if it currently sits at an earlier
 * stage. Used by the reply→pipeline sync so an analyst marking "replied" on
 * an old entry can never drag a warm/meeting/client lead backwards.
 * Low-level on purpose: does NOT run the stage side effects (the caller is
 * the automation, so re-marking outreach as replied would double-count).
 */
export async function advanceLeadStage(leadId, targetStage, currentPersonId = null, reason = 'outreach reply') {
  const { data: lead, error } = await supabase
    .from('crm_leads')
    .select('*')
    .eq('id', leadId)
    .single()
  if (error) throw error
  if (!lead) return null
  if (lead.stage === 'passed' || lead.stage === 'client') return lead
  if (stageRank(lead.stage) >= stageRank(targetStage)) return lead

  const oldStage = lead.stage
  const { data, error: updError } = await supabase
    .from('crm_leads')
    .update({ stage: targetStage })
    .eq('id', leadId)
    .select()
    .single()
  if (updError) throw updError

  await logActivity(leadId, {
    activity_type: 'note',
    notes: `Moved to ${targetStage.replace(/_/g, ' ')} (auto — ${reason})`
  }, currentPersonId)

  await recordStageChange(leadId, oldStage, targetStage, currentPersonId)

  cacheClear('leads')
  cacheClear('dashboard')
  fireTTEvent('lead_stage_changed', { lead: data, oldStage })
  return data
}

/**
 * Side effects of a user-initiated stage change, so the funnel numbers stay
 * honest whichever surface the analyst updates first:
 * - Lead reaches 'responded' (or beyond): its latest un-replied outreach
 *   entry flips to 'replied', keeping reply rate in sync with the pipeline.
 * - Lead LEAVES 'meeting_booked' moving forward: auto-log a 'meeting'
 *   activity — exactly what the Dashboard funnel counts. 'meeting_booked'
 *   means the meeting is scheduled but hasn't happened yet, so the log fires
 *   on the way OUT (into warm_active or beyond), not on the way in.
 * Never throws: metrics side effects must not break the stage change itself.
 */
async function runStageSideEffects(lead, oldStage, newStage, currentPersonId = null) {
  try {
    const personId = currentPersonId ?? lead.assigned_to ?? lead.created_by ?? null

    // Reply sync: crossed into responded-or-later from an earlier stage.
    if (
      stageRank(newStage) >= stageRank('responded') &&
      (oldStage == null || (stageRank(oldStage) < stageRank('responded') && oldStage !== 'passed'))
    ) {
      const { data: rows } = await supabase
        .from('crm_outreach_log')
        .select('id, status')
        .eq('lead_id', lead.id)
        .in('status', AWAITING_STATUSES)
        .order('outreach_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1)
      if (rows?.length) {
        // Direct update (not updateOutreach) — the reply→stage hook would
        // otherwise re-enter here for no reason. replied_at must be stamped
        // here too: this back-sync is a MAIN way rows become 'replied', and
        // the reply metrics key off that timestamp, so leaving it null makes
        // the reply invisible to every "what moved" number.
        await supabase.from('crm_outreach_log')
          .update({ status: 'replied', replied_at: new Date().toISOString() })
          .eq('id', rows[0].id)
      }
    }

    // Meeting sync: leaving Meeting forward means the meeting actually happened.
    if (oldStage === 'meeting_booked' && stageRank(newStage) > stageRank('meeting_booked')) {
      await logActivity(lead.id, {
        activity_type: 'meeting',
        notes: 'Meeting — auto-logged from pipeline stage change'
      }, personId)
    }
  } catch (e) {
    console.error('Stage side effects failed (stage change itself succeeded):', e)
  }
}

/**
 * Get leads with optional filters. When personId is provided, restricts
 * results to leads the person created OR is assigned to, so each user
 * only sees their own book.
 *
 * filters.includeCovered also brings in the books that person covers
 * (./cover.js) — the Pipeline board passes it so a non-admin maintaining
 * someone else's leads can actually see them. Off by default: the dashboard
 * and stats read through here and must keep counting the person's own book.
 */
export async function getLeads(filters = {}, personId = null) {
  const cacheKey = 'leads:' + (personId ?? 'all') + ':' + JSON.stringify(filters)
  const cached = cacheGet(cacheKey, 15000) // 15s TTL
  if (cached) return cached

  const covered = personId && filters.includeCovered ? await getCoveredOwnerIds(personId) : []
  const ownerScope = covered.length
    ? `created_by.eq.${personId},assigned_to.in.(${[personId, ...covered].join(',')})`
    : `created_by.eq.${personId},assigned_to.eq.${personId}`

  // Built fresh per page: a Supabase query builder is single-use, so
  // fetchAllRows needs a factory rather than one shared builder.
  const buildQuery = () => {
    let query = supabase
      .from('crm_leads')
      .select('*')
      .order('updated_at', { ascending: false })

    // Archived leads are retained in full but are out of the working book by
    // default — every board, count and rollup that runs through here should
    // agree on that. Pass includeArchived to see them (the Archive view does).
    if (!filters.includeArchived) query = query.eq('is_archived', false)

    if (filters.stage) query = query.eq('stage', filters.stage)
    if (filters.lead_type) query = query.eq('lead_type', filters.lead_type)
    if (filters.needs_sample_deals !== undefined) query = query.eq('needs_sample_deals', filters.needs_sample_deals)
    if (personId) query = query.or(ownerScope)
    return query
  }

  // Paginated — this backs the Pipeline board and the dashboard stage counts,
  // both of which would silently under-report past 1000 leads.
  const result = await fetchAllRows(buildQuery)
  cacheSet(cacheKey, result)
  return result
}

/**
 * Get lead by ID with full details
 */
export async function getLeadById(id) {
  const { data, error } = await supabase
    .from('crm_leads')
    .select('*')
    .eq('id', id)
    .single()

  if (error) throw error
  return data
}

/**
 * Create new lead
 */
/**
 * Find a CRM lead whose linkedin_url matches the given URL after normalization.
 * Returns null if none found.
 */
/**
 * Look up a CRM lead by email (case-insensitive) or by a name+firm pair.
 * Used to avoid creating duplicate contacts when promoting outreach entries.
 */
export async function findLeadByEmailOrNameFirm({ email, name, firm_name }) {
  if (email) {
    const { data, error } = await supabase
      .from('crm_leads')
      .select('*')
      .ilike('email', email)
      .limit(1)
    if (error) throw error
    if (data?.length) return data[0]
  }
  if (name) {
    let q = supabase.from('crm_leads').select('*').ilike('name', name).limit(1)
    if (firm_name) q = q.ilike('firm_name', firm_name)
    const { data, error } = await q
    if (error) throw error
    if (data?.length) return data[0]
  }
  return null
}

export async function findLeadByLinkedInUrl(linkedinUrl) {
  if (!linkedinUrl) return null
  const normalized = normalizeLinkedInUrl(linkedinUrl)
  // Paginated: matching happens client-side (URLs need normalising first), so
  // a truncated page would report "no such lead" for anyone past row 1000 and
  // the caller would create a duplicate.
  const data = await fetchAllRows(() => supabase
    .from('crm_leads')
    .select('*')
    .not('linkedin_url', 'is', null))
  return data.find(l => normalizeLinkedInUrl(l.linkedin_url) === normalized) || null
}

/**
 * Look for an existing lead matching what is about to be created.
 *
 * The CSV importer has deduped since day one; the interactive add paths never
 * did. That is how the same person ends up filed twice — Praveen Kumar and
 * Edie Page each sit in `warm_active` from an earlier touch AND in `outreach`
 * as a fresh cold lead — and someone cold-pitches a live conversation.
 *
 * Checks LinkedIn profile, then email, then name+firm, and returns the first
 * hit as { lead, matchedOn }. Null means nothing matched.
 *
 * Never throws. A failed lookup must not block adding a lead, so it degrades
 * to "no duplicate found" — the same call the importer makes.
 *
 * Unlike findLeadByLinkedInUrl this does NOT page the whole table: each probe
 * is narrowed server-side to a handful of candidate rows, so there is no
 * 1000-row truncation to hide behind. The ILIKE patterns can over-match
 * (a longer slug containing this one, `_` acting as a wildcard), so every
 * candidate is re-checked exactly on the client before it counts as a match.
 *
 * ARCHIVED LEADS ARE DELIBERATELY INCLUDED HERE. Do not add
 * .eq('is_archived', false) to the probes below — archiving hides a lead from
 * the working surfaces, it does not forget that we already know this person.
 * Filter them out and the next import cheerfully re-creates every archived
 * lead as brand new, which is the one outcome archiving exists to avoid.
 */
const DUPE_FIELDS = 'id, name, firm_name, email, linkedin_url, stage, assigned_to, is_archived'

export async function findDuplicateLead({ linkedin_url, email, name, firm_name } = {}) {
  try {
    const slug = linkedInProfileSlug(linkedin_url || '')
    if (slug) {
      const target = normalizeLinkedInUrl(linkedin_url)
      const { data } = await supabase
        .from('crm_leads')
        .select(DUPE_FIELDS)
        .ilike('linkedin_url', `%/in/${slug}%`)
        .limit(50)
      const hit = (data || []).find(l => normalizeLinkedInUrl(l.linkedin_url) === target)
      if (hit) return { lead: hit, matchedOn: 'linkedin_url' }
    }

    const cleanEmail = (email || '').trim().toLowerCase()
    if (cleanEmail) {
      const { data } = await supabase
        .from('crm_leads')
        .select(DUPE_FIELDS)
        .ilike('email', cleanEmail)
        .limit(50)
      const hit = (data || []).find(l => (l.email || '').trim().toLowerCase() === cleanEmail)
      if (hit) return { lead: hit, matchedOn: 'email' }
    }

    const cleanName = (name || '').trim().toLowerCase()
    if (cleanName) {
      const cleanFirm = (firm_name || '').trim().toLowerCase()
      const { data } = await supabase
        .from('crm_leads')
        .select(DUPE_FIELDS)
        .ilike('name', cleanName)
        .limit(50)
      const hit = (data || []).find(l =>
        (l.name || '').trim().toLowerCase() === cleanName &&
        (l.firm_name || '').trim().toLowerCase() === cleanFirm)
      if (hit) return { lead: hit, matchedOn: 'name_firm' }
    }

    return null
  } catch (error) {
    console.error('Duplicate lookup failed:', error)
    return null
  }
}

export async function createLead(leadData, currentPersonId) {
  // outreach_stage has a CHECK constraint allowing only specific values or
  // NULL; coerce an empty string ('Not set') to null so the insert passes.
  const clean = { ...leadData }
  if (clean.outreach_stage === '') clean.outreach_stage = null

  // Default ownership to whoever's adding the lead, so it never sits
  // unassigned waiting to be swept up by an admin's "Claim all" pass —
  // that's what was routing every lead to Dev.
  if (clean.assigned_to === undefined || clean.assigned_to === null || clean.assigned_to === '') {
    clean.assigned_to = currentPersonId
    clean.assigned_by = currentPersonId
  }

  const { data, error } = await supabase
    .from('crm_leads')
    .insert([{
      ...clean,
      created_by: currentPersonId,
      assigned_date: new Date().toISOString(),
      last_activity_date: new Date().toISOString(),
      last_activity_type: 'created'
    }])
    .select()
    .single()

  if (error) throw error

  // Log creation activity
  await logActivity(data.id, {
    activity_type: 'note',
    activity_date: new Date().toISOString(),
    notes: 'Lead created in CRM'
  }, currentPersonId)

  cacheClear('leads')
  cacheClear('dashboard')
  return data
}

/**
 * Update lead
 */
export async function updateLead(id, updates, currentPersonId = null) {
  // Clean up updates object - remove undefined/null values and internal fields
  const cleanUpdates = {}
  Object.keys(updates).forEach(key => {
    // Skip internal fields that shouldn't be updated
    if (['id', 'created_at', 'updated_at', 'created_by_person', 'assigned_to_person', 'assigned_by_person'].includes(key)) {
      return
    }
    // Only include defined values
    if (updates[key] !== undefined) {
      cleanUpdates[key] = updates[key]
    }
  })

  // outreach_stage has a CHECK constraint (specific values or NULL); an
  // empty string from a "Not set" dropdown would violate it.
  if (cleanUpdates.outreach_stage === '') cleanUpdates.outreach_stage = null

  // If a stage change is in the updates, grab the prior stage so we can
  // fire lead_stage_changed with oldStage when it actually moves. Only
  // pay for the extra read when stage is in scope — most updates aren't
  // stage moves and shouldn't bear the cost.
  // Dead ends reminders, however the lead got to passed (board bulk action,
  // stage dropdown, popup, API). An explicit date in the same update wins.
  if (cleanUpdates.stage === 'passed') {
    for (const [k, v] of Object.entries(DEAD_REMINDER_RESET)) if (!(k in cleanUpdates)) cleanUpdates[k] = v
  }

  let priorStage = null
  if (cleanUpdates.stage !== undefined) {
    const { data: prior } = await supabase
      .from('crm_leads')
      .select('stage')
      .eq('id', id)
      .single()
    priorStage = prior?.stage ?? null
  }

  const { data, error } = await supabase
    .from('crm_leads')
    .update(cleanUpdates)
    .eq('id', id)
    .select()
    .single()

  if (error) {
    console.error('Supabase update error:', error)
    throw error
  }
  cacheClear('leads')
  cacheClear('dashboard')

  // Fire AFTER the write succeeds so we never dispatch a stage event
  // for an update that errored out. Mirrors the moveLead path so R2
  // (responded), R3 (active_conversation), and R4 (client) trigger the
  // same TT tasks regardless of whether the stage moved via drag-drop
  // (moveLead) or an inline edit / form save (updateLead).
  if (cleanUpdates.stage !== undefined && priorStage !== data.stage) {
    await recordStageChange(id, priorStage, data.stage, currentPersonId)
    fireTTEvent('lead_stage_changed', { lead: data, oldStage: priorStage })
    await runStageSideEffects(data, priorStage, data.stage, currentPersonId)
  }

  return data
}

/**
 * Move lead to new stage
 */
export async function moveLead(id, newStage, currentPersonId) {
  const { data: prior } = await supabase
    .from('crm_leads')
    .select('stage')
    .eq('id', id)
    .single()
  const oldStage = prior?.stage ?? null

  // Dragging a lead to passed ends its reminders, same as every other dead path.
  const { data, error } = await supabase
    .from('crm_leads')
    .update(newStage === 'passed' ? { stage: newStage, ...DEAD_REMINDER_RESET } : { stage: newStage })
    .eq('id', id)
    .select()
    .single()

  if (error) throw error

  // Log stage change
  await logActivity(id, {
    activity_type: 'note',
    activity_date: new Date().toISOString(),
    notes: `Moved to ${newStage.replace(/_/g, ' ')}`
  }, currentPersonId)

  await recordStageChange(id, oldStage, newStage, currentPersonId)

  cacheClear('leads')
  cacheClear('dashboard')

  fireTTEvent('lead_stage_changed', { lead: data, oldStage })

  await runStageSideEffects(data, oldStage, newStage, currentPersonId)

  return data
}

/**
 * Delete lead
 */
export async function deleteLead(id) {
  const { error } = await supabase
    .from('crm_leads')
    .delete()
    .eq('id', id)

  if (error) throw error
  cacheClear('leads')
  cacheClear('dashboard')
}

// ============================================================================
// ACTIVITIES API
// ============================================================================

/**
 * Get activities for a lead
 */
export async function getLeadActivities(leadId) {
  const { data, error } = await supabase
    .from('crm_lead_activities')
    .select(`
      *,
      logged_by_person:logged_by(id, name)
    `)
    .eq('lead_id', leadId)
    .order('activity_date', { ascending: false })

  if (error) throw error
  return data || []
}

/**
 * Log activity for a lead
 */
export async function logActivity(leadId, activityData, currentPersonId) {
  const activityDate = activityData.activity_date || new Date().toISOString()

  const { data: activity, error: activityError } = await supabase
    .from('crm_lead_activities')
    .insert([{
      lead_id: leadId,
      ...activityData,
      activity_date: activityDate,
      logged_by: currentPersonId
    }])
    .select()
    .single()

  if (activityError) throw activityError

  // The lead stamp used to be fire-and-forget: neither an error nor a
  // zero-row RLS no-op was observable, so callers (notably bulk "Mark
  // touched") reported success while last_activity_date never moved — the
  // leads reappeared in Today on the next refresh. .select() makes a zero-row
  // write visible, and it throws so the caller can report the truth.
  const { data: stamped, error: stampError } = await supabase
    .from('crm_leads')
    .update({
      last_activity_date: activityDate,
      last_activity_type: activityData.activity_type
    })
    .eq('id', leadId)
    .select('id')

  cacheClear('leads')
  cacheClear('dashboard')

  if (stampError) throw stampError
  if (!stamped?.length) {
    throw new Error(`Activity logged, but lead ${leadId} could not be updated (not found, or not yours to edit)`)
  }
  return activity
}


// ============================================================================
// DASHBOARD/ANALYTICS API
// ============================================================================

/**
 * Get stale leads (exceeded threshold since last activity)
 */
export async function getStaleLeads(personId = null) {
  const settings = await getCRMSettings()
  const leads = await getLeads({}, personId)

  return leads.filter(lead => {
    if (!lead.last_activity_date) return false
    if (lead.stage === 'client' || lead.stage === 'passed') return false

    const daysSince = getDaysBetween(
      new Date(lead.last_activity_date),
      new Date()
    )

    const thresholds = {
      outreach: settings.cold_outreach_threshold,
      accepted: settings.cold_outreach_threshold,
      responded: settings.warm_lead_threshold, // Responded is in the warming phase — reuse warm threshold
      meeting_booked: settings.active_conversation_threshold, // Booked meetings go stale as fast as active talks
      warm_active: settings.active_conversation_threshold,
      reach_out_later: 999 // Use exact date instead
    }

    return daysSince > thresholds[lead.stage]
  })
}

/**
 * Get leads with follow-ups due today
 */
export async function getFollowUpsDueToday(personId = null) {
  const today = istDateStr()

  let query = supabase
    .from('crm_leads')
    .select('*')
    .eq('is_archived', false)
    .or(`next_follow_up_date.eq.${today},reach_out_later_date.eq.${today}`)
    .neq('stage', 'passed')

  if (personId) query = query.or(`created_by.eq.${personId},assigned_to.eq.${personId}`)

  const { data, error } = await query

  if (error) throw error
  return data || []
}

/**
 * Get leads needing sample deals
 */
export async function getLeadsNeedingSamples(personId = null) {
  let query = supabase
    .from('crm_leads')
    .select('*')
    .eq('needs_sample_deals', true)
    .eq('is_archived', false)
    .neq('stage', 'passed')

  if (personId) query = query.or(`created_by.eq.${personId},assigned_to.eq.${personId}`)

  const { data, error } = await query

  if (error) throw error
  return data || []
}

/**
 * Get active conversations gone stale (CRITICAL)
 */
export async function getActiveConversationsGoneStale(personId = null) {
  const settings = await getCRMSettings()
  const leads = await getLeads({ stage: 'warm_active' }, personId)

  return leads.filter(lead => {
    if (!lead.last_activity_date) return false

    const daysSince = getDaysBetween(
      new Date(lead.last_activity_date),
      new Date()
    )

    return daysSince > settings.active_conversation_threshold
  })
}

/**
 * Get weekly call count
 */
export async function getWeeklyCallCount() {
  const weekAgo = new Date()
  weekAgo.setDate(weekAgo.getDate() - 7)

  // count:exact/head:true — counting via data.length silently stopped at
  // PostgREST's 1000-row cap, and no rows need to cross the wire for a count.
  const { count, error } = await supabase
    .from('crm_lead_activities')
    .select('id', { count: 'exact', head: true })
    .in('activity_type', ['call', 'meeting'])
    .gte('activity_date', weekAgo.toISOString())

  if (error) throw error
  return count || 0
}

/**
 * Get pipeline statistics
 */
export async function getPipelineStats(personId = null) {
  const leads = await getLeads({}, personId)

  const stats = {
    outreach: 0,
    responded: 0,
    meeting_booked: 0,
    warm_active: 0,
    client: 0,
    reach_out_later: 0,
    passed: 0,
    total: leads.length
  }

  leads.forEach(lead => {
    stats[lead.stage] = (stats[lead.stage] || 0) + 1
  })

  // Calculate percentages. The zero guard matters: a newly onboarded analyst
  // has no leads, and x/0 rendered as "NaN%" across the dashboard and poisoned
  // the percentage-bar widths.
  const pct = (n) => (stats.total > 0 ? (n / stats.total) * 100 : 0)
  stats.outreach_pct = pct(stats.outreach)
  stats.responded_pct = pct(stats.responded)
  stats.meeting_pct = pct(stats.meeting_booked)
  stats.warm_pct = pct(stats.warm_active)
  stats.client_pct = pct(stats.client)

  return stats
}

/**
 * Get weekly stats
 */
export async function getWeeklyStats(personId = null) {
  const weekAgo = new Date()
  weekAgo.setDate(weekAgo.getDate() - 7)

  // Both paged. The leads side has no date predicate at all — the week
  // filtering happens in JS below — so it reads the whole crm_leads table and
  // would freeze permanently at the first 1000 rows without erroring.
  const [activities, leads] = await Promise.all([
    fetchAllRows(() => {
      let q = supabase
        .from('crm_lead_activities')
        .select('activity_type')
        .gte('activity_date', weekAgo.toISOString())
      // logged_by, not created_by — crm_lead_activities has no created_by, so
      // this filter used to error (42703). The error was never checked, leaving
      // every non-admin with a permanent "0 discovery calls / 0 proposals".
      if (personId) q = q.eq('logged_by', personId)
      return q
    }),
    fetchAllRows(() => {
      let q = supabase
        .from('crm_leads')
        .select('stage, created_at, updated_at')
        .eq('is_archived', false)
      if (personId) q = q.or(`created_by.eq.${personId},assigned_to.eq.${personId}`)
      return q
    })
  ])

  const stats = {
    discovery_calls: activities.filter(a =>
      ['call', 'meeting'].includes(a.activity_type)
    ).length,
    proposals_sent: activities.filter(a =>
      a.activity_type === 'proposal_sent'
    ).length,
    new_leads: leads.filter(l =>
      new Date(l.created_at) >= weekAgo
    ).length,
    closed_clients: leads.filter(l =>
      l.stage === 'client' && new Date(l.updated_at) >= weekAgo
    ).length
  }

  return stats
}


/**
 * Get complete CRM dashboard data
 */
export async function getCRMDashboardData(personId = null) {
  const cacheKey = 'dashboard:' + (personId ?? 'all')
  const cached = cacheGet(cacheKey, 15000)
  if (cached) return cached

  const [
    leads,
    staleLeads,
    followUps,
    needsSamples,
    activeStale,
    weeklyStats,
    pipelineStats,
    settings
  ] = await Promise.all([
    getLeads({}, personId),
    getStaleLeads(personId),
    getFollowUpsDueToday(personId),
    getLeadsNeedingSamples(personId),
    getActiveConversationsGoneStale(personId),
    getWeeklyStats(personId),
    getPipelineStats(personId),
    getCRMSettings()
  ])

  const result = {
    leads,
    staleLeads,
    followUps,
    needsSamples,
    activeStale,
    weeklyStats,
    pipelineStats,
    settings
  }
  cacheSet(cacheKey, result)
  return result
}


/**
 * Calculate staleness for a lead
 */
export function calculateStaleness(lead, settings) {
  if (!lead.last_activity_date) {
    return { color: 'gray', days: null, status: 'no_activity' }
  }

  const daysSince = getDaysBetween(
    new Date(lead.last_activity_date),
    new Date()
  )

  const thresholds = {
    outreach: settings.cold_outreach_threshold,
    accepted: settings.cold_outreach_threshold,
    responded: settings.warm_lead_threshold,
    meeting_booked: settings.active_conversation_threshold,
    warm_active: settings.active_conversation_threshold,
    client: 999,
    reach_out_later: 999,
    passed: 999
  }

  const threshold = thresholds[lead.stage]

  if (daysSince <= threshold * 0.5) {
    return { color: 'green', days: daysSince, status: 'fresh' }
  } else if (daysSince <= threshold) {
    return { color: 'yellow', days: daysSince, status: 'aging' }
  } else {
    return { color: 'red', days: daysSince, status: 'stale' }
  }
}


// ============================================================================
// LEAD ASSIGNMENT
// ============================================================================

/**
 * Assign lead to a person
 */
export async function assignLead(leadId, assignedToPersonId, assignedByPersonId) {
  const updateData = {
    assigned_to: assignedToPersonId,
    assigned_by: assignedToPersonId ? assignedByPersonId : null,
    assigned_date: assignedToPersonId ? new Date().toISOString() : null
  }

  const { data, error } = await supabase
    .from('crm_leads')
    .update(updateData)
    .eq('id', leadId)
    .select()
    .single()

  if (error) throw error
  // Every other lead-write path clears these; without it a reassignment kept
  // showing the old owner (and stayed missing from the new owner's scoped
  // view) until the 15s cache TTL lapsed.
  cacheClear('leads')
  cacheClear('dashboard')
  return data
}

/**
 * Get leads assigned to a person
 */
export async function getAssignedLeads(personId) {
  const { data, error } = await supabase
    .from('crm_leads')
    .select('*')
    .eq('is_archived', false)
    .eq('assigned_to', personId)
    .order('assigned_date', { ascending: false })

  if (error) throw error
  return data || []
}


// ============================================================================
// DISPOSITION — answering the 30-day clock
// ============================================================================
//
// Dev, 27 Sept 2026: "the whole point of the thirty day thing is that the person
// who's responsible for the lead has to update it. After those thirty days they
// have to update the lead, because otherwise — if the lead is dead we have to
// mark it as dead, or if they've said get back to me after three months we need
// a way for the person to be updated like that. So we know exactly what's
// happening with each of our leads."
//
// Four outcomes, and exactly one of them is not an outcome: "log what happened"
// records that the lead is still live and being worked. The other three take it
// out of the working queue. Every one of them stamps disposed_at, which is what
// the clock reads — so answering the question resets it, and only answering it
// does.

/** The dispositions an owner can pick. `dead` is the only one needing a reason. */
export const DISPOSITIONS = ['dead', 'later', 'investor', 'partner', 'working']

/**
 * Record what is happening with a lead.
 *
 *   dead     → stage `passed`, with dead_reason (required) + optional note.
 *   later     → stage `reach_out_later`, with the date they asked for. The date is
 *               required: "get back to me in three months" with no date recorded
 *               is the exact failure this replaces.
 *   investor  → they are a better fit for the investor book. Stage `passed` for
 *               the sales pipeline, reason recorded, and the lead is NOT deleted
 *               so whoever adds them to crm_investors can still read the history.
 *   partner   → same, for partners.
 *   working   → nothing is wrong; the owner is on it. Stamps disposed_at and logs
 *               a note, which is enough to answer the clock for another 30 days.
 *
 * Deliberately does NOT archive. Archiving is a separate, bulk, admin act; a
 * passed lead stays visible in the pipeline's passed column where the team can
 * see what was lost and why. Nothing here deletes anything.
 *
 * `disposition` and `reason` are validated rather than trusted: this writes a
 * stage, and a typo'd disposition silently doing nothing is worse than an error.
 */
export async function disposeLead(leadId, { disposition, reason = null, note = null, followUpDate = null } = {}, currentPersonId = null) {
  if (!DISPOSITIONS.includes(disposition)) {
    throw new Error(`Unknown disposition "${disposition}" — expected one of ${DISPOSITIONS.join(', ')}`)
  }
  if (disposition === 'dead' && !String(reason || '').trim()) {
    throw new Error('Marking a lead dead needs a reason — that is the whole point of recording it')
  }
  if (disposition === 'later' && !followUpDate) {
    throw new Error('"Come back later" needs a date, or it is the same as forgetting')
  }

  const now = new Date().toISOString()
  const updates = {
    disposed_at: now,
    disposed_by: currentPersonId,
    last_activity_date: now,
    last_activity_type: 'note',
  }

  if (disposition === 'dead' || disposition === 'investor' || disposition === 'partner') {
    updates.stage = 'passed'
    updates.dead_reason = disposition === 'investor' ? 'Better as an investor'
      : disposition === 'partner' ? 'Better as a partner'
      : reason
    updates.dead_reason_note = note || null
    // A dead lead never nags again.
    Object.assign(updates, DEAD_REMINDER_RESET)
  } else if (disposition === 'later') {
    updates.stage = 'reach_out_later'
    updates.reach_out_later_date = followUpDate
    updates.next_follow_up_date = followUpDate
    updates.follow_up_note = note || 'Asked us to come back'
  } else {
    // working — no stage change, but the clock is answered.
    if (followUpDate) updates.next_follow_up_date = followUpDate
    if (note) updates.follow_up_note = note
    // A live lead always has a next reminder (Dev, 2026-11-16). "Still working"
    // with no date on a lead that has none gets the default check-in.
    // If the read fails, leave the reminder alone rather than risk
    // overwriting a real one with the default.
    if (!followUpDate) {
      const { data: current, error: readError } = await supabase
        .from('crm_leads').select('next_follow_up_date, stage').eq('id', leadId).single()
      if (readError) console.error('disposeLead: could not read the current reminder; leaving it as is', readError)
      else if (!current?.next_follow_up_date && getsDefaultReminder(current)) {
        updates.next_follow_up_date = istAddDays(istToday(), DEFAULT_FOLLOW_UP_DAYS)
        if (!note) updates.follow_up_note = DEFAULT_FOLLOW_UP_NOTE
      }
    }
  }

  const updated = await updateLead(leadId, updates, currentPersonId)

  const LABEL = {
    dead: 'Marked dead', later: 'Parked for later',
    investor: 'Moved to the investor book', partner: 'Moved to partners',
    working: 'Still working it',
  }
  const parts = [LABEL[disposition]]
  if (updates.dead_reason) parts.push(updates.dead_reason)
  if (followUpDate) parts.push(`come back ${followUpDate}`)
  if (note) parts.push(note)
  await logActivity(leadId, { activity_type: 'note', notes: `${parts.join(' — ')} (30-day update)` }, currentPersonId)

  return updated
}


/**
 * Move every lead and seller actively assigned to one person over to another.
 *
 * WHY: `setUserArchived` flips `people.is_archived` and touches nothing else, so
 * an archived teammate keeps owning their whole book — and every per-person
 * surface filters on `assigned_to`, which means those records go
 * invisible-but-owned rather than unassigned. Pravar (id 17) was archived and
 * still held 1 lead and 2 sellers months later; nobody saw them because nobody
 * owned them in any way the UI could show.
 *
 * `assigned_to` only. `created_by` / `logged_by` / `changed_by` are history — who
 * added this lead, who sent that outreach — and rewriting them would falsify past
 * weeks' attribution in the digest and the scoreboard. The person who left did
 * that work.
 *
 * Returns per-table counts so the caller can say what actually moved rather than
 * claiming success.
 */
export async function reassignOwnedRecords(fromPersonId, toPersonId) {
  if (!fromPersonId || !toPersonId) throw new Error('Both a from- and a to-person are required')
  if (String(fromPersonId) === String(toPersonId)) throw new Error('Cannot reassign someone to themselves')

  const now = new Date().toISOString()
  const out = {}

  const { data: leads, error: leadErr } = await supabase
    .from('crm_leads')
    .update({ assigned_to: toPersonId, assigned_by: toPersonId, assigned_date: now })
    .eq('assigned_to', fromPersonId)
    .select('id')
  if (leadErr) throw leadErr
  out.leads = (leads || []).length

  // crm_sellers has assigned_to but no assigned_by/assigned_date.
  const { data: sellers, error: sellerErr } = await supabase
    .from('crm_sellers')
    .update({ assigned_to: toPersonId })
    .eq('assigned_to', fromPersonId)
    .select('id')
  if (sellerErr) throw sellerErr
  out.sellers = (sellers || []).length

  cacheClear('leads')
  cacheClear('dashboard')
  return out
}

/** How much a person still actively owns — for the prompt before archiving them. */
export async function countOwnedRecords(personId) {
  if (!personId) return { leads: 0, sellers: 0 }
  const [{ count: leads }, { count: sellers }] = await Promise.all([
    supabase.from('crm_leads').select('id', { count: 'exact', head: true }).eq('assigned_to', personId),
    supabase.from('crm_sellers').select('id', { count: 'exact', head: true }).eq('assigned_to', personId),
  ])
  return { leads: leads || 0, sellers: sellers || 0 }
}
