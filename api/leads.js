import { createClient } from '@supabase/supabase-js'
import { requireEnv } from './_env.js'
import { handleTags } from './_tags.js'
import { handleSales } from './_sales.js'
import { handlePartners } from './_partners.js'
import { handlePodcast } from './_podcast.js'
import { handleMcp } from './_mcp.js'
import { fetchAllRows } from './_db.js'
import { authorizeMcp, mcpUnauthorized, handleProtectedResourceMetadata } from './_mcp-auth.js'
import { resolvePersonByEmail } from './_people.js'
import { mandateFieldsError, normaliseMandateFields } from '../src/lib/mandateFile.js'
import { handleClientKpis, handleClientKpiReadings, handleClientGaps } from './_client-kpis.js'
import { AGREEMENT_API_FIELDS, agreementFieldsError, normaliseAgreementFields } from '../src/lib/clientAgreement.js'

const supabaseUrl = process.env.VITE_SUPABASE_URL
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const supabase = createClient(supabaseUrl, supabaseKey)

// Valid enum values
export const VALID_STAGES = ['outreach', 'accepted', 'responded', 'meeting_booked', 'warm_active', 'client', 'reach_out_later', 'passed']
// Fallback only. lead_type is admin-managed in crm_lead_type_options (migration
// 022) and the UI reads it from there via useLeadTypes, so a hardcoded list here
// drifts the moment an admin adds a type: the app writes it happily while this
// API rejects it with a 400. Live data already contains CA, WealthMgr,
// Lawyer MA, vCFO, CS and PrivateBanker — none of which this array knew about.
const DEFAULT_LEAD_TYPES = ['Independent Sponsor', 'PE Firm', 'Family Office', 'Other']

// Reads the admin-managed options, falling back to the defaults if the table is
// absent (un-migrated project) or the read fails — mirrors the UI hook rather
// than failing a write over a config lookup.
async function getValidLeadTypes() {
  try {
    const { data, error } = await supabase.from('crm_lead_type_options').select('name')
    if (error || !data?.length) return DEFAULT_LEAD_TYPES
    return data.map(r => r.name)
  } catch {
    return DEFAULT_LEAD_TYPES
  }
}
const VALID_LEAD_SOURCES = [
  "Dev's LinkedIn", "Aum's LinkedIn", "Siddhant's LinkedIn",
  'LinkedIn', 'Referral', 'Conference', 'Cold Email', 'Website', 'Other'
]

// Fields allowed when creating a lead.
//
// assigned_to / created_by are on this list because THIS ENDPOINT WAS THE
// SOURCE OF THE UNOWNED LEADS. It whitelisted neither, so every lead created
// over HTTP landed with both NULL — 203 leads, and still happening: one was
// created unowned on 2026-09-27. The browser paths have defaulted ownership to
// the creator since July 2026 (createLead in src/lib/api/leads.js); the API
// silently did not, and an unowned lead is invisible to every non-admin under
// RLS (migration 018) and absent from every per-person surface.
const ALLOWED_FIELDS = [
  'name', 'email', 'phone', 'firm_name', 'linkedin_url',
  'lead_type', 'deal_criteria', 'lead_source', 'stage', 'notes',
  'outreach_stage', 'location', 'fit_score', 'first_contact_date', 'message_content',
  'initial_conversation', 'needs_sample_deals', 'next_follow_up_date', 'follow_up_note',
  'reach_out_later_date', 'aum', 'investment_thesis', 'portfolio_size',
  'fund_vintage', 'assigned_to', 'created_by',
  // Google Drive links to the signed NDA / service agreement (migration 068)
  'nda_url', 'service_agreement_url',
  // The one mandate page (migration 075, Dev 2026-12-24)
  'mandate_doc_url', 'mandate_checklist_url', 'tracker_client_id',
  // Agreement and fees (migration 076, Dev 2026-12-24)
  ...AGREEMENT_API_FIELDS
]

function authenticate(req) {
  // Header only — a key in the query string leaks into access logs, browser
  // history and Referer headers. See api/_auth.js.
  const apiKey = req.headers['x-api-key']
  const validKey = process.env.CRM_API_KEY
  // Boolean(validKey) first: without it, an unset CRM_API_KEY makes
  // `undefined === undefined` true and every unauthenticated request
  // authenticates against the service-role client. Mirrors api/_auth.js.
  return Boolean(validKey) && apiKey === validKey
}

// Fields allowed when updating a lead via PATCH
// is_archived is patchable so the archive is operable from the API too, not
// only from the Admin UI. archived_at/archived_reason are set by the app's
// own helpers; a bare flag flip here is still fully reversible.
// The required-info fields (migration 052) are patchable so the /crm skill and
// any agent can fill them — the channel question in particular is missing on
// every lead in the database, and backfilling 115 leads through the UI one
// dropdown at a time is not a plan.
const PATCH_FIELDS = [
  'assigned_to', 'stage', 'next_follow_up_date', 'follow_up_note', 'notes', 'is_archived',
  'lead_type', 'lead_source', 'lead_channel', 'buying_timeline', 'investment_thesis',
  'prior_acquisitions', 'engagement_model',
  'outreach_stage', 'location', 'fit_score', 'first_contact_date', 'message_content',
  'nda_url', 'service_agreement_url',
  // The one mandate page (migration 075, Dev 2026-12-24): the business name + its links
  'firm_name', 'mandate_doc_url', 'mandate_checklist_url', 'tracker_client_id',
  // Agreement and fees (migration 076, Dev 2026-12-24)
  ...AGREEMENT_API_FIELDS
]

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key, Authorization, Mcp-Protocol-Version')

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  if (!requireEnv(res, ['VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CRM_API_KEY'])) return

  // OAuth discovery for the MCP connector — public by definition (it is how
  // a client learns where to sign in), so it is answered before any auth.
  // vercel.json rewrites /.well-known/oauth-protected-resource here.
  if (req.query.resource === 'oauth-protected-resource') {
    return handleProtectedResourceMetadata(req, res)
  }

  // The remote MCP server (so claude.ai can query the CRM without a Code
  // session). Same reason as tags: a standalone api/mcp.js would be the 13th
  // Serverless Function on the Hobby plan's hard cap of 12. See api/_mcp.js.
  // It has its own auth — claude.ai cannot send x-api-key, only an OAuth
  // bearer token — so it is dispatched before the api-key check below.
  if (req.query.resource === 'mcp') {
    const auth = await authorizeMcp(req, supabase)
    if (!auth.ok) {
      if (auth.status === 403) return res.status(403).json({ error: auth.message })
      return mcpUnauthorized(req, res, auth.message)
    }
    return handleMcp(req, res, { account: auth.account })
  }

  if (!authenticate(req)) {
    return res.status(401).json({ error: 'Unauthorized. Provide valid x-api-key header.' })
  }

  // Tags live on crm_tags/crm_lead_tags, not crm_leads, but are dispatched
  // from here rather than their own api/tags.js file — see api/_tags.js for
  // why (the Hobby plan's 12-Serverless-Function cap). Checked before the
  // method switch below so it also catches DELETE, which /api/leads itself
  // does not support.
  if (req.query.resource === 'tags') {
    return handleTags(req, res)
  }

  // Partners (crm_partners) — same dispatch-not-a-new-file reason as tags.
  // See api/_partners.js.
  if (req.query.resource === 'partners') {
    return handlePartners(req, res)
  }

  // Podcast guests (crm_podcast_pipeline, Dev 2026-12-15) — same reason.
  // See api/_podcast.js.
  if (req.query.resource === 'podcast') {
    return handlePodcast(req, res)
  }

  // Client KPIs, KPI readings and the missing-items list (migration 076, Dev
  // 2026-12-24) — same reason. See api/_client-kpis.js.
  if (req.query.resource === 'client-kpis') return handleClientKpis(req, res)
  if (req.query.resource === 'client-kpi-readings') return handleClientKpiReadings(req, res)
  if (req.query.resource === 'client-gaps') return handleClientGaps(req, res)

  // The sales funnel (proposals, briefing, Sales dashboard) — same reason.
  // See api/_sales.js.
  if (req.query.resource === 'sales') {
    return handleSales(req, res)
  }

  if (req.method === 'GET') {
    return handleGet(req, res)
  } else if (req.method === 'POST') {
    return handlePost(req, res)
  } else if (req.method === 'PATCH') {
    return handlePatch(req, res)
  } else {
    return res.status(405).json({ error: 'Method not allowed. Use GET, POST, or PATCH.' })
  }
}

export async function handleGet(req, res) {
  if (req.query.view === 'stage_events') return handleStageEvents(req, res)
  try {
    const { id, stage, lead_type, limit = 100, include_archived } = req.query

    // Single lead by ID
    if (id) {
      const { data, error } = await supabase
        .from('crm_leads')
        .select('*')
        .eq('id', id)
        .single()

      if (error) {
        if (error.code === 'PGRST116') {
          return res.status(404).json({ success: false, error: 'Lead not found' })
        }
        throw error
      }

      return res.status(200).json({ success: true, data })
    }

    // List leads with filters. Archived leads are out of the working book by
    // default so this agrees with the app's boards and counts; pass
    // ?include_archived=true to see them.
    //
    // Paged: PostgREST caps one select at 1,000 rows and returns the truncated
    // page with NO error, so ?limit=10000 used to return exactly 1,000 once the
    // book passed that (2026-10-15: live numbers read 1,000 leads / 3 clients,
    // real 1,075 / 10). id breaks created_at ties so pages never skip or repeat.
    // total is the exact row count for these filters, so a caller can check
    // count === total (or raise limit) instead of guessing at truncation.
    const filtered = (query) => {
      if (include_archived !== 'true') {
        query = query.eq('is_archived', false)
      }

      if (stage) {
        query = query.eq('stage', stage)
      }

      if (lead_type) {
        query = query.eq('lead_type', lead_type)
      }

      return query
    }
    const [data, { count: total, error: countError }] = await Promise.all([
      fetchAllRows(() => filtered(supabase
        .from('crm_leads')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })), { maxRows: parseInt(limit) || 100 }),
      filtered(supabase.from('crm_leads').select('id', { count: 'exact', head: true }))
    ])
    if (countError) throw countError

    return res.status(200).json({
      success: true,
      count: data.length,
      total,
      data
    })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}

// GET /api/leads?view=stage_events[&to_stage=][&from_stage=][&since=YYYY-MM-DD][&limit=]
//
// The stage history, read-only. crm_leads.stage is overwritten in place, so this
// log is the only answer to "who BECAME a client this month". The tracker's goals
// dashboard counted client rows by updated_at instead, which counts any edit to an
// old client as a new one. Rides this function rather than a new file: the
// dashboard reads it with the same key as /leads.
//
// Each row carries the lead's CURRENT stage and archive flag, so a caller can drop
// moves that were later undone — six leads went to client and back within days on
// 2026-08-29..09-03. Newest first.
async function handleStageEvents(req, res) {
  try {
    const { to_stage, from_stage, since, limit = 100 } = req.query
    if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) {
      return res.status(400).json({ success: false, error: 'since must be YYYY-MM-DD' })
    }

    // Paged: PostgREST caps one select at 1,000 rows with no error (see _db.js).
    const data = await fetchAllRows(() => {
      let query = supabase
        .from('crm_lead_stage_events')
        .select('id, lead_id, from_stage, to_stage, changed_by, changed_at, crm_leads(name, stage, is_archived)')
        .order('changed_at', { ascending: false })
        .order('id', { ascending: false })
      if (to_stage) query = query.eq('to_stage', to_stage)
      if (from_stage) query = query.eq('from_stage', from_stage)
      if (since) query = query.gte('changed_at', since)
      return query
    }, { maxRows: parseInt(limit) || 100 })

    const rows = data.map(({ crm_leads: lead, ...event }) => ({
      ...event,
      lead_name: lead?.name ?? null,
      current_stage: lead?.stage ?? null,
      lead_is_archived: lead?.is_archived ?? null
    }))

    return res.status(200).json({ success: true, count: rows.length, data: rows })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}

export async function handlePost(req, res) {
  try {
    const body = req.body

    // Validate required field
    if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
      return res.status(400).json({ success: false, error: 'name is required' })
    }

    // Validate enums
    if (body.stage && !VALID_STAGES.includes(body.stage)) {
      return res.status(400).json({
        success: false,
        error: `Invalid stage. Must be one of: ${VALID_STAGES.join(', ')}`
      })
    }

    if (body.lead_type) {
      const validLeadTypes = await getValidLeadTypes()
      if (!validLeadTypes.includes(body.lead_type)) {
        return res.status(400).json({
          success: false,
          error: `Invalid lead_type. Must be one of: ${validLeadTypes.join(', ')}`
        })
      }
    }

    if (body.lead_source && !VALID_LEAD_SOURCES.includes(body.lead_source)) {
      return res.status(400).json({
        success: false,
        error: `Invalid lead_source. Must be one of: ${VALID_LEAD_SOURCES.join(', ')}`
      })
    }

    // Every lead needs an owner, and this endpoint has no logged-in user to
    // infer one from — it authenticates with a shared API key, so the caller
    // has to say who the lead belongs to. Rejecting is the only honest option:
    // defaulting to some house account would put leads in a book nobody reads,
    // and defaulting to NULL is the bug this replaces.
    let ownerId = body.assigned_to ?? body.created_by
    const noOwner = (v) => v === undefined || v === null || v === ''
    if (noOwner(ownerId) && typeof body.owner_email === 'string' && body.owner_email.trim()) {
      const owner = await resolvePersonByEmail(supabase, body.owner_email, 'owner_email')
      if (owner.error) return res.status(400).json({ success: false, error: owner.error })
      ownerId = owner.id
    }
    if (noOwner(ownerId)) {
      return res.status(400).json({
        success: false,
        error: 'assigned_to (or created_by, or owner_email) is required — a lead with no owner is invisible to everyone but an admin. Pass the person id or email of whoever this lead belongs to.'
      })
    }

    const mandateErr = mandateFieldsError(body) || agreementFieldsError(body)
    if (mandateErr) return res.status(400).json({ success: false, error: mandateErr })

    // Whitelist fields
    const insert = {}
    for (const field of ALLOWED_FIELDS) {
      if (body[field] !== undefined) {
        insert[field] = body[field]
      }
    }
    Object.assign(insert, normaliseAgreementFields(normaliseMandateFields(insert)))

    // Whichever one the caller supplied, both end up set — the boards filter on
    // `created_by OR assigned_to` but the owner LABEL reads assigned_to, so a
    // lead with only one of them shows up owned by nobody.
    insert.assigned_to = insert.assigned_to ?? ownerId
    insert.created_by = insert.created_by ?? ownerId
    insert.assigned_date = new Date().toISOString()

    const { data, error } = await supabase
      .from('crm_leads')
      .insert(insert)
      .select()
      .single()

    if (error) throw error

    return res.status(201).json({ success: true, data })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}

export async function handlePatch(req, res) {
  try {
    const body = req.body || {}
    const id = req.query.id || body.id

    if (!id) {
      return res.status(400).json({ success: false, error: 'id is required (query param or body field)' })
    }

    if (body.stage && !VALID_STAGES.includes(body.stage)) {
      return res.status(400).json({
        success: false,
        error: `Invalid stage. Must be one of: ${VALID_STAGES.join(', ')}`
      })
    }

    // Whitelist updatable fields
    const updates = {}
    for (const field of PATCH_FIELDS) {
      if (body[field] !== undefined) {
        updates[field] = body[field]
      }
    }

    const mandateErr = mandateFieldsError(updates) || agreementFieldsError(updates)
    if (mandateErr) return res.status(400).json({ success: false, error: mandateErr })
    Object.assign(updates, normaliseAgreementFields(normaliseMandateFields(updates)))

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        error: `No updatable fields provided. Allowed: ${PATCH_FIELDS.join(', ')}`
      })
    }

    // Capture the prior stage before writing, so a stage change made through
    // the API lands in crm_lead_stage_events like one made in the UI. CLAUDE.md
    // designates this endpoint the preferred access path (the /crm skill and
    // agents use it), so without this the "leads moved forward" metric
    // undercounts every move made through the front door.
    let priorStage = null
    if (updates.stage !== undefined) {
      const { data: prior } = await supabase
        .from('crm_leads').select('stage').eq('id', id).single()
      priorStage = prior?.stage ?? null
    }

    const { data, error } = await supabase
      .from('crm_leads')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ success: false, error: 'Lead not found' })
      }
      throw error
    }

    // changed_by stays null for a plain API-key call: that authenticates a
    // machine, not a person, so attributing the move to someone would be a
    // lie — the team strip renders those as "Unattributed". The one exception
    // is a call from the MCP server, which has asked the human who they are
    // (api/_mcp-session.js) and passes that person in-process as
    // req.mcpPersonId; it is never read from the HTTP request. Best-effort: a
    // missing audit row must not fail the caller's update.
    if (updates.stage !== undefined && priorStage !== data.stage) {
      const { error: evErr } = await supabase.from('crm_lead_stage_events').insert({
        lead_id: Number(id),
        from_stage: priorStage,
        to_stage: data.stage,
        changed_by: req.mcpPersonId ?? null
      })
      if (evErr) console.error('stage event insert failed (lead update succeeded):', evErr)
    }

    return res.status(200).json({ success: true, data })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}
