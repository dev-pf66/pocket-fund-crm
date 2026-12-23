import { describe, it, expect } from 'vitest'
import { SOP_TABS, sopTab, SOP_CATEGORY, SELLER_SOP_CATEGORY, ANALYST_SOP_CATEGORY } from '../src/lib/sops'

// Dev, 2026-12-24: the SOPs page has a Sales tab (the buyer ladder, category
// 'sops') and an Analysts tab (the analyst journey, category 'sops_analysts').
// It replaced Buyers | Sellers (2026-12-12). The old seller rows are kept but
// no tab reads them, and old links still land on the right tab.
describe('SOP tabs', () => {
  it('has Sales first, then Analysts, each on its own category', () => {
    expect(SOP_TABS.map(t => t.key)).toEqual(['sales', 'analysts'])
    expect(SOP_TABS.map(t => t.label)).toEqual(['Sales', 'Analysts'])
    expect(sopTab('sales').category).toBe(SOP_CATEGORY)
    expect(sopTab('analysts').category).toBe(ANALYST_SOP_CATEGORY)
    expect(SOP_CATEGORY).not.toBe(ANALYST_SOP_CATEGORY)
  })
  it('no tab reads the retired seller rows', () => {
    expect(SOP_TABS.map(t => t.category)).not.toContain(SELLER_SOP_CATEGORY)
  })
  it('sends old links to the new tabs', () => {
    expect(sopTab('buyers').key).toBe('sales')
    expect(sopTab('sellers').key).toBe('analysts')
  })
  it('falls back to Sales for a missing or unknown tab', () => {
    expect(sopTab(null).key).toBe('sales')
    expect(sopTab('nonsense').key).toBe('sales')
  })
})
