/**
 * What a client record still needs (Dev, 2026-12-24: "There'll be certain stuff that we have to put
 * in that you have to make sure to ask them to put that in"). Pure and shared by the API
 * (GET /api/leads?resource=client-gaps) and the UI (the strip on a client page, the badge on the
 * Clients list), so both always agree on what "complete" means.
 */

const blank = (v) => v === null || v === undefined || String(v).trim() === ''

/** Fees are recorded when there is a retainer (amount and currency) or success fee terms. */
export const hasFees = (lead = {}) =>
  (lead.retainer_amount !== null && lead.retainer_amount !== undefined && lead.retainer_amount !== '' && !blank(lead.retainer_currency))
  || !blank(lead.success_fee_terms)

/**
 * The ordered list of things missing for one client, as { key, label } in plain English.
 * lead: a crm_leads row. kpis: that client's crm_client_kpis rows (archived ones are ignored).
 */
export function clientMissing(lead = {}, kpis = []) {
  const missing = []
  const need = (key, label) => missing.push({ key, label })
  const signed = lead.agreement_status === 'signed'

  if (blank(lead.firm_name)) need('firm_name', 'Business name')
  if (lead.assigned_to === null || lead.assigned_to === undefined || lead.assigned_to === '') need('assigned_to', 'Owner on our side')
  if (blank(lead.agreement_status)) need('agreement_status', 'Agreement status')
  if (signed && blank(lead.service_agreement_url)) need('service_agreement_url', 'Link to the signed agreement')
  if (signed && blank(lead.agreement_signed_on)) need('agreement_signed_on', 'Date the agreement was signed')
  if (!hasFees(lead)) need('fees', 'Fees (retainer or success fee)')
  if (blank(lead.engagement_start_on)) need('engagement_start_on', 'Engagement start date')
  if (!kpis.some(k => k && k.set_by === 'client' && !k.is_archived)) need('client_kpi', 'At least one KPI the client has given us')
  if (blank(lead.mandate_doc_url)) need('mandate_doc_url', 'Link to the mandate file')
  if (blank(lead.tracker_client_id)) need('tracker_client_id', 'Link to the task tracker client')
  return missing
}
