/**
 * The Action menu on a Follow-ups row (Dev, 2026-12-10): "the same way we have
 * snooze ... for the actions we should have like proposal sent or email
 * contact ... so that you can very quickly just have a dropdown and click on
 * the action through that follow-up screen itself."
 *
 * Two kinds:
 *   - contact → one click. Logged as a touch with the action as its note
 *     (markLeadTouched), so it clears the row, counts as a follow-up done when
 *     one was due, and keeps the lead's next reminder — same as Touched.
 *   - sales   → opens that QuickLogBar form inline under the row (meeting
 *     held, proposal sent, proposal follow-up, signed, lost), saved through
 *     src/lib/api/sales.js like the lead page.
 *
 * Pure, so test/lead-actions.test.js can pin the list.
 */

/** The sales actions, in order. QuickLogBar's buttons on the lead page read this too. */
export const SALES_ACTIONS = [
  { key: 'meeting', text: 'Meeting held' },
  { key: 'proposal', text: 'Proposal sent' },
  { key: 'followup', text: 'Followed up' },
  { key: 'signed', text: 'Signed' },
  { key: 'lost', text: 'Lost' },
]

export const CONTACT_ACTIONS = [
  { key: 'emailed', label: 'Emailed', note: 'Emailed' },
  { key: 'called', label: 'Called', note: 'Called' },
  { key: 'messaged', label: 'Messaged (LinkedIn / WhatsApp)', note: 'Messaged' },
]

const SALES_LABELS = {
  meeting: 'Meeting held…',
  proposal: 'Proposal sent…',
  followup: 'Proposal followed up…',
  signed: 'Signed…',
  lost: 'Lost…',
}

export function leadActionOptions() {
  return [
    ...CONTACT_ACTIONS.map(a => ({ ...a, kind: 'contact' })),
    ...SALES_ACTIONS.map((a, i) => ({ key: a.key, label: SALES_LABELS[a.key] || a.text, kind: 'sales', divider: i === 0 })),
  ]
}
