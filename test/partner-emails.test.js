// The monthly partner email, tracked (Dev, 2026-12-10, option A).
//  1. The ladder: sent → replied → referred → meeting; bounced sits off it.
//  2. Reply rate is over delivered (bounces excluded), and a referral or a
//     meeting also counts as a reply.
//  3. Statuses in code match the DB CHECK in migration 071.
//  4. Routes exist.

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { campaignStats, isReplied, defaultCampaignName, RECIPIENT_STATUSES } from '../src/lib/partnerEmails.js'

describe('partner email stats', () => {
  it('counts the ladder', () => {
    const s = campaignStats([
      { status: 'sent' }, { status: 'sent' }, { status: 'replied' },
      { status: 'referred' }, { status: 'meeting' }, { status: 'bounced' },
    ])
    expect(s).toEqual({ sent: 6, delivered: 5, replied: 3, referred: 2, meetings: 1, bounced: 1, replyRate: 60 })
  })

  it('has no reply rate for an empty send', () => {
    expect(campaignStats([]).replyRate).toBeNull()
  })

  it('treats a referral or a meeting as a reply', () => {
    expect(isReplied('sent')).toBe(false)
    expect(isReplied('bounced')).toBe(false)
    for (const s of ['replied', 'referred', 'meeting']) expect(isReplied(s)).toBe(true)
  })

  it('names a send after its month', () => {
    expect(defaultCampaignName('2026-12-10')).toBe('December 2026 partner email')
  })
})

describe('schema and routes', () => {
  it('matches the CHECK in migration 071', () => {
    const sql = fs.readFileSync(new URL('../migrations/071_partner-email-tracking.sql', import.meta.url), 'utf8')
    for (const s of RECIPIENT_STATUSES) expect(sql).toContain(`'${s.key}'`)
  })

  it('has /partners/emails and /partners/emails/:id', () => {
    const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
    expect(app).toContain('path="partners/emails"')
    expect(app).toContain('path="partners/emails/:id"')
  })
})
