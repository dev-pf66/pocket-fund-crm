// Guardrails for the admin-only Old Leads page (Dev, 2026-12-09).
//
//  1. Admins only — the menu entry AND the route are both gated. An analyst
//     must not see it in the menu, and the route sits inside App.jsx's
//     isAdmin block.
//  2. It shows exactly what is off the Pipeline board: parked
//     (reach_out_later), passed and archived. Nothing on the board.
//  3. Important (the `Important` tag) sorts first, whatever the view.

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { navRoutes } from '../src/lib/nav.js'
import { oldLeadKind, selectOldLeads, countOldLeads, shelfReason, daysQuiet, IMPORTANT_TAG } from '../src/lib/oldLeads.js'

const appJsx = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')

describe('Old Leads is admin-only', () => {
  it('is in the admin menu and not the analyst menu', () => {
    expect(navRoutes({ isAdmin: true })).toContain('/old-leads')
    expect(navRoutes({ isAdmin: false })).not.toContain('/old-leads')
  })

  it('has its route inside the isAdmin block', () => {
    const block = appJsx.slice(appJsx.indexOf('{isAdmin && <>'), appJsx.indexOf('</>', appJsx.indexOf('{isAdmin && <>')))
    expect(block).toContain('path="old-leads"')
  })
})

const lead = (over) => ({ id: 1, name: 'A', firm_name: null, stage: 'warm_active', is_archived: false, assigned_to: 1, last_activity_date: '2026-07-01T00:00:00Z', ...over })

describe('what counts as an old lead', () => {
  it('is parked, passed or archived — never a lead still on the board', () => {
    expect(oldLeadKind(lead({ stage: 'reach_out_later' }))).toBe('parked')
    expect(oldLeadKind(lead({ stage: 'passed' }))).toBe('passed')
    expect(oldLeadKind(lead({ is_archived: true, stage: 'outreach' }))).toBe('archived')
    for (const stage of ['outreach', 'responded', 'meeting_booked', 'warm_active', 'client']) {
      expect(oldLeadKind(lead({ stage }))).toBeNull()
    }
  })

  it('archived wins over the stage', () => {
    expect(oldLeadKind(lead({ is_archived: true, stage: 'passed' }))).toBe('archived')
  })
})

describe('selecting and sorting', () => {
  const leads = [
    lead({ id: 1, stage: 'reach_out_later', last_activity_date: '2026-11-01T00:00:00Z' }),
    lead({ id: 2, stage: 'passed', assigned_to: 2, last_activity_date: '2026-12-01T00:00:00Z' }),
    lead({ id: 3, is_archived: true, last_activity_date: '2026-01-01T00:00:00Z' }),
    lead({ id: 4, stage: 'warm_active' }),
  ]
  const tags = new Map([[3, [{ id: 9, name: IMPORTANT_TAG }]]])

  it('puts Important first, then the most recently touched', () => {
    expect(selectOldLeads(leads, tags).map(r => r.lead.id)).toEqual([3, 2, 1])
  })

  it('filters by view and owner', () => {
    expect(selectOldLeads(leads, tags, { view: 'important' }).map(r => r.lead.id)).toEqual([3])
    expect(selectOldLeads(leads, tags, { view: 'parked' }).map(r => r.lead.id)).toEqual([1])
    expect(selectOldLeads(leads, tags, { ownerId: '2' }).map(r => r.lead.id)).toEqual([2])
  })

  it('counts every tab, and never counts a board lead', () => {
    expect(countOldLeads(leads, tags)).toEqual({ all: 3, important: 1, parked: 1, passed: 1, archived: 1 })
  })

  it('matches the Important tag case-insensitively', () => {
    const t = new Map([[1, [{ id: 9, name: 'important' }]]])
    expect(selectOldLeads(leads, t, { view: 'important' }).map(r => r.lead.id)).toEqual([1])
  })
})

describe('the reason line', () => {
  it('says when a parked lead comes back', () => {
    expect(shelfReason(lead({ stage: 'reach_out_later', next_follow_up_date: '2027-01-05', follow_up_note: 'New year' })))
      .toBe('Parked until 2027-01-05 · New year')
  })

  it('days quiet counts from the last activity', () => {
    expect(daysQuiet(lead({ last_activity_date: '2026-12-01T00:00:00Z' }), new Date('2026-12-09T00:00:00Z'))).toBe(8)
  })
})
