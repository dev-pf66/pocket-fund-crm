/**
 * CRM API — the monthly partner email, tracked (migration 071, Dev 2026-12-10).
 * Rules in src/lib/partnerEmails.js.
 */

import { supabase } from '../supabase.js'
import { istToday, istAddDays } from '../dateUtils.js'
import { campaignStats, isReplied, RECIPIENT_STATUSES, REPLY_WINDOW_DAYS } from '../partnerEmails.js'

const STATUS_KEYS = RECIPIENT_STATUSES.map(s => s.key)

/** Every send, newest first, each with its stats. */
export async function getPartnerCampaigns() {
  const { data, error } = await supabase
    .from('crm_partner_campaigns')
    .select('*, recipients:crm_partner_campaign_recipients(status)')
    .order('sent_at', { ascending: false })
    .order('id', { ascending: false })
  if (error) throw error
  return (data || []).map(c => ({ ...c, stats: campaignStats(c.recipients || []) }))
}

/** One send with every recipient and their partner. */
export async function getPartnerCampaign(id) {
  const { data, error } = await supabase
    .from('crm_partner_campaigns')
    .select('*, recipients:crm_partner_campaign_recipients(*, partner:crm_partners(id, name, company_name, email, linkedin_url, assigned_to, stage))')
    .eq('id', id)
    .single()
  if (error) throw error
  const recipients = (data.recipients || []).sort((a, b) => String(a.partner?.name).localeCompare(String(b.partner?.name)))
  return { ...data, recipients, stats: campaignStats(recipients) }
}

/** Record a send: the campaign plus one "sent" row per partner. */
export async function createPartnerCampaign({ name, subject = null, sent_at = istToday(), sent_by = null, notes = null, partnerIds = [] }, currentPersonId = null) {
  if (!String(name || '').trim()) throw new Error('Give the send a name')
  if (!partnerIds.length) throw new Error('Pick at least one partner it went to')
  const { data: campaign, error } = await supabase
    .from('crm_partner_campaigns')
    .insert([{ name: name.trim(), subject, sent_at, sent_by: sent_by ?? currentPersonId, notes, created_by: currentPersonId }])
    .select()
    .single()
  if (error) throw error
  const rows = [...new Set(partnerIds.map(Number))].map(partner_id => ({ campaign_id: campaign.id, partner_id, status: 'sent', updated_by: currentPersonId }))
  const { error: rErr } = await supabase.from('crm_partner_campaign_recipients').upsert(rows, { onConflict: 'campaign_id,partner_id', ignoreDuplicates: true })
  if (rErr) throw rErr
  return campaign
}

/** Add more partners to a send already recorded (idempotent). */
export async function addPartnersToCampaign(campaignId, partnerIds, currentPersonId = null) {
  const rows = [...new Set(partnerIds.map(Number))].map(partner_id => ({ campaign_id: campaignId, partner_id, status: 'sent', updated_by: currentPersonId }))
  const { error } = await supabase.from('crm_partner_campaign_recipients').upsert(rows, { onConflict: 'campaign_id,partner_id', ignoreDuplicates: true })
  if (error) throw error
}

/**
 * Mark what a partner did with the email. A reply (or better) is contact, so
 * it also sets the partner's last contact to today.
 */
export async function setPartnerEmailStatus(recipientId, status, { note } = {}, currentPersonId = null) {
  if (!STATUS_KEYS.includes(status)) throw new Error(`Unknown status "${status}" — expected one of ${STATUS_KEYS.join(', ')}`)
  const today = istToday()
  const updates = { status, updated_by: currentPersonId, updated_at: new Date().toISOString() }
  if (note !== undefined) updates.note = note || null
  if (isReplied(status)) updates.replied_at = today
  else updates.replied_at = null
  const { data, error } = await supabase
    .from('crm_partner_campaign_recipients')
    .update(updates)
    .eq('id', recipientId)
    .select('*, partner:crm_partners(id, name)')
    .single()
  if (error) throw error
  if (isReplied(status) && data?.partner_id) {
    const { error: pErr } = await supabase.from('crm_partners').update({ last_contact_date: today }).eq('id', data.partner_id)
    if (pErr) console.error('Partner last contact not updated (status saved):', pErr)
  }
  return data
}

/**
 * My partners who got a send in the last REPLY_WINDOW_DAYS and have no reply
 * marked yet — the "did they reply?" list on Follow-ups.
 */
export async function getMyPartnerEmailsAwaitingReply(personId) {
  if (!personId) return []
  const since = istAddDays(istToday(), -REPLY_WINDOW_DAYS)
  const { data, error } = await supabase
    .from('crm_partner_campaign_recipients')
    .select('*, campaign:crm_partner_campaigns!inner(id, name, sent_at), partner:crm_partners!inner(id, name, company_name, assigned_to)')
    .eq('status', 'sent')
    .eq('partner.assigned_to', personId)
    .gte('campaign.sent_at', since)
    .order('id')
  if (error) throw error
  return data || []
}
