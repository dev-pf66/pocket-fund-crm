// Guardrails for the Follow-ups screen (Dev, 2026-12-10).
//  1. The menu entry reads "Follow-ups"; the route stays /today so links keep working.
//  2. The row's Action menu offers the contact actions (one click) and every
//     sales action the lead page's QuickLogBar has (form inline).

import { describe, it, expect } from 'vitest'
import { buildNavGroups } from '../src/lib/nav.js'
import { leadActionOptions, CONTACT_ACTIONS, SALES_ACTIONS } from '../src/lib/leadActions.js'

describe('Today is now Follow-ups', () => {
  it('labels the /today entry Follow-ups', () => {
    const item = buildNavGroups({ isAdmin: false }).flatMap(g => g.items).find(i => i.to === '/today')
    expect(item.label).toBe('Follow-ups')
  })
})

describe('the Action menu', () => {
  const opts = leadActionOptions()

  it('has Emailed, Called and Messaged as one-click contact actions with a note', () => {
    const contact = opts.filter(o => o.kind === 'contact')
    expect(contact.map(o => o.key)).toEqual(['emailed', 'called', 'messaged'])
    for (const o of contact) expect(o.note).toBeTruthy()
  })

  it('offers every sales action the lead page has, Proposal sent included', () => {
    const sales = opts.filter(o => o.kind === 'sales').map(o => o.key)
    expect(sales).toEqual(SALES_ACTIONS.map(a => a.key))
    expect(sales).toContain('proposal')
  })

  it('keys are unique', () => {
    const keys = opts.map(o => o.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.length).toBe(CONTACT_ACTIONS.length + SALES_ACTIONS.length)
  })
})
