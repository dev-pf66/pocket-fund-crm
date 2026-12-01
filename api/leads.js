import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

// ─── Enums ───────────────────────────────────────────────────────────────────

const VALID_STAGES = [
  'new_lead', 'cold_outreach', 'responded', 'warm_lead', 'active_conversation',
  'client', 'passed', 'reach_out_later', 'outreach', 'warm_active', 'meeting_booked'
]
const VALID_LEAD_TYPES = ['Independent Sponsor', 'PE Firm', 'Family Office', 'Other']
const VALID_LEAD_SOURCES = [
  'LinkedIn', 'Referral', 'Cold Email', 'Event', 'Website',
  "Dev's LinkedIn", "Aum's LinkedIn", "Siddhant's LinkedIn",
  'Direct Outreach', 'Introduction', 'Conference', 'Other'
]

// Fields allowed when creating a new lead
const ALLOWED_FIELDS = [
  'name', 'email', 'phone', 'firm_name', 'linkedin_url',
  'lead_type', 'deal_criteria', 'lead_source', 'stage', 'notes',
  'outreach_stage', 'location', 'fit_score', 'first_contact_date', 'message_content',
  'initial_conversation', 'needs_sample_deals', 'next_follow_up_date',
  'reach_out_later_date', 'aum', 'investment_thesis', 'portfolio_size', 'fund_vintage'
]

// Fields allowed when updating an existing lead via PATCH
const PATCH_FIELDS = [
  'name', 'email', 'phone', 'firm_name', 'linkedin_url',
  'lead_type', 'deal_criteria', 'lead_source', 'stage', 'notes',
  'outreach_stage', 'location', 'fit_score', 'first_contact_date', 'message_content',
  'initial_conversation', 'needs_sample_deals', 'next_follow_up_date',
  'reach_out_later_date', 'aum', 'investment_thesis', 'portfolio_size', 'fund_vintage',
  'assigned_to', 'key_blockers', 'budget_discussed', 'expected_close_date'
]

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 10000

// ─── Auth ─────────────────────────────────────────────────────────────────────

function authenticate(req) {
  const key = req.headers['x-api-key'] || req.query.api_key
  return key === process.env.CRM_API_KEY
}

// ─── Cursor helpers ───────────────────────────────────────────────────────────

function encodeCursor({ updated_at, id }) {
  // Normalize to UTC Z form so +HH:00 timezone offsets don't corrupt the PostgREST filter
  const at = updated_at ? new Date(updated_at).toISOString() : updated_at
  return Buffer.from(JSON.stringify({ updated_at: at, id })).toString('base64url')
}

function decodeCursor(str) {
  try {
    return JSON.parse(Buffer.from(str, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

// ─── Main handler ─────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key')
  if (req.method === 'OPTIONS') return res.status(200).end()

  if (!authenticate(req)) {
    return res.status(401).json({ error: 'Unauthorized. Provide valid x-api-key header.' })
  }

  if (req.method === 'GET') return handleGet(req, res)
  if (req.method === 'POST') return handlePost(req, res)
  if (req.method === 'PATCH') return handlePatch(req, res)
  return res.status(405).json({ error: 'Method not allowed. Use GET, POST, or PATCH.' })
}

// ─── GET router ───────────────────────────────────────────────────────────────

async function handleGet(req, res) {
  const { action, id } = req.query
  if (action === 'tags') return handleBatchTags(req, res)
  if (action === 'export') return handleExport(req, res)
  if (id) return handleGetById(id, res)
  return handleListLeads(req, res)
}

// ─── GET /api/leads?id=X ──────────────────────────────────────────────────────

async function handleGetById(id, res) {
  try {
    const { data, error } = await supabase
      .from('crm_leads')
      .select('*, lead_tags:crm_lead_tags(tag:crm_tags(id,name))')
      .eq('id', id)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ success: false, error: 'Lead not found' })
      }
      throw error
    }

    const tags = (data.lead_tags || []).map(lt => lt.tag).filter(Boolean)
    const { lead_tags: _, ...lead } = data
    return res.status(200).json({ success: true, data: { ...lead, tags } })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
}

// ─── GET /api/leads  (list with filters + pagination) ─────────────────────────
//
// Query params:
//   stage, lead_type         — equality filters
//   tag                      — filter by tag name (case-insensitive)
//   tag_id                   — filter by tag UUID
//   tags_updated_since       — leads whose tags were assigned after this ISO timestamp
//   updated_since            — leads updated at or after this ISO timestamp (incremental sync)
//   include_tags=1           — embed tags array in every lead object
//   search                   — full-text search across name, firm_name, email
//   after=<cursor>           — opaque cursor for next page (from previous response)
//   limit                    — results per page, 1–10000, default 100
//
// Response:
//   { success, count, has_more, next_cursor, data }

async function handleListLeads(req, res) {
  try {
    const {
      stage, lead_type, tag, tag_id, updated_since, tags_updated_since,
      include_tags, search, after,
      limit: rawLimit = DEFAULT_LIMIT
    } = req.query

    const limit = Math.min(Math.max(1, parseInt(rawLimit) || DEFAULT_LIMIT), MAX_LIMIT)

    // Resolve tag filter to a set of lead IDs before the main query
    let tagLeadIds = null
    if (tag || tag_id || tags_updated_since) {
      tagLeadIds = await resolveTagLeadIds({ tag, tag_id, tags_updated_since })
      if (tagLeadIds.length === 0) {
        return res.status(200).json({
          success: true, count: 0, has_more: false, next_cursor: null, data: []
        })
      }
    }

    const selectExpr = include_tags
      ? '*, lead_tags:crm_lead_tags(tag:crm_tags(id,name))'
      : '*'

    let query = supabase
      .from('crm_leads')
      .select(selectExpr)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1) // +1 to detect has_more without a count query

    if (stage)         query = query.eq('stage', stage)
    if (lead_type)     query = query.eq('lead_type', lead_type)
    if (updated_since) query = query.gte('updated_at', updated_since)
    if (tagLeadIds)    query = query.in('id', tagLeadIds)
    if (search) {
      const s = search.replace(/'/g, "''") // escape single quotes
      query = query.or(`name.ilike.%${s}%,firm_name.ilike.%${s}%,email.ilike.%${s}%`)
    }

    // Keyset pagination: (updated_at, id) DESC — cursor points just past the last row
    if (after) {
      const cur = decodeCursor(after)
      if (cur?.updated_at && cur?.id) {
        query = query.or(
          `updated_at.lt.${cur.updated_at},and(updated_at.eq.${cur.updated_at},id.lt.${cur.id})`
        )
      }
    }

    const { data, error } = await query
    if (error) throw error

    const has_more = data.length > limit
    const rows = has_more ? data.slice(0, limit) : data

    // Flatten the nested lead_tags join into a plain tags array
    const result = include_tags
      ? rows.map(({ lead_tags, ...rest }) => ({
          ...rest,
          tags: (lead_tags || []).map(lt => lt.tag).filter(Boolean)
        }))
      : rows

    const last = rows[rows.length - 1]
    const next_cursor = has_more && last
      ? encodeCursor({ updated_at: last.updated_at, id: last.id })
      : null

    return res.status(200).json({
      success: true,
      count: result.length,
      has_more,
      next_cursor,
      data: result
    })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
}

// ─── GET /api/leads?action=tags&ids=id1,id2,… ────────────────────────────────
//
// Returns a map of { lead_id: [{ id, name }] } for up to 500 lead IDs in one
// round trip instead of one query per lead.

async function handleBatchTags(req, res) {
  try {
    const rawIds = (req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean)

    if (rawIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Provide ids as a comma-separated query param: ?action=tags&ids=id1,id2'
      })
    }
    if (rawIds.length > 500) {
      return res.status(400).json({ success: false, error: 'Maximum 500 IDs per batch' })
    }

    const { data, error } = await supabase
      .from('crm_lead_tags')
      .select('lead_id, tag:crm_tags(id,name)')
      .in('lead_id', rawIds)

    if (error) throw error

    // Seed the map so every requested ID is present, even if it has no tags
    const result = Object.fromEntries(rawIds.map(id => [id, []]))
    for (const row of data || []) {
      if (row.tag) result[row.lead_id].push(row.tag)
    }

    return res.status(200).json({ success: true, data: result })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
}

// ─── GET /api/leads?action=export ────────────────────────────────────────────
//
// Bulk export: leads + embedded tags + activities merged into one payload.
//
// Query params:
//   format=json (default) | csv
//   updated_since          — export only leads changed since this ISO timestamp

async function handleExport(req, res) {
  try {
    const { format = 'json', updated_since } = req.query

    // Load all leads with tags in one query
    let leadsQuery = supabase
      .from('crm_leads')
      .select('*, lead_tags:crm_lead_tags(tag:crm_tags(id,name))')
      .order('updated_at', { ascending: false })

    if (updated_since) leadsQuery = leadsQuery.gte('updated_at', updated_since)

    const { data: rawLeads, error: leadsErr } = await leadsQuery
    if (leadsErr) throw leadsErr

    // Load activities for all those leads in one query
    const leadIds = rawLeads.map(l => l.id)
    let activities = []
    if (leadIds.length > 0) {
      const { data: actData, error: actErr } = await supabase
        .from('crm_lead_activities')
        .select('*')
        .in('lead_id', leadIds)
        .order('activity_date', { ascending: false })
      if (actErr) throw actErr
      activities = actData || []
    }

    // Index activities by lead_id
    const actByLead = {}
    for (const act of activities) {
      ;(actByLead[act.lead_id] = actByLead[act.lead_id] || []).push(act)
    }

    // Assemble flat lead objects
    const leads = rawLeads.map(({ lead_tags, ...rest }) => ({
      ...rest,
      tags: (lead_tags || []).map(lt => lt.tag).filter(Boolean),
      tags_csv: (lead_tags || []).map(lt => lt.tag?.name).filter(Boolean).join(', '),
      activity_count: (actByLead[rest.id] || []).length,
      activities: actByLead[rest.id] || []
    }))

    if (format === 'csv') {
      const csv = leadsToCSV(leads)
      res.setHeader('Content-Type', 'text/csv')
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="crm-leads-${new Date().toISOString().slice(0, 10)}.csv"`
      )
      return res.status(200).send(csv)
    }

    return res.status(200).json({
      success: true,
      exported_at: new Date().toISOString(),
      count: leads.length,
      activity_count: activities.length,
      leads
    })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
}

// ─── POST /api/leads  (create) ────────────────────────────────────────────────

async function handlePost(req, res) {
  try {
    const body = req.body

    if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
      return res.status(400).json({ success: false, error: 'name is required' })
    }

    if (body.stage && !VALID_STAGES.includes(body.stage)) {
      return res.status(400).json({
        success: false,
        error: `Invalid stage. Valid values: ${VALID_STAGES.join(', ')}`
      })
    }

    if (body.lead_source && !VALID_LEAD_SOURCES.includes(body.lead_source)) {
      return res.status(400).json({
        success: false,
        error: `Invalid lead_source. Valid values: ${VALID_LEAD_SOURCES.join(', ')}`
      })
    }

    const insert = {}
    for (const f of ALLOWED_FIELDS) {
      if (body[f] !== undefined) insert[f] = body[f]
    }

    const { data, error } = await supabase
      .from('crm_leads')
      .insert(insert)
      .select()
      .single()

    if (error) throw error
    return res.status(201).json({ success: true, data })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
}

// ─── PATCH /api/leads?id=X  (update) ─────────────────────────────────────────

async function handlePatch(req, res) {
  try {
    const { id } = req.query
    if (!id) {
      return res.status(400).json({ success: false, error: 'id query param required: PATCH /api/leads?id=X' })
    }

    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ success: false, error: 'JSON body required' })
    }

    if (body.stage && !VALID_STAGES.includes(body.stage)) {
      return res.status(400).json({
        success: false,
        error: `Invalid stage. Valid values: ${VALID_STAGES.join(', ')}`
      })
    }

    if (body.lead_source && !VALID_LEAD_SOURCES.includes(body.lead_source)) {
      return res.status(400).json({
        success: false,
        error: `Invalid lead_source. Valid values: ${VALID_LEAD_SOURCES.join(', ')}`
      })
    }

    const patch = {}
    for (const f of PATCH_FIELDS) {
      if (f in body) patch[f] = body[f]
    }

    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ success: false, error: 'No patchable fields provided' })
    }

    const { data, error } = await supabase
      .from('crm_leads')
      .update(patch)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ success: false, error: 'Lead not found' })
      }
      throw error
    }

    return res.status(200).json({ success: true, data })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Resolve a tag name / tag ID / tags_updated_since filter to an array of lead IDs.
async function resolveTagLeadIds({ tag, tag_id, tags_updated_since }) {
  let resolvedTagId = tag_id || null

  if (tag && !resolvedTagId) {
    const { data, error } = await supabase
      .from('crm_tags')
      .select('id')
      .ilike('name', tag)
      .limit(1)
      .maybeSingle()
    if (error) throw error
    if (!data) return [] // tag name not found
    resolvedTagId = data.id
  }

  let q = supabase.from('crm_lead_tags').select('lead_id')
  if (resolvedTagId)      q = q.eq('tag_id', resolvedTagId)
  if (tags_updated_since) q = q.gte('created_at', tags_updated_since)

  const { data, error } = await q
  if (error) throw error
  return [...new Set((data || []).map(r => r.lead_id))]
}

// Generate a RFC-4180-compliant CSV from a flat leads array.
function leadsToCSV(leads) {
  const COLS = [
    'id', 'name', 'firm_name', 'email', 'phone', 'linkedin_url',
    'lead_type', 'lead_source', 'stage', 'outreach_stage', 'fit_score',
    'location', 'deal_criteria', 'notes', 'tags_csv',
    'first_contact_date', 'last_activity_date', 'last_activity_type',
    'activity_count', 'lead_score', 'needs_sample_deals',
    'next_follow_up_date', 'reach_out_later_date',
    'aum', 'investment_thesis', 'assigned_to',
    'created_at', 'updated_at'
  ]

  const cell = v => {
    const s = v === null || v === undefined ? '' : String(v)
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s
  }

  const header = COLS.join(',')
  const rows = leads.map(lead => COLS.map(c => cell(lead[c])).join(','))
  return [header, ...rows].join('\r\n')
}
