import { useState, useEffect, useMemo, useRef } from 'react'
import { getPartners, createPartner, updatePartner, movePartner, deletePartner, getPartnerCheckins } from '../lib/crm-api'
import { useApp } from '../App'
import { Link } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { useSessionState } from '../hooks/useSessionState'
import { useIsMobileDevice } from '../hooks/useIsMobileDevice'
import { Plus, Search, Trash2, ExternalLink, Linkedin, AlertCircle, ChevronDown, ChevronUp } from 'lucide-react'
import { isLinkedInUrl, nameFromLinkedInUrl } from '../lib/linkedin'
import { runBulk } from '../lib/bulkActions'
import { PARTNER_STAGES, categoryKeyFromLabel } from '../lib/partners'
import { BoardColumnHeader, BoardColumnEmpty } from '../components/BoardColumn'
import FollowUpBadge from '../components/FollowUpBadge'
import { daysUntil, followUpStatus } from '../lib/followUpBadge'
import PartnerCheckinForm from '../components/PartnerCheckinForm'
import { WORKING_WITH_OPTIONS, isCheckinDue, nextCheckinDate } from '../lib/partnerCheckins'
import { istToday } from '../lib/dateUtils'



const STAGES = PARTNER_STAGES

const CATEGORIES = [
  { key: 'creator', label: 'Creator', color: '#ec4899' },
  { key: 'community', label: 'Community', color: '#8b5cf6' },
  { key: 'investor', label: 'Investor', color: '#3b82f6' },
  { key: 'fund', label: 'Fund', color: '#06b6d4' },
  { key: 'podcast', label: 'Podcast', color: '#f59e0b' },
  { key: 'media', label: 'Media', color: '#ef4444' },
  { key: 'competitor', label: 'Competitor', color: '#6b7280' },
  { key: 'adjacent_industry', label: 'Adjacent Industry', color: '#14b8a6' },
  { key: 'professor', label: 'Professor', color: '#7c3aed' },
  { key: 'research_partner', label: 'Research Partner', color: '#0d9488' }
]

const CATEGORY_BY_KEY = Object.fromEntries(CATEGORIES.map(c => [c.key, c]))

// Title-case a category key for display.
function labelForCategory(key) {
  if (CATEGORY_BY_KEY[key]) return CATEGORY_BY_KEY[key].label
  return String(key || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
}

// Stable color from a string so custom categories get a consistent hue.
function colorForCategory(key) {
  if (CATEGORY_BY_KEY[key]) return CATEGORY_BY_KEY[key].color
  let h = 0
  for (let i = 0; i < (key || '').length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) >>> 0
  }
  return `hsl(${h % 360}, 55%, 48%)`
}

// Multi-select chip group. Click a chip to toggle whether the partner
// belongs to that category. The "+ Add" chip lets the user add a custom
// category — handed to onAddCustom so the parent can persist it across
// chips and the filter dropdown.
function CategoryChips({ value, onChange, available, onAddCustom, disabled = false }) {
  const arr = Array.isArray(value) ? value : []
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')

  function toggle(key) {
    if (disabled) return
    if (arr.includes(key)) onChange(arr.filter(k => k !== key))
    else onChange([...arr, key])
  }

  function commitDraft() {
    const key = categoryKeyFromLabel(draft)
    if (!key) {
      setAdding(false)
      setDraft('')
      return
    }
    if (onAddCustom) onAddCustom(key)
    if (!arr.includes(key)) onChange([...arr, key])
    setAdding(false)
    setDraft('')
  }

  return (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
      {available.map(key => {
        const selected = arr.includes(key)
        const color = colorForCategory(key)
        return (
          <button
            key={key}
            type="button"
            onClick={() => toggle(key)}
            disabled={disabled}
            style={{
              padding: '4px 10px',
              borderRadius: 'var(--radius-pill)',
              border: selected ? `1.5px solid ${color}` : '1px solid var(--border)',
              background: selected ? color + '22' : 'white',
              color: selected ? color : 'var(--text-muted)',
              fontSize: 'var(--fs-sm)',
              fontWeight: selected ? 600 : 500,
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled ? 0.6 : 1
            }}
          >
            {labelForCategory(key)}
          </button>
        )
      })}
      {adding ? (
        <input
          type="text"
          autoFocus
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commitDraft() }
            if (e.key === 'Escape') { setAdding(false); setDraft('') }
          }}
          placeholder="New category"
          maxLength={50}
          style={{
            padding: '4px 10px',
            borderRadius: 'var(--radius-pill)',
            border: '1px dashed var(--gray-400)',
            background: 'white',
            fontSize: 'var(--fs-sm)',
            outline: 'none',
            minWidth: '120px'
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={disabled}
          style={{
            padding: '4px 10px',
            borderRadius: 'var(--radius-pill)',
            border: '1px dashed var(--gray-400)',
            background: 'white',
            color: 'var(--text-muted)',
            fontSize: 'var(--fs-sm)',
            fontWeight: 500,
            cursor: disabled ? 'not-allowed' : 'pointer'
          }}
        >
          + Add
        </button>
      )}
    </div>
  )
}

function PartnersBoard() {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const peopleById = useMemo(
    () => Object.fromEntries((people || []).map(p => [p.id, p])),
    [people]
  )
  const isMobile = useIsMobileDevice()
  const [partners, setPartners] = useState([])
  const loadedScopeRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [editingPartner, setEditingPartner] = useState(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [draggedPartner, setDraggedPartner] = useState(null)
  // When the user clicks a "follow-ups due" partner from the alert banner,
  // the page filters to just that set so they can work through them.
  const [showOnlyDue, setShowOnlyDue] = useSessionState('pb:showOnlyDue', false)
  const [dueExpanded, setDueExpanded] = useSessionState('pb:dueExpanded', false)

  const [searchQuery, setSearchQuery] = useSessionState('pb:searchQuery', '')
  const [categoryFilter, setCategoryFilter] = useSessionState('pb:categoryFilter', 'all')
  // Owner (Dev, 2026-12-10): all · mine · unowned · one person's id.
  const [ownerFilter, setOwnerFilter] = useSessionState('pb:ownerFilter', 'all')
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkStage, setBulkStage] = useState('')

  // LinkedIn quick-add: paste a profile URL, toggle one or more categories,
  // hit Add. Multi-select so a contact can be both e.g. Creator + Podcast.
  const [quickUrl, setQuickUrl] = useState('')
  const [quickCategories, setQuickCategories] = useSessionState('pb:quickCategories', ['creator'])
  const [quickAdding, setQuickAdding] = useState(false)

  // Custom categories the user added in this browser. Persisted to session
  // so they survive page reloads even before they're attached to a partner.
  // The full chip list = built-in + categories actually in use on partners
  // + recently-added customs.
  const [customCategories, setCustomCategories] = useSessionState('pb:customCategories', [])

  function registerCustomCategory(key) {
    if (!key || CATEGORY_BY_KEY[key]) return
    setCustomCategories(prev => prev.includes(key) ? prev : [...prev, key])
  }

  const availableCategories = useMemo(() => {
    const seen = new Set(CATEGORIES.map(c => c.key))
    const out = CATEGORIES.map(c => c.key)
    for (const p of partners) {
      for (const k of (p.categories || [])) {
        if (!seen.has(k)) { seen.add(k); out.push(k) }
      }
    }
    for (const k of customCategories) {
      if (!seen.has(k)) { seen.add(k); out.push(k) }
    }
    return out
  }, [partners, customCategories])

  useEffect(() => {
    loadPartners()
  }, [currentPerson?.id])

  async function loadPartners() {
    if (!currentPerson?.id) return
    // Spinner on the first load only. A refresh after a save or bulk action
    // keeps the board on screen instead of blanking it (Nov 2026).
    if (!loadedScopeRef.current) setLoading(true)
    try {
      const data = await getPartners()
      setPartners(data)
      loadedScopeRef.current = true
    } catch (err) {
      console.error('Failed to load partners:', err)
      toast.error('Failed to load partners')
    } finally {
      setLoading(false)
    }
  }

  // Partners whose follow-up date is today or earlier, sorted oldest first
  // so the most-overdue surface at the top of the alert banner.
  const dueFollowUps = useMemo(() => {
    return partners
      .filter(p => {
        if (p.stage === 'passed' || p.stage === 'active_partner') return false
        const days = daysUntil(p.next_follow_up_date)
        return days !== null && days <= 0
      })
      .sort((a, b) => String(a.next_follow_up_date).localeCompare(String(b.next_follow_up_date)))
  }, [partners])

  const filteredPartners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const dueIds = new Set(dueFollowUps.map(p => p.id))
    return partners.filter(p => {
      if (showOnlyDue && !dueIds.has(p.id)) return false
      if (categoryFilter !== 'all' && !(p.categories || []).includes(categoryFilter)) return false
      if (ownerFilter === 'mine' && p.assigned_to !== currentPerson?.id) return false
      if (ownerFilter === 'unowned' && p.assigned_to != null) return false
      if (!['all', 'mine', 'unowned'].includes(ownerFilter) && String(p.assigned_to) !== String(ownerFilter)) return false
      if (!q) return true
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.handle || '').toLowerCase().includes(q) ||
        (p.company_name || '').toLowerCase().includes(q) ||
        (p.industry || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q)
      )
    })
  }, [partners, searchQuery, categoryFilter, ownerFilter, currentPerson, showOnlyDue, dueFollowUps])

  function partnersInStage(stage) {
    return filteredPartners.filter(p => p.stage === stage)
  }

  // Drop any selected id that's scrolled out of the filtered set.
  useEffect(() => {
    const visible = new Set(filteredPartners.map(p => p.id))
    setSelectedIds(prev => {
      const next = new Set([...prev].filter(id => visible.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [filteredPartners])

  function toggleSelect(id) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    const ids = filteredPartners.map(p => p.id)
    setSelectedIds(prev => {
      const allSelected = ids.length > 0 && ids.every(id => prev.has(id))
      return allSelected ? new Set() : new Set(ids)
    })
  }

  async function handleBulkStageMove() {
    if (!selectedIds.size || !bulkStage) return
    setBulkBusy(true)
    try {
      const targets = filteredPartners.filter(p => selectedIds.has(p.id))
      const { succeeded, failed } = await runBulk(targets, p => movePartner(p.id, bulkStage))
      toast.success(`Moved ${succeeded.length} partner${succeeded.length === 1 ? '' : 's'}`)
      if (failed.length) toast.error(`${failed.length} failed to move`)
      setSelectedIds(new Set())
      setBulkStage('')
      await loadPartners()
    } catch (err) {
      console.error('Bulk stage move failed:', err)
      toast.error('Bulk move failed: ' + err.message)
    } finally {
      setBulkBusy(false)
    }
  }

  async function handleBulkDelete() {
    if (!selectedIds.size) return
    if (!confirm(`Delete ${selectedIds.size} partner${selectedIds.size === 1 ? '' : 's'}? This cannot be undone.`)) return
    setBulkBusy(true)
    try {
      const targets = filteredPartners.filter(p => selectedIds.has(p.id))
      const { succeeded, failed } = await runBulk(targets, p => deletePartner(p.id))
      toast.success(`Deleted ${succeeded.length} partner${succeeded.length === 1 ? '' : 's'}`)
      if (failed.length) toast.error(`${failed.length} failed to delete`)
      setSelectedIds(new Set())
      await loadPartners()
    } catch (err) {
      console.error('Bulk delete failed:', err)
      toast.error('Bulk delete failed: ' + err.message)
    } finally {
      setBulkBusy(false)
    }
  }

  function handleDragStart(e, partner) {
    setDraggedPartner(partner)
    e.dataTransfer.effectAllowed = 'move'
  }

  function handleDragOver(e) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }

  async function handleDrop(e, newStage) {
    e.preventDefault()
    if (!draggedPartner || draggedPartner.stage === newStage) {
      setDraggedPartner(null)
      return
    }
    const prev = partners
    setPartners(prev.map(p => p.id === draggedPartner.id ? { ...p, stage: newStage } : p))
    setDraggedPartner(null)
    try {
      await movePartner(draggedPartner.id, newStage)
    } catch (err) {
      console.error('Failed to move partner:', err)
      toast.error('Failed to move partner')
      setPartners(prev)
    }
  }

  async function handleQuickAdd(e) {
    e.preventDefault()
    const url = quickUrl.trim()
    if (!url || quickAdding) return
    if (!isLinkedInUrl(url)) {
      toast.warn('That doesn\'t look like a LinkedIn URL')
      return
    }
    if (!quickCategories.length) {
      toast.warn('Pick at least one category')
      return
    }
    if (!currentPerson?.id) {
      toast.error('Please wait — loading user info')
      return
    }
    setQuickAdding(true)
    try {
      const guessed = nameFromLinkedInUrl(url) || ''
      // A single-word slug like "finneganstewart" can't be cleanly split
      // into first + last, so leave the name blank and surface the edit
      // modal — easier than letting the user fix an ugly name later.
      const looksUseful = guessed.trim().split(/\s+/).length >= 2
      const name = looksUseful ? guessed : ''
      const created = await createPartner({
        name: name || 'New Partner',
        categories: quickCategories,
        stage: 'potential',
        url
      }, currentPerson.id)
      setPartners(prev => [created, ...prev])
      setQuickUrl('')
      if (looksUseful) {
        toast.success(`Added ${name}`)
      } else {
        toast.info('Added — fill in the name')
        setEditingPartner(created)
      }
    } catch (err) {
      console.error('Failed to quick-add partner:', err)
      toast.error('Failed to add: ' + err.message)
    } finally {
      setQuickAdding(false)
    }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this partner?')) return
    const prev = partners
    setPartners(prev.filter(p => p.id !== id))
    try {
      await deletePartner(id)
      toast.success('Partner deleted')
    } catch (err) {
      console.error('Failed to delete partner:', err)
      toast.error('Failed to delete')
      setPartners(prev)
    }
  }

  return (
    <div className="page-container">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <div>
          <h1 style={{ margin: 0 }}>Partners</h1>
          <p style={{ color: 'var(--text-muted)', margin: '4px 0 0 0' }}>Shared team pipeline for partnership outreach</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {/* The monthly partner email, tracked (Dev, 2026-12-10) */}
          <Link to="/partners/emails" className="btn btn-secondary">Partner emails</Link>
          <button className="btn btn-primary" onClick={() => setShowAddForm(true)}>
            <Plus size={16} /> Add Partner
          </button>
        </div>
      </div>

      <form
        onSubmit={handleQuickAdd}
        className="card"
        style={{ padding: '12px 16px', marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}
      >
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <Linkedin size={16} style={{ color: '#0a66c2', flexShrink: 0 }} />
          <input
            type="url"
            placeholder="Paste LinkedIn URL to quick-add..."
            value={quickUrl}
            onChange={e => setQuickUrl(e.target.value)}
            className="form-control"
            style={{ flex: 1, fontSize: 'var(--fs-base)' }}
            disabled={quickAdding}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={quickAdding || !quickUrl.trim() || !quickCategories.length}
          >
            {quickAdding ? 'Adding...' : 'Add'}
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Categories
          </span>
          <CategoryChips
            value={quickCategories}
            onChange={setQuickCategories}
            available={availableCategories}
            onAddCustom={registerCustomCategory}
            disabled={quickAdding}
          />
        </div>
      </form>

      <div className="card" style={{ padding: '12px 16px', marginBottom: '16px', display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 240px', minWidth: '200px' }}>
          <Search size={16} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder="Search by name, handle, or notes..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="form-control"
            style={{ paddingLeft: '34px', fontSize: 'var(--fs-base)' }}
          />
        </div>

        <select
          value={categoryFilter}
          onChange={e => setCategoryFilter(e.target.value)}
          className="form-control"
          style={{ width: 'auto', fontSize: 'var(--fs-base)' }}
        >
          <option value="all">All Categories</option>
          {availableCategories.map(key => (
            <option key={key} value={key}>{labelForCategory(key)}</option>
          ))}
        </select>

        <select
          value={ownerFilter}
          onChange={e => setOwnerFilter(e.target.value)}
          className="form-control"
          style={{ width: 'auto', fontSize: 'var(--fs-base)' }}
          aria-label="Filter by owner"
        >
          <option value="all">All owners</option>
          <option value="mine">My partners</option>
          <option value="unowned">No owner</option>
          {(people || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>

        <button className="btn btn-sm btn-secondary" onClick={toggleSelectAll} disabled={filteredPartners.length === 0}>
          {filteredPartners.length > 0 && filteredPartners.every(p => selectedIds.has(p.id)) ? 'Deselect all' : 'Select all shown'}
        </button>

        <div style={{ marginLeft: 'auto', fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text)' }}>{filteredPartners.length}</strong> shown
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div
          className="card"
          style={{
            padding: '10px 16px', marginBottom: '16px', display: 'flex',
            alignItems: 'center', justifyContent: 'space-between', gap: '12px',
            flexWrap: 'wrap', background: 'var(--primary-light)', border: '1px solid var(--primary-border-soft)',
            position: 'sticky', top: '8px', zIndex: 5
          }}
        >
          <span style={{ fontSize: 'var(--fs-md)', color: 'var(--primary-text)', fontWeight: 500 }}>
            {selectedIds.size} partner{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <select value={bulkStage} onChange={(e) => setBulkStage(e.target.value)} className="form-select" disabled={bulkBusy}>
              <option value="">Move to stage…</option>
              {STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <button className="btn btn-sm btn-primary" onClick={handleBulkStageMove} disabled={bulkBusy || !bulkStage}>
              Apply
            </button>
            <button className="btn btn-sm btn-danger" onClick={handleBulkDelete} disabled={bulkBusy}>
              <Trash2 size={14} /> Delete
            </button>
            <button className="btn btn-sm btn-secondary" onClick={() => setSelectedIds(new Set())} disabled={bulkBusy}>
              Clear
            </button>
          </div>
        </div>
      )}

      {dueFollowUps.length > 0 && (
        <div
          style={{
            background: '#fff7ed',
            border: '1px solid #fed7aa',
            borderRadius: 'var(--radius-md)',
            padding: '12px 14px',
            marginBottom: '16px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <AlertCircle size={16} style={{ color: '#c2410c' }} />
            <strong style={{ color: '#9a3412', fontSize: 'var(--fs-base)' }}>
              {dueFollowUps.length} follow-up{dueFollowUps.length === 1 ? '' : 's'} due
            </strong>
            <button
              onClick={() => setShowOnlyDue(v => !v)}
              style={{
                background: showOnlyDue ? '#c2410c' : 'white',
                color: showOnlyDue ? 'white' : '#c2410c',
                border: '1px solid #c2410c',
                borderRadius: 'var(--radius-pill)',
                padding: '3px 10px',
                fontSize: 'var(--fs-xs)',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {showOnlyDue ? 'Show all' : 'Show only due'}
            </button>
            <button
              onClick={() => setDueExpanded(v => !v)}
              style={{
                marginLeft: 'auto',
                background: 'none',
                border: 'none',
                color: '#9a3412',
                fontSize: 'var(--fs-sm)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              {dueExpanded ? 'Collapse' : 'Expand'}
              {dueExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>
          {dueExpanded && (
            <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {dueFollowUps.map(p => {
                const status = followUpStatus(p.next_follow_up_date)
                return (
                  <button
                    key={p.id}
                    onClick={() => setEditingPartner(p)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '10px',
                      padding: '6px 10px', textAlign: 'left',
                      background: 'white', border: '1px solid #fed7aa',
                      borderRadius: 'var(--radius)', cursor: 'pointer'
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 'var(--fs-base)', color: 'var(--text)' }}>{p.name}</span>
                    {status && <FollowUpBadge status={status} date={p.next_follow_up_date} />}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div className="loading-spinner" style={{ margin: '0 auto 12px' }}></div>
          Loading partners…
        </div>
      ) : isMobile ? (
        <MobilePartnerList
          stages={STAGES}
          partnersInStage={partnersInStage}
          onEdit={setEditingPartner}
          onDelete={handleDelete}
          onMove={async (partner, newStage) => {
            const prev = partners
            setPartners(prev.map(p => p.id === partner.id ? { ...p, stage: newStage } : p))
            try {
              await movePartner(partner.id, newStage)
            } catch (err) {
              console.error('Failed to move partner:', err)
              toast.error('Failed to move')
              setPartners(prev)
            }
          }}
        />
      ) : (
        <div style={{ display: 'flex', gap: '12px', overflowX: 'auto', paddingBottom: '8px' }}>
          {STAGES.map(stage => {
            const items = partnersInStage(stage.key)
            return (
              <div
                key={stage.key}
                onDragOver={handleDragOver}
                onDrop={e => handleDrop(e, stage.key)}
                style={{
                  flex: '0 0 280px',
                  background: 'var(--surface-subtle)',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px',
                  minHeight: '300px'
                }}
              >
                <BoardColumnHeader label={stage.label} color={stage.color} count={items.length} />

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {items.map(p => (
                    <PartnerCard
                      key={p.id}
                      partner={p}
                      creator={peopleById[p.created_by]}
                      owner={peopleById[p.assigned_to]}
                      onEdit={() => setEditingPartner(p)}
                      onDragStart={handleDragStart}
                      selected={selectedIds.has(p.id)}
                      onToggleSelect={() => toggleSelect(p.id)}
                    />
                  ))}
                  {items.length === 0 && (
                    <BoardColumnEmpty noun="partners" />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {(showAddForm || editingPartner) && (
        <PartnerForm
          partner={editingPartner}
          availableCategories={availableCategories}
          onAddCustomCategory={registerCustomCategory}
          onClose={() => { setShowAddForm(false); setEditingPartner(null) }}
          onSave={async (formData) => {
            try {
              if (editingPartner) {
                await updatePartner(editingPartner.id, formData)
                toast.success('Partner updated')
              } else {
                await createPartner(formData, currentPerson.id)
                toast.success('Partner added')
              }
              setShowAddForm(false)
              setEditingPartner(null)
              loadPartners()
            } catch (err) {
              console.error('Failed to save partner:', err)
              toast.error('Failed to save: ' + err.message)
            }
          }}
        />
      )}
    </div>
  )
}

function PartnerCard({ partner, creator, owner, onEdit, onDragStart, selected, onToggleSelect }) {
  const checkinDue = isCheckinDue(partner, istToday())
  const cats = (partner.categories || []).map(k => ({
    key: k,
    label: labelForCategory(k),
    color: colorForCategory(k)
  }))
  const followUp = followUpStatus(partner.next_follow_up_date)
  return (
    <div
      draggable
      onDragStart={(e) => onDragStart(e, partner)}
      onClick={onEdit}
      style={{
        background: 'white',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius)',
        padding: '10px 12px',
        cursor: 'grab',
        boxShadow: '0 1px 2px rgba(0,0,0,0.04)'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '4px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
          {onToggleSelect && (
            <input
              type="checkbox"
              checked={!!selected}
              onChange={onToggleSelect}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              aria-label={`Select ${partner.name || 'partner'}`}
              style={{ width: '14px', height: '14px', flexShrink: 0, cursor: 'pointer' }}
            />
          )}
          <div style={{ fontWeight: 600, fontSize: 'var(--fs-base)', color: 'var(--text)', lineHeight: 1.3 }}>
            {partner.name}
          </div>
        </div>
      </div>

      {partner.handle && (
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginBottom: '4px' }}>{partner.handle}</div>
      )}

      {(partner.company_name || partner.industry) && (
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginBottom: '4px' }}>
          {[partner.company_name, partner.industry].filter(Boolean).join(' · ')}
        </div>
      )}

      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginBottom: '4px' }}>
        {owner?.name ? <>Owner: <strong>{owner.name}</strong></> : <em>No owner</em>}
        {creator?.name && creator.id !== owner?.id && <span style={{ fontStyle: 'italic' }}> · added by {creator.name}</span>}
      </div>

      {(partner.working_with || []).length > 0 && (
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-2)', marginBottom: '4px' }}>
          {partner.working_with.join(' · ')}
        </div>
      )}

      {checkinDue && (
        <div style={{ fontSize: 'var(--fs-xs)', color: '#b45309', fontWeight: 500, marginBottom: '4px' }}>
          Quarterly check-in due {nextCheckinDate(partner) || 'now'}
        </div>
      )}

      {followUp && <FollowUpBadge status={followUp} date={partner.next_follow_up_date} className="fu-badge--card" />}

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
        {cats.map(c => (
          <span
            key={c.key}
            style={{
              fontSize: 'var(--fs-xs)',
              fontWeight: 600,
              padding: '2px 6px',
              borderRadius: 'var(--radius-pill)',
              background: c.color + '22',
              color: c.color
            }}
          >
            {c.label}
          </span>
        ))}
        {partner.audience_size && (
          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginLeft: '2px' }}>{partner.audience_size}</span>
        )}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          {partner.linkedin_url && (
            <a
              href={partner.linkedin_url}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              style={{ color: '#0a66c2' }}
              title={partner.linkedin_url}
            >
              <Linkedin size={11} />
            </a>
          )}
          {partner.url && (
            <a
              href={partner.url}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              style={{ color: 'var(--text-muted)' }}
              title={partner.url}
            >
              <ExternalLink size={11} />
            </a>
          )}
        </span>
      </div>
    </div>
  )
}

// Mobile layout: stacked stage sections instead of a horizontal kanban,
// since side-scrolling 5 columns on a phone is unusable. Drag-to-move is
// replaced with a Stage select on each card so touch users can advance
// partners through the pipeline.
function MobilePartnerList({ stages, partnersInStage, onEdit, onDelete, onMove }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {stages.map(stage => {
        const items = partnersInStage(stage.key)
        if (items.length === 0) return null
        return (
          <div key={stage.key}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', padding: '0 4px' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: stage.color }} />
              <strong style={{ fontSize: 'var(--fs-base)', color: 'var(--text)' }}>{stage.label}</strong>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>{items.length}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {items.map(p => (
                <MobilePartnerCard
                  key={p.id}
                  partner={p}
                  stages={stages}
                  onEdit={() => onEdit(p)}
                  onDelete={() => onDelete(p.id)}
                  onMove={(newStage) => onMove(p, newStage)}
                />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function MobilePartnerCard({ partner, stages, onEdit, onDelete, onMove }) {
  const cats = (partner.categories || []).map(k => ({
    key: k,
    label: labelForCategory(k),
    color: colorForCategory(k)
  }))
  const followUp = followUpStatus(partner.next_follow_up_date)
  return (
    <div
      onClick={onEdit}
      style={{
        background: 'white',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        padding: '12px 14px',
        boxShadow: '0 1px 2px rgba(0,0,0,0.04)'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '6px' }}>
        <div style={{ fontWeight: 600, fontSize: '15px', color: 'var(--text)', lineHeight: 1.3 }}>
          {partner.name}
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onDelete() }}
          title="Delete"
          style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
        >
          <Trash2 size={14} />
        </button>
      </div>

      {partner.handle && (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginBottom: '6px' }}>{partner.handle}</div>
      )}

      {followUp && <FollowUpBadge status={followUp} date={partner.next_follow_up_date} className="fu-badge--card" />}

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', marginBottom: '10px' }}>
        {cats.map(c => (
          <span
            key={c.key}
            style={{
              fontSize: 'var(--fs-xs)',
              fontWeight: 600,
              padding: '2px 8px',
              borderRadius: 'var(--radius-pill)',
              background: c.color + '22',
              color: c.color
            }}
          >
            {c.label}
          </span>
        ))}
        {partner.audience_size && (
          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginLeft: '4px' }}>{partner.audience_size}</span>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'space-between' }}>
        <select
          value={partner.stage}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => { e.stopPropagation(); onMove(e.target.value) }}
          style={{ flex: 1, fontSize: 'var(--fs-sm)', padding: '6px 8px' }}
        >
          {stages.map(s => (
            <option key={s.key} value={s.key}>Move to: {s.label}</option>
          ))}
        </select>
        {partner.url && (
          <a
            href={partner.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            style={{ color: 'var(--text-muted)', padding: '6px' }}
          >
            <ExternalLink size={14} />
          </a>
        )}
      </div>
    </div>
  )
}

function PartnerForm({ partner, onClose, onSave, availableCategories, onAddCustomCategory }) {
  const { currentPerson, people } = useApp()
  const [form, setForm] = useState({
    name: partner?.name || '',
    categories: Array.isArray(partner?.categories) && partner.categories.length
      ? partner.categories
      : ['creator'],
    stage: partner?.stage || 'potential',
    handle: partner?.handle || '',
    company_name: partner?.company_name || '',
    industry: partner?.industry || '',
    linkedin_url: partner?.linkedin_url || '',
    url: partner?.url || '',
    email: partner?.email || '',
    audience_size: partner?.audience_size || '',
    next_follow_up_date: partner?.next_follow_up_date || '',
    last_contact_date: partner?.last_contact_date || '',
    notes: partner?.notes || '',
    assigned_to: partner ? (partner.assigned_to ?? '') : (currentPerson?.id ?? ''),
    working_with: Array.isArray(partner?.working_with) ? partner.working_with : []
  })
  const [saving, setSaving] = useState(false)
  const [customWorkingWith, setCustomWorkingWith] = useState('')
  const [checkins, setCheckins] = useState([])
  const [showCheckin, setShowCheckin] = useState(false)

  useEffect(() => {
    if (!partner?.id) return
    getPartnerCheckins(partner.id).then(setCheckins).catch(() => setCheckins([]))
  }, [partner?.id])

  function toggleWorkingWith(label) {
    setForm(prev => ({
      ...prev,
      working_with: prev.working_with.includes(label)
        ? prev.working_with.filter(x => x !== label)
        : [...prev.working_with, label]
    }))
  }

  function addCustomWorkingWith() {
    const v = customWorkingWith.trim()
    if (v && !form.working_with.includes(v)) setForm(prev => ({ ...prev, working_with: [...prev.working_with, v] }))
    setCustomWorkingWith('')
  }

  function update(field, value) {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.name.trim()) return
    if (!form.categories.length) return
    setSaving(true)
    try {
      const payload = { ...form }
      if (!payload.next_follow_up_date) payload.next_follow_up_date = null
      if (!payload.last_contact_date) payload.last_contact_date = null
      payload.assigned_to = payload.assigned_to === '' || payload.assigned_to == null ? null : Number(payload.assigned_to)
      await onSave(payload)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-large" onClick={(e) => e.stopPropagation()}>
        <h2>{partner ? 'Edit Partner' : 'Add Partner'}</h2>
        <form onSubmit={handleSubmit}>
          <div className="form-row">
            <div className="form-group">
              <label>Name *</label>
              <input
                type="text"
                value={form.name}
                onChange={e => update('name', e.target.value)}
                placeholder="e.g. MKBHD, a16z, IndieHackers"
                required
                autoFocus
              />
            </div>
            <div className="form-group">
              <label>Handle</label>
              <input
                type="text"
                value={form.handle}
                onChange={e => update('handle', e.target.value)}
                placeholder="@username or channel name"
              />
            </div>
          </div>

          <div className="form-group">
            <label>Categories *</label>
            <CategoryChips
              value={form.categories}
              onChange={(next) => update('categories', next)}
              available={availableCategories}
              onAddCustom={onAddCustomCategory}
              disabled={saving}
            />
          </div>

          <div className="form-group">
            <label>Stage</label>
            <select value={form.stage} onChange={e => update('stage', e.target.value)}>
              {STAGES.map(s => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Company Name</label>
              <input
                type="text"
                value={form.company_name}
                onChange={e => update('company_name', e.target.value)}
                placeholder="Company / org name"
              />
            </div>
            <div className="form-group">
              <label>Industry</label>
              <input
                type="text"
                value={form.industry}
                onChange={e => update('industry', e.target.value)}
                placeholder="e.g. Fintech, Media, SaaS"
              />
            </div>
          </div>

          <div className="form-group">
            <label>LinkedIn</label>
            <input
              type="url"
              value={form.linkedin_url}
              onChange={e => update('linkedin_url', e.target.value)}
              placeholder="https://linkedin.com/in/..."
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>URL</label>
              <input
                type="url"
                value={form.url}
                onChange={e => update('url', e.target.value)}
                placeholder="https://..."
              />
            </div>
            <div className="form-group">
              <label>Email</label>
              <input
                type="email"
                value={form.email}
                onChange={e => update('email', e.target.value)}
                placeholder="contact@example.com"
              />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Audience Size</label>
              <input
                type="text"
                value={form.audience_size}
                onChange={e => update('audience_size', e.target.value)}
                placeholder="e.g. 50K subs, 200K followers"
              />
            </div>
            <div className="form-group">
              <label>Last Contact</label>
              <input
                type="date"
                value={form.last_contact_date}
                onChange={e => update('last_contact_date', e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label>Next Follow-up</label>
            <input
              type="date"
              value={form.next_follow_up_date}
              onChange={e => update('next_follow_up_date', e.target.value)}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Owner</label>
              <select value={form.assigned_to} onChange={e => update('assigned_to', e.target.value)}>
                <option value="">No owner</option>
                {(people || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <small style={{ color: 'var(--text-muted)' }}>Who brought them in and keeps in touch</small>
            </div>
          </div>

          <div className="form-group">
            <label>How else we work with them</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {[...WORKING_WITH_OPTIONS, ...form.working_with.filter(x => !WORKING_WITH_OPTIONS.includes(x))].map(label => (
                <button
                  key={label}
                  type="button"
                  className={`btn btn-sm ${form.working_with.includes(label) ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => toggleWorkingWith(label)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
              <input
                type="text"
                value={customWorkingWith}
                onChange={e => setCustomWorkingWith(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustomWorkingWith() } }}
                placeholder="Something else? Type it and press Enter"
                style={{ flex: 1 }}
              />
            </div>
          </div>

          <div className="form-group">
            <label>Notes</label>
            <textarea
              value={form.notes}
              onChange={e => update('notes', e.target.value)}
              rows={4}
              placeholder="Why this partner, conversation history, etc."
            />
          </div>

          {partner?.id && (
            <div className="form-group">
              <label>Quarterly check-ins</label>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginBottom: '6px' }}>
                Next one due {nextCheckinDate({ ...partner, next_follow_up_date: form.next_follow_up_date, last_contact_date: form.last_contact_date }) || 'now'}.
                Ask how they are doing, whether they have been seeing our mandates, and anything interesting.
              </div>
              {!showCheckin && (
                <button type="button" className="btn btn-sm btn-secondary" onClick={() => setShowCheckin(true)}>Log a check-in</button>
              )}
              {showCheckin && (
                <PartnerCheckinForm
                  partner={partner}
                  currentPersonId={currentPerson?.id}
                  onCancel={() => setShowCheckin(false)}
                  onSaved={async (updated) => {
                    setShowCheckin(false)
                    if (updated) setForm(prev => ({ ...prev, last_contact_date: updated.last_contact_date || '', next_follow_up_date: updated.next_follow_up_date || '' }))
                    setCheckins(await getPartnerCheckins(partner.id).catch(() => checkins))
                  }}
                />
              )}
              {checkins.length > 0 && (
                <ul style={{ margin: '8px 0 0', paddingLeft: '18px', fontSize: 'var(--fs-sm)' }}>
                  {checkins.map(c => (
                    <li key={c.id} style={{ marginBottom: '4px', whiteSpace: 'pre-wrap' }}>
                      <strong>{String(c.created_at).slice(0, 10)}</strong>
                      {c.person_id && ` · ${(people || []).find(p => p.id === c.person_id)?.name || 'someone'}`}: {c.note}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving || !form.name.trim() || !form.categories.length}
            >
              {saving ? 'Saving...' : partner ? 'Update' : 'Add Partner'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default PartnersBoard
