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
 *
 * Case studies (Dev, 2026-12-24): "case studies from the perspective of the
 * people that work for us ... these will only become available to you once
 * you're an admin or a manager ... which I can manage who has access to what."
 * Who reads a category is enforced in the database (migration 077: the
 * crm_hidden_help_categories() function behind the crm_help_articles read
 * policy). The `restricted` flag here only keeps the tab out of view until
 * the database says the reader may see it. It is not the lock.
 *
 * Managers (Dev, 2026-12-24): the analyst Levels 11 to 14, "keep them managers only", "managers are
 * not admins", "dev, pushkar, aum, siddhant is managers". Migration 078 added the 'named' audience:
 * only the people granted it, admins included only if granted. The case studies are 'named' too.
 */
export const SOP_CATEGORY = 'sops'
export const SELLER_SOP_CATEGORY = 'sops_sellers' // retired from the tabs 2026-12-24, rows kept
export const ANALYST_SOP_CATEGORY = 'sops_analysts'
export const CASE_STUDY_CATEGORY = 'sops_case_studies'
export const MANAGER_SOP_CATEGORY = 'sops_managers'

export const SOP_TABS = [
  { key: 'sales', label: 'Sales', category: SOP_CATEGORY, blurb: 'How we win clients: who we are, outreach, calls and closing.' },
  { key: 'analysts', label: 'Analysts', category: ANALYST_SOP_CATEGORY, blurb: 'How analysts deliver for clients: day one, the target list, outreach to owners, seller calls, deal to close, then working with buy-side clients from the first meeting, with the meeting templates.' },
  { key: 'case-studies', label: 'Case studies', category: CASE_STUDY_CATEGORY, restricted: true, blurb: 'Our own cases: where we got it wrong, how we recovered, and the common client problems, questions and objections. Managers only.' },
  { key: 'managers', label: 'Managers', category: MANAGER_SOP_CATEGORY, restricted: true, blurb: 'Analyst Levels 11 to 14: run a mandate, manage analysts, run the client relationship, build mandates. Managers only.' },
]

/** The editor's name for each tab's category, for the admin hint. */
export const SOP_EDITOR_LABEL = {
  [SOP_CATEGORY]: 'Sales SOPs',
  [ANALYST_SOP_CATEGORY]: 'Analyst SOPs',
  [CASE_STUDY_CATEGORY]: 'Case studies (managers)',
  [MANAGER_SOP_CATEGORY]: 'Manager SOPs (Levels 11 to 14)',
}

/**
 * The tabs this reader may see. `hidden` is what crm_hidden_help_categories()
 * returned, or null while it loads: until then a restricted tab stays out.
 */
export function visibleTabs(hidden) {
  if (!Array.isArray(hidden)) return SOP_TABS.filter(t => !t.restricted)
  return SOP_TABS.filter(t => !hidden.includes(t.category))
}

const TAB_ALIASES = { buyers: 'sales', sellers: 'analysts' }

/** The tab for a ?tab= value among the visible tabs, falling back to the first (Sales) for anything unknown or hidden. */
export function sopTab(key, tabs = SOP_TABS) {
  const k = TAB_ALIASES[key] || key
  return tabs.find(t => t.key === k) || tabs[0]
}

export const STARTER_SOPS = [
  'How to run a meeting',
  'How to handle a new lead',
  'How to take a lead forward',
]
