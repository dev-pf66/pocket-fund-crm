import { useState, useEffect } from 'react'
import { Lock } from 'lucide-react'
import { getPeople } from '../lib/supabase'
import { getCategoryAudience, setCategoryAudience, getCategoryGrantIds, setCategoryGrant } from '../lib/api/sopAccess'

/**
 * Admin-only: who reads this SOP tab (Dev, 2026-12-24: "which I can manage who has access to
 * what"). Everyone, admins plus the people ticked here, or only the people ticked here (admins
 * included only if ticked, migration 078). The database enforces it; this panel only writes the two
 * access tables. On an 'only the people ticked' tab, only a ticked admin can change anything.
 */
export default function SopAccessPanel({ category, label, currentPersonId }) {
  const [state, setState] = useState({ category: null, audience: null, grants: [], people: [], error: null })
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let live = true
    Promise.all([getCategoryAudience(category), getCategoryGrantIds(category), getPeople()])
      .then(([audience, grants, people]) => {
        if (live) setState({ category, audience, grants, people: people.filter(p => !p.is_archived), error: null })
      })
      .catch(error => { if (live) setState(s => ({ ...s, category, error })) })
    return () => { live = false }
  }, [category])

  const ready = state.category === category && state.audience !== null
  const restricted = state.audience === 'granted' || state.audience === 'named'
  const named = state.audience === 'named'

  async function changeAudience(audience) {
    setSaving(true)
    try {
      await setCategoryAudience(category, audience, currentPersonId)
      setState(s => ({ ...s, audience, error: null }))
    } catch (error) {
      setState(s => ({ ...s, error }))
    } finally {
      setSaving(false)
    }
  }

  async function toggle(personId, on) {
    setSaving(true)
    try {
      await setCategoryGrant(category, personId, on, currentPersonId)
      setState(s => ({ ...s, grants: on ? [...s.grants, personId] : s.grants.filter(id => id !== personId), error: null }))
    } catch (error) {
      setState(s => ({ ...s, error }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card" style={{ marginTop: '12px', marginBottom: '12px' }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 600, color: 'var(--text)' }}
      >
        <Lock size={16} /> Who can read {label}: {ready ? (named ? 'only the people picked' : restricted ? 'admins and the people picked' : 'everyone') : '…'}
      </button>
      {open && (
        <div style={{ marginTop: '10px' }}>
          {state.error && <div style={{ color: 'var(--danger-text)' }}>Could not save or load: {state.error.message}</div>}
          {ready && (
            <>
              <div style={{ display: 'flex', gap: '16px', marginBottom: '10px' }}>
                <label><input type="radio" name={`aud-${category}`} checked={!restricted} disabled={saving} onChange={() => changeAudience('everyone')} /> Everyone</label>
                <label><input type="radio" name={`aud-${category}`} checked={restricted && !named} disabled={saving} onChange={() => changeAudience('granted')} /> Admins and the people I pick</label>
                <label><input type="radio" name={`aud-${category}`} checked={named} disabled={saving} onChange={() => changeAudience('named')} /> Only the people I pick</label>
              </div>
              {restricted && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '6px' }}>
                  {state.people.map(p => (
                    <label key={p.id} style={{ color: p.is_admin && !named ? 'var(--text-muted)' : 'var(--text)' }}>
                      <input
                        type="checkbox"
                        disabled={saving || (p.is_admin && !named)}
                        checked={(p.is_admin && !named) || state.grants.includes(p.id)}
                        onChange={e => toggle(p.id, e.target.checked)}
                      />{' '}
                      {p.name}{p.is_admin && !named ? ' (admin, always)' : ''}
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
