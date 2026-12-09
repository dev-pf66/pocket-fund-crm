import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getOldLeads, getTagsByLead, createTag, addTagToLeads, removeTagFromLead, setLeadArchived } from '../lib/crm-api'
import { useApp } from '../App'
import { useToast } from '../components/Toast'
import { IMPORTANT_TAG, OLD_LEAD_KINDS, selectOldLeads, countOldLeads, shelfReason, daysQuiet } from '../lib/oldLeads'

/**
 * Old Leads — admin only (route and menu are both gated in App.jsx / nav.js).
 * Parked, passed and archived leads in one list, with a star for the ones
 * worth keeping an eye on. Logic lives in src/lib/oldLeads.js.
 */
function OldLeads() {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const [leads, setLeads] = useState(null)
  const [tagsByLead, setTagsByLead] = useState(new Map())
  const [error, setError] = useState(null)
  const [view, setView] = useState('important')
  const [ownerId, setOwnerId] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(null)

  async function load() {
    setError(null)
    try {
      const [rows, tags] = await Promise.all([getOldLeads(), getTagsByLead()])
      setLeads(rows)
      setTagsByLead(tags)
    } catch (e) {
      setError(e)
    }
  }

  useEffect(() => { load() }, [])

  const nameById = useMemo(() => new Map((people || []).map(p => [p.id, p.name])), [people])
  const rows = useMemo(() => selectOldLeads(leads || [], tagsByLead, { view, ownerId, query }), [leads, tagsByLead, view, ownerId, query])
  const counts = useMemo(() => countOldLeads(leads || [], tagsByLead, { ownerId, query }), [leads, tagsByLead, ownerId, query])

  async function toggleImportant(row) {
    setBusy(row.lead.id)
    try {
      const tag = await createTag(IMPORTANT_TAG) // returns the existing tag if there is one
      if (row.important) await removeTagFromLead(row.lead.id, tag.id)
      else await addTagToLeads([row.lead.id], tag.id)
      setTagsByLead(await getTagsByLead())
    } catch (e) {
      toast.error(`Could not update the star: ${e.message}`)
    } finally {
      setBusy(null)
    }
  }

  async function restore(row) {
    setBusy(row.lead.id)
    try {
      await setLeadArchived(row.lead.id, false, { currentPersonId: currentPerson?.id })
      toast.success(`${row.lead.name} restored from the archive`)
      await load()
    } catch (e) {
      toast.error(`Could not restore: ${e.message}`)
    } finally {
      setBusy(null)
    }
  }

  const tabs = [{ key: 'important', label: '★ Important' }, { key: 'all', label: 'All' }, ...OLD_LEAD_KINDS]

  return (
    <div>
      <div className="page-header"><h1>Old Leads</h1></div>
      <p style={{ marginTop: 0, color: 'var(--text-muted)' }}>
        Leads off the Pipeline board: parked for later, passed, or archived. Admins only. Star a lead to keep it in Important.
      </p>

      <div className="tabs">
        {tabs.map(t => (
          <button key={t.key} className={`tab ${view === t.key ? 'active' : ''}`} onClick={() => setView(t.key)}>
            {t.label} ({counts[t.key] ?? 0})
          </button>
        ))}
      </div>

      <div className="filter-bar" style={{ display: 'flex', gap: '8px', margin: '12px 0' }}>
        <select value={ownerId} onChange={e => setOwnerId(e.target.value)}>
          <option value="">All owners</option>
          {(people || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input type="search" placeholder="Search name or firm" value={query} onChange={e => setQuery(e.target.value)} style={{ minWidth: 220 }} />
      </div>

      <div className="card">
        {error && (
          <div style={{ color: 'var(--danger-text)' }}>
            Could not load old leads: {error.message}{' '}
            <button className="btn btn-sm btn-secondary" onClick={load}>Retry</button>
          </div>
        )}
        {!error && !leads && <div>Loading…</div>}
        {!error && leads && rows.length === 0 && (
          <div style={{ color: 'var(--text-muted)' }}>
            {view === 'important' ? 'Nothing starred yet. Star a lead in All to keep it here.' : 'No leads here.'}
          </div>
        )}
        {!error && leads && rows.length > 0 && (
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th style={{ width: 32 }}></th>
                <th>Lead</th>
                <th>Owner</th>
                <th>Why it's off the board</th>
                <th>Quiet</th>
                <th>Tags</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const { lead } = row
                const quiet = daysQuiet(lead)
                return (
                  <tr key={lead.id}>
                    <td>
                      <button
                        className="btn btn-sm btn-secondary"
                        style={{ padding: '2px 6px', color: row.important ? '#f59e0b' : undefined }}
                        title={row.important ? 'Remove from Important' : 'Mark as Important'}
                        aria-label={row.important ? 'Remove from Important' : 'Mark as Important'}
                        disabled={busy === lead.id}
                        onClick={() => toggleImportant(row)}
                      >
                        {row.important ? '★' : '☆'}
                      </button>
                    </td>
                    <td>
                      <Link to={`/leads/${lead.id}`}>{lead.name || `Lead ${lead.id}`}</Link>
                      {lead.firm_name && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{lead.firm_name}</div>}
                    </td>
                    <td>{nameById.get(lead.assigned_to) || '—'}</td>
                    <td style={{ fontSize: 13 }}>{shelfReason(lead)}</td>
                    <td>{quiet == null ? '—' : `${quiet}d`}</td>
                    <td>
                      {row.tags.filter(t => t.name !== IMPORTANT_TAG).map(t => (
                        <span key={t.id} className="badge" style={{ background: t.color || undefined, color: t.color ? '#fff' : undefined, marginRight: 4 }}>{t.name}</span>
                      ))}
                    </td>
                    <td>
                      {row.kind === 'archived' && (
                        <button className="btn btn-sm btn-secondary" disabled={busy === lead.id} onClick={() => restore(row)}>Restore</button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

export default OldLeads
