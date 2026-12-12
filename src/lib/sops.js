/**
 * Sales SOPs (Dev, 2026-12-10). Stored in crm_help_articles under these
 * categories, read on /sops, written in the Help editor (/help/admin).
 * The three starter titles are seeded empty by migration 070.
 *
 * Two tabs since 2026-12-12 (Dev: "make a new tab for sellers ... and let's
 * also add SOPs in there"): Buyers = how we win clients (the original
 * ladder, category 'sops'), Sellers = how we deliver for them: finding the
 * businesses a client can buy (category 'sops_sellers').
 */
export const SOP_CATEGORY = 'sops'
export const SELLER_SOP_CATEGORY = 'sops_sellers'

export const SOP_TABS = [
  { key: 'buyers', label: 'Buyers', category: SOP_CATEGORY, blurb: 'How we win clients: who we are, outreach, calls and closing.' },
  { key: 'sellers', label: 'Sellers', category: SELLER_SOP_CATEGORY, blurb: 'How we deliver for clients: understanding what they want, and finding the businesses they can buy.' },
]

/** The tab for a ?tab= value, falling back to Buyers for anything unknown. */
export function sopTab(key) {
  return SOP_TABS.find(t => t.key === key) || SOP_TABS[0]
}

export const STARTER_SOPS = [
  'How to run a meeting',
  'How to handle a new lead',
  'How to take a lead forward',
]
