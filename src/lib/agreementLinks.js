/**
 * Agreement links on a lead (Dev, 2026-12-10): "add the NDAs that we're
 * signing with each of these guys ... the Google Drive link ... and also the
 * service agreement." Columns crm_leads.nda_url / service_agreement_url,
 * migration 068, which also CHECKs that each is an http(s) link.
 *
 * Pure, so test/agreement-links.test.js can pin it.
 */

export const AGREEMENT_FIELDS = [
  { key: 'nda_url', label: 'NDA' },
  { key: 'service_agreement_url', label: 'Service agreement' },
]

/** Trimmed link, or null for blank (clears the field). */
export function cleanAgreementLink(value) {
  const v = String(value ?? '').trim()
  return v === '' ? null : v
}

/** An error message, or null when the value is blank or an http(s) link. */
export function agreementLinkError(value) {
  const v = cleanAgreementLink(value)
  if (v == null) return null
  if (!/^https?:\/\//i.test(v)) return 'Paste the full link, starting with https://'
  return null
}
