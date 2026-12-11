// Guardrails for the Existing clients page (migration 072, Dev 2026-12-11).
// The promise: 3 solid deals a month, from 10-20 owner conversations and 500+ outreach.
// The touch rule: a client-facing step every 7 days, 14 at most (operating SOP 3).
import { describe, it, expect } from 'vitest'
import {
  CLIENT_PROMISE, clientNumbers, clientHealth, touchStatus, paceFraction, promiseFor, isClientTouch,
} from '../src/lib/clientHealth.js'

const start = '2026-12-01', end = '2026-12-31'
const now = new Date('2026-12-31T12:00:00Z')

describe('the promise', () => {
  it('is the buyer funnel Dev ruled on 2026-12-11', () => {
    expect(CLIENT_PROMISE).toEqual({ outreach: 500, conversationsMin: 10, conversationsMax: 20, deals: 3 })
  })
  it('does not apply to a sell-side mandate', () => {
    expect(promiseFor(['Mandate: Sell-side'])).toBeNull()
    expect(promiseFor(['Mandate: Buy-side'])).toBe(CLIENT_PROMISE)
    expect(promiseFor([])).toBe(CLIENT_PROMISE)
  })
})

describe('touches', () => {
  it('a note is internal and never counts as a client touch', () => {
    expect(isClientTouch({ activity_type: 'note' })).toBe(false)
    expect(isClientTouch({ activity_type: 'outreach_batch' })).toBe(false)
    expect(isClientTouch({ activity_type: 'call' })).toBe(true)
    expect(isClientTouch({ activity_type: 'client_update' })).toBe(true)
  })
  it('7 days is green, 8-14 amber, past 14 or never red', () => {
    expect(touchStatus(0)).toBe('green')
    expect(touchStatus(7)).toBe('green')
    expect(touchStatus(8)).toBe('amber')
    expect(touchStatus(14)).toBe('amber')
    expect(touchStatus(15)).toBe('red')
    expect(touchStatus(null)).toBe('red')
  })
  it('the last touch ignores notes logged after it', () => {
    const n = clientNumbers({
      activities: [
        { activity_type: 'note', activity_date: '2026-12-30T10:00:00Z' },
        { activity_type: 'call', activity_date: '2026-12-20T10:00:00Z' },
      ], start, end, now,
    })
    expect(n.daysSinceTouch).toBe(11)
  })
})

describe('the numbers', () => {
  const n = clientNumbers({
    activities: [
      { activity_type: 'outreach_batch', outreach_count: 300, activity_date: '2026-12-05T06:30:00Z' },
      { activity_type: 'outreach_batch', outreach_count: 250, activity_date: '2026-12-12T06:30:00Z' },
      { activity_type: 'outreach_batch', outreach_count: 999, activity_date: '2026-11-28T06:30:00Z' },
      { activity_type: 'call', activity_date: '2026-12-29T06:30:00Z' },
    ],
    sellers: [
      { stage: 'intro_call', meeting_date: '2026-12-03', sent_to_client_at: '2026-12-10' },
      { stage: 'evaluating', meeting_date: '2026-12-09', sent_to_client_at: null },
      { stage: 'passed', meeting_date: '2026-11-20', sent_to_client_at: '2026-11-25' },
    ],
    start, end, now,
  })
  it('counts only the period', () => {
    expect(n.outreach).toBe(550)
    expect(n.conversations).toBe(2)
    expect(n.dealsSent).toBe(1)
    expect(n.openTargets).toBe(2)
  })
  it('says what is good and what is not', () => {
    const h = clientHealth(n, { fraction: 1, lead: { service_agreement_url: 'https://x', engagement_model: 'Retainer' } })
    expect(h.good.join(' ')).toMatch(/Outreach 550 of 500/)
    expect(h.bad.join(' ')).toMatch(/2 owner conversations, behind pace for 10/)
    expect(h.bad.join(' ')).toMatch(/1 of 3 deals sent/)
    expect(h.status).toBe('amber')
  })
})

describe('pace', () => {
  it('is not behind on the 1st of the month', () => {
    const f = paceFraction(start, end, new Date('2026-12-01T06:00:00Z'))
    const empty = clientNumbers({ activities: [
      { activity_type: 'outreach_batch', outreach_count: 0, activity_date: '2026-12-01T05:00:00Z' },
      { activity_type: 'call', activity_date: '2026-12-01T05:00:00Z' },
    ], sellers: [], start, end, now: new Date('2026-12-01T06:00:00Z') })
    const h = clientHealth(empty, { fraction: f, lead: { service_agreement_url: 'https://x', engagement_model: 'Retainer' } })
    expect(h.bad).toEqual([])
    expect(h.status).toBe('green')
  })
  it('is behind by mid-month when nothing has moved', () => {
    const mid = new Date('2026-12-20T06:00:00Z')
    const n = clientNumbers({ activities: [
      { activity_type: 'outreach_batch', outreach_count: 40, activity_date: '2026-12-08T05:00:00Z' },
      { activity_type: 'call', activity_date: '2026-12-18T05:00:00Z' },
    ], sellers: [], start, end, now: mid })
    const h = clientHealth(n, { fraction: paceFraction(start, end, mid), lead: { service_agreement_url: 'https://x', engagement_model: 'Retainer' } })
    expect(h.bad.join(' ')).toMatch(/Outreach 40, behind pace for 500/)
  })
  it('a missing outreach count is flagged, never read as zero work done', () => {
    const n = clientNumbers({ activities: [], sellers: [], start, end, now })
    const h = clientHealth(n, { fraction: 1, lead: {} })
    expect(h.bad).toContain('No outreach count logged this period')
    expect(h.bad).toContain('No client touch logged yet')
    expect(h.status).toBe('red')
  })
  it('a sell-side client is judged on touches and paperwork only', () => {
    const n = clientNumbers({ activities: [{ activity_type: 'call', activity_date: '2026-12-30T06:00:00Z' }], sellers: [], start, end, now })
    const h = clientHealth(n, { fraction: 1, lead: { service_agreement_url: 'https://x' }, promise: null })
    expect(h.bad).toEqual([])
    expect(h.status).toBe('green')
  })
})
