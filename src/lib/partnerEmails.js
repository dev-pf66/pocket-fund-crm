/**
 * The monthly partner email, tracked in the CRM (Dev, 2026-12-10: "seeing the
 * stats and the replies that we've gotten"; option A, "go ahead"). Tables from
 * migration 071: crm_partner_campaigns + crm_partner_campaign_recipients.
 *
 * Each partner on a send moves up one ladder: sent → replied → referred a deal
 * → meeting. Bounced sits off it. No opens or clicks: the email goes from a
 * person's Gmail, not a sending service, and Apple Mail pre-opens images
 * anyway, so an open count would mislead.
 *
 * Pure, so test/partner-emails.test.js can pin it.
 */

export const RECIPIENT_STATUSES = [
  { key: 'sent', label: 'Sent, no reply yet' },
  { key: 'replied', label: 'Replied' },
  { key: 'referred', label: 'Referred a deal' },
  { key: 'meeting', label: 'Meeting' },
  { key: 'bounced', label: 'Bounced' },
]

const RANK = { sent: 0, replied: 1, referred: 2, meeting: 3 }

/** Replied counts every rung above "sent" (a referral is also a reply). */
export function isReplied(status) {
  return (RANK[status] ?? 0) >= 1
}

export function campaignStats(recipients = []) {
  const s = { sent: 0, delivered: 0, replied: 0, referred: 0, meetings: 0, bounced: 0, replyRate: null }
  for (const r of recipients) {
    s.sent++
    if (r.status === 'bounced') { s.bounced++; continue }
    s.delivered++
    if (isReplied(r.status)) s.replied++
    if ((RANK[r.status] ?? 0) >= 2) s.referred++
    if (r.status === 'meeting') s.meetings++
  }
  s.replyRate = s.delivered ? Math.round((s.replied / s.delivered) * 100) : null
  return s
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "December 2026 partner email" from a YYYY-MM-DD date. */
export function defaultCampaignName(isoDate) {
  const [y, m] = String(isoDate).split('-').map(Number)
  return `${MONTHS[(m || 1) - 1]} ${y} partner email`
}

/** Partners worth sending to by default: the ones we are working with. */
export const DEFAULT_RECIPIENT_STAGES = ['active_partner', 'in_conversation']

/** How long after a send its open replies show on the owner's Follow-ups. */
export const REPLY_WINDOW_DAYS = 21
