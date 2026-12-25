/**
 * The December sales funnel and the per-person briefing — pure, so the
 * dashboard, the MCP briefing and the tests can never disagree.
 *
 * Dev, 2026-12-09: "For December, we really now focus on how many meetings
 * are we doing, how many of those are converted into proposals, and how can we
 * improve that ... how many clients ... and partners." Same day: "Proposals
 * not be followed up on is terrible. That should not happen." That ruling is
 * PROPOSAL_FIRST_FOLLOW_UP_DAYS and PROPOSAL_FOLLOW_UP_DAYS. Dev, 2026-12-25: "Once a proposal goes out,
 * we should definitely follow up within 3 days, right? And then after a week after that, 5 to 10
 * days, generally a week." So an open proposal with no follow-up yet is red 3 days after it was
 * sent, and after a follow-up it is red 7 days after the last one.
 *
 * Nothing here reads the database. Loaders live in src/lib/api/sales.js.
 */

import { canonicalStage, isMeetingHeld, isConversationHeld } from './meetingCounts.js'

export const PROPOSAL_FIRST_FOLLOW_UP_DAYS = 3
export const PROPOSAL_FOLLOW_UP_DAYS = 7
export const PROFILE_STALE_DAYS = 14
export const REPLY_STALE_DAYS = 2 // working-day-ish: a reply gets a next step within 2 days
export const BOOKED_STALE_DAYS = 7
export const PARTNER_TOUCH_DAYS = 14
export const RECENT_LEAD_DAYS = 7

export const PROPOSAL_STATUSES = ['open', 'won', 'lost', 'parked']
export const PROPOSAL_REASONS = ['price', 'timing', 'fit', 'trust', 'no_reply', 'went_elsewhere', 'other']
export const MEETING_OUTCOMES = ['held', 'no_show', 'rescheduled']
export const LEAD_SOURCES = ['linkedin', 'referral', 'partner', 'webinar', 'cold_call', 'inbound', 'event', 'other']

/** The ruled quote (Dev, 2026-12-09: "I'm not gonna change on price"). */
export const DEFAULT_PROPOSAL_TERMS = { retainer_usd: 2500, min_months: 3, success_fee_pct: 3 }

/** Teams people pick on their profile. Free text is allowed too. */
export const TEAM_OPTIONS = [
  'India sales',
  'India mandates',
  'US / UK / Europe',
  'Partners',
  'Seller calls',
  'Mandate delivery',
  "Founder's office",
  'Marketing',
  'Tech',
]

/**
 * Goal metrics the CRM can count for a person, so a goal on a profile shows
 * progress by itself. A goal with no metric is just text.
 */
export const GOAL_METRICS = {
  meetings_held: 'Meetings held',
  proposals_sent: 'Proposals sent',
  clients_signed: 'Clients signed',
  partners_added: 'Partners added',
  partners_touched: 'Partners touched',
  referred_leads: 'Referred leads',
  calls_logged: 'Calls logged',
}

const DAY = 86_400_000

export function daysSince(ts, now = new Date()) {
  if (!ts) return Infinity
  const t = new Date(ts).getTime()
  if (Number.isNaN(t)) return Infinity
  return Math.floor((now.getTime() - t) / DAY)
}

const inRange = (ts, start, end) => {
  if (!ts) return false
  const d = String(ts).slice(0, 10)
  return (!start || d >= start) && (!end || d <= end)
}

/**
 * Open and late for its next follow-up. No follow-up yet (touch_count 0): 3+ days since it was sent.
 * After a follow-up: 7+ days since the last one. Won/lost/parked are never overdue.
 */
export function isProposalOverdue(p, now = new Date()) {
  if (p?.status !== 'open') return false
  if (!(p.touch_count > 0)) return daysSince(p.sent_at || p.last_touch_at, now) >= PROPOSAL_FIRST_FOLLOW_UP_DAYS
  return daysSince(p.last_touch_at || p.sent_at, now) >= PROPOSAL_FOLLOW_UP_DAYS
}

/** A held meeting (meetingCounts.js owns the definition, no-shows excluded). */
export const isHeldMeeting = isMeetingHeld

const activityDay = (a) => String(a?.activity_date || a?.created_at || '').slice(0, 10)

/**
 * Each lead's FIRST held meeting or call, as a Map lead_id -> that activity row.
 * The one definition of "first meeting" (Dev, 2026-12-11): funnelCounts counts
 * these for the Sales page, and GET /api/leads?resource=sales&view=first_meetings
 * serves them as rows so the tracker's "Leads met this week" card counts the
 * same thing. Earliest day wins; a tie goes to the lower id. Rows repeated
 * (same id) are read once.
 */
export function firstMeetingByLead(activities = []) {
  const firstByLead = new Map()
  const seen = new Set()
  for (const a of activities) {
    if (!isConversationHeld(a) || !activityDay(a)) continue
    if (a.id != null) { if (seen.has(a.id)) continue; seen.add(a.id) }
    const cur = firstByLead.get(a.lead_id)
    if (!cur || activityDay(a) < activityDay(cur) ||
        (activityDay(a) === activityDay(cur) && (a.id ?? Infinity) < (cur.id ?? Infinity))) {
      firstByLead.set(a.lead_id, a)
    }
  }
  return firstByLead
}

/**
 * Meetings held → proposals sent → clients signed, for one person or all.
 * Counts are DISTINCT LEADS, so a meeting logged twice or a proposal re-sent
 * does not inflate the funnel.
 *
 * Meetings held = people met for the FIRST time in the period: a lead counts
 * once, on its first held meeting or call ever, credited to whoever logged
 * that row. Every later held meeting or call is a follow-up
 * (followUpMeetings, a count of rows). Dev, 2026-12-11: "meeting booked is
 * with a first time person - could be partner, buyer, seller. after that its
 * follow up meetings." See isConversationHeld.
 *
 *   activities:      crm_lead_activities rows (activity_type, activity_date, logged_by, lead_id, meeting_outcome)
 *   priorActivities: meeting/call rows dated BEFORE the period, so a lead met
 *                    last month is a follow-up this month, not a new meeting
 *   proposals:       crm_proposals rows (lead_id, owner_id, sent_at)
 *   stageEvents:     crm_lead_stage_events rows (lead_id, to_stage, changed_at, changed_by)
 *   personId:        null = everyone
 */
export function funnelCounts({ activities = [], priorActivities = [], proposals = [], stageEvents = [], start, end, personId = null }) {
  const mine = (id) => personId == null || id === personId
  const day = activityDay
  const firstByLead = firstMeetingByLead([...priorActivities, ...activities])
  const meetings = new Set([...firstByLead.values()]
    .filter(a => mine(a.logged_by) && inRange(day(a), start, end))
    .map(a => a.lead_id))
  const followUpMeetings = activities
    .filter(a => isConversationHeld(a) && mine(a.logged_by) && inRange(day(a), start, end) &&
      firstByLead.get(a.lead_id) !== a)
    .length
  const sent = new Set([
    ...proposals.filter(p => mine(p.owner_id) && inRange(p.sent_at, start, end)).map(p => p.lead_id),
    ...activities.filter(a => a.activity_type === 'proposal_sent' && mine(a.logged_by) && inRange(a.activity_date || a.created_at, start, end)).map(a => a.lead_id),
  ])
  const signed = new Set(stageEvents
    .filter(e => canonicalStage(e.to_stage) === 'client' && mine(e.changed_by) && inRange(e.changed_at, start, end))
    .map(e => e.lead_id))
  const rate = (a, b) => (b ? Math.round((a / b) * 100) : null)
  return {
    meetingsHeld: meetings.size,
    followUpMeetings,
    proposalsSent: sent.size,
    clientsSigned: signed.size,
    meetingToProposalPct: rate(sent.size, meetings.size),
    proposalToClientPct: rate(signed.size, sent.size),
  }
}

/**
 * Progress for one goal on a profile, when its metric is countable.
 * Returns { value, target } or null.
 */
export function goalProgress(goal, data, { start, end, personId }) {
  if (!goal?.metric || !(goal.metric in GOAL_METRICS)) return null
  const { activities = [], partners = [], leads = [] } = data
  const f = funnelCounts({ ...data, start, end, personId })
  const touchedPartners = partners.filter(p => p.created_by === personId && inRange(p.last_contact_date, start, end))
  const value = {
    meetings_held: f.meetingsHeld,
    proposals_sent: f.proposalsSent,
    clients_signed: f.clientsSigned,
    partners_added: partners.filter(p => p.created_by === personId && inRange(p.created_at, start, end)).length,
    partners_touched: touchedPartners.length,
    referred_leads: leads.filter(l => (l.assigned_to ?? l.created_by) === personId &&
      String(l.lead_source || '').toLowerCase() === 'referral' && inRange(l.created_at, start, end)).length,
    calls_logged: activities.filter(a => a.activity_type === 'call' && a.logged_by === personId &&
      inRange(a.activity_date || a.created_at, start, end)).length,
  }[goal.metric]
  return { value, target: Number(goal.target) || null }
}

const leadLabel = (l) => [l?.name, l?.firm_name].filter(Boolean).join(' / ') || `lead ${l?.id}`

/**
 * The briefing a person gets when they start a CRM session in Claude, and
 * the same lists on their dashboard.
 *
 * Sections come back in the order Claude should ask about them. Each item
 * carries the lead id so an answer can be logged against it.
 */
export function buildBriefing({
  person,
  profile = null,
  proposals = [],      // this person's proposals (any status)
  leads = [],          // leads this person owns (assigned_to, else created_by)
  partners = [],       // partners this person added
  data = {},           // { activities, stageEvents, partners, leads, proposals } for goal progress
  now = new Date(),
  monthStart,
  monthEnd,
}) {
  const id = person?.id
  const byLead = new Map(leads.map(l => [l.id, l]))
  const team = (profile?.team || '').toLowerCase()

  const openProposals = proposals
    .filter(p => p.status === 'open')
    .map(p => ({
      proposal_id: p.id,
      lead_id: p.lead_id,
      lead: leadLabel(p.lead || byLead.get(p.lead_id)),
      sent_at: p.sent_at,
      days_since_touch: daysSince(p.last_touch_at || p.sent_at, now),
      overdue: isProposalOverdue(p, now),
      next_follow_up_date: p.next_follow_up_date,
    }))
    .sort((a, b) => b.days_since_touch - a.days_since_touch)

  const quiet = (l) => daysSince(l.last_activity_date || l.updated_at || l.created_at, now)
  const bookedNoOutcome = leads
    .filter(l => l.stage === 'meeting_booked' && quiet(l) >= BOOKED_STALE_DAYS)
    .map(l => ({ lead_id: l.id, lead: leadLabel(l), days_quiet: quiet(l) }))
    .sort((a, b) => b.days_quiet - a.days_quiet)
  const repliesWaiting = leads
    .filter(l => l.stage === 'responded' && quiet(l) >= REPLY_STALE_DAYS)
    .map(l => ({ lead_id: l.id, lead: leadLabel(l), days_quiet: quiet(l) }))
    .sort((a, b) => b.days_quiet - a.days_quiet)
  const recentLeads = leads
    .filter(l => l.created_by === id && daysSince(l.created_at, now) < RECENT_LEAD_DAYS)
    .map(l => ({ lead_id: l.id, lead: leadLabel(l), stage: l.stage, created_at: l.created_at }))
  const partnersQuiet = partners
    .filter(p => ['active_partner', 'in_conversation'].includes(p.stage) &&
      daysSince(p.last_contact_date || p.updated_at || p.created_at, now) >= PARTNER_TOUCH_DAYS)
    .map(p => ({ partner_id: p.id, partner: [p.name, p.company_name].filter(Boolean).join(' / '),
      stage: p.stage, days_quiet: daysSince(p.last_contact_date || p.updated_at || p.created_at, now) }))

  const goals = (profile?.goals || []).map(g => ({
    ...g,
    progress: goalProgress(g, data, { start: monthStart, end: monthEnd, personId: id }),
  }))

  const profileAge = profile ? daysSince(profile.updated_at, now) : Infinity
  const profileCheck = !profile
    ? 'No profile yet. Ask what team they are in, what they are working on and their goals, then call update_my_profile.'
    : profile.source === 'suggested' && !profile.confirmed_at
      ? 'This profile was pre-filled for them. Read it back and ask them to confirm or correct it.'
      : profileAge >= PROFILE_STALE_DAYS
        ? `Profile last updated ${profileAge} days ago. Ask if it is still right.`
        : null

  // Suggested tasks: one action on one named record each, most urgent first,
  // weighted by team so a partners person is not handed seller calls.
  // Bands, not a sum: an overdue proposal ALWAYS outranks any other item (Dev,
  // 2026-12-09: proposals not followed up "should not happen"), however old
  // the other item is. Within a band, longer-quiet first (capped at 90 days).
  const tasks = []
  const push = (weight, text, ref) => tasks.push({ weight, text, ...ref })
  for (const p of openProposals.filter(p => p.overdue)) {
    push(400 + Math.min(p.days_since_touch, 90), `Chase ${p.lead}: proposal open, no touch for ${p.days_since_touch} days`, { lead_id: p.lead_id, proposal_id: p.proposal_id })
  }
  for (const m of bookedNoOutcome) {
    push(300 + Math.min(m.days_quiet, 90), `Log what happened with ${m.lead}: meeting booked, nothing logged for ${m.days_quiet} days`, { lead_id: m.lead_id })
  }
  for (const r of repliesWaiting) {
    push(200 + Math.min(r.days_quiet, 90), `Reply to ${r.lead} or pass: replied, no next step for ${r.days_quiet} days`, { lead_id: r.lead_id })
  }
  const partnerWeight = /partner/.test(team) ? 350 : 100
  for (const p of partnersQuiet) {
    push(partnerWeight + Math.min(p.days_quiet, 30), `Touch ${p.partner} with a specific ask: no contact for ${p.days_quiet} days`, { partner_id: p.partner_id })
  }
  const suggestedTasks = tasks.sort((a, b) => b.weight - a.weight).slice(0, 7).map(t => Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'weight')))

  return {
    person: person ? { id: person.id, name: person.name } : null,
    profile: profile ? { team: profile.team, working_on: profile.working_on, source: profile.source,
      confirmed: !!profile.confirmed_at, updated_at: profile.updated_at } : null,
    profile_check: profileCheck,
    goals,
    month_funnel: funnelCounts({ ...data, start: monthStart, end: monthEnd, personId: id }),
    open_proposals: openProposals,
    booked_meetings_no_outcome: bookedNoOutcome,
    replies_waiting: repliesWaiting,
    leads_added_last_7_days: recentLeads,
    partners_not_touched: partnersQuiet,
    suggested_tasks: suggestedTasks,
  }
}

/** First and last day (YYYY-MM-DD) of the month containing `today`. */
export function monthBounds(today = new Date().toISOString().slice(0, 10)) {
  const [y, m] = today.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const mm = String(m).padStart(2, '0')
  return { start: `${y}-${mm}-01`, end: `${y}-${mm}-${String(last).padStart(2, '0')}` }
}
