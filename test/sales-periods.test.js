import { describe, it, expect } from 'vitest'
import { periodBounds, targetsFor, touchLabel, updatedAgo } from '../src/lib/salesPeriods.js'

describe('periodBounds', () => {
  it('this month', () => expect(periodBounds('this_month', '2026-12-09')).toEqual({ start: '2026-12-01', end: '2026-12-31' }))
  it('last month crosses the year', () => expect(periodBounds('last_month', '2026-01-15')).toEqual({ start: '2025-12-01', end: '2025-12-31' }))
  it('this week is Monday to Sunday', () => expect(periodBounds('this_week', '2026-12-09')).toEqual({ start: '2026-12-07', end: '2026-12-13' }))
})

describe('targetsFor', () => {
  it('applies only to December 2026', () => {
    expect(targetsFor(periodBounds('this_month', '2026-12-09'))).toMatchObject({ meetings: 25, proposals: 12, clients: 6 })
    expect(targetsFor(periodBounds('last_month', '2026-12-09'))).toBeNull()
    expect(targetsFor(periodBounds('this_week', '2026-12-09'))).toBeNull()
    expect(targetsFor(periodBounds('last_month', '2027-01-09'))).not.toBeNull()
  })
})

describe('labels', () => {
  it('touchLabel', () => {
    expect(touchLabel(Infinity)).toBe('never')
    expect(touchLabel(0)).toBe('today')
    expect(touchLabel(9)).toBe('9d')
  })
  it('updatedAgo', () => {
    const now = new Date('2026-12-09T12:00:00Z')
    expect(updatedAgo(null, now)).toBeNull()
    expect(updatedAgo('2026-12-09T01:00:00Z', now)).toBe('today')
    expect(updatedAgo('2026-12-08T01:00:00Z', now)).toBe('1 day ago')
    expect(updatedAgo('2026-11-29T12:00:00Z', now)).toBe('10 days ago')
  })
})
