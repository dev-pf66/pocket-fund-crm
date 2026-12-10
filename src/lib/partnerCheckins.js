/**
 * Partner check-ins (Dev, 2026-12-10): "check in with each partner once a
 * quarter at least ... ask them how they're doing, whether they've been seeing
 * the mandates, anything interesting." Plus an owner on every partner and "a
 * rough sense of ... how else are we working with them".
 *
 * Columns from migration 069: crm_partners.assigned_to, working_with, and the
 * crm_partner_checkins history table.
 *
 * Pure, so test/partner-checkins.test.js can pin it.
 */

export const CHECKIN_INTERVAL_DAYS = 90

/** Show a check-in on Follow-ups this many days before it falls due. */
export const CHECKIN_WINDOW_DAYS = 7

/** Partners we are actually working with. Potential / reached out / passed get no quarterly check-in. */
export const LIVE_PARTNER_STAGES = ['active_partner', 'in_conversation']

/** The three things to ask, in Dev's words. */
export const CHECKIN_QUESTIONS = [
  { key: 'doing', label: 'How are they doing?' },
  { key: 'mandates', label: 'Have they been seeing our mandates?' },
  { key: 'interesting', label: 'Anything interesting? (deals, people, news)' },
]

/** "How else are we working with them": a starter list, plus anything typed in. */
export const WORKING_WITH_OPTIONS = [
  'Sends us deals / referrals',
  'We send them deals',
  'Co-marketing / content',
  'Webinars / events',
  'Newsletter / audience swap',
  'Co-investing',
  'Service provider to us',
]

function dayOnly(s) {
  return s ? String(s).slice(0, 10) : null
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * When the next check-in falls due: the follow-up date someone set, otherwise
 * a quarter after the last contact (or after the partner was added).
 */
export function nextCheckinDate(partner) {
  if (partner?.next_follow_up_date) return dayOnly(partner.next_follow_up_date)
  const base = dayOnly(partner?.last_contact_date) || dayOnly(partner?.created_at)
  return base ? addDays(base, CHECKIN_INTERVAL_DAYS) : null
}

/** Due (or due within the window) and a partner we are working with. */
export function isCheckinDue(partner, today, windowDays = CHECKIN_WINDOW_DAYS) {
  if (!partner || !LIVE_PARTNER_STAGES.includes(partner.stage)) return false
  const next = nextCheckinDate(partner)
  if (!next) return true
  return next <= addDays(today, windowDays)
}

/** Overdue first, then soonest. */
export function sortCheckinsDue(partners) {
  return [...partners].sort((a, b) => String(nextCheckinDate(a)).localeCompare(String(nextCheckinDate(b))) || a.id - b.id)
}

/** The check-in note: one line per answered question, plus anything else. */
export function checkinNote(answers = {}) {
  const lines = []
  for (const q of CHECKIN_QUESTIONS) {
    const v = String(answers[q.key] || '').trim()
    if (v) lines.push(`${q.label} ${v}`)
  }
  const extra = String(answers.other || '').trim()
  if (extra) lines.push(extra)
  return lines.join('\n') || 'Checked in.'
}
