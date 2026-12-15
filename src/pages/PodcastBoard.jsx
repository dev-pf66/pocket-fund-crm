import { useState, useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { getPodcastPipeline, createPodcastGuest, updatePodcastGuest, movePodcastGuest } from '../lib/crm-api'
import { useApp } from '../App'
import { useToast } from '../components/Toast'
import { useSessionState } from '../hooks/useSessionState'
import { useIsMobileDevice } from '../hooks/useIsMobileDevice'
import { Plus, Search, Calendar, AlertCircle, ChevronDown, ChevronUp, Linkedin, PlayCircle } from 'lucide-react'
import { runBulk } from '../lib/bulkActions'
import { PODCAST_STAGES, PODCAST_CHANNELS } from '../lib/pipelines'
import { BoardColumnHeader, BoardColumnEmpty } from '../components/BoardColumn'
import FollowUpBadge from '../components/FollowUpBadge'
import { daysUntil, followUpStatus } from '../lib/followUpBadge'
import { istToday } from '../lib/dateUtils'
import {
  STANDING_REMINDER_STAGES, stageStamps, needsRecordingDate, checkInUpdates,
  isUnpublished, podcastPlanNumbers, monthLabel, podcastCadence,
} from '../lib/podcastPolicy'

// Podcast guests (Inside Micro PE). Dev, 2026-12-15: everyone we reached out
// to, who replied, who is booked, who is done, and the guests who are
// potential clients we want to stay in touch with.
//
// Same board pattern as the Italy pipeline, minus delete: a guest who says no
// moves to Passed (Dev's never-delete rule; the table has no DELETE policy).
const STAGES = PODCAST_STAGES
const CHANNEL_BY_KEY = Object.fromEntries(PODCAST_CHANNELS.map(c => [c.key, c]))

// A no needs no follow-up nudge. Stay in touch does: that is its whole point.
const TERMINAL_STAGES = new Set(['passed'])

function initials(name) {
  return (name || '').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() || '?'
}

function PodcastBoard() {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const isMobile = useIsMobileDevice()
  const [guests, setGuests] = useState([])
  const loadedRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [editingGuest, setEditingGuest] = useState(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [dragged, setDragged] = useState(null)
  const [showOnlyDue, setShowOnlyDue] = useSessionState('pb:showOnlyDue', false)
  const [dueExpanded, setDueExpanded] = useSessionState('pb:dueExpanded', false)
  const [searchQuery, setSearchQuery] = useSessionState('pb:searchQuery', '')
  const [channelFilter, setChannelFilter] = useSessionState('pb:channelFilter', '')
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkAssignee, setBulkAssignee] = useState('')
  const [bulkStage, setBulkStage] = useState('')

  const peopleById = useMemo(
    () => Object.fromEntries((people || []).map(p => [p.id, p])),
    [people]
  )

  useEffect(() => {
    loadGuests()
  }, [])

  async function loadGuests() {
    if (!loadedRef.current) setLoading(true)
    try {
      const data = await getPodcastPipeline()
      setGuests(data)
      loadedRef.current = true
    } catch (err) {
      console.error('Failed to load podcast pipeline:', err)
      toast.error('Failed to load podcast pipeline')
    } finally {
      setLoading(false)
    }
  }

  const dueFollowUps = useMemo(() => {
    return guests
      .filter(g => {
        if (TERMINAL_STAGES.has(g.stage)) return false
        const days = daysUntil(g.next_follow_up_date)
        return days !== null && days <= 0
      })
      .sort((a, b) => String(a.next_follow_up_date).localeCompare(String(b.next_follow_up_date)))
  }, [guests])

  const channelCounts = useMemo(() => {
    const counts = Object.fromEntries(PODCAST_CHANNELS.map(c => [c.key, 0]))
    for (const g of guests) if (counts[g.channel] !== undefined) counts[g.channel]++
    return counts
  }, [guests])

  const plan = useMemo(() => podcastPlanNumbers(guests, istToday()), [guests])
  const cadence = useMemo(() => podcastCadence(guests, istToday()), [guests])

  const filteredGuests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const dueIds = new Set(dueFollowUps.map(g => g.id))
    return guests.filter(g => {
      if (showOnlyDue && !dueIds.has(g.id)) return false
      if (channelFilter && g.channel !== channelFilter) return false
      if (!q) return true
      return ['name', 'company_name', 'role', 'location', 'episode_angle', 'notes']
        .some(f => String(g[f] || '').toLowerCase().includes(q))
    })
  }, [guests, searchQuery, showOnlyDue, dueFollowUps, channelFilter])

  function guestsInStage(stage) {
    return filteredGuests.filter(g => g.stage === stage)
  }

  useEffect(() => {
    const visible = new Set(filteredGuests.map(g => g.id))
    setSelectedIds(prev => {
      const next = new Set([...prev].filter(id => visible.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [filteredGuests])

  function toggleSelect(id) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    const ids = filteredGuests.map(g => g.id)
    setSelectedIds(prev => {
      const allSelected = ids.length > 0 && ids.every(id => prev.has(id))
      return allSelected ? new Set() : new Set(ids)
    })
  }

  async function handleBulk(fn, verb, reset) {
    if (!selectedIds.size) return
    setBulkBusy(true)
    try {
      const targets = filteredGuests.filter(g => selectedIds.has(g.id))
      const { succeeded, failed } = await runBulk(targets, fn)
      toast.success(`${verb} ${succeeded.length} guest${succeeded.length === 1 ? '' : 's'}`)
      if (failed.length) toast.error(`${failed.length} failed`)
      setSelectedIds(new Set())
      reset()
      await loadGuests()
    } catch (err) {
      console.error('Bulk action failed:', err)
      toast.error('Bulk action failed: ' + err.message)
    } finally {
      setBulkBusy(false)
    }
  }

  function handleDragStart(e, guest) {
    setDragged(guest)
    e.dataTransfer.effectAllowed = 'move'
  }

  function handleDragOver(e) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }

  async function handleMove(guest, newStage) {
    if (!guest || guest.stage === newStage) return
    const prev = guests
    const stamps = stageStamps(guest, newStage, istToday())
    setGuests(prev.map(g => g.id === guest.id ? { ...g, ...stamps, stage: newStage } : g))
    try {
      const saved = await movePodcastGuest(guest.id, newStage, guest)
      setGuests(cur => cur.map(g => g.id === saved.id ? saved : g))
      // Booked means a date is agreed: ask for it straight away.
      if (needsRecordingDate(guest, newStage)) {
        toast.info('Booked: add the recording date')
        setEditingGuest(saved)
      }
    } catch (err) {
      console.error('Failed to move guest:', err)
      toast.error('Failed to move')
      setGuests(prev)
    }
  }

  async function handleCheckIn(guest) {
    try {
      await updatePodcastGuest(guest.id, checkInUpdates(istToday()))
      toast.success(`Checked in with ${guest.name}, next in 30 days`)
      loadGuests()
    } catch (err) {
      console.error('Check-in failed:', err)
      toast.error('Failed to save check-in')
    }
  }

  async function handleDrop(e, newStage) {
    e.preventDefault()
    const g = dragged
    setDragged(null)
    await handleMove(g, newStage)
  }

  return (
    <div className="page-container">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <div>
          <h1 style={{ margin: 0 }}>Podcast</h1>
          <p style={{ color: 'var(--text-muted)', margin: '4px 0 0 0' }}>Inside Micro PE guests: who we reached out to, who replied, who is booked, who is done, and who to stay in touch with</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowAddForm(true)}>
          <Plus size={16} /> Add Guest
        </button>
      </div>

      <PlanStrip plan={plan} cadence={cadence} />

      <div className="card" style={{ padding: '12px 16px', marginBottom: '16px', display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 240px', minWidth: '200px' }}>
          <Search size={16} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder="Search by name, company, episode or notes..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="form-control"
            style={{ paddingLeft: '34px', fontSize: 'var(--fs-base)' }}
          />
        </div>
        <select value={channelFilter} onChange={e => setChannelFilter(e.target.value)} className="form-select" style={{ fontSize: 'var(--fs-base)' }}>
          <option value="">All channels</option>
          {PODCAST_CHANNELS.map(c => (
            <option key={c.key} value={c.key}>{c.label} ({channelCounts[c.key] || 0})</option>
          ))}
        </select>
        <button className="btn btn-sm btn-secondary" onClick={toggleSelectAll} disabled={filteredGuests.length === 0}>
          {filteredGuests.length > 0 && filteredGuests.every(g => selectedIds.has(g.id)) ? 'Deselect all' : 'Select all shown'}
        </button>
        <div style={{ marginLeft: 'auto', fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text)' }}>{filteredGuests.length}</strong> shown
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
            {selectedIds.size} guest{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <select value={bulkAssignee} onChange={(e) => setBulkAssignee(e.target.value)} className="form-select" disabled={bulkBusy}>
              <option value="">Reassign to…</option>
              {(people || []).map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
            <button
              className="btn btn-sm btn-primary"
              disabled={bulkBusy || !bulkAssignee}
              onClick={() => handleBulk(g => updatePodcastGuest(g.id, { assigned_to: parseInt(bulkAssignee, 10) }), 'Reassigned', () => setBulkAssignee(''))}
            >
              Apply
            </button>
            <select value={bulkStage} onChange={(e) => setBulkStage(e.target.value)} className="form-select" disabled={bulkBusy}>
              <option value="">Move to stage…</option>
              {STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <button
              className="btn btn-sm btn-primary"
              disabled={bulkBusy || !bulkStage}
              onClick={() => handleBulk(g => movePodcastGuest(g.id, bulkStage, g), 'Moved', () => setBulkStage(''))}
            >
              Apply
            </button>
            <button className="btn btn-sm btn-secondary" onClick={() => setSelectedIds(new Set())} disabled={bulkBusy}>
              Clear
            </button>
          </div>
        </div>
      )}

      {dueFollowUps.length > 0 && (
        <div style={{ background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', borderRadius: 'var(--radius-md)', padding: '12px 14px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <AlertCircle size={16} style={{ color: 'var(--warning-text)' }} />
            <strong style={{ color: 'var(--warning-text-strong)', fontSize: 'var(--fs-base)' }}>
              {dueFollowUps.length} follow-up{dueFollowUps.length === 1 ? '' : 's'} due
            </strong>
            <button
              onClick={() => setShowOnlyDue(v => !v)}
              style={{
                background: showOnlyDue ? 'var(--warning-text)' : 'white', color: showOnlyDue ? 'white' : 'var(--warning-text)',
                border: '1px solid var(--warning-text)', borderRadius: 'var(--radius-pill)', padding: '3px 10px',
                fontSize: 'var(--fs-xs)', fontWeight: 600, cursor: 'pointer'
              }}
            >
              {showOnlyDue ? 'Show all' : 'Show only due'}
            </button>
            <button
              onClick={() => setDueExpanded(v => !v)}
              style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--warning-text-strong)', fontSize: 'var(--fs-sm)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              {dueExpanded ? 'Collapse' : 'Expand'}
              {dueExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>
          {dueExpanded && (
            <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {dueFollowUps.map(g => {
                const status = followUpStatus(g.next_follow_up_date)
                return (
                  <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      onClick={() => setEditingGuest(g)}
                      style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 10px', textAlign: 'left', background: 'white', border: '1px solid var(--warning-border)', borderRadius: 'var(--radius)', cursor: 'pointer' }}
                    >
                      <span style={{ fontWeight: 600, fontSize: 'var(--fs-base)', color: 'var(--text)' }}>{g.name}</span>
                      {g.company_name && <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>{g.company_name}</span>}
                      {status && <FollowUpBadge status={status} date={g.next_follow_up_date} />}
                    </button>
                    {STANDING_REMINDER_STAGES.includes(g.stage) && (
                      <button className="btn btn-sm btn-secondary" onClick={() => handleCheckIn(g)} title="Log the check-in and set the next one 30 days out">
                        Checked in, next in 30d
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div className="loading-spinner" style={{ margin: '0 auto 12px' }}></div>
          Loading podcast pipeline…
        </div>
      ) : isMobile ? (
        <MobileGuestList
          stages={STAGES}
          guestsInStage={guestsInStage}
          peopleById={peopleById}
          onEdit={setEditingGuest}
          onMove={handleMove}
        />
      ) : (
        <div style={{ display: 'flex', gap: '12px', overflowX: 'auto', paddingBottom: '8px' }}>
          {STAGES.map(stage => {
            const items = guestsInStage(stage.key)
            return (
              <div
                key={stage.key}
                onDragOver={handleDragOver}
                onDrop={e => handleDrop(e, stage.key)}
                style={{ flex: '0 0 260px', background: 'var(--surface-subtle)', borderRadius: 'var(--radius-md)', padding: '12px', minHeight: '300px' }}
              >
                <BoardColumnHeader label={stage.label} color={stage.color} count={items.length} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {items.map(g => (
                    <GuestCard
                      key={g.id}
                      guest={g}
                      owner={peopleById[g.assigned_to]}
                      onEdit={() => setEditingGuest(g)}
                      onDragStart={handleDragStart}
                      selected={selectedIds.has(g.id)}
                      onToggleSelect={() => toggleSelect(g.id)}
                    />
                  ))}
                  {items.length === 0 && <BoardColumnEmpty noun="guests" />}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {(showAddForm || editingGuest) && (
        <GuestForm
          guest={editingGuest}
          people={people || []}
          onClose={() => { setShowAddForm(false); setEditingGuest(null) }}
          onSave={async (formData) => {
            try {
              if (editingGuest) {
                // A stage changed in the form fills in the same dates a drag would,
                // but never over a date typed into the form.
                const stamps = stageStamps(editingGuest, formData.stage, istToday())
                const filled = { ...formData }
                for (const [k, v] of Object.entries(stamps)) {
                  const typed = filled[k]
                  const untouched = typed == null || String(typed).slice(0, 10) === String(editingGuest[k] || '').slice(0, 10)
                  if (untouched) filled[k] = v
                }
                await updatePodcastGuest(editingGuest.id, filled)
                toast.success('Guest updated')
              } else {
                await createPodcastGuest(formData, currentPerson?.id)
                toast.success('Guest added')
              }
              setShowAddForm(false)
              setEditingGuest(null)
              loadGuests()
            } catch (err) {
              console.error('Failed to save guest:', err)
              toast.error('Failed to save: ' + err.message)
            }
          }}
        />
      )}
    </div>
  )
}

// The month's podcast numbers (podcastPolicy.podcastPlanNumbers). A target
// shows only where the month's plan sets one.
function PlanStrip({ plan, cadence }) {
  const tiles = [
    // One a week (Dev, 2026-12-15): weeks ahead with a recording booked.
    {
      label: `One a week: next ${cadence.ahead.length} weeks with a recording`,
      value: cadence.weeksCovered,
      target: cadence.ahead.length,
      hint: cadence.next[0] ? `Next: ${cadence.next[0].name}, ${cadence.next[0].recording_date}` : 'No recording booked',
    },
    { label: `Recorded in the last ${cadence.back.length} weeks`, value: cadence.recordedBack, target: cadence.back.length },
    { label: `Booked for ${monthLabel(plan.nextMonth)} (date agreed)`, value: plan.bookedNextMonth, target: plan.targets.bookedNextMonth },
    { label: `Published in ${monthLabel(plan.month)}`, value: plan.published, target: plan.targets.published },
    { label: 'Recorded, not published', value: plan.unpublished, warn: plan.unpublished > 0 },
  ]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '16px' }}>
      {tiles.map(t => {
        const behind = t.target != null && t.value < t.target
        return (
          <div key={t.label} className="card" style={{ padding: '12px 16px', borderLeft: `3px solid ${t.warn || behind ? 'var(--warning)' : 'var(--primary)'}` }}>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>{t.label}</div>
            <div style={{ fontSize: '22px', fontWeight: 700, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
              {t.value}
              {t.target != null && <span style={{ fontSize: 'var(--fs-base)', fontWeight: 500, color: 'var(--text-muted)' }}> / {t.target} target</span>}
            </div>
            {t.hint && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: '2px' }}>{t.hint}</div>}
          </div>
        )
      })}
    </div>
  )
}

function ChannelBadge({ channel }) {
  const c = CHANNEL_BY_KEY[channel]
  if (!c) return null
  return (
    <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 6px', borderRadius: 'var(--radius-pill)', background: 'var(--surface-subtle)', color: 'var(--text-muted)' }}>
      {c.label}
    </span>
  )
}

function GuestMeta({ guest }) {
  const line = [guest.role, guest.company_name, guest.location].filter(Boolean).join(' · ')
  return (
    <>
      {line && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginBottom: '4px' }}>{line}</div>}
      {guest.episode_angle && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text)', marginBottom: '4px' }}>{guest.episode_angle}</div>}
    </>
  )
}

function DateChips({ guest }) {
  const chips = [
    guest.reached_out_date && guest.stage === 'reached_out' && `Reached out ${guest.reached_out_date}`,
    guest.recording_date && (guest.stage === 'booked' ? `Recording ${guest.recording_date}` : `Recorded ${guest.recording_date}`),
    guest.published_date && `Published ${guest.published_date}`,
  ].filter(Boolean)
  const unpublished = isUnpublished(guest)
  if (!chips.length && !unpublished) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '6px' }}>
      {unpublished && (
        <span title="Recorded, no episode link or publish date yet" style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 6px', borderRadius: 'var(--radius-pill)', background: 'var(--warning-bg)', color: 'var(--warning-text-strong)' }}>
          Not published
        </span>
      )}
      {chips.map(t => (
        <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 6px', borderRadius: 'var(--radius-pill)', background: 'var(--primary-light)', color: 'var(--primary-strong)' }}>
          <Calendar size={10} /> {t}
        </span>
      ))}
    </div>
  )
}

function GuestLinks({ guest }) {
  const stop = (e) => e.stopPropagation()
  return (
    <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
      {guest.lead_id && (
        <Link to={`/leads/${guest.lead_id}`} onClick={stop} style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }} title="Open the CRM lead">
          Lead #{guest.lead_id}
        </Link>
      )}
      {guest.linkedin_url && (
        <a href={guest.linkedin_url} target="_blank" rel="noreferrer" onClick={stop} style={{ color: 'var(--text-muted)' }} title="LinkedIn">
          <Linkedin size={12} />
        </a>
      )}
      {guest.episode_url && (
        <a href={guest.episode_url} target="_blank" rel="noreferrer" onClick={stop} style={{ color: 'var(--text-muted)' }} title="Episode">
          <PlayCircle size={12} />
        </a>
      )}
    </span>
  )
}

function GuestCard({ guest, owner, onEdit, onDragStart, selected, onToggleSelect }) {
  const followUp = guest.stage === 'passed' ? null : followUpStatus(guest.next_follow_up_date)
  return (
    <div
      draggable
      onDragStart={(e) => onDragStart(e, guest)}
      onClick={onEdit}
      style={{ background: 'white', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '10px 12px', cursor: 'grab', boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
        <input
          type="checkbox"
          checked={!!selected}
          onChange={onToggleSelect}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          aria-label={`Select ${guest.name || 'guest'}`}
          style={{ width: '14px', height: '14px', flexShrink: 0, cursor: 'pointer' }}
        />
        <div style={{ fontWeight: 600, fontSize: 'var(--fs-base)', color: 'var(--text)', lineHeight: 1.3 }}>{guest.name}</div>
      </div>
      <GuestMeta guest={guest} />
      <DateChips guest={guest} />
      {followUp && <FollowUpBadge status={followUp} date={guest.next_follow_up_date} className="fu-badge--card" />}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        {owner && (
          <span title={owner.name} style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'white', background: 'var(--primary)', borderRadius: 'var(--radius-pill)', padding: '2px 6px' }}>
            {initials(owner.name)}
          </span>
        )}
        <ChannelBadge channel={guest.channel} />
        <GuestLinks guest={guest} />
      </div>
    </div>
  )
}

function MobileGuestList({ stages, guestsInStage, peopleById, onEdit, onMove }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {stages.map(stage => {
        const items = guestsInStage(stage.key)
        if (items.length === 0) return null
        return (
          <div key={stage.key}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', padding: '0 4px' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: stage.color }} />
              <strong style={{ fontSize: 'var(--fs-base)', color: 'var(--text)' }}>{stage.label}</strong>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>{items.length}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {items.map(g => (
                <div
                  key={g.id}
                  onClick={() => onEdit(g)}
                  style={{ background: 'white', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '12px 14px', boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}
                >
                  <div style={{ fontWeight: 600, fontSize: '15px', color: 'var(--text)', lineHeight: 1.3, marginBottom: '6px' }}>{g.name}</div>
                  <GuestMeta guest={g} />
                  <DateChips guest={g} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'space-between', marginTop: '8px' }}>
                    <select
                      value={g.stage}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => { e.stopPropagation(); onMove(g, e.target.value) }}
                      style={{ flex: 1, fontSize: 'var(--fs-sm)', padding: '6px 8px' }}
                    >
                      {stages.map(st => (
                        <option key={st.key} value={st.key}>Move to: {st.label}</option>
                      ))}
                    </select>
                    {peopleById[g.assigned_to] && (
                      <span title={peopleById[g.assigned_to].name} style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'white', background: 'var(--primary)', borderRadius: 'var(--radius-pill)', padding: '3px 7px' }}>
                        {initials(peopleById[g.assigned_to].name)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

const DATE_FIELDS = ['reached_out_date', 'recording_date', 'published_date', 'last_contact_date', 'next_follow_up_date']

function GuestForm({ guest, people, onClose, onSave }) {
  const [form, setForm] = useState({
    name: guest?.name || '',
    company_name: guest?.company_name || '',
    role: guest?.role || '',
    location: guest?.location || '',
    stage: guest?.stage || 'reached_out',
    channel: guest?.channel || '',
    email: guest?.email || '',
    linkedin_url: guest?.linkedin_url || '',
    lead_id: guest?.lead_id ? String(guest.lead_id) : '',
    episode_angle: guest?.episode_angle || '',
    episode_url: guest?.episode_url || '',
    reached_out_date: guest?.reached_out_date || '',
    recording_date: guest?.recording_date || '',
    published_date: guest?.published_date || '',
    last_contact_date: guest?.last_contact_date || '',
    next_follow_up_date: guest?.next_follow_up_date || '',
    assigned_to: guest?.assigned_to ? String(guest.assigned_to) : '',
    notes: guest?.notes || ''
  })
  const [saving, setSaving] = useState(false)

  function update(field, value) {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.name.trim()) return
    setSaving(true)
    try {
      const payload = { ...form }
      // Empty dates must be null for a DATE column, the FKs integer or null,
      // and an empty channel null for its CHECK.
      for (const k of DATE_FIELDS) if (!payload[k]) payload[k] = null
      payload.assigned_to = payload.assigned_to ? parseInt(payload.assigned_to, 10) : null
      payload.lead_id = payload.lead_id ? parseInt(payload.lead_id, 10) : null
      if (!payload.channel) payload.channel = null
      await onSave(payload)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-large" onClick={(e) => e.stopPropagation()}>
        <h2>{guest ? 'Edit Guest' : 'Add Guest'}</h2>
        <form onSubmit={handleSubmit}>
          <div className="form-row">
            <div className="form-group">
              <label>Name *</label>
              <input type="text" value={form.name} onChange={e => update('name', e.target.value)} required autoFocus />
            </div>
            <div className="form-group">
              <label>Stage</label>
              <select value={form.stage} onChange={e => update('stage', e.target.value)}>
                {STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Company</label>
              <input type="text" value={form.company_name} onChange={e => update('company_name', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Role</label>
              <input type="text" value={form.role} onChange={e => update('role', e.target.value)} placeholder="e.g. Founder, searcher, investor" />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Location</label>
              <input type="text" value={form.location} onChange={e => update('location', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Reached out by</label>
              <select value={form.channel} onChange={e => update('channel', e.target.value)}>
                <option value="">Not set</option>
                {PODCAST_CHANNELS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Email</label>
              <input type="email" value={form.email} onChange={e => update('email', e.target.value)} />
            </div>
            <div className="form-group">
              <label>LinkedIn</label>
              <input type="url" value={form.linkedin_url} onChange={e => update('linkedin_url', e.target.value)} placeholder="https://www.linkedin.com/in/..." />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Owner</label>
              <select value={form.assigned_to} onChange={e => update('assigned_to', e.target.value)}>
                <option value="">Unassigned</option>
                {people.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>CRM lead # (if they are also a lead)</label>
              <input type="number" value={form.lead_id} onChange={e => update('lead_id', e.target.value)} placeholder="e.g. 1237" />
            </div>
          </div>

          <div className="form-group">
            <label>Episode angle</label>
            <input type="text" value={form.episode_angle} onChange={e => update('episode_angle', e.target.value)} placeholder="The story in one line" />
          </div>

          <div className="form-group">
            <label>Episode link</label>
            <input type="url" value={form.episode_url} onChange={e => update('episode_url', e.target.value)} placeholder="YouTube link once published" />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Reached out</label>
              <input type="date" value={form.reached_out_date} onChange={e => update('reached_out_date', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Recording date</label>
              <input type="date" value={form.recording_date} onChange={e => update('recording_date', e.target.value)} />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Published</label>
              <input type="date" value={form.published_date} onChange={e => update('published_date', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Last contact</label>
              <input type="date" value={form.last_contact_date} onChange={e => update('last_contact_date', e.target.value)} />
            </div>
          </div>

          <div className="form-group">
            <label>Next follow-up</label>
            <input type="date" value={form.next_follow_up_date} onChange={e => update('next_follow_up_date', e.target.value)} />
          </div>

          <div className="form-group">
            <label>Notes</label>
            <textarea value={form.notes} onChange={e => update('notes', e.target.value)} rows={4} />
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !form.name.trim()}>
              {saving ? 'Saving...' : guest ? 'Update' : 'Add Guest'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default PodcastBoard
