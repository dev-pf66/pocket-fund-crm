/**
 * CRM API — the December sales funnel: proposals, meeting outcomes, person
 * profiles, the per-person briefing and the Sales dashboard (migration 067).
 *
 * Used by the browser (via the crm-api barrel) AND server-side by the MCP
 * tools (api/_app.js installs a service-role client), so the two can never
 * log a proposal differently. Pure rules live in ../salesFunnel.js.
 */

import { supabase } from '../supabase.js'
import { fetchAllRows, cacheClear } from './core.js'
import { logActivity, moveLead, advanceLeadStage } from './leads.js'
import {
  buildBriefing, funnelCounts, firstMeetingByLead, isProposalOverdue, monthBounds, daysSince,
  DEFAULT_PROPOSAL_TERMS, PROPOSAL_REASONS, MEETING_OUTCOMES, LEAD_SOURCES,
  BOOKED_STALE_DAYS, REPLY_STALE_DAYS, PARTNER_TOUCH_DAYS,
} from '../salesFunnel.js'
import { FIRST_MEETING_ACTIVITY_TYPES } from '../meetingCounts.js'

const PROPOSAL_SELECT = '*, lead:lead_id(id, name, firm_name, stage), owner:owner_id(id, name)'
const money = (n) => (n == null ? '' : `$${Number(n).toLocaleString('en-US')}`)

function termsLine(p) {
  const parts = []
  if (Number(p.retainer_usd) > 0) parts.push(`${money(p.retainer_usd)}/mo`)
  if (p.min_months) parts.push(`${p.min_months}-month minimum`)
  if (p.success_fee_pct != null) parts.push(`${p.success_fee_pct}% success fee`)
  return parts.join(', ')
}

// ============================================================================
// PROPOSALS
// ============================================================================

export async function getProposals({ ownerId = null, leadId = null, status = null } = {}) {
  return fetchAllRows(() => {
    let q = supabase.from('crm_proposals').select(PROPOSAL_SELECT)
    if (ownerId != null) q = q.eq('owner_id', ownerId)
    if (leadId != null) q = q.eq('lead_id', leadId)
    if (status) q = q.eq('status', status)
    return q.order('sent_at', { ascending: false }).order('id', { ascending: false })
  })
}

/**
 * Log a proposal sent. Pre-fills the ruled quote; any field can be overridden
 * (a success-fee-only deal passes retainer_usd: 0). Also writes a
 * proposal_sent activity on the lead so every existing count still sees it.
 */
export async function createProposal(fields, currentPersonId) {
  if (!fields?.lead_id) throw new Error('lead_id is required')
  const row = {
    ...DEFAULT_PROPOSAL_TERMS,
    ...pick(fields, ['lead_id', 'title', 'sent_at', 'document_url', 'retainer_usd', 'min_months',
      'success_fee_pct', 'terms_note', 'next_follow_up_date']),
    owner_id: fields.owner_id ?? currentPersonId,
    created_by: currentPersonId,
    status: 'open',
    last_touch_at: new Date().toISOString(),
  }
  const { data, error } = await supabase.from('crm_proposals').insert([row]).select(PROPOSAL_SELECT).single()
  if (error) throw error
  await logActivity(data.lead_id, {
    activity_type: 'proposal_sent',
    activity_date: data.sent_at ? `${data.sent_at}T12:00:00Z` : undefined,
    notes: `Proposal sent — ${termsLine(data)}${data.document_url ? ` · ${data.document_url}` : ''}${data.terms_note ? ` · ${data.terms_note}` : ''}`,
  }, currentPersonId)
  cacheClear('leads')
  return data
}

/** A follow-up on a proposal: starts the 7-day clock to the next one (the first is due 3 days after sending) and logs it on the lead. */
export async function touchProposal(id, { note = '', next_follow_up_date = null } = {}, currentPersonId) {
  const { data: p, error: e1 } = await supabase.from('crm_proposals').select('id, lead_id, touch_count, status').eq('id', id).single()
  if (e1) throw e1
  const updates = { last_touch_at: new Date().toISOString(), touch_count: (p.touch_count || 0) + 1 }
  if (next_follow_up_date) updates.next_follow_up_date = next_follow_up_date
  const { data, error } = await supabase.from('crm_proposals').update(updates).eq('id', id).select(PROPOSAL_SELECT).single()
  if (error) throw error
  await logActivity(p.lead_id, {
    activity_type: 'note',
    notes: `Followed up (proposal) — ${note || 'chased'}`,
  }, currentPersonId)
  return data
}

/**
 * Close a proposal. won moves the lead to client (forward only — a lead
 * already at client stays); lost/parked require a reason (the DB enforces it too).
 */
export async function closeProposal(id, { status, reason = null, note = null } = {}, currentPersonId) {
  if (!['won', 'lost', 'parked'].includes(status)) throw new Error('status must be won, lost or parked')
  if (status !== 'won' && !PROPOSAL_REASONS.includes(reason)) {
    throw new Error(`A ${status} proposal needs a reason: ${PROPOSAL_REASONS.join(', ')}`)
  }
  const { data, error } = await supabase.from('crm_proposals')
    .update({ status, outcome_reason: status === 'won' ? null : reason, outcome_note: note,
      closed_at: new Date().toISOString(), last_touch_at: new Date().toISOString() })
    .eq('id', id).select(PROPOSAL_SELECT).single()
  if (error) throw error
  await logActivity(data.lead_id, {
    activity_type: 'note',
    notes: `Proposal ${status}${reason && status !== 'won' ? ` (${reason.replace(/_/g, ' ')})` : ''}${note ? ` — ${note}` : ''}`,
  }, currentPersonId)
  if (status === 'won' && data.lead?.stage !== 'client') {
    await moveLead(data.lead_id, 'client', currentPersonId)
  }
  cacheClear('leads')
  return data
}

/** Edit a proposal's terms, link or follow-up date (not its status — use closeProposal). */
export async function updateProposal(id, fields) {
  const updates = pick(fields, ['title', 'sent_at', 'document_url', 'retainer_usd', 'min_months',
    'success_fee_pct', 'terms_note', 'next_follow_up_date', 'owner_id'])
  const { data, error } = await supabase.from('crm_proposals').update(updates).eq('id', id).select(PROPOSAL_SELECT).single()
  if (error) throw error
  return data
}

// ============================================================================
// MEETINGS
// ============================================================================

/**
 * Log a meeting with its outcome and where the lead came from. A held meeting
 * moves the lead forward to warm_active (never backwards; never touches
 * client/passed) WITHOUT the stage machinery's own meeting auto-log, so the
 * meeting is counted once.
 */
export async function logMeeting(leadId, { outcome = 'held', source = null, partner_id = null, notes = '', activity_date = null, next_follow_up_date = null } = {}, currentPersonId) {
  if (!MEETING_OUTCOMES.includes(outcome)) throw new Error(`outcome must be one of ${MEETING_OUTCOMES.join(', ')}`)
  if (source && !LEAD_SOURCES.includes(source)) throw new Error(`source must be one of ${LEAD_SOURCES.join(', ')}`)
  const label = { held: 'Meeting held', no_show: 'Meeting — no-show', rescheduled: 'Meeting — rescheduled' }[outcome]
  const activity = await logActivity(leadId, {
    activity_type: 'meeting',
    meeting_outcome: outcome,
    source,
    partner_id,
    ...(activity_date ? { activity_date } : {}),
    notes: notes ? `${label} — ${notes}` : label,
  }, currentPersonId)
  if (outcome === 'held') await advanceLeadStage(leadId, 'warm_active', currentPersonId, 'meeting held')
  if (next_follow_up_date) {
    const { error } = await supabase.from('crm_leads').update({ next_follow_up_date }).eq('id', leadId)
    if (error) throw error
  }
  cacheClear('leads')
  return activity
}

// ============================================================================
// PROFILES
// ============================================================================

export async function getProfiles() {
  const { data, error } = await supabase.from('crm_person_profiles').select('*, person:person_id(id, name, email, is_archived)')
  if (error) throw error
  return data || []
}

export async function getProfile(personId) {
  const { data, error } = await supabase.from('crm_person_profiles').select('*').eq('person_id', personId).maybeSingle()
  if (error) throw error
  return data
}

/**
 * Save a profile. When the person edits their own, it is theirs: source
 * 'self', confirmed now. An admin pre-filling someone else's passes
 * { suggested: true } and it stays unconfirmed until that person confirms.
 */
export async function saveProfile(personId, { team, working_on, goals } = {}, editorId, { suggested = false } = {}) {
  const own = editorId === personId && !suggested
  const row = { person_id: personId, updated_by: editorId }
  if (team !== undefined) row.team = team
  if (working_on !== undefined) row.working_on = working_on
  if (goals !== undefined) row.goals = normaliseGoals(goals)
  if (own) { row.source = 'self'; row.confirmed_at = new Date().toISOString() }
  if (suggested) { row.source = 'suggested'; row.confirmed_at = null }
  const { data, error } = await supabase.from('crm_person_profiles').upsert(row, { onConflict: 'person_id' }).select().single()
  if (error) throw error
  return data
}

export function normaliseGoals(goals) {
  if (!Array.isArray(goals)) throw new Error('goals must be a list')
  return goals.filter(g => g && String(g.goal || '').trim()).map(g => ({
    goal: String(g.goal).trim(),
    ...(g.target != null && g.target !== '' ? { target: Number(g.target) } : {}),
    ...(g.metric ? { metric: String(g.metric) } : {}),
    ...(g.due ? { due: String(g.due).slice(0, 10) } : {}),
  }))
}

// ============================================================================
// BRIEFING + DASHBOARD
// ============================================================================

const ENGAGED = ['responded', 'meeting_booked', 'warm_active', 'reach_out_later']

async function loadMonth({ start, end }) {
  const [activities, priorActivities, stageEvents, proposals, partners] = await Promise.all([
    fetchAllRows(() => supabase.from('crm_lead_activities')
      .select('id, lead_id, activity_type, activity_date, created_at, logged_by, meeting_outcome, source')
      .gte('activity_date', start).lte('activity_date', `${end}T23:59:59`).order('id')),
    // Meetings and calls before the period: a lead met before is a follow-up
    // now, not a new meeting (funnelCounts, Dev 2026-12-11).
    fetchAllRows(() => supabase.from('crm_lead_activities')
      .select('id, lead_id, activity_type, activity_date, created_at, logged_by, meeting_outcome')
      .in('activity_type', FIRST_MEETING_ACTIVITY_TYPES)
      .lt('activity_date', start).order('id')),
    fetchAllRows(() => supabase.from('crm_lead_stage_events')
      .select('lead_id, to_stage, changed_at, changed_by')
      .gte('changed_at', start).lte('changed_at', `${end}T23:59:59`).order('id')),
    getProposals(),
    fetchAllRows(() => supabase.from('crm_partners')
      .select('id, name, company_name, stage, created_by, created_at, updated_at, last_contact_date').order('id')),
  ])
  return { activities, priorActivities, stageEvents, proposals, partners }
}

/**
 * Every lead's first held meeting or call, one row per lead, oldest first:
 * { lead_id, activity_date, activity_type, logged_by, lead_name, firm_name, stage }.
 * The rows behind "meetings held" (Dev, 2026-12-11), served so a caller that
 * counts per week (the tracker's Plan card) uses the same definition as the
 * Sales page. Optional start/end (YYYY-MM-DD) filter on activity_date.
 */
export async function getFirstMeetings({ start = null, end = null } = {}) {
  const rows = await fetchAllRows(() => supabase.from('crm_lead_activities')
    .select('id, lead_id, activity_type, activity_date, created_at, logged_by, meeting_outcome')
    .in('activity_type', FIRST_MEETING_ACTIVITY_TYPES)
    .order('id'))
  const firsts = [...firstMeetingByLead(rows).values()]
  const day = (a) => String(a.activity_date || a.created_at || '').slice(0, 10)
  const kept = firsts.filter(a => (!start || day(a) >= start) && (!end || day(a) <= end))
  const ids = kept.map(a => a.lead_id)
  const leads = ids.length
    ? await fetchAllRows(() => supabase.from('crm_leads').select('id, name, firm_name, stage').in('id', ids).order('id'))
    : []
  const byId = new Map(leads.map(l => [l.id, l]))
  return kept
    .map(a => ({
      lead_id: a.lead_id,
      activity_date: day(a),
      activity_type: a.activity_type,
      logged_by: a.logged_by ?? null,
      lead_name: byId.get(a.lead_id)?.name ?? null,
      firm_name: byId.get(a.lead_id)?.firm_name ?? null,
      stage: byId.get(a.lead_id)?.stage ?? null,
    }))
    .sort((x, y) => x.activity_date.localeCompare(y.activity_date) || x.lead_id - y.lead_id)
}

async function loadEngagedLeads(personId = null) {
  return fetchAllRows(() => {
    let q = supabase.from('crm_leads')
      .select('id, name, firm_name, stage, assigned_to, created_by, created_at, updated_at, last_activity_date, lead_source, is_archived')
      .eq('is_archived', false)
    if (personId != null) q = q.or(`assigned_to.eq.${personId},and(assigned_to.is.null,created_by.eq.${personId})`)
    return q.order('id')
  })
}

/** Everything Claude walks a person through at the start of a session. */
export async function getBriefing(personId, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const { start, end } = monthBounds(today)
  const [{ data: person, error }, profile, month, myLeads, recent] = await Promise.all([
    supabase.from('people').select('id, name, email').eq('id', personId).single(),
    getProfile(personId),
    loadMonth({ start, end }),
    loadEngagedLeads(personId),
    fetchAllRows(() => supabase.from('crm_leads')
      .select('id, name, firm_name, stage, assigned_to, created_by, created_at, updated_at, last_activity_date, lead_source')
      .eq('created_by', personId)
      .gte('created_at', new Date(Date.now() - 7 * 86_400_000).toISOString()).order('id')),
  ])
  if (error) throw error
  const leads = dedupe([...myLeads, ...recent])
  return buildBriefing({
    person,
    profile,
    proposals: month.proposals.filter(p => p.owner_id === personId),
    leads,
    partners: month.partners.filter(p => p.created_by === personId),
    data: { ...month, leads },
    monthStart: start,
    monthEnd: end,
  })
}

/**
 * The Sales page: per person, the month's funnel and what is sitting; the
 * proposals board; the partners picture. One read, team-wide.
 */
export async function getSalesDashboard({ start, end, people = [] } = {}) {
  const today = new Date().toISOString().slice(0, 10)
  if (!start || !end) ({ start, end } = monthBounds(today))
  const [month, leads] = await Promise.all([loadMonth({ start, end }), loadEngagedLeads()])
  const now = new Date()
  const owner = (l) => l.assigned_to ?? l.created_by
  const live = people.filter(p => !p.is_archived && !/\+localtest/.test(p.email || ''))

  const rows = live.map(p => {
    const mine = leads.filter(l => owner(l) === p.id)
    const f = funnelCounts({ ...month, start, end, personId: p.id })
    const openProps = month.proposals.filter(x => x.owner_id === p.id && x.status === 'open')
    return {
      person: { id: p.id, name: p.name },
      ...f,
      openProposals: openProps.length,
      proposalsOverdue: openProps.filter(x => isProposalOverdue(x, now)).length,
      repliesWaiting: mine.filter(l => l.stage === 'responded' && daysSince(l.last_activity_date || l.created_at, now) >= REPLY_STALE_DAYS).length,
      bookedNoOutcome: mine.filter(l => l.stage === 'meeting_booked' && daysSince(l.last_activity_date || l.created_at, now) >= BOOKED_STALE_DAYS).length,
      partnersAdded: month.partners.filter(x => x.created_by === p.id && inMonth(x.created_at, start, end)).length,
    }
  }).filter(r => r.meetingsHeld || r.followUpMeetings || r.proposalsSent || r.clientsSigned || r.openProposals || r.repliesWaiting || r.bookedNoOutcome || r.partnersAdded)

  const sources = {}
  for (const a of month.activities) {
    if (a.activity_type === 'meeting' && a.meeting_outcome !== 'no_show' && a.meeting_outcome !== 'rescheduled') {
      const k = a.source || 'not logged'
      sources[k] = (sources[k] || 0) + 1
    }
  }

  const partnersActive = month.partners.filter(p => ['active_partner', 'in_conversation'].includes(p.stage))
  return {
    period: { start, end },
    team: funnelCounts({ ...month, start, end }),
    rows,
    proposals: month.proposals
      .filter(p => p.status === 'open' || inMonth(p.closed_at, start, end))
      .map(p => ({ ...p, days_since_touch: daysSince(p.last_touch_at || p.sent_at, now), overdue: isProposalOverdue(p, now) }))
      .sort((a, b) => (b.status === 'open') - (a.status === 'open') || b.days_since_touch - a.days_since_touch),
    meetingSources: sources,
    partners: {
      addedThisPeriod: month.partners.filter(p => inMonth(p.created_at, start, end)).length,
      active: partnersActive.length,
      touchedLast14: partnersActive.filter(p => daysSince(p.last_contact_date || p.updated_at, now) < PARTNER_TOUCH_DAYS).length,
      newInConversation: month.partners.filter(p => inMonth(p.created_at, start, end) && ['active_partner', 'in_conversation'].includes(p.stage)).length,
      referredLeads: leads.filter(l => String(l.lead_source || '').toLowerCase() === 'referral' && inMonth(l.created_at, start, end)).length,
    },
  }
}

// ----------------------------------------------------------------------------

function pick(obj, keys) {
  const out = {}
  for (const k of keys) if (obj?.[k] !== undefined) out[k] = obj[k]
  return out
}
function dedupe(rows) {
  const seen = new Map()
  for (const r of rows) seen.set(r.id, r)
  return [...seen.values()]
}
function inMonth(ts, start, end) {
  if (!ts) return false
  const d = String(ts).slice(0, 10)
  return d >= start && d <= end
}
