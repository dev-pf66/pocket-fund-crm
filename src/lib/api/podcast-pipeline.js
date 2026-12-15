/**
 * CRM API — Podcast pipeline (crm_podcast_pipeline): Inside Micro PE guests,
 * from first outreach to recorded, then the ones worth staying in touch with.
 *
 * Standalone from crm_leads on purpose (same reasoning as the Italy board): a
 * guest is not a sales lead, so the board stays out of the funnel. A guest who
 * is also a lead carries lead_id. Team-shared (open RLS).
 *
 * No delete, by design (Dev's never-delete rule, and the table has no DELETE
 * policy): a guest who says no moves to `passed`.
 */

import { supabase } from '../supabase.js'
import { fetchAllRows } from './core.js'
import { stageStamps } from '../podcastPolicy.js'
import { istToday } from '../dateUtils.js'

const READ_ONLY = ['id', 'created_at', 'updated_at', 'created_by']

export async function getPodcastPipeline() {
  // Paged: the board's plan numbers count these rows (fetchAllRows, see core.js).
  return fetchAllRows(() => supabase
    .from('crm_podcast_pipeline')
    .select('*')
    .order('updated_at', { ascending: false })
    .order('id'))
}

export async function createPodcastGuest(guestData, currentPersonId) {
  const row = { ...guestData, created_by: currentPersonId }
  if (row.assigned_to == null && currentPersonId != null) row.assigned_to = currentPersonId
  const { data, error } = await supabase
    .from('crm_podcast_pipeline')
    .insert([row])
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updatePodcastGuest(id, updates) {
  const clean = {}
  Object.keys(updates).forEach(key => {
    if (READ_ONLY.includes(key)) return
    if (updates[key] !== undefined) clean[key] = updates[key]
  })
  const { data, error } = await supabase
    .from('crm_podcast_pipeline')
    .update(clean)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}

// Pass the guest as it is now and the move fills in what the stage needs
// (podcastPolicy.stageStamps): reached-out date, last contact on a reply, the
// recording date on Done, the standing 30-day check-in, no reminder on Passed.
export async function movePodcastGuest(id, stage, current = null) {
  const updates = { stage, ...(current ? stageStamps(current, stage, istToday()) : {}) }
  const { data, error } = await supabase
    .from('crm_podcast_pipeline')
    .update(updates)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}
