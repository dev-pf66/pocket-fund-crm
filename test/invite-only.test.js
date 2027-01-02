import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { signupErrorMessage } from '../src/lib/signupError.js'

describe('invite-only signup (migration 080)', () => {
  it('tells an uninvited person to ask an admin, not that the database broke', () => {
    expect(signupErrorMessage('Database error saving new user')).toMatch(/hasn't been invited/)
    expect(signupErrorMessage('CRM logins are invite-only')).toMatch(/hasn't been invited/)
  })
  it('leaves other errors alone', () => {
    expect(signupErrorMessage('Password should be at least 6 characters')).toBe('Password should be at least 6 characters')
  })
  it('the gate covers archived people and is not callable from outside', () => {
    const sql = readFileSync(new URL('../migrations/080_signup-invite-only.sql', import.meta.url), 'utf8')
    expect(sql).toMatch(/NOT COALESCE\(p\.is_archived, false\)/)
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.require_crm_invite\(\) FROM PUBLIC, anon, authenticated/)
  })
})
