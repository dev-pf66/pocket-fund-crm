// Agreement links on a lead (Dev, 2026-12-10): NDA + service agreement Drive links.
// The API must accept both on create and on PATCH, and the form must refuse
// anything that is not an http(s) link (the DB CHECK from migration 068 would
// reject it anyway, with a worse message).

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { AGREEMENT_FIELDS, agreementLinkError, cleanAgreementLink } from '../src/lib/agreementLinks.js'

const leadsApi = fs.readFileSync(new URL('../api/leads.js', import.meta.url), 'utf8')
const migration = fs.readFileSync(new URL('../migrations/068_lead-agreement-links.sql', import.meta.url), 'utf8')

describe('agreement link fields', () => {
  it('are nda_url and service_agreement_url', () => {
    expect(AGREEMENT_FIELDS.map(f => f.key)).toEqual(['nda_url', 'service_agreement_url'])
  })

  it('are allowed on POST and PATCH /api/leads', () => {
    for (const list of ['ALLOWED_FIELDS', 'PATCH_FIELDS']) {
      const block = leadsApi.slice(leadsApi.indexOf(`const ${list} = [`), leadsApi.indexOf(']', leadsApi.indexOf(`const ${list} = [`)))
      for (const f of AGREEMENT_FIELDS) expect(block).toContain(`'${f.key}'`)
    }
  })

  it('are added idempotently by migration 068', () => {
    for (const f of AGREEMENT_FIELDS) expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${f.key}`)
  })
})

describe('link validation', () => {
  it('accepts a Drive link and blank, refuses plain text', () => {
    expect(agreementLinkError('https://drive.google.com/file/d/abc/view')).toBeNull()
    expect(agreementLinkError('')).toBeNull()
    expect(agreementLinkError('  ')).toBeNull()
    expect(agreementLinkError('drive.google.com/abc')).toMatch(/https/)
  })

  it('blank clears the field', () => {
    expect(cleanAgreementLink('   ')).toBeNull()
    expect(cleanAgreementLink(' https://x.y ')).toBe('https://x.y')
  })
})
