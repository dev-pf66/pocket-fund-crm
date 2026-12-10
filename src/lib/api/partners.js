/**
 * CRM API — potential partners (crm_partners).
 */

import { supabase } from '../supabase.js'
import { istToday } from '../dateUtils.js'
import { LIVE_PARTNER_STAGES, CHECKIN_INTERVAL_DAYS, isCheckinDue, sortCheckinsDue, addDays } from '../partnerCheckins.js'

// ============================================================================
// POTENTIAL PARTNERS
// ============================================================================

// Partners is a shared team pipeline (like crm_investors) — everyone sees the
// whole book, so we don't scope by created_by. The `personId` arg is kept for
// backwards-compatible call sites but is ignored.
export async function getPartners() {
  const { data, error } = await supabase
    .from('crm_partners')
    .select('*')
    .order('updated_at', { ascending: false })
  if (error) throw error
  return data || []
}

export async function createPartner(partnerData, currentPersonId) {
  const { data, error } = await supabase
    .from('crm_partners')
    // The owner defaults to whoever adds the partner (Dev 2026-12-10).
    .insert([{ assigned_to: currentPersonId ?? null, ...partnerData, created_by: currentPersonId }])
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updatePartner(id, updates) {
  const cleanUpdates = {}
  Object.keys(updates).forEach(key => {
    if (['id', 'created_at', 'updated_at', 'created_by'].includes(key)) return
    if (updates[key] !== undefined) cleanUpdates[key] = updates[key]
  })
  const { data, error } = await supabase
    .from('crm_partners')
    .update(cleanUpdates)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function movePartner(id, stage) {
  const { data, error } = await supabase
    .from('crm_partners')
    .update({ stage })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deletePartner(id) {
  const { error } = await supabase
    .from('crm_partners')
    .delete()
    .eq('id', id)
  if (error) throw error
}

// ============================================================================
// QUARTERLY CHECK-INS (Dev, 2026-12-10; migration 069)
// ============================================================================

/**
 * Partners whose quarterly check-in is due for this owner — backs the
 * "Partner check-ins" section on Follow-ups. Only active / in-conversation
 * partners; the rule is in src/lib/partnerCheckins.js.
 */
export async function getPartnerCheckinsDue(personId, today = istToday()) {
  if (!personId) return []
  const { data, error } = await supabase
    .from('crm_partners')
    .select('*')
    .eq('assigned_to', personId)
    .in('stage', LIVE_PARTNER_STAGES)
    .order('id')
  if (error) throw error
  return sortCheckinsDue((data || []).filter(p => isCheckinDue(p, today)))
}

/**
 * Log a check-in: one history row with what they said, the partner's last
 * contact set to today and the next check-in a quarter out.
 */
export async function logPartnerCheckin(partnerId, note, personId, today = istToday()) {
  const { error: insErr } = await supabase
    .from('crm_partner_checkins')
    .insert([{ partner_id: partnerId, person_id: personId ?? null, note: note || null }])
  if (insErr) throw insErr
  const { data, error } = await supabase
    .from('crm_partners')
    .update({ last_contact_date: today, next_follow_up_date: addDays(today, CHECKIN_INTERVAL_DAYS) })
    .eq('id', partnerId)
    .select()
    .single()
  if (error) throw error
  return data
}

/** A partner's check-in history, newest first. */
export async function getPartnerCheckins(partnerId) {
  const { data, error } = await supabase
    .from('crm_partner_checkins')
    .select('*')
    .eq('partner_id', partnerId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data || []
}
