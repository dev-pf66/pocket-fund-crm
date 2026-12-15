import { createClient } from '@supabase/supabase-js'
import { fetchAllRows } from './_db.js'
import { PODCAST_STAGE_KEYS, PODCAST_CHANNEL_KEYS } from '../src/lib/pipelines.js'
import { stageStamps, podcastSummary } from '../src/lib/podcastPolicy.js'
import { istToday } from '../src/lib/dateUtils.js'

const supabaseUrl = process.env.VITE_SUPABASE_URL
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const supabase = createClient(supabaseUrl, supabaseKey)

// Podcast guests over HTTP (Dev, 2026-12-15, migration 074). The board is
// /podcast in the app; this lets an agent fill and move it. Dispatched from
// api/leads.js at ?resource=podcast because the Hobby plan caps a deployment
// at 12 functions and api/ is already at 12. CORS/env/auth are handled by the
// caller before this runs.
//
// No DELETE, on purpose: the table has no delete policy either. A guest who
// says no moves to `passed`.

const FIELDS = [
  'name', 'company_name', 'role', 'location', 'stage', 'channel', 'email', 'linkedin_url',
  'lead_id', 'episode_angle', 'episode_url', 'reached_out_date', 'recording_date',
  'published_date', 'last_contact_date', 'next_follow_up_date', 'notes', 'assigned_to',
]

export async function handlePodcast(req, res) {
  if (req.method === 'GET') return handleGet(req, res)
  if (req.method === 'POST') return handlePost(req, res)
  if (req.method === 'PATCH') return handlePatch(req, res)
  return res.status(405).json({ error: 'Method not allowed. Use GET, POST or PATCH.' })
}

function validate(body) {
  if (body.stage !== undefined && !PODCAST_STAGE_KEYS.includes(body.stage)) {
    return `Invalid stage. Must be one of: ${PODCAST_STAGE_KEYS.join(', ')}`
  }
  if (body.channel !== undefined && body.channel !== null && !PODCAST_CHANNEL_KEYS.includes(body.channel)) {
    return `Invalid channel. Must be one of: ${PODCAST_CHANNEL_KEYS.join(', ')} (or null)`
  }
  return null
}

function pick(body) {
  const out = {}
  for (const f of FIELDS) if (body[f] !== undefined) out[f] = body[f]
  return out
}

// GET ?resource=podcast                    -> every guest (paged)
// GET ?resource=podcast&id=12              -> one guest
// GET ?resource=podcast&stage=reached_out  -> filter by stage
// GET ?resource=podcast&search=acme        -> name / company / role / notes contains
// GET ?resource=podcast&view=summary        -> the weekly read (podcastPolicy.podcastSummary)
async function handleGet(req, res) {
  try {
    const { id, stage, search } = req.query

    if (id) {
      const { data, error } = await supabase.from('crm_podcast_pipeline').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      if (!data) return res.status(404).json({ success: false, error: 'Guest not found' })
      return res.status(200).json({ success: true, data })
    }

    // GET ?resource=podcast&view=summary -> the /podcast manager's weekly read:
    // plan numbers, who is due, unpublished recordings, booking problems.
    if (req.query.view === 'summary') {
      const all = await fetchAllRows(() => supabase.from('crm_podcast_pipeline').select('*').order('id'))
      return res.status(200).json({ success: true, data: podcastSummary(all, istToday()) })
    }

    if (stage && !PODCAST_STAGE_KEYS.includes(stage)) {
      return res.status(400).json({ success: false, error: `Invalid stage. Must be one of: ${PODCAST_STAGE_KEYS.join(', ')}` })
    }

    const rows = await fetchAllRows(() => {
      let q = supabase.from('crm_podcast_pipeline').select('*')
      if (stage) q = q.eq('stage', stage)
      return q.order('updated_at', { ascending: false }).order('id')
    })

    const needle = String(search || '').trim().toLowerCase()
    const data = needle
      ? rows.filter((g) => ['name', 'company_name', 'role', 'notes', 'episode_angle']
        .some((f) => String(g[f] || '').toLowerCase().includes(needle)))
      : rows

    return res.status(200).json({ success: true, count: data.length, data })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}

// POST ?resource=podcast  { name, stage?, channel?, ..., created_by }
async function handlePost(req, res) {
  try {
    const body = { ...(req.body || {}) }
    if (!String(body.name || '').trim()) {
      return res.status(400).json({ success: false, error: 'name is required' })
    }
    const invalid = validate(body)
    if (invalid) return res.status(400).json({ success: false, error: invalid })

    const insert = pick(body)
    insert.name = String(body.name).trim()
    if (body.created_by !== undefined) insert.created_by = body.created_by
    if (insert.assigned_to === undefined && insert.created_by != null) insert.assigned_to = insert.created_by

    const { data, error } = await supabase.from('crm_podcast_pipeline').insert(insert).select().single()
    if (error) throw error
    return res.status(201).json({ success: true, data })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}

// PATCH ?resource=podcast&id=12  { stage?, notes?, ... }  — created_by is history, not patchable.
async function handlePatch(req, res) {
  try {
    const id = req.query.id || req.body?.id
    if (!id) return res.status(400).json({ success: false, error: 'id is required' })

    const body = { ...(req.body || {}) }
    const invalid = validate(body)
    if (invalid) return res.status(400).json({ success: false, error: invalid })
    if (body.name !== undefined && !String(body.name).trim()) {
      return res.status(400).json({ success: false, error: 'name cannot be empty' })
    }

    const updates = pick(body)
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: `No updatable fields provided. Allowed: ${FIELDS.join(', ')}` })
    }

    // A stage change fills in what the board's move would (podcastPolicy),
    // except any field this request sets itself.
    if (updates.stage) {
      const { data: current, error: readError } = await supabase.from('crm_podcast_pipeline').select('*').eq('id', id).maybeSingle()
      if (readError) throw readError
      if (!current) return res.status(404).json({ success: false, error: 'Guest not found' })
      const stamps = stageStamps(current, updates.stage, istToday())
      for (const [k, v] of Object.entries(stamps)) if (updates[k] === undefined) updates[k] = v
    }

    const { data, error } = await supabase.from('crm_podcast_pipeline').update(updates).eq('id', id).select().maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ success: false, error: 'Guest not found' })
    return res.status(200).json({ success: true, data })
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message })
  }
}
