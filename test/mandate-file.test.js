// The one mandate page (Dev, 2026-12-24): fields accepted by the API, validated, and in migration 075.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { MANDATE_API_FIELDS, cleanTrackerClientId, trackerClientUrl, mandateFieldsError, normaliseMandateFields } from '../src/lib/mandateFile.js'

const leadsApi = fs.readFileSync(new URL('../api/leads.js', import.meta.url), 'utf8')
const migration = fs.readFileSync(new URL('../migrations/075_mandate-file.sql', import.meta.url), 'utf8')
const block = (name) => leadsApi.slice(leadsApi.indexOf(`const ${name} = [`), leadsApi.indexOf(']', leadsApi.indexOf(`const ${name} = [`)))

describe('mandate file fields', () => {
  it('are allowed on POST and PATCH /api/leads', () => {
    for (const list of ['ALLOWED_FIELDS', 'PATCH_FIELDS']) for (const f of MANDATE_API_FIELDS) expect(block(list)).toContain(`'${f}'`)
  })
  it('lets the business name be patched', () => expect(block('PATCH_FIELDS')).toContain("'firm_name'"))
  it('are added idempotently by migration 075', () => {
    for (const f of MANDATE_API_FIELDS) expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${f}`)
  })
  it('tracker_client_id is a positive integer or null', () => {
    expect(cleanTrackerClientId('12')).toBe(12)
    expect(cleanTrackerClientId('')).toBeNull()
    expect(cleanTrackerClientId(null)).toBeNull()
    for (const bad of [0, -3, '1.5', 'abc']) expect(cleanTrackerClientId(bad)).toBeUndefined()
    expect(mandateFieldsError({ tracker_client_id: 0 })).toMatch(/positive integer/)
  })
  it('links must be http(s)', () => {
    expect(mandateFieldsError({ mandate_doc_url: 'my notes' })).toMatch(/http/)
    expect(mandateFieldsError({ mandate_checklist_url: 'https://drive.google.com/x', nda_url: null })).toBeNull()
    expect(normaliseMandateFields({ mandate_doc_url: '  ' }).mandate_doc_url).toBeNull()
  })
  it('builds the tracker link', () => {
    expect(trackerClientUrl(7)).toBe('https://task-tracker-hazel.vercel.app/clients?client=7')
    expect(trackerClientUrl(null)).toBeNull()
  })
})
