/**
 * CRM API — Existing clients (migration 072). One read for the list page, one for a client's
 * page, and the one write the page adds: a week's outreach count for a client.
 *
 * A client is a crm_leads row at stage `client` (not archived). Everything else hangs off it:
 *   - crm_lead_activities on that lead = the touch points and the work log
 *   - crm_sellers with client_lead_id = the targets we are finding for them
 *   - crm_proposals on that lead = the terms
 *   - crm_lead_stage_events into `client` = when they signed
 *   - crm_lead_tags = the `Mandate: …` tag (buy-side vs sell-side)
 * Pure rules (the promise, touch health, good / not good) live in ../clientHealth.js.
 *
 * Leads and activities are per-person under RLS (migration 018): an analyst's browser sees only
 * their own clients; admins see all. Sellers are team-shared.
 */

import { supabase } from '../supabase.js'
import { fetchAllRows, cacheClear } from './core.js'
import { logActivity } from './leads.js'
import { clientNumbers, clientHealth, paceFraction, promiseFor } from '../clientHealth.js'
import { clientMissing } from '../clientCompleteness.js'

const LEAD_SELECT = 'id, name, firm_name, email, phone, linkedin_url, assigned_to, engagement_model, ' +
  'service_agreement_url, nda_url, mandate_doc_url, mandate_checklist_url, tracker_client_id, investment_thesis, notes, last_activity_date, created_at, ' +
  'agreement_status, agreement_signed_on, retainer_amount, retainer_currency, success_fee_terms, engagement_start_on, engagement_end_on'

async function readClientData(ids) {
  if (!ids.length) return { activities: [], sellers: [], proposals: [], events: [], tags: [], kpis: [], readings: [] }
  const [activities, sellers, proposals, events, tagRows, kpis] = await Promise.all([
    fetchAllRows(() => supabase.from('crm_lead_activities').select('*').in('lead_id', ids)
      .order('activity_date', { ascending: false }).order('id', { ascending: false })),
    fetchAllRows(() => supabase.from('crm_sellers').select('*').in('client_lead_id', ids)
      .order('updated_at', { ascending: false }).order('id', { ascending: false })),
    fetchAllRows(() => supabase.from('crm_proposals').select('*').in('lead_id', ids)
      .order('sent_at', { ascending: false }).order('id', { ascending: false })),
    fetchAllRows(() => supabase.from('crm_lead_stage_events').select('lead_id, to_stage, changed_at')
      .in('lead_id', ids).eq('to_stage', 'client')
      .order('changed_at', { ascending: false }).order('id', { ascending: false })),
    fetchAllRows(() => supabase.from('crm_lead_tags').select('lead_id, tag:crm_tags(name)').in('lead_id', ids)
      .order('lead_id').order('tag_id')),
    // Client KPIs (migration 076): archived ones stay in the table but are not read here
    fetchAllRows(() => supabase.from('crm_client_kpis').select('*').in('lead_id', ids)
      .eq('is_archived', false).order('id')),
  ])
  const tags = tagRows.map(r => ({ lead_id: r.lead_id, name: r.tag?.name })).filter(t => t.name)
  return { activities, sellers, proposals, events, tags, kpis, readings: [] }
}

const byLead = (rows, key = 'lead_id') => rows.reduce((m, r) => {
  (m[r[key]] ||= []).push(r)
  return m
}, {})

function summarise(lead, d, { start, end, now }) {
  const activities = d.activities[lead.id] || []
  const sellers = d.sellers[lead.id] || []
  const tags = (d.tags[lead.id] || []).map(t => t.name)
  const promise = promiseFor(tags)
  const numbers = clientNumbers({ activities, sellers, start, end, now })
  const health = clientHealth(numbers, { fraction: paceFraction(start, end, now), lead, promise })
  const signedEvent = (d.events[lead.id] || [])[0]
  const proposal = (d.proposals[lead.id] || []).find(p => p.status === 'won') || (d.proposals[lead.id] || [])[0] || null
  return {
    lead,
    tags,
    mandate: tags.find(t => /^mandate:/i.test(t)) || null,
    promise,
    signed_at: signedEvent?.changed_at || null,
    proposal,
    numbers,
    health,
    missing: clientMissing(lead, d.kpis[lead.id] || []),
  }
}

/** Every client with this period's numbers and health, worst first. */
export async function getClients({ start, end, now = new Date() }) {
  const leads = await fetchAllRows(() => supabase.from('crm_leads').select(LEAD_SELECT)
    .eq('stage', 'client').eq('is_archived', false).order('name').order('id'))
  const raw = await readClientData(leads.map(l => l.id))
  const d = {
    activities: byLead(raw.activities), sellers: byLead(raw.sellers, 'client_lead_id'),
    proposals: byLead(raw.proposals), events: byLead(raw.events), tags: byLead(raw.tags), kpis: byLead(raw.kpis),
  }
  const rank = { red: 0, amber: 1, green: 2 }
  return leads.map(l => summarise(l, d, { start, end, now }))
    .sort((a, b) => rank[a.health.status] - rank[b.health.status] || String(a.lead.name).localeCompare(String(b.lead.name)))
}

/** One client: the summary plus the full work log and their targets. Null if not a client / not visible. */
export async function getClient(id, { start, end, now = new Date() }) {
  const { data: lead, error } = await supabase.from('crm_leads').select(`${LEAD_SELECT}, stage, is_archived`)
    .eq('id', id).maybeSingle()
  if (error) throw error
  if (!lead) return null
  const raw = await readClientData([lead.id])
  const d = {
    activities: { [lead.id]: raw.activities }, sellers: { [lead.id]: raw.sellers },
    proposals: { [lead.id]: raw.proposals }, events: { [lead.id]: raw.events }, tags: { [lead.id]: raw.tags },
    kpis: { [lead.id]: raw.kpis },
  }
  const kpiIds = raw.kpis.map(k => k.id)
  const readings = kpiIds.length
    ? await fetchAllRows(() => supabase.from('crm_client_kpi_readings').select('*').in('kpi_id', kpiIds)
      .order('period_start', { ascending: false }).order('id', { ascending: false }))
    : []
  return {
    ...summarise(lead, d, { start, end, now }),
    is_client: lead.stage === 'client' && !lead.is_archived,
    activities: raw.activities,
    sellers: raw.sellers,
    proposals: raw.proposals,
    kpis: raw.kpis,
    readings,
  }
}

/**
 * Log owners reached for a client in a week (copied from the email / LinkedIn tool). It is a work
 * record, not a client touch, so it never resets the 7–14 day touch clock.
 */
export async function logClientOutreach(leadId, { count, date, notes = '' }, currentPersonId) {
  const n = Number(count)
  if (!Number.isInteger(n) || n < 0) throw new Error('Outreach count must be a whole number, 0 or more')
  const activity = await logActivity(leadId, {
    activity_type: 'outreach_batch',
    outreach_count: n,
    activity_date: date ? `${date}T12:00:00+05:30` : undefined,
    notes: notes ? `Outreach for client: ${n} owners. ${notes}` : `Outreach for client: ${n} owners`,
  }, currentPersonId)
  cacheClear('clients')
  return activity
}

/** Clients for a picker (the seller form's "For client"). */
export async function getClientOptions() {
  return fetchAllRows(() => supabase.from('crm_leads').select('id, name, firm_name')
    .eq('stage', 'client').eq('is_archived', false).order('name').order('id'))
}

/** Add a KPI to a client (Dev 2026-12-24). set_by is 'client' (they gave it to us) or 'us'. */
export async function addClientKpi(leadId, { name, set_by, target, unit, period }, currentPersonId = null) {
  const cleanName = String(name || '').trim()
  if (!cleanName) throw new Error('Give the KPI a name')
  if (!['client', 'us'].includes(set_by)) throw new Error('Say who set it: the client or us')
  const t = target === '' || target == null ? null : Number(target)
  if (t !== null && !Number.isFinite(t)) throw new Error('Target must be a number')
  const { data, error } = await supabase.from('crm_client_kpis').insert({
    lead_id: leadId, name: cleanName, set_by, target: t, unit: String(unit || '').trim() || null,
    period: period || 'month', created_by: currentPersonId,
  }).select().single()
  if (error) throw error
  cacheClear('clients')
  return data
}

/** Archive a KPI. Never deleted. */
export async function archiveClientKpi(kpiId) {
  const { error } = await supabase.from('crm_client_kpis').update({ is_archived: true }).eq('id', kpiId)
  if (error) throw error
  cacheClear('clients')
}

/** Log (or replace) the actual for one KPI in the period starting `periodStart`. */
export async function logClientKpiReading(kpiId, { periodStart, actual, note }, currentPersonId = null) {
  const n = Number(actual)
  if (actual === '' || actual == null || !Number.isFinite(n)) throw new Error('Enter the actual as a number')
  const { data, error } = await supabase.from('crm_client_kpi_readings').upsert({
    kpi_id: kpiId, period_start: periodStart, actual: n, note: String(note || '').trim() || null, logged_by: currentPersonId,
  }, { onConflict: 'kpi_id,period_start' }).select().single()
  if (error) throw error
  cacheClear('clients')
  return data
}
