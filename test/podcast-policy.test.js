// Guardrails for the podcast board rules (Dev, 2026-12-15). The plan numbers
// at the top of the board and the dates a move fills in both read
// src/lib/podcastPolicy.js; these pin the parts that would silently drift.
import { describe, it, expect } from 'vitest'
import {
  stageStamps, needsRecordingDate, checkInUpdates, isUnpublished,
  podcastPlanNumbers, nextMonthKey, PODCAST_PLAN_TARGETS, podcastSummary,
  weekStart, podcastCadence,
} from '../src/lib/podcastPolicy.js'
import { PODCAST_STAGE_KEYS } from '../src/lib/pipelines.js'

const today = '2026-12-15'

describe('stageStamps', () => {
  it('fills only on a stage change', () => {
    expect(stageStamps({ stage: 'recorded' }, 'recorded', today)).toEqual({})
  })
  it('stamps the reached-out date only when blank', () => {
    expect(stageStamps({ stage: 'replied' }, 'reached_out', today)).toEqual({ reached_out_date: today })
    expect(stageStamps({ stage: 'replied', reached_out_date: '2026-09-01' }, 'reached_out', today)).toEqual({})
  })
  it('a reply is a contact today', () => {
    expect(stageStamps({ stage: 'reached_out', last_contact_date: '2026-10-01' }, 'replied', today)).toEqual({ last_contact_date: today })
  })
  it('Done gets a recording date if blank and the standing 30-day check-in', () => {
    expect(stageStamps({ stage: 'booked' }, 'recorded', today)).toEqual({ recording_date: today, next_follow_up_date: '2027-01-14' })
    expect(stageStamps({ stage: 'booked', recording_date: '2026-12-10' }, 'recorded', today)).toEqual({ next_follow_up_date: '2027-01-14' })
  })
  it('keeps a future reminder, replaces a past one', () => {
    expect(stageStamps({ stage: 'recorded', next_follow_up_date: '2027-01-02' }, 'stay_in_touch', today)).toEqual({})
    expect(stageStamps({ stage: 'recorded', next_follow_up_date: '2026-11-01' }, 'stay_in_touch', today)).toEqual({ next_follow_up_date: '2027-01-14' })
  })
  it('Passed ends the reminder', () => {
    expect(stageStamps({ stage: 'replied', next_follow_up_date: '2027-01-02' }, 'passed', today)).toEqual({ next_follow_up_date: null })
  })
  it('only knows real stages', () => {
    for (const s of ['recorded', 'stay_in_touch', 'booked', 'replied', 'reached_out', 'passed']) expect(PODCAST_STAGE_KEYS).toContain(s)
  })
})

describe('booked, check-in, unpublished', () => {
  it('asks for a recording date on Booked with none', () => {
    expect(needsRecordingDate({}, 'booked')).toBe(true)
    expect(needsRecordingDate({ recording_date: '2027-01-10' }, 'booked')).toBe(false)
    expect(needsRecordingDate({}, 'replied')).toBe(false)
  })
  it('a check-in sets the next one 30 days out', () => {
    expect(checkInUpdates(today)).toEqual({ last_contact_date: today, next_follow_up_date: '2027-01-14' })
  })
  it('a done guest with no link and no publish date is unpublished', () => {
    expect(isUnpublished({ stage: 'recorded' })).toBe(true)
    expect(isUnpublished({ stage: 'recorded', episode_url: 'https://youtu.be/x' })).toBe(false)
    expect(isUnpublished({ stage: 'stay_in_touch', published_date: '2026-08-16' })).toBe(false)
    expect(isUnpublished({ stage: 'booked' })).toBe(false)
  })
})

describe('plan numbers', () => {
  it('rolls December into January', () => {
    expect(nextMonthKey('2026-12-15')).toBe('2027-01')
    expect(nextMonthKey('2027-03-02')).toBe('2027-04')
  })
  it('counts a January booking only with a January date, at Booked or later', () => {
    const n = podcastPlanNumbers([
      { stage: 'booked', recording_date: '2027-01-10' },
      { stage: 'booked', recording_date: '2027-03-26' },
      { stage: 'booked' },
      { stage: 'replied', recording_date: '2027-01-12' },
      { stage: 'recorded', recording_date: '2026-12-02', published_date: '2026-12-09' },
      { stage: 'recorded', recording_date: '2026-10-30' },
    ], today)
    expect(n.bookedNextMonth).toBe(1)
    expect(n.published).toBe(1)
    expect(n.unpublished).toBe(1)
    expect(n.targets).toEqual(PODCAST_PLAN_TARGETS['2026-12'])
  })
  it('a month with no plan line shows no target, never an invented one', () => {
    expect(podcastPlanNumbers([], '2027-05-01').targets).toEqual({})
  })
})

describe('the weekly summary', () => {
  const rows = [
    { id: 1, stage: 'reached_out', next_follow_up_date: '2026-12-10' },
    { id: 2, stage: 'reached_out' },
    { id: 3, stage: 'booked' },
    { id: 4, stage: 'booked', recording_date: '2026-12-01' },
    { id: 5, stage: 'booked', recording_date: '2026-12-20' },
    { id: 6, stage: 'recorded', recording_date: '2026-10-30' },
    { id: 7, stage: 'passed', next_follow_up_date: '2026-12-01' },
  ]
  const s = podcastSummary(rows, today)
  it('lists what needs a person, and never a passed guest', () => {
    expect(s.due.map(g => g.id)).toEqual([1])
    expect(s.noFollowUp.map(g => g.id)).toEqual([2, 3, 4, 5])
    expect(s.bookingProblems.map(g => g.id)).toEqual([3, 4])
    expect(s.upcoming.map(g => g.id)).toEqual([5])
    expect(s.unpublished.map(g => g.id)).toEqual([6])
  })
  it('counts every stage and carries the plan numbers', () => {
    expect(s.total).toBe(7)
    expect(s.byStage.booked).toBe(3)
    expect(s.plan.month).toBe('2026-12')
  })
})

describe('one a week (Dev, 2026-12-15)', () => {
  it('weeks start on Monday', () => {
    expect(weekStart('2026-12-15')).toBe('2026-12-14') // Tuesday
    expect(weekStart('2026-12-14')).toBe('2026-12-14') // Monday
    expect(weekStart('2026-12-20')).toBe('2026-12-14') // Sunday
  })
  const rows = [
    { id: 1, name: 'A', stage: 'booked', recording_date: '2026-12-17' },
    { id: 2, name: 'B', stage: 'booked', recording_date: '2027-01-06' },
    { id: 3, name: 'C', stage: 'replied' },
    { id: 4, name: 'D', stage: 'recorded', recording_date: '2026-12-09', published_date: '2026-12-12' },
    { id: 5, name: 'E', stage: 'booked', recording_date: '2027-03-26' },
    { id: 6, name: 'F', stage: 'reached_out', recording_date: '2026-12-23' },
  ]
  const c = podcastCadence(rows, '2026-12-15')
  it('finds the gaps in the next four weeks, counting Booked or later only', () => {
    expect(c.ahead.map(w => w.start)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04'])
    expect(c.gaps).toEqual(['2026-12-21', '2026-12-28'])
    expect(c.weeksCovered).toBe(2)
    expect(c.onTrack).toBe(false)
  })
  it('reads the last four weeks and lists the next guests and the bench', () => {
    expect(c.recordedBack).toBe(1)
    expect(c.publishedBack).toBe(1)
    expect(c.next.map(g => g.id)).toEqual([1, 2, 5])
    expect(c.bench.map(g => g.id)).toEqual([3])
  })
  it('rides on the weekly summary', () => {
    expect(podcastSummary(rows, '2026-12-15').cadence.gaps).toEqual(c.gaps)
  })
})
