import { useState, useEffect } from 'react'
import { ExternalLink, FileText } from 'lucide-react'
import { updateLead } from '../lib/crm-api'
import { useToast } from './Toast'
import { AGREEMENT_FIELDS, agreementLinkError, cleanAgreementLink } from '../lib/agreementLinks'

/**
 * Agreements on the lead page (Dev, 2026-12-10): the Google Drive link to the
 * signed NDA and to the service agreement. Columns from migration 068; the
 * database also rejects anything that is not an http(s) link.
 */
export default function AgreementLinks({ lead, currentPersonId, onUpdated }) {
  const { toast } = useToast()
  const [draft, setDraft] = useState({})
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraft(Object.fromEntries(AGREEMENT_FIELDS.map(f => [f.key, lead?.[f.key] || ''])))
  }, [lead])

  const errors = Object.fromEntries(AGREEMENT_FIELDS.map(f => [f.key, agreementLinkError(draft[f.key])]))
  const hasError = Object.values(errors).some(Boolean)
  const anySet = AGREEMENT_FIELDS.some(f => lead?.[f.key])

  async function save(e) {
    e.preventDefault()
    if (hasError) return
    const changes = {}
    for (const f of AGREEMENT_FIELDS) {
      const next = cleanAgreementLink(draft[f.key])
      if (next !== (lead[f.key] || null)) changes[f.key] = next
    }
    if (Object.keys(changes).length === 0) { setEditing(false); return }
    setSaving(true)
    try {
      const updated = await updateLead(lead.id, changes, currentPersonId)
      toast.success('Agreement links saved')
      setEditing(false)
      onUpdated?.(updated)
    } catch (err) {
      toast.error(`Could not save the links: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card" style={{ marginBottom: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <strong style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><FileText size={16} /> Agreements</strong>
        {!editing && AGREEMENT_FIELDS.map(f => (
          lead?.[f.key]
            ? (
              <a key={f.key} href={lead[f.key]} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-secondary">
                {f.label} <ExternalLink size={12} />
              </a>
            )
            : <span key={f.key} style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>No {f.label}</span>
        ))}
        {!editing && (
          <button className="btn btn-sm btn-secondary" onClick={() => setEditing(true)}>
            {anySet ? 'Edit links' : 'Add Drive links'}
          </button>
        )}
      </div>

      {editing && (
        <form onSubmit={save} style={{ marginTop: '0.75rem' }}>
          {AGREEMENT_FIELDS.map(f => (
            <div key={f.key} className="form-group" style={{ marginBottom: '0.5rem' }}>
              <label htmlFor={`agreement-${f.key}`}>{f.label} (Google Drive link)</label>
              <input
                id={`agreement-${f.key}`}
                type="url"
                placeholder="https://drive.google.com/…"
                value={draft[f.key] || ''}
                onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))}
                style={{ width: '100%' }}
              />
              {errors[f.key] && <div style={{ color: 'var(--danger-text)', fontSize: 'var(--fs-sm)' }}>{errors[f.key]}</div>}
            </div>
          ))}
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="submit" className="btn btn-sm btn-primary" disabled={saving || hasError}>{saving ? 'Saving…' : 'Save'}</button>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  )
}
