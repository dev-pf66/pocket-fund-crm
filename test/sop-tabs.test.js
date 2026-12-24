import { describe, it, expect } from 'vitest'
import { SOP_TABS, sopTab, visibleTabs, SOP_CATEGORY, SELLER_SOP_CATEGORY, ANALYST_SOP_CATEGORY, CASE_STUDY_CATEGORY, MANAGER_SOP_CATEGORY } from '../src/lib/sops'

// Dev, 2026-12-24: the SOPs page has a Sales tab (the buyer ladder, category
// 'sops') and an Analysts tab (the analyst journey, category 'sops_analysts').
// It replaced Buyers | Sellers (2026-12-12). The old seller rows are kept but
// no tab reads them, and old links still land on the right tab.
// Same day: a Case studies tab for managers and admins only. The database is
// the lock (migration 077); these tests pin that the tab stays out of view
// until the database says the reader may see it.
// Later the same day: a Managers tab (analyst Levels 11 to 14), managers only, admins included
// only if granted (migration 078, the 'named' audience).
describe('SOP tabs', () => {
  it('has Sales, Analysts, Case studies, then Managers, each on its own category', () => {
    expect(SOP_TABS.map(t => t.key)).toEqual(['sales', 'analysts', 'case-studies', 'managers'])
    expect(SOP_TABS.map(t => t.label)).toEqual(['Sales', 'Analysts', 'Case studies', 'Managers'])
    expect(sopTab('managers').category).toBe(MANAGER_SOP_CATEGORY)
    expect(sopTab('sales').category).toBe(SOP_CATEGORY)
    expect(sopTab('analysts').category).toBe(ANALYST_SOP_CATEGORY)
    expect(sopTab('case-studies').category).toBe(CASE_STUDY_CATEGORY)
    expect(new Set(SOP_TABS.map(t => t.category)).size).toBe(SOP_TABS.length)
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

describe('restricted tabs', () => {
  it('keeps Case studies and Managers out while the access check is loading or failed', () => {
    expect(visibleTabs(null).map(t => t.key)).toEqual(['sales', 'analysts'])
  })
  it('hides exactly what the database says is hidden', () => {
    expect(visibleTabs([CASE_STUDY_CATEGORY, MANAGER_SOP_CATEGORY]).map(t => t.key)).toEqual(['sales', 'analysts'])
    expect(visibleTabs([MANAGER_SOP_CATEGORY]).map(t => t.key)).toEqual(['sales', 'analysts', 'case-studies'])
    expect(visibleTabs([]).map(t => t.key)).toEqual(['sales', 'analysts', 'case-studies', 'managers'])
  })
  it('a hidden tab in the link falls back to Sales, never to the hidden tab', () => {
    const tabs = visibleTabs([CASE_STUDY_CATEGORY, MANAGER_SOP_CATEGORY])
    expect(sopTab('case-studies', tabs).key).toBe('sales')
    expect(sopTab('managers', tabs).key).toBe('sales')
  })
})
