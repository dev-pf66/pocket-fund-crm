import { describe, it, expect } from 'vitest'
import { SOP_TABS, sopTab, SOP_CATEGORY, SELLER_SOP_CATEGORY } from '../src/lib/sops'

// Dev, 2026-12-12: the SOPs page has a Buyers tab (the original sales ladder)
// and a Sellers tab (mandate delivery). Each tab reads its own category.
describe('SOP tabs', () => {
  it('has Buyers first, then Sellers, each on its own category', () => {
    expect(SOP_TABS.map(t => t.key)).toEqual(['buyers', 'sellers'])
    expect(sopTab('buyers').category).toBe(SOP_CATEGORY)
    expect(sopTab('sellers').category).toBe(SELLER_SOP_CATEGORY)
    expect(SOP_CATEGORY).not.toBe(SELLER_SOP_CATEGORY)
  })
  it('falls back to Buyers for a missing or unknown tab', () => {
    expect(sopTab(null).key).toBe('buyers')
    expect(sopTab('nonsense').key).toBe('buyers')
  })
})
