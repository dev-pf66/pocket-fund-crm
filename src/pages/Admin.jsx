import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useApp } from '../App'
import { getPeople, setUserAdmin, deleteUser, adminSetUserPassword, generateTempPassword, setUserArchived, setUserTargets } from '../lib/supabase'
import { getLeadTypeOptions, addLeadTypeOption, deleteLeadTypeOption, getFieldOptions, addFieldOption, deleteFieldOption, previewArchiveSweep, runArchiveSweep, undoArchiveSweep, countOwnedRecords, reassignOwnedRecords, getLeadCoverLinks, startLeadCover, endLeadCover } from '../lib/crm-api'
import { useToast } from '../components/Toast'
import StalenessSettings from '../components/StalenessSettings'
import TagManager from '../components/TagManager'
import InviteTeammate from '../components/InviteTeammate'
import { Shield, Users as UsersIcon, Trash2, ShieldCheck, ShieldOff, Tag, Plus, List, KeyRound, Archive, ArchiveRestore, Target } from 'lucide-react'
import { isAdminUser } from '../lib/admin'

function FieldOptionsSection({ title, fieldName, hint }) {
  const { toast } = useToast()
  const [options, setOptions] = useState([])
  const [loading, setLoading] = useState(true)
  const [newValue, setNewValue] = useState('')
  const [adding, setAdding] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  useEffect(() => {
    let cancelled = false
    getFieldOptions(fieldName)
      .then(data => { if (!cancelled) setOptions(data) })
      .catch(err => console.error(`Failed to load ${fieldName} options:`, err))
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [fieldName])

  async function handleAdd(e) {
    e.preventDefault()
    const val = newValue.trim()
    if (!val) return
    if (options.some(o => o.value.toLowerCase() === val.toLowerCase())) {
      toast.warn('That option already exists')
      return
    }
    setAdding(true)
    try {
      const created = await addFieldOption(fieldName, val)
      setOptions(prev => [...prev, created])
      setNewValue('')
      toast.success(`"${val}" added`)
    } catch (err) {
      toast.error(`Failed to add: ${err.message}`)
    } finally {
      setAdding(false)
    }
  }

  async function handleDelete(opt) {
    if (!confirm(`Remove "${opt.value}"?`)) return
    setDeletingId(opt.id)
    try {
      await deleteFieldOption(opt.id, fieldName)
      setOptions(prev => prev.filter(o => o.id !== opt.id))
      toast.success(`"${opt.value}" removed`)
    } catch (err) {
      toast.error(`Failed to remove: ${err.message}`)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="card" style={{ padding: '20px', marginBottom: '24px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
        <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--fs-lg)', fontWeight: '600' }}>
          <List size={18} /> {title}
        </h3>
        <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)' }}>{loading ? '' : `${options.length} options`}</span>
      </div>
      {hint && <p style={{ margin: '0 0 12px', fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>{hint}</p>}

      {loading ? (
        <div style={{ padding: '12px 0', color: 'var(--text-muted)', fontSize: 'var(--fs-base)' }}>Loading…</div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
            {options.map(opt => (
              <div key={opt.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 10px', background: 'var(--gray-100)', borderRadius: '20px', fontSize: 'var(--fs-base)', fontWeight: '500', color: 'var(--text-2)' }}>
                {opt.value}
                <button onClick={() => handleDelete(opt)} disabled={deletingId === opt.id} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            {options.length === 0 && <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)' }}>No options yet.</span>}
          </div>
          <form onSubmit={handleAdd} style={{ display: 'flex', gap: '8px', maxWidth: '400px' }}>
            <input type="text" value={newValue} onChange={e => setNewValue(e.target.value)} placeholder="Add new option…" maxLength={80}
              style={{ flex: 1, padding: '7px 10px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)' }} />
            <button type="submit" className="btn btn-primary btn-sm" disabled={adding || !newValue.trim()} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Plus size={14} /> {adding ? 'Adding…' : 'Add'}
            </button>
          </form>
        </>
      )}
    </div>
  )
}

/**
 * Archive old leads — the bulk sweep.
 *
 * Preview-first, always. Flagging several hundred rows is reversible, but
 * everyone's board changes at once, so the numbers are shown broken down by
 * stage BEFORE anything is written: "archive 316 leads" and "archive 134
 * people who replied to us" are the same sentence until you split it up.
 *
 * Nothing here deletes. The sweep sets is_archived and stamps archived_at,
 * and the last sweep can be undone whole from the button that appears after
 * it runs.
 */
function ArchiveSweepSection() {
  const { currentPerson } = useApp()
  const { toast } = useToast()
  const [days, setDays] = useState(90)
  const [includeEngaged, setIncludeEngaged] = useState(true)
  const [keepScheduled, setKeepScheduled] = useState(true)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [lastSweep, setLastSweep] = useState(null)

  const options = { days, includeEngaged, keepScheduled }

  async function handlePreview() {
    setBusy(true)
    setLastSweep(null)
    try {
      setPreview(await previewArchiveSweep(options))
    } catch (err) {
      console.error('Archive preview failed:', err)
      toast.error(`Preview failed: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleRun() {
    if (!preview || preview.total === 0) return
    setBusy(true)
    try {
      const result = await runArchiveSweep(options, currentPerson?.id)
      setLastSweep(result)
      setPreview(null)
      toast.success(`Archived ${result.archived} leads`)
    } catch (err) {
      console.error('Archive sweep failed:', err)
      toast.error(`Sweep failed: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleUndo() {
    if (!lastSweep?.archivedAt) return
    setBusy(true)
    try {
      const { restored } = await undoArchiveSweep(lastSweep.archivedAt)
      setLastSweep(null)
      toast.success(`Restored ${restored} leads`)
    } catch (err) {
      console.error('Undo failed:', err)
      toast.error(`Undo failed: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card" style={{ padding: '20px', marginBottom: '20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
        <Archive size={18} />
        <h2 style={{ margin: 0, fontSize: '18px' }}>Archive old leads</h2>
      </div>
      <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Takes leads nobody has touched in a long time out of the boards, the counts and the
        notification feed. Nothing is deleted — every row, activity and call is kept, and
        archived leads still block duplicate imports. Clients are never swept.
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-end', marginBottom: '14px' }}>
        <div>
          <label style={{ display: 'block', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)', marginBottom: '6px' }}>
            No activity in (days)
          </label>
          <input
            type="number" min="1" max="3650" value={days}
            onChange={e => { setDays(Number(e.target.value)); setPreview(null) }}
            disabled={busy}
            style={{ width: '110px', padding: '8px 10px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)' }}
          />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-base)', color: 'var(--text-2)' }}>
          <input
            type="checkbox" checked={includeEngaged} disabled={busy}
            onChange={e => { setIncludeEngaged(e.target.checked); setPreview(null) }}
          />
          Include leads that replied (responded / meeting / warm)
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-base)', color: 'var(--text-2)' }}>
          <input
            type="checkbox" checked={keepScheduled} disabled={busy}
            onChange={e => { setKeepScheduled(e.target.checked); setPreview(null) }}
          />
          Keep anything with a follow-up scheduled
        </label>
        <button className="btn btn-secondary" onClick={handlePreview} disabled={busy}>
          {busy && !preview ? 'Counting…' : 'Preview'}
        </button>
      </div>

      {preview && (
        <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '14px', background: 'var(--surface-subtle)' }}>
          <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text)', marginBottom: '8px' }}>
            {preview.total} of {preview.scanned} live leads would be archived
            <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 'var(--fs-base)' }}>
              {' '}— nothing touched since {preview.criteria.cutoff}
            </span>
          </div>

          {preview.total > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
                {Object.entries(preview.byStage).sort((a, b) => b[1] - a[1]).map(([stage, n]) => (
                  <span key={stage} style={{
                    fontSize: 'var(--fs-sm)', padding: '3px 8px', borderRadius: 'var(--radius-sm)',
                    background: 'white', border: '1px solid var(--border)', color: 'var(--text-2)'
                  }}>
                    {stage.replace(/_/g, ' ')}: <strong>{n}</strong>
                  </span>
                ))}
              </div>

              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginBottom: '6px' }}>
                Oldest {Math.min(preview.sample.length, 20)}:
              </div>
              <div style={{ maxHeight: '190px', overflowY: 'auto', background: 'white', border: '1px solid var(--border)', borderRadius: 'var(--radius)' }}>
                {preview.sample.map(s => (
                  <div key={s.id} style={{
                    display: 'flex', justifyContent: 'space-between', gap: '10px',
                    padding: '6px 10px', fontSize: 'var(--fs-sm)', borderBottom: '1px solid var(--gray-100)'
                  }}>
                    <span style={{ color: 'var(--text)' }}>
                      {s.name || 'Unknown'}{s.firm_name ? ` — ${s.firm_name}` : ''}
                    </span>
                    <span style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {s.stage.replace(/_/g, ' ')} · {s.lastTouched}
                    </span>
                  </div>
                ))}
              </div>

              <button
                className="btn btn-primary"
                onClick={handleRun}
                disabled={busy}
                style={{ marginTop: '12px' }}
              >
                <Archive size={14} /> {busy ? 'Archiving…' : `Archive these ${preview.total}`}
              </button>
            </>
          )}
        </div>
      )}

      {lastSweep && (
        <div style={{
          border: '1px solid var(--success-border)', background: 'var(--success-bg)', borderRadius: 'var(--radius-md)',
          padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: '12px', flexWrap: 'wrap'
        }}>
          <div style={{ fontSize: 'var(--fs-base)', color: 'var(--success-text-strong)' }}>
            Archived <strong>{lastSweep.archived}</strong> leads with no activity in {lastSweep.criteria.days} days.
            They are out of the boards and the feed, and fully recoverable.
          </div>
          <button className="btn btn-sm btn-secondary" onClick={handleUndo} disabled={busy}>
            <ArchiveRestore size={14} /> Undo this sweep
          </button>
        </div>
      )}
    </div>
  )
}

function Admin() {
  const { currentPerson, refreshPeople } = useApp()
  const { toast } = useToast()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [actingId, setActingId] = useState(null)
  // Reset-password modal: { user, password, saving, applied }
  const [resetTarget, setResetTarget] = useState(null)
  const [resetPasswordValue, setResetPasswordValue] = useState('')
  const [resetting, setResetting] = useState(false)
  const [resetApplied, setResetApplied] = useState(false)
  // Outreach-targets modal: which user, plus draft daily/weekly values
  const [targetsUser, setTargetsUser] = useState(null)
  const [targetsDaily, setTargetsDaily] = useState('')
  const [targetsWeekly, setTargetsWeekly] = useState('')
  const [savingTargets, setSavingTargets] = useState(false)
  // Lead cover (migration 062): open coverer → owner links. A coverer gets the
  // owner's leads on their Today / notifications / Pipeline "My Leads".
  const [coverLinks, setCoverLinks] = useState([])
  const [coverLoadFailed, setCoverLoadFailed] = useState(false)

  // Lead type state
  const [leadTypes, setLeadTypes] = useState([])
  const [leadTypesLoading, setLeadTypesLoading] = useState(true)
  const [newTypeName, setNewTypeName] = useState('')
  const [addingType, setAddingType] = useState(false)
  const [deletingTypeId, setDeletingTypeId] = useState(null)

  useEffect(() => {
    getLeadCoverLinks()
      .then(setCoverLinks)
      .catch(err => {
        console.error('Failed to load lead cover:', err)
        setCoverLoadFailed(true)
      })
  }, [])

  async function handleStartCover(coverer, ownerId) {
    const owner = users.find(p => p.id === ownerId)
    setActingId(coverer.id)
    try {
      const link = await startLeadCover(coverer.id, ownerId, currentPerson?.id)
      setCoverLinks(prev => prev.some(l => l.id === link.id) ? prev : [...prev, link])
      toast.success(`${coverer.name || coverer.email} now covers ${owner?.name || 'that person'}'s leads`)
    } catch (err) {
      toast.error(err.message || 'Could not start cover')
    } finally {
      setActingId(null)
    }
  }

  async function handleEndCover(coverer, ownerId) {
    const owner = users.find(p => p.id === ownerId)
    if (!window.confirm(`Stop ${coverer.name || coverer.email} covering ${owner?.name || 'this person'}'s leads? Their leads leave ${coverer.name || 'this person'}'s Today and notifications. Nothing is reassigned or deleted.`)) return
    setActingId(coverer.id)
    try {
      await endLeadCover(coverer.id, ownerId, currentPerson?.id)
      setCoverLinks(prev => prev.filter(l => !(l.coverer_id === coverer.id && l.owner_id === ownerId)))
      toast.success('Cover ended')
    } catch (err) {
      toast.error(err.message || 'Could not end cover')
    } finally {
      setActingId(null)
    }
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      try {
        const data = await getPeople()
        if (!cancelled) setUsers(data)
      } catch (err) {
        console.error('Failed to load users:', err)
        if (!cancelled) setError(err.message || 'Failed to load users')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    getLeadTypeOptions()
      .then(data => { if (!cancelled) setLeadTypes(data) })
      .catch(err => { console.error('Failed to load lead types:', err) })
      .finally(() => { if (!cancelled) setLeadTypesLoading(false) })
    return () => { cancelled = true }
  }, [])

  if (currentPerson && !isAdminUser(currentPerson)) {
    return <Navigate to="/dashboard" replace />
  }

  async function handleToggleAdmin(user) {
    const nextValue = !user.is_admin
    const action = nextValue ? 'make admin' : 'remove admin'
    if (!confirm(`${nextValue ? 'Promote' : 'Demote'} ${user.name || user.email} — ${action}?`)) return

    setActingId(user.id)
    try {
      const updated = await setUserAdmin(user.id, nextValue)
      setUsers(prev => prev.map(u => u.id === user.id ? { ...u, ...updated } : u))
      toast.success(`${user.name || user.email} ${nextValue ? 'is now an admin' : 'is no longer an admin'}`)
      refreshPeople?.()
    } catch (err) {
      console.error('Failed to toggle admin:', err)
      toast.error('Failed to update admin status')
    } finally {
      setActingId(null)
    }
  }

  async function handleToggleArchive(user) {
    const nextValue = !user.is_archived
    const label = user.name || user.email

    // Archiving someone does NOT unassign their book, and every per-person
    // surface filters on assigned_to — so their leads go invisible-but-owned
    // rather than unassigned. Pravar was archived and still held 1 lead and 2
    // sellers months later; nobody saw them because nobody owned them in any way
    // the UI could show. So: say what they hold, and offer to hand it over.
    let handOverTo = null
    if (nextValue) {
      let owned = { leads: 0, sellers: 0 }
      try {
        owned = await countOwnedRecords(user.id)
      } catch (err) {
        console.error('Could not count owned records:', err)
      }
      const total = owned.leads + owned.sellers
      const owns = total
        ? `\n\nThey still own ${owned.leads} lead${owned.leads === 1 ? '' : 's'} and ${owned.sellers} seller${owned.sellers === 1 ? '' : 's'}. Archiving does not unassign those — they stay owned by an archived person, which means nobody sees them.`
        : ''
      if (!confirm(`Archive ${label}? Their data is kept, but they'll be removed from leaderboards and can't sign in until you unarchive them.${owns}`)) return

      if (total) {
        const others = users.filter(u => u.id !== user.id && !u.is_archived)
        const pick = prompt(
          `Hand their ${total} record${total === 1 ? '' : 's'} to whom? Enter a name or id, or leave blank to leave them owned by ${label}.\n\n` +
          others.map(u => `${u.id} — ${u.name || u.email}`).join('\n')
        )
        if (pick?.trim()) {
          const q = pick.trim().toLowerCase()
          const match = others.find(u => String(u.id) === q)
            || others.find(u => (u.name || '').toLowerCase() === q)
            || others.find(u => (u.name || '').toLowerCase().includes(q))
          if (!match) { toast.error(`No unarchived teammate matches "${pick.trim()}" — nothing was changed`); return }
          handOverTo = match
        }
      }
    } else {
      if (!confirm(`Unarchive ${label}? They'll be able to sign in and appear on leaderboards again.`)) return
    }

    setActingId(user.id)
    try {
      if (handOverTo) {
        const moved = await reassignOwnedRecords(user.id, handOverTo.id)
        toast.success(`Moved ${moved.leads} lead${moved.leads === 1 ? '' : 's'} and ${moved.sellers} seller${moved.sellers === 1 ? '' : 's'} to ${handOverTo.name || handOverTo.email}`)
      }
      const updated = await setUserArchived(user.id, nextValue)
      setUsers(prev => prev.map(u => u.id === user.id ? { ...u, ...updated } : u))
      toast.success(`${label} ${nextValue ? 'archived' : 'unarchived'}`)
      refreshPeople?.()
    } catch (err) {
      console.error('Failed to toggle archive:', err)
      toast.error(`Failed to ${nextValue ? 'archive' : 'unarchive'}: ${err.message}`)
    } finally {
      setActingId(null)
    }
  }

  function openResetPasswordModal(user) {
    const label = user.name || user.email
    if (!user.email) {
      toast.error(`No email on file for ${label} — can't reset password.`)
      return
    }
    if (currentPerson?.id === user.id) {
      toast.warn("Use your own account settings to change your password.")
      return
    }
    setResetTarget(user)
    setResetPasswordValue(generateTempPassword(16))
    setResetApplied(false)
  }

  function closeResetPasswordModal() {
    setResetTarget(null)
    setResetPasswordValue('')
    setResetApplied(false)
    setResetting(false)
  }

  async function handleApplyResetPassword() {
    if (!resetTarget?.email) return
    if (resetPasswordValue.length < 8) {
      toast.warn('Password must be at least 8 characters.')
      return
    }
    setResetting(true)
    try {
      await adminSetUserPassword(resetTarget.email, resetPasswordValue)
      setResetApplied(true)
      toast.success(`Password set for ${resetTarget.email}`)
    } catch (err) {
      console.error('Failed to reset password:', err)
      toast.error(`Failed to reset: ${err.message}`)
    } finally {
      setResetting(false)
    }
  }

  function copyResetPassword() {
    if (!resetPasswordValue) return
    navigator.clipboard?.writeText(resetPasswordValue).then(
      () => toast.success('Password copied'),
      () => toast.warn('Copy failed — select the password and copy manually')
    )
  }

  function openTargetsModal(user) {
    setTargetsUser(user)
    // ?? not || — an explicit 0 ("no target") must load as 0, not snap back
    // to the old 10/50 defaults.
    setTargetsDaily(user.daily_outreach_target ?? 0)
    setTargetsWeekly(user.weekly_outreach_target ?? 0)
  }

  async function handleSaveTargets() {
    if (!targetsUser) return
    const daily = parseInt(targetsDaily, 10)
    const weekly = parseInt(targetsWeekly, 10)
    if (!Number.isFinite(daily) || daily < 1 || !Number.isFinite(weekly) || weekly < 1) {
      toast.warn('Targets must be positive numbers.')
      return
    }
    setSavingTargets(true)
    try {
      const updated = await setUserTargets(targetsUser.id, daily, weekly)
      setUsers(prev => prev.map(u => u.id === targetsUser.id ? { ...u, ...updated } : u))
      toast.success(`Targets set for ${targetsUser.name || targetsUser.email}: ${daily}/day · ${weekly}/week`)
      refreshPeople?.()
      setTargetsUser(null)
    } catch (err) {
      console.error('Failed to save targets:', err)
      toast.error(`Failed to save targets: ${err.message}`)
    } finally {
      setSavingTargets(false)
    }
  }

  async function handleRemove(user) {
    const label = user.name || user.email
    const confirmMsg = `Remove ${label}? This permanently deletes their user record — their logged outreach and lead activity are kept but no longer attributed to them. They can sign in again to create a new record.`
    if (!confirm(confirmMsg)) return

    setActingId(user.id)
    try {
      await deleteUser(user.id)
      setUsers(prev => prev.filter(u => u.id !== user.id))
      toast.success(`${label} removed`)
      refreshPeople?.()
    } catch (err) {
      console.error('Failed to remove user:', err)
      toast.error(`Failed to remove user: ${err.message}`)
    } finally {
      setActingId(null)
    }
  }

  async function handleAddLeadType(e) {
    e.preventDefault()
    const name = newTypeName.trim()
    if (!name) return
    if (leadTypes.some(t => t.name.toLowerCase() === name.toLowerCase())) {
      toast.warn('That lead type already exists')
      return
    }
    setAddingType(true)
    try {
      const created = await addLeadTypeOption(name)
      setLeadTypes(prev => [...prev, created])
      setNewTypeName('')
      toast.success(`"${name}" added`)
    } catch (err) {
      console.error('Failed to add lead type:', err)
      toast.error(`Failed to add lead type: ${err.message}`)
    } finally {
      setAddingType(false)
    }
  }

  async function handleDeleteLeadType(type) {
    if (!confirm(`Remove lead type "${type.name}"? Existing leads with this type will keep their value.`)) return
    setDeletingTypeId(type.id)
    try {
      await deleteLeadTypeOption(type.id)
      setLeadTypes(prev => prev.filter(t => t.id !== type.id))
      toast.success(`"${type.name}" removed`)
    } catch (err) {
      console.error('Failed to delete lead type:', err)
      toast.error(`Failed to remove lead type: ${err.message}`)
    } finally {
      setDeletingTypeId(null)
    }
  }

  return (
    <div className="page-container">
      <div style={{ marginBottom: '24px' }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}>
          <Shield size={24} /> Admin
        </h1>
        <p style={{ color: 'var(--text-muted)', marginTop: '4px', marginBottom: 0 }}>
          Manage users, admin access, and lead configuration.
        </p>
      </div>

      {/* Lead Types */}
      <div className="card" style={{ padding: '20px', marginBottom: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--fs-lg)', fontWeight: '600' }}>
            <Tag size={18} /> Lead Types
          </h3>
          <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)' }}>
            {leadTypesLoading ? '' : `${leadTypes.length} types`}
          </span>
        </div>

        {leadTypesLoading ? (
          <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div className="loading-spinner" style={{ margin: '0 auto 8px' }}></div>
            Loading…
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
              {leadTypes.map(type => (
                <div
                  key={type.id}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '6px',
                    padding: '5px 10px', background: 'var(--gray-100)', borderRadius: '20px',
                    fontSize: 'var(--fs-base)', fontWeight: '500', color: 'var(--text-2)'
                  }}
                >
                  {type.name}
                  <button
                    onClick={() => handleDeleteLeadType(type)}
                    disabled={deletingTypeId === type.id}
                    title="Remove this lead type"
                    style={{
                      background: 'none', border: 'none', cursor: 'pointer',
                      padding: '0 2px', display: 'flex', alignItems: 'center',
                      color: 'var(--text-muted)', lineHeight: 1
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {leadTypes.length === 0 && (
                <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)' }}>No lead types configured.</span>
              )}
            </div>

            <form onSubmit={handleAddLeadType} style={{ display: 'flex', gap: '8px', maxWidth: '400px' }}>
              <input
                type="text"
                value={newTypeName}
                onChange={e => setNewTypeName(e.target.value)}
                placeholder="e.g., Search Fund"
                style={{ flex: 1, padding: '7px 10px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)' }}
                maxLength={60}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={addingType || !newTypeName.trim()}
                style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <Plus size={14} />
                {addingType ? 'Adding…' : 'Add'}
              </button>
            </form>
          </>
        )}
      </div>

      {/* The three thresholds that decide what "stale" means. Had no editor at
          all until Sept 2026 — see src/components/StalenessSettings.jsx. Placed
          above the sweep because the sweep's own defensible threshold depends on
          what the board is already calling stale. */}
      <TagManager />

      <StalenessSettings />

      <ArchiveSweepSection />

      <FieldOptionsSection title="Industry Options" fieldName="industry" hint="Shown in the outreach log — the lead's sector." />
      <FieldOptionsSection title="Deal Size Options" fieldName="deal_size" hint="Shown in the outreach log — target deal value." />
      <FieldOptionsSection title="Location Options" fieldName="location" hint="Shown in the outreach log — where the lead is based." />
      <FieldOptionsSection title="Lead Source Options" fieldName="lead_source" hint="Shown in the outreach log — how you found the lead." />

      <InviteTeammate onInvited={person => { setUsers(prev => [...prev, person]); refreshPeople?.() }} />

      {/* Users */}
      <div className="card" style={{ padding: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--fs-lg)', fontWeight: '600' }}>
            <UsersIcon size={18} /> All Users
          </h3>
          <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)' }}>
            {loading ? '' : `${users.length} ${users.length === 1 ? 'user' : 'users'}`}
          </span>
        </div>

        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div className="loading-spinner" style={{ margin: '0 auto 12px' }}></div>
            Loading users…
          </div>
        ) : error ? (
          <div style={{ padding: '20px', background: 'var(--danger-bg)', border: '1px solid var(--danger-border)', borderRadius: 'var(--radius)', color: 'var(--danger-text-strong)' }}>
            {error}
          </div>
        ) : users.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
            No users found.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-md)' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)' }}>Name</th>
                  <th style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)' }}>Email</th>
                  <th style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)' }}>Role</th>
                  <th style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)' }}>Targets</th>
                  <th
                    style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)' }}
                    title="Covers: this person also gets these people's leads on their Today, notifications and Pipeline 'My Leads'. Ownership does not move."
                  >
                    Covers
                  </th>
                  <th style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)' }}>Joined</th>
                  <th style={{ padding: '10px 8px', fontWeight: '600', color: 'var(--text-2)', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => {
                  const isSelf = u.id === currentPerson?.id
                  const busy = actingId === u.id
                  return (
                    <tr key={u.id} style={{ borderBottom: '1px solid var(--gray-100)' }}>
                      <td style={{ padding: '10px 8px', color: u.is_archived ? 'var(--text-muted)' : 'var(--text)', fontWeight: '500' }}>
                        {u.name || <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>No name</span>}
                        {isSelf && (
                          <span style={{ marginLeft: '8px', fontSize: 'var(--fs-xs)', fontWeight: '600', color: 'var(--primary-strong)', padding: '2px 6px', background: 'var(--primary-light)', borderRadius: '10px' }}>
                            you
                          </span>
                        )}
                        {u.is_archived && (
                          <span style={{ marginLeft: '8px', fontSize: 'var(--fs-xs)', fontWeight: '600', color: 'var(--warning-text-strong)', padding: '2px 6px', background: 'var(--warning-bg-strong)', borderRadius: '10px' }}>
                            archived
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--text-2)' }}>{u.email || '—'}</td>
                      <td style={{ padding: '10px 8px' }}>
                        {u.is_admin ? (
                          <span style={{ fontSize: 'var(--fs-sm)', fontWeight: '600', color: '#7c3aed', padding: '3px 8px', background: '#f3e8ff', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <ShieldCheck size={12} /> Admin
                          </span>
                        ) : (
                          <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>User</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        <button
                          className="btn btn-sm"
                          onClick={() => openTargetsModal(u)}
                          disabled={busy}
                          title="Set daily/weekly outreach targets — drives their Dashboard rings and streaks"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          <Target size={13} /> {Number(u.daily_outreach_target) > 0 || Number(u.weekly_outreach_target) > 0
                            ? `${u.daily_outreach_target ?? 0}/day · ${u.weekly_outreach_target ?? 0}/wk`
                            : 'No target'}
                        </button>
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        {coverLoadFailed ? (
                          <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--danger-text)' }}>couldn&apos;t load</span>
                        ) : (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' }}>
                            {coverLinks.filter(l => l.coverer_id === u.id).map(l => {
                              const owner = users.find(p => p.id === l.owner_id)
                              return (
                                <button
                                  key={l.id}
                                  className="btn btn-sm"
                                  onClick={() => handleEndCover(u, l.owner_id)}
                                  disabled={busy}
                                  title={`Covering ${owner?.name || 'unknown'}'s leads since ${new Date(l.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. Click to stop.`}
                                >
                                  {owner?.name || `#${l.owner_id}`} ×
                                </button>
                              )
                            })}
                            {!u.is_archived && (
                              <select
                                value=""
                                onChange={(e) => e.target.value && handleStartCover(u, Number(e.target.value))}
                                disabled={busy}
                                aria-label={`Choose whose leads ${u.name || u.email} covers`}
                                style={{ fontSize: 'var(--fs-sm)', padding: '2px 4px' }}
                              >
                                <option value="">+ cover…</option>
                                {users
                                  .filter(p => p.id !== u.id && !p.is_archived && !coverLinks.some(l => l.coverer_id === u.id && l.owner_id === p.id))
                                  .map(p => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
                              </select>
                            )}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px 8px', color: 'var(--text-muted)' }}>
                        {u.created_at ? new Date(u.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                      </td>
                      <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '6px' }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleToggleAdmin(u)}
                            disabled={busy || isSelf}
                            title={isSelf ? "Can't change your own admin status" : (u.is_admin ? 'Remove admin' : 'Make admin')}
                          >
                            {u.is_admin ? <ShieldOff size={14} /> : <ShieldCheck size={14} />}
                            {u.is_admin ? 'Demote' : 'Make admin'}
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => openResetPasswordModal(u)}
                            disabled={busy || !u.email || isSelf}
                            title={
                              isSelf ? "Use your own account settings to change your password"
                              : u.email ? `Set a new password for ${u.email}`
                              : 'No email on file'
                            }
                          >
                            <KeyRound size={14} /> Reset password
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleToggleArchive(u)}
                            disabled={busy || isSelf}
                            title={
                              isSelf ? "Can't archive yourself"
                              : u.is_archived ? 'Unarchive — restore access + leaderboards'
                              : 'Archive — keep data, hide from leaderboards, block login'
                            }
                          >
                            {u.is_archived
                              ? <><ArchiveRestore size={14} /> Unarchive</>
                              : <><Archive size={14} /> Archive</>}
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleRemove(u)}
                            disabled={busy || isSelf}
                            title={isSelf ? "Can't remove yourself" : 'Remove user'}
                            style={{ color: isSelf ? 'var(--text-muted)' : 'var(--danger)' }}
                          >
                            <Trash2 size={14} /> Remove
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {targetsUser && (
        <div
          onClick={() => !savingTargets && setTargetsUser(null)}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 1000
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'white', borderRadius: '10px', padding: '24px',
              width: '90%', maxWidth: '400px',
              boxShadow: '0 10px 25px rgba(0,0,0,0.2)'
            }}
          >
            <h2 style={{ margin: '0 0 6px', fontSize: '18px' }}>Outreach targets</h2>
            <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)', marginBottom: '16px' }}>
              {targetsUser.name || targetsUser.email}
              {targetsUser.email && <span style={{ color: 'var(--text-muted)' }}> · {targetsUser.email}</span>}
            </div>

            <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)', marginBottom: '6px' }}>
                  Daily target
                </label>
                <input
                  type="number" min="1" max="500"
                  value={targetsDaily}
                  onChange={(e) => setTargetsDaily(e.target.value)}
                  disabled={savingTargets}
                  style={{ width: '100%', padding: '10px 12px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)' }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)', marginBottom: '6px' }}>
                  Weekly target
                </label>
                <input
                  type="number" min="1" max="5000"
                  value={targetsWeekly}
                  onChange={(e) => setTargetsWeekly(e.target.value)}
                  disabled={savingTargets}
                  style={{ width: '100%', padding: '10px 12px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)' }}
                />
              </div>
            </div>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginBottom: '20px' }}>
              Drives their Dashboard daily ring, streak, and weekly bar. Takes effect immediately.
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button className="btn btn-secondary" onClick={() => setTargetsUser(null)} disabled={savingTargets}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleSaveTargets} disabled={savingTargets}>
                {savingTargets ? 'Saving…' : 'Save targets'}
              </button>
            </div>
          </div>
        </div>
      )}

      {resetTarget && (
        <div
          onClick={closeResetPasswordModal}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 1000
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'white', borderRadius: '10px', padding: '24px',
              width: '90%', maxWidth: '460px',
              boxShadow: '0 10px 25px rgba(0,0,0,0.2)'
            }}
          >
            <h2 style={{ margin: '0 0 6px', fontSize: '18px' }}>
              {resetApplied ? 'Password set' : 'Reset password'}
            </h2>
            <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)', marginBottom: '16px' }}>
              {resetTarget.name || resetTarget.email}
              <span style={{ color: 'var(--text-muted)' }}> · {resetTarget.email}</span>
            </div>

            <label style={{ display: 'block', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)', marginBottom: '6px' }}>
              New password
            </label>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
              <input
                type="text"
                value={resetPasswordValue}
                onChange={(e) => setResetPasswordValue(e.target.value)}
                disabled={resetting}
                style={{
                  flex: 1, padding: '10px 12px',
                  border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: 'var(--fs-md)'
                }}
              />
              <button
                className="btn btn-sm"
                onClick={() => setResetPasswordValue(generateTempPassword(16))}
                disabled={resetting}
                title="Generate a new random password"
              >
                Regenerate
              </button>
              <button
                className="btn btn-sm"
                onClick={copyResetPassword}
                disabled={!resetPasswordValue}
              >
                Copy
              </button>
            </div>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginBottom: '20px' }}>
              {resetApplied ? (
                <>Password applied. Copy and share it with {resetTarget.name || resetTarget.email} — they can change it after signing in.</>
              ) : (
                <>Share this password with them after you save. They can change it from their account once signed in.</>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button className="btn btn-secondary" onClick={closeResetPasswordModal} disabled={resetting}>
                {resetApplied ? 'Close' : 'Cancel'}
              </button>
              {!resetApplied && (
                <button
                  className="btn btn-primary"
                  onClick={handleApplyResetPassword}
                  disabled={resetting || resetPasswordValue.length < 8}
                >
                  {resetting ? 'Saving…' : 'Set password'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Admin
