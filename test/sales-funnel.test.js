import { describe, it, expect } from 'vitest'
import {
  isProposalOverdue, funnelCounts, firstMeetingByLead, buildBriefing, goalProgress, monthBounds,
  DEFAULT_PROPOSAL_TERMS, PROPOSAL_FOLLOW_UP_DAYS, PROPOSAL_FIRST_FOLLOW_UP_DAYS,
} from '../src/lib/salesFunnel.js'
import { isMeetingHeld } from '../src/lib/meetingCounts.js'
import { normaliseGoals } from '../src/lib/api/sales.js'

// Guardrails for the December sales funnel (migration 067, Dev 2026-12-09).

const NOW = new Date('2026-12-09T12:00:00Z')
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString()

describe('the rulings are pinned', () => {
  it('price is not cut: the default quote is $2,500 / 3 months / 3%', () => {
    expect(DEFAULT_PROPOSAL_TERMS).toEqual({ retainer_usd: 2500, min_months: 3, success_fee_pct: 3 })
  })
  it('every proposal is followed up: 7 days without a touch is overdue', () => {
    // Dev, 2026-12-25: first follow-up within 3 days of sending, then about a week after that.
    expect(PROPOSAL_FIRST_FOLLOW_UP_DAYS).toBe(3)
    expect(PROPOSAL_FOLLOW_UP_DAYS).toBe(7)
    // no follow-up yet: red from day 3 after sending
    expect(isProposalOverdue({ status: 'open', touch_count: 0, sent_at: daysAgo(3), last_touch_at: daysAgo(1) }, NOW)).toBe(true)
    expect(isProposalOverdue({ status: 'open', touch_count: 0, sent_at: daysAgo(2), last_touch_at: daysAgo(2) }, NOW)).toBe(false)
    expect(isProposalOverdue({ status: 'open', last_touch_at: daysAgo(3) }, NOW)).toBe(true)
    // after a follow-up: red 7 days after the last one
    expect(isProposalOverdue({ status: 'open', touch_count: 1, sent_at: daysAgo(20), last_touch_at: daysAgo(7) }, NOW)).toBe(true)
    expect(isProposalOverdue({ status: 'open', touch_count: 1, sent_at: daysAgo(20), last_touch_at: daysAgo(6) }, NOW)).toBe(false)
  })
  it('closed proposals are never overdue', () => {
    for (const status of ['won', 'lost', 'parked']) {
      expect(isProposalOverdue({ status, last_touch_at: daysAgo(40) }, NOW)).toBe(false)
    }
  })
})

describe('meetings held', () => {
  it('a no-show or a reschedule is a meeting row that did not happen', () => {
    expect(isMeetingHeld({ activity_type: 'meeting' })).toBe(true)
    expect(isMeetingHeld({ activity_type: 'meeting', meeting_outcome: 'held' })).toBe(true)
    expect(isMeetingHeld({ activity_type: 'meeting', meeting_outcome: 'no_show' })).toBe(false)
    expect(isMeetingHeld({ activity_type: 'meeting', meeting_outcome: 'rescheduled' })).toBe(false)
    expect(isMeetingHeld({ activity_type: 'call' })).toBe(false)
  })
})

describe('funnelCounts', () => {
  const activities = [
    { lead_id: 1, activity_type: 'meeting', activity_date: '2026-12-02', logged_by: 24 },
    { lead_id: 1, activity_type: 'meeting', activity_date: '2026-12-03', logged_by: 24 }, // same lead twice
    { lead_id: 2, activity_type: 'meeting', activity_date: '2026-12-04', logged_by: 24, meeting_outcome: 'no_show' },
    { lead_id: 3, activity_type: 'meeting', activity_date: '2026-12-05', logged_by: 1 },
    { lead_id: 4, activity_type: 'meeting', activity_date: '2026-11-28', logged_by: 24 }, // last month
    { lead_id: 3, activity_type: 'proposal_sent', activity_date: '2026-12-06', logged_by: 1 },
  ]
  const proposals = [{ lead_id: 1, owner_id: 24, sent_at: '2026-12-04' }]
  const stageEvents = [
    { lead_id: 1, to_stage: 'client', changed_at: '2026-12-08T10:00:00Z', changed_by: 24 },
    { lead_id: 9, to_stage: 'warm_lead', changed_at: '2026-12-08T10:00:00Z', changed_by: 24 },
  ]
  const range = { start: '2026-12-01', end: '2026-12-31' }

  it('counts distinct leads, held only, inside the period', () => {
    const f = funnelCounts({ activities, proposals, stageEvents, ...range })
    expect(f.meetingsHeld).toBe(2) // leads 1 and 3; 2 was a no-show, 4 was November
    expect(f.proposalsSent).toBe(2) // lead 1 (table) + lead 3 (legacy activity)
    expect(f.clientsSigned).toBe(1)
    expect(f.meetingToProposalPct).toBe(100)
  })
  it('scopes to one person', () => {
    const f = funnelCounts({ activities, proposals, stageEvents, ...range, personId: 24 })
    expect(f).toMatchObject({ meetingsHeld: 1, proposalsSent: 1, clientsSigned: 1 })
  })
})

describe('buildBriefing', () => {
  const person = { id: 24, name: 'Sid Mehta' }
  const leads = [
    { id: 10, name: 'Jack', firm_name: 'Swangrove', stage: 'meeting_booked', assigned_to: 24, last_activity_date: daysAgo(20), created_at: daysAgo(30) },
    { id: 11, name: 'Veena', stage: 'responded', assigned_to: 24, last_activity_date: daysAgo(5), created_at: daysAgo(30) },
    { id: 12, name: 'New lead', stage: 'outreach', assigned_to: 24, created_by: 24, created_at: daysAgo(2) },
  ]
  const proposals = [
    { id: 1, lead_id: 10, status: 'open', sent_at: '2026-11-19', last_touch_at: daysAgo(20) },
    { id: 2, lead_id: 11, status: 'open', sent_at: '2026-12-08', last_touch_at: daysAgo(1) },
    { id: 3, lead_id: 11, status: 'lost', sent_at: '2026-10-01', last_touch_at: daysAgo(60) },
  ]
  const b = buildBriefing({ person, profile: null, proposals, leads, partners: [], now: NOW, monthStart: '2026-12-01', monthEnd: '2026-12-31' })

  it('asks for a profile when there is none', () => {
    expect(b.profile_check).toMatch(/No profile yet/)
  })
  it('lists open proposals only, longest-quiet first, with the overdue flag', () => {
    expect(b.open_proposals.map(p => p.proposal_id)).toEqual([1, 2])
    expect(b.open_proposals[0]).toMatchObject({ lead: 'Jack / Swangrove', overdue: true })
    expect(b.open_proposals[1].overdue).toBe(false)
  })
  it('finds booked meetings with no outcome, replies waiting and this week\'s new leads', () => {
    expect(b.booked_meetings_no_outcome.map(x => x.lead_id)).toEqual([10])
    expect(b.replies_waiting.map(x => x.lead_id)).toEqual([11])
    expect(b.leads_added_last_7_days.map(x => x.lead_id)).toEqual([12])
  })
  it('suggests the overdue proposal chase first, at most 7 tasks, no internal weights', () => {
    expect(b.suggested_tasks[0]).toMatchObject({ lead_id: 10, proposal_id: 1 })
    expect(b.suggested_tasks[0].text).toMatch(/Chase Jack \/ Swangrove/)
    expect(b.suggested_tasks.length).toBeLessThanOrEqual(7)
    expect(b.suggested_tasks.every(t => !('weight' in t))).toBe(true)
  })
  it('an overdue proposal outranks a much older booked meeting (proposals first)', () => {
    const b2 = buildBriefing({ person, now: NOW,
      leads: [{ id: 20, name: 'Old booking', stage: 'meeting_booked', assigned_to: 24, last_activity_date: daysAgo(54), created_at: daysAgo(60) },
        { id: 10, name: 'Jack', stage: 'meeting_booked', assigned_to: 24, last_activity_date: daysAgo(3), created_at: daysAgo(30) }],
      proposals: [{ id: 1, lead_id: 10, status: 'open', sent_at: '2026-11-19', last_touch_at: daysAgo(8) }] })
    expect(b2.suggested_tasks[0]).toMatchObject({ proposal_id: 1 })
  })
  it('asks a suggested profile to be confirmed, and a stale one to be checked', () => {
    const suggested = buildBriefing({ person, profile: { source: 'suggested', confirmed_at: null, updated_at: daysAgo(1), goals: [] }, now: NOW })
    expect(suggested.profile_check).toMatch(/confirm/)
    const stale = buildBriefing({ person, profile: { source: 'self', confirmed_at: daysAgo(20), updated_at: daysAgo(20), goals: [] }, now: NOW })
    expect(stale.profile_check).toMatch(/20 days/)
    const fresh = buildBriefing({ person, profile: { source: 'self', confirmed_at: daysAgo(1), updated_at: daysAgo(1), goals: [] }, now: NOW })
    expect(fresh.profile_check).toBeNull()
  })
})

describe('goals', () => {
  it('a countable metric shows progress; free text does not', () => {
    const data = { activities: [{ lead_id: 1, activity_type: 'meeting', activity_date: '2026-12-02', logged_by: 24 }] }
    const opts = { start: '2026-12-01', end: '2026-12-31', personId: 24 }
    expect(goalProgress({ goal: '25 meetings', target: 25, metric: 'meetings_held' }, data, opts)).toEqual({ value: 1, target: 25 })
    expect(goalProgress({ goal: 'Be great' }, data, opts)).toBeNull()
  })
  it('normaliseGoals drops empty goals and keeps the known fields', () => {
    expect(normaliseGoals([{ goal: ' 12 proposals ', target: '12', metric: 'proposals_sent', due: '2026-12-31T00:00' }, { goal: '' }]))
      .toEqual([{ goal: '12 proposals', target: 12, metric: 'proposals_sent', due: '2026-12-31' }])
    expect(() => normaliseGoals('x')).toThrow()
  })
  it('monthBounds', () => {
    expect(monthBounds('2026-12-09')).toEqual({ start: '2026-12-01', end: '2026-12-31' })
    expect(monthBounds('2027-02-10')).toEqual({ start: '2027-02-01', end: '2027-02-28' })
  })
})

// Dev, 2026-12-11: "first calls are fine. meeting booked is with a first time
// person - could be partner, buyer, seller. after that its follow up meetings."
describe('meetings held = first time with a person; the rest are follow-ups', () => {
  const range = { start: '2026-12-01', end: '2026-12-31' }

  it('a first call counts as a meeting held', () => {
    const f = funnelCounts({ activities: [{ id: 1, lead_id: 7, activity_type: 'call', activity_date: '2026-12-03', logged_by: 2 }], ...range })
    expect(f).toMatchObject({ meetingsHeld: 1, followUpMeetings: 0 })
  })

  it('someone met before the period is a follow-up now, not a new meeting', () => {
    const f = funnelCounts({
      priorActivities: [{ id: 1, lead_id: 7, activity_type: 'meeting', activity_date: '2026-10-12', logged_by: 1 }],
      activities: [{ id: 2, lead_id: 7, activity_type: 'call', activity_date: '2026-12-01', logged_by: 1 }],
      ...range,
    })
    expect(f).toMatchObject({ meetingsHeld: 0, followUpMeetings: 1 })
  })

  it('the second meeting in the same month is a follow-up', () => {
    const f = funnelCounts({
      activities: [
        { id: 1, lead_id: 7, activity_type: 'meeting', activity_date: '2026-12-02', logged_by: 24 },
        { id: 2, lead_id: 7, activity_type: 'call', activity_date: '2026-12-09', logged_by: 24 },
      ],
      ...range,
    })
    expect(f).toMatchObject({ meetingsHeld: 1, followUpMeetings: 1 })
  })

  it('a no-show is not the first meeting; the one that happened is', () => {
    const f = funnelCounts({
      priorActivities: [{ id: 1, lead_id: 7, activity_type: 'meeting', activity_date: '2026-11-20', meeting_outcome: 'no_show', logged_by: 24 }],
      activities: [{ id: 2, lead_id: 7, activity_type: 'meeting', activity_date: '2026-12-04', logged_by: 24 }],
      ...range,
    })
    expect(f).toMatchObject({ meetingsHeld: 1, followUpMeetings: 0 })
  })

  it('the first meeting is credited to whoever logged it', () => {
    const activities = [
      { id: 1, lead_id: 7, activity_type: 'meeting', activity_date: '2026-12-02', logged_by: 24 },
      { id: 2, lead_id: 7, activity_type: 'meeting', activity_date: '2026-12-05', logged_by: 1 },
    ]
    expect(funnelCounts({ activities, ...range, personId: 24 })).toMatchObject({ meetingsHeld: 1, followUpMeetings: 0 })
    expect(funnelCounts({ activities, ...range, personId: 1 })).toMatchObject({ meetingsHeld: 0, followUpMeetings: 1 })
  })

  it('notes and emails are neither', () => {
    const f = funnelCounts({ activities: [
      { id: 1, lead_id: 7, activity_type: 'note', activity_date: '2026-12-02' },
      { id: 2, lead_id: 8, activity_type: 'email', activity_date: '2026-12-02' },
    ], ...range })
    expect(f).toMatchObject({ meetingsHeld: 0, followUpMeetings: 0 })
  })
})

describe('firstMeetingByLead: the rows the tracker card counts', () => {
  it('one row per lead, its earliest held meeting or call; notes, emails and no-shows never', () => {
    const m = firstMeetingByLead([
      { id: 5, lead_id: 1, activity_type: 'meeting', activity_date: '2026-12-09' },
      { id: 2, lead_id: 1, activity_type: 'call', activity_date: '2026-11-02' },
      { id: 3, lead_id: 2, activity_type: 'meeting', activity_date: '2026-10-01', meeting_outcome: 'no_show' },
      { id: 4, lead_id: 2, activity_type: 'meeting', activity_date: '2026-12-08' },
      { id: 6, lead_id: 3, activity_type: 'note', activity_date: '2026-12-01' },
      { id: 7, lead_id: 4, activity_type: 'email', activity_date: '2026-12-01' },
    ])
    expect([...m.keys()].sort()).toEqual([1, 2])
    expect(m.get(1).id).toBe(2)
    expect(m.get(2).id).toBe(4)
  })
  it('agrees with funnelCounts: the Sales page and the tracker read one definition', () => {
    const activities = [
      { id: 1, lead_id: 1, activity_type: 'meeting', activity_date: '2026-12-02', logged_by: 24 },
      { id: 2, lead_id: 1, activity_type: 'call', activity_date: '2026-12-09', logged_by: 24 },
      { id: 3, lead_id: 2, activity_type: 'call', activity_date: '2026-12-03', logged_by: 2 },
    ]
    const firstsInDec = [...firstMeetingByLead(activities).values()].filter(a => a.activity_date >= '2026-12-01')
    expect(funnelCounts({ activities, start: '2026-12-01', end: '2026-12-31' }).meetingsHeld).toBe(firstsInDec.length)
  })
})
