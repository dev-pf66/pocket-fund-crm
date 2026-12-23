/**
 * Sales SOPs (Dev, 2026-12-10). Stored in crm_help_articles under these
 * categories, read on /sops, written in the Help editor (/help/admin).
 * The three starter titles are seeded empty by migration 070.
 *
 * Two tabs since 2026-12-12 (Dev: "make a new tab for sellers ... and let's
 * also add SOPs in there"): Buyers = how we win clients (the original
 * ladder, category 'sops'), Sellers = how we deliver for them: finding the
 * businesses a client can buy (category 'sops_sellers').
 *
 * Since 2026-12-24 (Dev: "Go ahead with turning sellers tab into analysts and
 * rename CRM, the app to CRM, and then ... make the sales tab the sales"):
 * Sales = the buyer ladder (category 'sops', unchanged), Analysts = the
 * analyst journey, day one to deal close (category 'sops_analysts'). The old
 * 'sops_sellers' rows are kept, not deleted, and no longer shown on a tab.
 * Old links (?tab=buyers, ?tab=sellers) still land on the right tab.
 */
export const SOP_CATEGORY = 'sops'
export const SELLER_SOP_CATEGORY = 'sops_sellers' // retired from the tabs 2026-12-24, rows kept
export const ANALYST_SOP_CATEGORY = 'sops_analysts'

export const SOP_TABS = [
  { key: 'sales', label: 'Sales', category: SOP_CATEGORY, blurb: 'How we win clients: who we are, outreach, calls and closing.' },
  { key: 'analysts', label: 'Analysts', category: ANALYST_SOP_CATEGORY, blurb: 'How analysts deliver for clients: day one, the target list, outreach to owners, seller calls, and deal to close.' },
]

const TAB_ALIASES = { buyers: 'sales', sellers: 'analysts' }

/** The tab for a ?tab= value, falling back to Buyers for anything unknown. */
export function sopTab(key) {
  const k = TAB_ALIASES[key] || key
  return SOP_TABS.find(t => t.key === k) || SOP_TABS[0]
}

export const STARTER_SOPS = [
  'How to run a meeting',
  'How to handle a new lead',
  'How to take a lead forward',
]
