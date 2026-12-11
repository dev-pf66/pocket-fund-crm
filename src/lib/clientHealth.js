/**
 * Existing clients — the pure rules (no I/O), so they are pinned by test/client-health.test.js.
 *
 * Dev, 2026-12-11: "we can see each client the work thats been happening and what are the touch
 * points and what are we doing good or not good".
 *
 * The promise (Dev, 2026-12-11): "we promise most clients 3 solid deals a month. that needs 10-20
 * conversations and 500+ outreach / month". A client can be promised something else; that is the
 * exception and lives in their agreement, so these are defaults, not per-client terms.
 *
 * Touch rule (Kautilya operating SOP 3, Dev 2026-12-11): every live mandate gets a client-facing
 * step every 7 to 14 days, logged in the CRM. A note is internal and does not count.
 */

export const CLIENT_PROMISE = { outreach: 500, conversationsMin: 10, conversationsMax: 20, deals: 3 }

// Client-facing activity types. `note`, `outreach_batch` and `sample_sent` are not a touch.
export const CLIENT_TOUCH_TYPES = ['call', 'meeting', 'email', 'linkedin_message', 'whatsapp', 'client_update', 'proposal_sent']
export const TOUCH_GOOD_DAYS = 7
export const TOUCH_LIMIT_DAYS = 14

/** The buyer funnel is the promise for buy-side clients only (Dev, 2026-12-11: "this is for buyers"). */
export const promiseFor = (tags = []) => (tags.some(t => /^mandate:\s*sell/i.test(t)) ? null : CLIENT_PROMISE)

export const isClientTouch = (a) => CLIENT_TOUCH_TYPES.includes(a?.activity_type)

const DAY = 86400000
export function daysBetween(fromIso, now = new Date()) {
  if (!fromIso) return null
  return Math.floor((now - new Date(fromIso)) / DAY)
}

const inRange = (d, start, end) => !!d && String(d).slice(0, 10) >= start && String(d).slice(0, 10) <= end

/**
 * This period's numbers for one client.
 * activities: the client lead's crm_lead_activities rows. sellers: crm_sellers rows for this client.
 */
export function clientNumbers({ activities = [], sellers = [], start, end, now = new Date() }) {
  const outreach = activities
    .filter(a => a.activity_type === 'outreach_batch' && inRange(a.activity_date, start, end))
    .reduce((n, a) => n + (Number(a.outreach_count) || 0), 0)
  const outreachLogged = activities.some(a => a.activity_type === 'outreach_batch' && inRange(a.activity_date, start, end))
  // A conversation = a target with a first call or meeting in the period (the seller's meeting_date).
  const conversations = sellers.filter(s => inRange(s.meeting_date, start, end)).length
  const dealsSent = sellers.filter(s => inRange(s.sent_to_client_at, start, end)).length
  const touches = activities.filter(isClientTouch).sort((a, b) => String(b.activity_date).localeCompare(String(a.activity_date)))
  const lastTouch = touches[0] || null
  const daysSinceTouch = lastTouch ? daysBetween(lastTouch.activity_date, now) : null
  const touchesInPeriod = touches.filter(a => inRange(a.activity_date, start, end)).length
  const openTargets = sellers.filter(s => !['acquired', 'passed'].includes(s.stage)).length
  return { outreach, outreachLogged, conversations, dealsSent, lastTouch, daysSinceTouch, touchesInPeriod, openTargets }
}

/** 'today', '1 day ago', 'n days ago', or 'never'. */
export function touchText(days) {
  if (days == null) return 'never'
  if (days === 0) return 'today'
  return `${days} day${days === 1 ? '' : 's'} ago`
}

/** green / amber / red for days since the last client touch (SOP 3). */
export function touchStatus(days) {
  if (days == null) return 'red'
  if (days <= TOUCH_GOOD_DAYS) return 'green'
  if (days <= TOUCH_LIMIT_DAYS) return 'amber'
  return 'red'
}

/**
 * Pro-rate a monthly target to how far through the period we are, so a client is not "behind" on
 * the 2nd of the month. fraction = elapsed days / days in period, clamped to [0, 1].
 */
export function periodFraction(start, end, now = new Date()) {
  const s = new Date(`${start}T00:00:00Z`), e = new Date(`${end}T23:59:59Z`)
  if (now >= e) return 1
  if (now <= s) return 0
  return (now - s) / (e - s)
}

/**
 * The fraction the pace check uses: one week behind the calendar, because outreach is logged
 * weekly and a conversation booked today happens next week. Without the lag every client reads
 * "behind" on the 1st of the month (test/client-health.test.js pins this).
 */
export const PACE_LAG_DAYS = 7
export function paceFraction(start, end, now = new Date()) {
  return periodFraction(start, end, new Date(now.getTime() - PACE_LAG_DAYS * DAY))
}

/**
 * What we are doing well, and what not, for one client. Plain sentences, worst first.
 * Returns { good: string[], bad: string[], status: 'green'|'amber'|'red' }.
 */
export function clientHealth(n, { fraction = 1, lead = {}, promise = CLIENT_PROMISE } = {}) {
  const good = [], bad = []
  const ts = touchStatus(n.daysSinceTouch)
  if (n.daysSinceTouch == null) bad.push('No client touch logged yet')
  else if (ts === 'red') bad.push(`No client touch for ${n.daysSinceTouch} days (the limit is ${TOUCH_LIMIT_DAYS})`)
  else if (ts === 'amber') bad.push(`Last client touch ${n.daysSinceTouch} days ago; plan one this week`)
  else good.push(`Client touched ${n.daysSinceTouch === 0 ? 'today' : `${n.daysSinceTouch} day${n.daysSinceTouch === 1 ? '' : 's'} ago`}`)

  const due = (t) => Math.floor(t * fraction)
  // promise null = no standard promise applies (a sell-side mandate): judge the touch rule and
  // the paperwork only, never a buyer-funnel number the client was not promised.
  if (!promise) {
    if (!lead.service_agreement_url) bad.push('Service agreement not linked')
    const status = ts === 'red' || bad.length >= 3 ? 'red' : bad.length ? 'amber' : 'green'
    return { good, bad, status }
  }
  if (!n.outreachLogged) bad.push('No outreach count logged this period')
  else if (n.outreach >= promise.outreach) good.push(`Outreach ${n.outreach} of ${promise.outreach}`)
  else if (n.outreach < due(promise.outreach)) bad.push(`Outreach ${n.outreach}, behind pace for ${promise.outreach}`)
  else good.push(`Outreach ${n.outreach}, on pace for ${promise.outreach}`)

  if (n.conversations >= promise.conversationsMin) good.push(`${n.conversations} owner conversations (${promise.conversationsMin}–${promise.conversationsMax} promised)`)
  else if (n.conversations < due(promise.conversationsMin)) bad.push(`${n.conversations} owner conversations, behind pace for ${promise.conversationsMin}`)
  else good.push(`${n.conversations} owner conversations, on pace`)

  if (n.dealsSent >= promise.deals) good.push(`${n.dealsSent} deals sent (${promise.deals} promised)`)
  else if (n.dealsSent < due(promise.deals)) bad.push(`${n.dealsSent} of ${promise.deals} deals sent, behind pace`)
  else good.push(`${n.dealsSent} deals sent, on pace for ${promise.deals}`)

  if (!lead.service_agreement_url) bad.push('Service agreement not linked')
  if (!lead.engagement_model || lead.engagement_model === 'Not discussed yet') bad.push('Fee type not recorded')

  const status = ts === 'red' || bad.length >= 3 ? 'red' : bad.length ? 'amber' : 'green'
  return { good, bad, status }
}
