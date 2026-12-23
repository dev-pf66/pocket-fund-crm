/**
 * Agreement and KPI fields (migration 076, Dev 2026-12-24). Pure validation shared by
 * api/leads.js and the client page, pinned by test/client-agreement.test.js.
 */

export const AGREEMENT_STATUSES = [
  { key: 'not_sent', label: 'Not sent' },
  { key: 'sent', label: 'Sent' },
  { key: 'signed', label: 'Signed' },
  { key: 'ended', label: 'Ended' },
]
export const RETAINER_CURRENCIES = ['USD', 'INR', 'EUR', 'GBP']
export const KPI_SET_BY = ['client', 'us']
export const KPI_PERIODS = ['month', 'quarter', 'engagement']

/** Lead columns this feature adds to POST/PATCH /api/leads. */
export const AGREEMENT_API_FIELDS = [
  'agreement_status', 'agreement_signed_on', 'retainer_amount', 'retainer_currency',
  'success_fee_terms', 'engagement_start_on', 'engagement_end_on',
]

const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

/** A finite number from a number or numeric string, else undefined. */
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return undefined
}

/** An error message for a bad agreement field in `fields`, or null. Only checks keys that are present. */
export function agreementFieldsError(fields) {
  const f = fields || {}
  if (f.agreement_status !== undefined && f.agreement_status !== null && !AGREEMENT_STATUSES.some(s => s.key === f.agreement_status)) {
    return `agreement_status must be one of: ${AGREEMENT_STATUSES.map(s => s.key).join(', ')} (or null)`
  }
  for (const key of ['agreement_signed_on', 'engagement_start_on', 'engagement_end_on']) {
    if (f[key] !== undefined && f[key] !== null && f[key] !== '' && !isIsoDate(f[key])) return `${key} must be a date written YYYY-MM-DD (or null)`
  }
  if (f.retainer_amount !== undefined && !isBlank(f.retainer_amount)) {
    const n = toNumber(f.retainer_amount)
    if (n === undefined || n < 0) return 'retainer_amount must be a number, 0 or more (or null)'
  }
  if (f.retainer_currency !== undefined && f.retainer_currency !== null && f.retainer_currency !== '' && !RETAINER_CURRENCIES.includes(f.retainer_currency)) {
    return `retainer_currency must be one of: ${RETAINER_CURRENCIES.join(', ')} (or null)`
  }
  if (f.success_fee_terms !== undefined && f.success_fee_terms !== null && typeof f.success_fee_terms !== 'string') {
    return 'success_fee_terms must be text (or null)'
  }
  return null
}

/** Copy with blanks as null and the amount as a number. Only touches keys that are present. */
export function normaliseAgreementFields(fields) {
  const out = { ...fields }
  for (const key of ['agreement_status', 'agreement_signed_on', 'engagement_start_on', 'engagement_end_on', 'retainer_currency']) {
    if (out[key] !== undefined && isBlank(out[key])) out[key] = null
  }
  if (out.retainer_amount !== undefined) out.retainer_amount = isBlank(out.retainer_amount) ? null : toNumber(out.retainer_amount)
  if (out.success_fee_terms !== undefined) out.success_fee_terms = isBlank(out.success_fee_terms) ? null : String(out.success_fee_terms).trim()
  return out
}

/** An error for a KPI body. mode 'create' needs name and set_by; 'update' checks only what is present. */
export function kpiError(body, mode = 'create') {
  const b = body || {}
  if (mode === 'create') {
    if (isBlank(b.lead_id)) return 'lead_id is required'
    if (isBlank(b.name)) return 'name is required'
    if (b.set_by === undefined) return `set_by is required: ${KPI_SET_BY.join(' or ')}`
  }
  if (b.name !== undefined && isBlank(b.name)) return 'name cannot be blank'
  if (b.set_by !== undefined && !KPI_SET_BY.includes(b.set_by)) return `set_by must be one of: ${KPI_SET_BY.join(', ')}`
  if (b.period !== undefined && !KPI_PERIODS.includes(b.period)) return `period must be one of: ${KPI_PERIODS.join(', ')}`
  if (b.target !== undefined && !isBlank(b.target) && toNumber(b.target) === undefined) return 'target must be a number (or null)'
  if (b.is_archived !== undefined && typeof b.is_archived !== 'boolean') return 'is_archived must be true or false'
  return null
}

/** An error for a KPI reading body, or null. */
export function readingError(body) {
  const b = body || {}
  if (isBlank(b.kpi_id)) return 'kpi_id is required'
  if (!isIsoDate(b.period_start)) return 'period_start is required, written YYYY-MM-DD'
  if (isBlank(b.actual) || toNumber(b.actual) === undefined) return 'actual is required and must be a number'
  return null
}

/** The first day of the period that contains `isoDate` (month, quarter) — engagement KPIs use the engagement start. */
export function periodStartFor(period, isoDate, engagementStart = null) {
  const [y, m] = isoDate.slice(0, 10).split('-').map(Number)
  if (period === 'quarter') return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`
  if (period === 'engagement') return engagementStart || `${y}-${String(m).padStart(2, '0')}-01`
  return `${y}-${String(m).padStart(2, '0')}-01`
}

/** The start of the period before the one starting at `start`. */
export function previousPeriodStart(period, start) {
  const [y, m] = start.split('-').map(Number)
  if (period === 'engagement') return null
  const back = period === 'quarter' ? 3 : 1
  const idx = y * 12 + (m - 1) - back
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}-01`
}
