/**
 * Old leads — the admin-only shelf for leads that are off the Pipeline board.
 *
 * Dev, 2026-12-09: "make a new section only for admins to see old / archived
 * leads, with some that are important in there like all of my these leads."
 *
 * Three kinds of lead are off the board, and this page shows all three in one
 * place:
 *   - parked   → stage `reach_out_later` (comes back on Today near its date)
 *   - passed   → stage `passed`, shown as **Dead** (kept in the database, never on the board).
 *                Dev, 2026-12-10: leads quiet 100+ days go here.
 *   - archived → is_archived (out of every board, count and queue)
 *
 * "Important" is a TAG named `Important`, not a new column: tags already are
 * lists here (crm_tags / crm_lead_tags), they show on the lead page, and the
 * HTTP API can set them. A star on the page adds or removes that tag.
 *
 * Pure on purpose, so the node-environment suite can pin it.
 */

export const IMPORTANT_TAG = 'Important'

export const OLD_LEAD_KINDS = [
  { key: 'parked', label: 'Parked' },
  { key: 'passed', label: 'Dead' },
  { key: 'archived', label: 'Archived' },
]

/** Which shelf a lead is on, or null if it is still on the board. Archived wins. */
export function oldLeadKind(lead) {
  if (!lead) return null
  if (lead.is_archived) return 'archived'
  if (lead.stage === 'reach_out_later') return 'parked'
  if (lead.stage === 'passed') return 'passed'
  return null
}

export function isImportant(tags = []) {
  return tags.some(t => String(t?.name || '').trim().toLowerCase() === IMPORTANT_TAG.toLowerCase())
}

/** Whole days since the last logged touch (falls back to creation). Null if neither exists. */
export function daysQuiet(lead, now = new Date()) {
  const ref = lead?.last_activity_date || lead?.created_at
  if (!ref) return null
  const ms = now.getTime() - new Date(ref).getTime()
  return Math.max(0, Math.floor(ms / 86400000))
}

/** One line saying why the lead is off the board. */
export function shelfReason(lead) {
  const kind = oldLeadKind(lead)
  if (kind === 'archived') {
    const when = lead.archived_at ? String(lead.archived_at).slice(0, 10) : null
    return ['Archived', when, lead.archived_reason].filter(Boolean).join(' · ')
  }
  if (kind === 'parked') {
    const until = lead.reach_out_later_date || lead.next_follow_up_date
    return [until ? `Parked until ${String(until).slice(0, 10)}` : 'Parked, no date', lead.follow_up_note].filter(Boolean).join(' · ')
  }
  if (kind === 'passed') {
    return ['Dead', lead.dead_reason, lead.dead_reason_note].filter(Boolean).join(' · ')
  }
  return ''
}

/**
 * Filter and sort for the page. Important leads first, then the most recently
 * touched. `tagsByLead` is the Map from getTagsByLead().
 */
export function selectOldLeads(leads, tagsByLead = new Map(), { view = 'all', ownerId = '', query = '' } = {}) {
  const q = query.trim().toLowerCase()
  const rows = []
  for (const lead of leads || []) {
    const kind = oldLeadKind(lead)
    if (!kind) continue
    const tags = tagsByLead.get(lead.id) || []
    const important = isImportant(tags)
    if (view === 'important' && !important) continue
    if (view !== 'all' && view !== 'important' && view !== kind) continue
    if (ownerId !== '' && ownerId != null && String(lead.assigned_to) !== String(ownerId)) continue
    if (q && !`${lead.name || ''} ${lead.firm_name || ''}`.toLowerCase().includes(q)) continue
    rows.push({ lead, kind, tags, important })
  }
  const touched = r => new Date(r.lead.last_activity_date || r.lead.created_at || 0).getTime()
  rows.sort((a, b) => (b.important - a.important) || (touched(b) - touched(a)) || (a.lead.id - b.lead.id))
  return rows
}

/** Counts for the view tabs, before the view filter (owner and search still apply). */
export function countOldLeads(leads, tagsByLead = new Map(), { ownerId = '', query = '' } = {}) {
  const counts = { all: 0, important: 0, parked: 0, passed: 0, archived: 0 }
  for (const r of selectOldLeads(leads, tagsByLead, { view: 'all', ownerId, query })) {
    counts.all++
    counts[r.kind]++
    if (r.important) counts.important++
  }
  return counts
}
