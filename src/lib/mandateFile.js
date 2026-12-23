/**
 * The one mandate page (Dev, 2026-12-24): every client mandate has ONE page, the same in the
 * CRM and the task tracker, linked both ways and named by the BUSINESS name. The CRM client
 * page is its home; the tracker reads these columns through GET /api/leads?id=N.
 * Columns: crm_leads.mandate_doc_url / mandate_checklist_url / tracker_client_id (migration 075).
 *
 * Pure, so test/mandate-file.test.js can pin it and api/leads.js can share it.
 */
import { agreementLinkError, cleanAgreementLink } from './agreementLinks.js'

export const TRACKER_BASE_URL = 'https://task-tracker-hazel.vercel.app'

export const MANDATE_LINK_FIELDS = [
  { key: 'mandate_doc_url', label: 'Mandate file' },
  { key: 'mandate_checklist_url', label: 'Checklist' },
  { key: 'service_agreement_url', label: 'Service agreement' },
  { key: 'nda_url', label: 'NDA' },
]

/** Fields written by POST/PATCH /api/leads that this feature adds. */
export const MANDATE_API_FIELDS = ['mandate_doc_url', 'mandate_checklist_url', 'tracker_client_id']

/** Positive integer, or null for blank/null. Returns undefined when invalid. */
export function cleanTrackerClientId(value) {
  if (value === null || value === undefined) return null
  const s = String(value).trim()
  if (s === '') return null
  return /^[1-9]\d*$/.test(s) ? Number(s) : undefined
}

export function trackerClientUrl(trackerClientId) {
  const id = cleanTrackerClientId(trackerClientId)
  return id ? `${TRACKER_BASE_URL}/clients?client=${id}` : null
}

/** An error message for a bad value in `fields`, or null. Only checks keys that are present. */
export function mandateFieldsError(fields) {
  for (const key of ['mandate_doc_url', 'mandate_checklist_url', 'nda_url', 'service_agreement_url']) {
    if (fields[key] === undefined) continue
    if (typeof fields[key] !== 'string' && fields[key] !== null) return `${key} must be a link starting with https:// or null`
    if (agreementLinkError(fields[key])) return `${key} must be a link starting with http:// or https://`
  }
  if (fields.tracker_client_id !== undefined && cleanTrackerClientId(fields.tracker_client_id) === undefined) {
    return 'tracker_client_id must be a positive integer or null'
  }
  return null
}

/** Normalise the values in place-safe copy: trimmed links (blank -> null), integer id. */
export function normaliseMandateFields(fields) {
  const out = { ...fields }
  for (const key of ['mandate_doc_url', 'mandate_checklist_url', 'nda_url', 'service_agreement_url']) {
    if (out[key] !== undefined) out[key] = cleanAgreementLink(out[key])
  }
  if (out.tracker_client_id !== undefined) out.tracker_client_id = cleanTrackerClientId(out.tracker_client_id)
  return out
}
