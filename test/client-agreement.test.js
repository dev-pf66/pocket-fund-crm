// Agreement and KPI fields (migration 076, Dev 2026-12-24).
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { AGREEMENT_API_FIELDS, agreementFieldsError, normaliseAgreementFields, kpiError, readingError, isIsoDate, periodStartFor, previousPeriodStart } from '../src/lib/clientAgreement.js'

const migration = fs.readFileSync(new URL('../migrations/076_client-agreements-kpis.sql', import.meta.url), 'utf8')
const leadsApi = fs.readFileSync(new URL('../api/leads.js', import.meta.url), 'utf8')

describe('agreement fields', () => {
  it('are all in migration 076 and wired into api/leads.js', () => {
    for (const f of AGREEMENT_API_FIELDS) expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${f}`)
    expect(leadsApi).toContain('...AGREEMENT_API_FIELDS')
    expect(leadsApi).toContain("'client-kpis'")
    expect(leadsApi).toContain("'client-kpi-readings'")
    expect(leadsApi).toContain("'client-gaps'")
  })
  it('accepts good values and nulls', () => {
    expect(agreementFieldsError({ agreement_status: 'signed', agreement_signed_on: '2026-12-24', retainer_amount: 2500.5, retainer_currency: 'EUR', success_fee_terms: 'x', engagement_start_on: '2026-12-01', engagement_end_on: null })).toBeNull()
    expect(agreementFieldsError({ agreement_status: null, retainer_amount: null, retainer_currency: null })).toBeNull()
    expect(agreementFieldsError({})).toBeNull()
  })
  it('rejects bad enums, dates and amounts', () => {
    expect(agreementFieldsError({ agreement_status: 'maybe' })).toMatch(/agreement_status/)
    expect(agreementFieldsError({ agreement_signed_on: '24/12/2026' })).toMatch(/agreement_signed_on/)
    expect(agreementFieldsError({ engagement_end_on: '2026-02-30' })).toMatch(/engagement_end_on/)
    expect(agreementFieldsError({ retainer_amount: -1 })).toMatch(/retainer_amount/)
    expect(agreementFieldsError({ retainer_amount: 'lots' })).toMatch(/retainer_amount/)
    expect(agreementFieldsError({ retainer_currency: 'JPY' })).toMatch(/retainer_currency/)
  })
  it('normalises blanks to null and the amount to a number', () => {
    expect(normaliseAgreementFields({ agreement_status: '', retainer_amount: '1500', retainer_currency: '', success_fee_terms: '  ', engagement_start_on: '' }))
      .toEqual({ agreement_status: null, retainer_amount: 1500, retainer_currency: null, success_fee_terms: null, engagement_start_on: null })
  })
  it('keeps the migration idempotent and without deletes', () => {
    expect(migration).not.toMatch(/DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM/i)
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS crm_client_kpis')
    expect(migration).toContain('UNIQUE (kpi_id, period_start)')
    expect(migration).toContain('Dev 2026-12-24')
  })
})

describe('KPI bodies', () => {
  it('needs lead, name and set_by to create', () => {
    expect(kpiError({}, 'create')).toMatch(/lead_id/)
    expect(kpiError({ lead_id: 1 }, 'create')).toMatch(/name/)
    expect(kpiError({ lead_id: 1, name: 'Calls' }, 'create')).toMatch(/set_by/)
    expect(kpiError({ lead_id: 1, name: 'Calls', set_by: 'them' }, 'create')).toMatch(/set_by/)
    expect(kpiError({ lead_id: 1, name: 'Calls', set_by: 'client', target: '12', period: 'quarter' }, 'create')).toBeNull()
  })
  it('checks only what is present on update, and archives', () => {
    expect(kpiError({ is_archived: true }, 'update')).toBeNull()
    expect(kpiError({ is_archived: 'yes' }, 'update')).toMatch(/is_archived/)
    expect(kpiError({ period: 'week' }, 'update')).toMatch(/period/)
    expect(kpiError({ target: 'abc' }, 'update')).toMatch(/target/)
  })
  it('validates a reading', () => {
    expect(readingError({ kpi_id: 1, period_start: '2026-12-01', actual: 0 })).toBeNull()
    expect(readingError({ period_start: '2026-12-01', actual: 1 })).toMatch(/kpi_id/)
    expect(readingError({ kpi_id: 1, period_start: '2026-12', actual: 1 })).toMatch(/period_start/)
    expect(readingError({ kpi_id: 1, period_start: '2026-12-01' })).toMatch(/actual/)
  })
})

describe('periods', () => {
  it('finds the start of the month, quarter and engagement', () => {
    expect(periodStartFor('month', '2026-12-24')).toBe('2026-12-01')
    expect(periodStartFor('quarter', '2026-11-30')).toBe('2026-10-01')
    expect(periodStartFor('engagement', '2026-12-24', '2026-09-15')).toBe('2026-09-15')
  })
  it('steps back one period, across a year', () => {
    expect(previousPeriodStart('month', '2026-01-01')).toBe('2025-12-01')
    expect(previousPeriodStart('quarter', '2026-01-01')).toBe('2025-10-01')
    expect(previousPeriodStart('engagement', '2026-01-01')).toBeNull()
  })
  it('knows a real date', () => {
    expect(isIsoDate('2026-12-24')).toBe(true)
    expect(isIsoDate('2026-13-01')).toBe(false)
  })
})
