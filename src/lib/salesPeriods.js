/**
 * Period choices for the Sales page, and the December scorecard targets.
 * Pure so the node test suite can pin it.
 */

import { monthBounds } from './salesFunnel.js'
import { istAddDays, istWeekStart } from './dateUtils.js'

// December 2026 scorecard, wiki 2026-11-sales-review §6
export const DECEMBER_TARGETS = { month: '2026-12', meetings: 25, proposals: 12, clients: 6 }

export const PERIODS = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'this_week', label: 'This week' },
]

/** { start, end } (YYYY-MM-DD) for a period key, relative to `today`. */
export function periodBounds(key, today) {
  if (key === 'last_month') {
    const first = monthBounds(today).start
    return monthBounds(istAddDays(first, -1))
  }
  if (key === 'this_week') {
    const start = istWeekStart(today)
    return { start, end: istAddDays(start, 6) }
  }
  return monthBounds(today)
}

/** Targets apply only when the selected period is exactly December 2026. */
export function targetsFor({ start, end }) {
  const { month } = DECEMBER_TARGETS
  return start === `${month}-01` && end === `${month}-31` ? DECEMBER_TARGETS : null
}

/** Whole-day label for how long ago a proposal was last touched. */
export function touchLabel(days) {
  if (!Number.isFinite(days)) return 'never'
  if (days <= 0) return 'today'
  return `${days}d`
}

/** "last updated N days ago" for a profile timestamp. */
export function updatedAgo(ts, now = new Date()) {
  if (!ts) return null
  const d = Math.floor((now.getTime() - new Date(ts).getTime()) / 86_400_000)
  if (Number.isNaN(d)) return null
  if (d <= 0) return 'today'
  return d === 1 ? '1 day ago' : `${d} days ago`
}
