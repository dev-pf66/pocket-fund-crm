import { createClient } from '@supabase/supabase-js'
import { fetchAllRows } from './_db.js'
import { clientMissing } from '../src/lib/clientCompleteness.js'
import { kpiError, readingError, toNumber } from '../src/lib/clientAgreement.js'

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Client KPIs, KPI readings and the "what is missing" list (migration 076, Dev 2026-12-24).
// Dispatched from api/leads.js at ?resource=client-kpis | client-kpi-readings | client-gaps because
// the Hobby plan caps a deployment at 12 functions and api/ is already at 12. CORS, env and the
// API-key check run in the caller first.
//
// No DELETE, on purpose (Dev's standing rule): a KPI is archived with PATCH is_archived=true.

const KPI_FIELDS = ['name', 'set_by', 'target', 'unit', 'period', 'notes', 'is_archived']
const blank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

function pickKpi(body) {
  const out = {}
  for (const f of KPI_FIELDS) if (body[f] !== undefined) out[f] = body[f]
  if (out.name !== undefined) out.name = String(out.name).trim()
  if (out.target !== undefined) out.target = blank(out.target) ? null : toNumber(out.target)
  for (const f of ['unit', 'notes']) if (out[f] !== undefined) out[f] = blank(out[f]) ? null : String(out[f]).trim()
  return out
}

const fail = (res, error) => res.status(500).json({ success: false, error: error.message })

// GET  ?resource=client-kpis&lead_id=3069[&include_archived=true]  -> that client's KPIs
// GET  ?resource=client-kpis&id=5                                  -> one KPI
// POST ?resource=client-kpis { lead_id, name, set_by, target?, unit?, period?, notes?, created_by? }
// PATCH ?resource=client-kpis&id=5 { name?, set_by?, target?, unit?, period?, notes?, is_archived? }
export async function handleClientKpis(req, res) {
  try {
    if (req.method === 'GET') {
      const { id, lead_id, include_archived } = req.query
      if (id) {
        const { data, error } = await supabase.from('crm_client_kpis').select('*').eq('id', id).maybeSingle()
        if (error) throw error
        if (!data) return res.status(404).json({ success: false, error: 'KPI not found' })
        return res.status(200).json({ success: true, data })
      }
      if (!lead_id) return res.status(400).json({ success: false, error: 'lead_id (or id) is required' })
      const data = await fetchAllRows(() => {
        let q = supabase.from('crm_client_kpis').select('*').eq('lead_id', lead_id)
        if (include_archived !== 'true') q = q.eq('is_archived', false)
        return q.order('id')
      })
      return res.status(200).json({ success: true, count: data.length, data })
    }

    if (req.method === 'POST') {
      const body = req.body || {}
      const bad = kpiError(body, 'create')
      if (bad) return res.status(400).json({ success: false, error: bad })
      const { data: lead, error: leadErr } = await supabase.from('crm_leads').select('id').eq('id', body.lead_id).maybeSingle()
      if (leadErr) throw leadErr
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' })
      const insert = { ...pickKpi(body), lead_id: Number(body.lead_id) }
      if (body.created_by !== undefined && body.created_by !== null) insert.created_by = body.created_by
      const { data, error } = await supabase.from('crm_client_kpis').insert(insert).select().single()
      if (error) throw error
      return res.status(201).json({ success: true, data })
    }

    if (req.method === 'PATCH') {
      const body = req.body || {}
      const id = req.query.id || body.id
      if (!id) return res.status(400).json({ success: false, error: 'id is required (query param or body field)' })
      const bad = kpiError(body, 'update')
      if (bad) return res.status(400).json({ success: false, error: bad })
      const updates = pickKpi(body)
      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ success: false, error: `No updatable fields provided. Allowed: ${KPI_FIELDS.join(', ')}` })
      }
      const { data, error } = await supabase.from('crm_client_kpis').update(updates).eq('id', id).select().maybeSingle()
      if (error) throw error
      if (!data) return res.status(404).json({ success: false, error: 'KPI not found' })
      return res.status(200).json({ success: true, data })
    }

    return res.status(405).json({ error: 'Method not allowed. Use GET, POST or PATCH.' })
  } catch (error) {
    return fail(res, error)
  }
}

// GET  ?resource=client-kpi-readings&kpi_id=5 | &lead_id=3069  -> readings, newest period first
// POST ?resource=client-kpi-readings { kpi_id, period_start: 'YYYY-MM-DD', actual, note?, logged_by? }
//      Upserts on (kpi_id, period_start): logging the same period again replaces that reading.
export async function handleClientKpiReadings(req, res) {
  try {
    if (req.method === 'GET') {
      const { kpi_id, lead_id } = req.query
      if (!kpi_id && !lead_id) return res.status(400).json({ success: false, error: 'kpi_id or lead_id is required' })
      let kpiIds = kpi_id ? [Number(kpi_id)] : null
      if (!kpiIds) {
        const kpis = await fetchAllRows(() => supabase.from('crm_client_kpis').select('id').eq('lead_id', lead_id).order('id'))
        kpiIds = kpis.map(k => k.id)
      }
      if (!kpiIds.length) return res.status(200).json({ success: true, count: 0, data: [] })
      const data = await fetchAllRows(() => supabase.from('crm_client_kpi_readings').select('*')
        .in('kpi_id', kpiIds).order('period_start', { ascending: false }).order('id', { ascending: false }))
      return res.status(200).json({ success: true, count: data.length, data })
    }

    if (req.method === 'POST') {
      const body = req.body || {}
      const bad = readingError(body)
      if (bad) return res.status(400).json({ success: false, error: bad })
      const { data: kpi, error: kpiErr } = await supabase.from('crm_client_kpis').select('id').eq('id', body.kpi_id).maybeSingle()
      if (kpiErr) throw kpiErr
      if (!kpi) return res.status(404).json({ success: false, error: 'KPI not found' })
      const row = {
        kpi_id: Number(body.kpi_id), period_start: body.period_start, actual: toNumber(body.actual),
        note: blank(body.note) ? null : String(body.note).trim(),
      }
      if (body.logged_by !== undefined && body.logged_by !== null) row.logged_by = body.logged_by
      const { data, error } = await supabase.from('crm_client_kpi_readings')
        .upsert(row, { onConflict: 'kpi_id,period_start' }).select().single()
      if (error) throw error
      return res.status(200).json({ success: true, data })
    }

    return res.status(405).json({ error: 'Method not allowed. Use GET or POST.' })
  } catch (error) {
    return fail(res, error)
  }
}

// GET ?resource=client-gaps -> every non-archived client with what is still missing, from the
// shared clientCompleteness rules: [{ id, firm_name, name, assigned_to, missing: [{key,label}] }].
export async function handleClientGaps(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed. Use GET.' })
  try {
    const leads = await fetchAllRows(() => supabase.from('crm_leads')
      .select('id, name, firm_name, assigned_to, agreement_status, agreement_signed_on, service_agreement_url, retainer_amount, retainer_currency, success_fee_terms, engagement_start_on, mandate_doc_url, tracker_client_id')
      .eq('stage', 'client').eq('is_archived', false).order('id'))
    const ids = leads.map(l => l.id)
    const kpis = ids.length
      ? await fetchAllRows(() => supabase.from('crm_client_kpis').select('lead_id, set_by, is_archived').in('lead_id', ids).order('id'))
      : []
    const byLead = kpis.reduce((m, k) => { (m[k.lead_id] ||= []).push(k); return m }, {})
    const data = leads.map(l => ({
      id: l.id, firm_name: l.firm_name, name: l.name, assigned_to: l.assigned_to,
      missing: clientMissing(l, byLead[l.id] || []),
    }))
    return res.status(200).json({ success: true, count: data.length, data })
  } catch (error) {
    return fail(res, error)
  }
}
