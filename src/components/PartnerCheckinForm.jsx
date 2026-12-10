import { useState } from 'react'
import { logPartnerCheckin } from '../lib/crm-api'
import { useToast } from './Toast'
import { CHECKIN_QUESTIONS, checkinNote } from '../lib/partnerCheckins'

/**
 * The quarterly partner check-in (Dev, 2026-12-10): the three questions to
 * ask, answered in a line each. Saving writes a crm_partner_checkins row, sets
 * last contact to today and the next check-in 90 days out. Used on Follow-ups
 * and in the partner form.
 */
export default function PartnerCheckinForm({ partner, currentPersonId, onSaved, onCancel }) {
  const { toast } = useToast()
  const [answers, setAnswers] = useState({})
  const [saving, setSaving] = useState(false)

  // A div, not a <form>: this sits inside the partner form, and a nested form
  // would submit the outer one.
  async function save() {
    setSaving(true)
    try {
      const updated = await logPartnerCheckin(partner.id, checkinNote(answers), currentPersonId)
      toast.success(`Check-in with ${partner.name} logged. Next one in 90 days.`)
      onSaved?.(updated)
    } catch (err) {
      toast.error(`Could not log the check-in: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ marginTop: '8px' }}>
      {CHECKIN_QUESTIONS.map(q => (
        <div key={q.key} className="form-group" style={{ marginBottom: '6px' }}>
          <label htmlFor={`checkin-${partner.id}-${q.key}`}>{q.label}</label>
          <input
            id={`checkin-${partner.id}-${q.key}`}
            type="text"
            value={answers[q.key] || ''}
            onChange={e => setAnswers(a => ({ ...a, [q.key]: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (!saving) save() } }}
            style={{ width: '100%' }}
          />
        </div>
      ))}
      <div className="form-group" style={{ marginBottom: '6px' }}>
        <label htmlFor={`checkin-${partner.id}-other`}>Anything else</label>
        <input
          id={`checkin-${partner.id}-other`}
          type="text"
          value={answers.other || ''}
          onChange={e => setAnswers(a => ({ ...a, other: e.target.value }))}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (!saving) save() } }}
          style={{ width: '100%' }}
        />
      </div>
      <div style={{ display: 'flex', gap: '6px' }}>
        <button type="button" className="btn btn-sm btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Log check-in'}</button>
        {onCancel && <button type="button" className="btn btn-sm btn-secondary" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}
