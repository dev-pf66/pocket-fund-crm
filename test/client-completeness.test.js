// What a client record still needs (Dev, 2026-12-24). Shared by the API and the client page.
import { describe, it, expect } from 'vitest'
import { clientMissing, hasFees } from '../src/lib/clientCompleteness.js'

const full = {
  firm_name: 'Acme Capital', assigned_to: 3, agreement_status: 'signed', agreement_signed_on: '2026-12-01',
  service_agreement_url: 'https://x.test/a', retainer_amount: 3000, retainer_currency: 'USD',
  engagement_start_on: '2026-12-01', mandate_doc_url: 'https://x.test/m', tracker_client_id: 12,
}
const clientKpi = { set_by: 'client', is_archived: false }
const keys = (l, k) => clientMissing(l, k).map(m => m.key)

describe('clientMissing', () => {
  it('returns nothing for a complete client', () => {
    expect(clientMissing(full, [clientKpi])).toEqual([])
  })
  it('lists everything, in order, for an empty row', () => {
    expect(keys({}, [])).toEqual(['firm_name', 'assigned_to', 'agreement_status', 'fees', 'engagement_start_on', 'client_kpi', 'mandate_doc_url', 'tracker_client_id'])
  })
  it('asks for the agreement link and date only once it is signed', () => {
    expect(keys({ ...full, agreement_status: 'sent', service_agreement_url: null, agreement_signed_on: null }, [clientKpi])).toEqual([])
    expect(keys({ ...full, service_agreement_url: null, agreement_signed_on: null }, [clientKpi])).toEqual(['service_agreement_url', 'agreement_signed_on'])
  })
  it('accepts fees as a retainer with a currency, or success fee terms', () => {
    expect(hasFees({ retainer_amount: 0, retainer_currency: 'INR' })).toBe(true)
    expect(hasFees({ retainer_amount: 500 })).toBe(false)
    expect(hasFees({ success_fee_terms: '2% on close' })).toBe(true)
    expect(hasFees({ success_fee_terms: '  ' })).toBe(false)
  })
  it('needs a KPI the client set, not one of ours, and not an archived one', () => {
    expect(keys(full, [{ set_by: 'us' }])).toEqual(['client_kpi'])
    expect(keys(full, [{ set_by: 'client', is_archived: true }])).toEqual(['client_kpi'])
  })
  it('labels are plain text', () => {
    for (const m of clientMissing({}, [])) expect(m.label).toMatch(/^[A-Z]/)
  })
})
