import { describe, it, expect } from 'vitest'
import { VALID_STAGES } from '../api/leads.js'
import { isForwardMove } from '../src/lib/api/leads.js'
import { STAGE_META } from '../src/lib/stages.js'
import { TODAY_ENGAGED_STAGES } from '../src/lib/api/today.js'
import { REMINDER_STAGES } from '../src/lib/followUpPolicy.js'

// Dev, 2026-12-11: "people who haven't responded yet but have accepted LinkedIn
// requests ... between cold leads and responded ... accepted."
describe('the accepted stage', () => {
  it('is a valid stage, between outreach and responded', () => {
    expect(VALID_STAGES.slice(0, 3)).toEqual(['outreach', 'accepted', 'responded'])
    expect(isForwardMove('outreach', 'accepted')).toBe(true)
    expect(isForwardMove('accepted', 'responded')).toBe(true)
    expect(isForwardMove('responded', 'accepted')).toBe(false)
  })
  it('has a chip label', () => {
    expect(STAGE_META.accepted.label).toBe('Accepted')
  })
  it('is not engaged: they have not replied, so no Today row and no automatic reminder', () => {
    expect(TODAY_ENGAGED_STAGES).not.toContain('accepted')
    expect(REMINDER_STAGES).not.toContain('accepted')
  })
})
