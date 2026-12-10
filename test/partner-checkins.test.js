// Partner owner + quarterly check-ins + SOPs (Dev, 2026-12-10).
//  1. Only partners we work with (active / in conversation) get a check-in.
//  2. Due = the follow-up date someone set, else a quarter after last contact
//     (or after the partner was added). Shown 7 days early.
//  3. The note carries Dev's three questions.
//  4. The owner is patchable over the API and defaults to whoever adds one.
//  5. SOPs: a menu entry everyone sees, with a real route.

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { nextCheckinDate, isCheckinDue, checkinNote, sortCheckinsDue, CHECKIN_QUESTIONS, CHECKIN_INTERVAL_DAYS } from '../src/lib/partnerCheckins.js'
import { navRoutes } from '../src/lib/nav.js'

const today = '2026-12-10'
const p = (over) => ({ id: 1, stage: 'active_partner', created_at: '2026-01-01T00:00:00Z', last_contact_date: null, next_follow_up_date: null, ...over })

describe('quarterly check-ins', () => {
  it('is every 90 days', () => expect(CHECKIN_INTERVAL_DAYS).toBe(90))

  it('falls due a quarter after the last contact', () => {
    expect(nextCheckinDate(p({ last_contact_date: '2026-10-01' }))).toBe('2026-12-30')
  })

  it('uses a follow-up date someone set over the quarterly default', () => {
    expect(nextCheckinDate(p({ last_contact_date: '2026-10-01', next_follow_up_date: '2026-12-12' }))).toBe('2026-12-12')
  })

  it('falls back to when the partner was added', () => {
    expect(nextCheckinDate(p({ created_at: '2026-09-01T10:00:00Z' }))).toBe('2026-11-30')
  })

  it('shows up 7 days early, and never for potential / reached out / passed partners', () => {
    expect(isCheckinDue(p({ last_contact_date: '2026-09-15' }), today)).toBe(true)   // due 12-14
    expect(isCheckinDue(p({ last_contact_date: '2026-09-25' }), today)).toBe(false)  // due 12-24
    for (const stage of ['potential', 'reached_out', 'passed']) {
      expect(isCheckinDue(p({ stage, last_contact_date: '2026-01-01' }), today)).toBe(false)
    }
    expect(isCheckinDue(p({ stage: 'in_conversation', last_contact_date: '2026-01-01' }), today)).toBe(true)
  })

  it('sorts overdue first', () => {
    const a = p({ id: 1, last_contact_date: '2026-09-01' })
    const b = p({ id: 2, last_contact_date: '2026-06-01' })
    expect(sortCheckinsDue([a, b]).map(x => x.id)).toEqual([2, 1])
  })

  it('asks how they are doing, whether they see our mandates, anything interesting', () => {
    expect(CHECKIN_QUESTIONS.map(q => q.key)).toEqual(['doing', 'mandates', 'interesting'])
    expect(checkinNote({ doing: 'Busy', mandates: 'Yes, two' })).toBe('How are they doing? Busy\nHave they been seeing our mandates? Yes, two')
    expect(checkinNote({})).toBe('Checked in.')
  })
})

describe('partner owner over the API', () => {
  const api = fs.readFileSync(new URL('../api/_partners.js', import.meta.url), 'utf8')
  it('lets assigned_to and working_with be set', () => {
    const block = api.slice(api.indexOf('const FIELDS = ['), api.indexOf(']', api.indexOf('const FIELDS = [')))
    expect(block).toContain("'assigned_to'")
    expect(block).toContain("'working_with'")
  })
  it('defaults the owner to whoever adds the partner', () => {
    expect(api).toMatch(/insert\.assigned_to = insert\.created_by/)
  })
})

describe('SOPs', () => {
  const appJsx = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  it('are in the menu for everyone, with a route', () => {
    expect(navRoutes({ isAdmin: false })).toContain('/sops')
    expect(navRoutes({ isAdmin: true })).toContain('/sops')
    expect(appJsx).toContain('path="sops"')
  })
})
