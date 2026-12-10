import { useState, useEffect, useMemo, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../App'
import {
  getTodayQueue,
  getFollowUpsDue,
  getPartnerCheckinsDue,
  getMyPartnerEmailsAwaitingReply,
  setPartnerEmailStatus,
  getEscalations,
  getTodayCounters,
  getTodayThresholds,
  getUnassignedLeads,
  getMovementWeekOverWeek,
  getTeamMovementThisWeek,
  bulkClaimLeads,
  bulkMarkTouched,
  bulkSnoozeLeads,
  bulkSnoozeLeadsTo,
  snoozeFollowUp,
  snoozeFollowUpTo,
  snoozeNoteFor,
  bulkDismissLeads,
  markLeadTouched,
  pingDevOnLead,
  updateLead,
  DEAD_LEAD_UPDATES,
  daysStaleFor,
  leadOwnerId
} from '../lib/crm-api'
import { istToday, istAddDays, fmtDate } from '../lib/dateUtils'
import { useToast } from '../components/Toast'
import { notifyFollowUpsChanged } from '../hooks/useNotificationCount'
import { isAdminUser } from '../lib/admin'
import StageChip from '../components/StageChip'
import StalenessBadge from '../components/StalenessBadge'
import SnoozeMenu from '../components/SnoozeMenu'
import LeadActionMenu from '../components/LeadActionMenu'
import QuickLogBar from '../components/QuickLogBar'
import PartnerCheckinForm from '../components/PartnerCheckinForm'
import { nextCheckinDate } from '../lib/partnerCheckins'
import LeadUpdateBox from '../components/LeadUpdateBox'
import {
  Sun,
  Check,
  ExternalLink,
  AlarmClock,
  Megaphone,
  ChevronDown,
  Inbox,
  RefreshCw,
  XCircle,
  Square,
  CheckSquare,
  MessageSquarePlus,
  Handshake
} from 'lucide-react'

// The pipeline owner sees the unassigned banner alongside admins. Matched
// by name — the CRM has no explicit "pipeline owner" flag.
function isPipelineOwner(person) {
  return /\baum\b/i.test(person?.name || '')
}

function Today() {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const isAdmin = isAdminUser(currentPerson)
  const showUnassigned = isAdmin || isPipelineOwner(currentPerson)

  const [loading, setLoading] = useState(true)
  const [queue, setQueue] = useState({ leads: [], total: 0 })
  const [followUps, setFollowUps] = useState([])
  const [partnerCheckins, setPartnerCheckins] = useState([])
  const [partnerReplies, setPartnerReplies] = useState([])
  const [escalations, setEscalations] = useState([])
  const [counters, setCounters] = useState({ overdueSLA: 0, touchesThisWeek: 0, touchesLastWeek: 0 })
  const [settings, setSettings] = useState(null)
  const [unassigned, setUnassigned] = useState([])
  const [rollup, setRollup] = useState([])
  // null = not loaded / failed. Distinguishing that from a genuine zero week
  // matters now that these are the headline numbers: a silent RLS or network
  // failure used to render as "0 moved forward", indistinguishable from a
  // dead week, with the only trace in the console.
  const [movement, setMovement] = useState(null)
  const [prevMovement, setPrevMovement] = useState(null)
  const [comparableFrom, setComparableFrom] = useState(null)
  const [movementFailed, setMovementFailed] = useState(false)
  const [pendingId, setPendingId] = useState(null)
  const [pingedIds, setPingedIds] = useState(() => new Set())
  const [claiming, setClaiming] = useState(false)
  const [pullingMore, setPullingMore] = useState(false)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)

  const personById = useMemo(() => {
    const map = new Map()
    for (const p of people || []) map.set(p.id, p)
    return map
  }, [people])

  // A lead from a book this person covers (crm_lead_cover) rather than their
  // own: name the owner on the row so the two are never confused.
  const coveredOwnerName = (lead) => {
    if (!lead.assigned_to || lead.assigned_to === currentPerson?.id) return null
    const name = personById.get(lead.assigned_to)?.name || 'someone else'
    return name.charAt(0).toUpperCase() + name.slice(1)
  }

  // Every movement update goes through here. Writing the refresh separately
  // from the initial load is what let them drift: the refresh set `movement`
  // but neither `movementFailed` nor `comparableFrom`, so a transient error on
  // page load pinned the cards to "couldn't load" for the whole session even
  // as later refreshes succeeded.
  const applyMovement = useCallback((res) => {
    if (!res) { setMovementFailed(true); return }
    setMovement(res.current)
    setPrevMovement(res.previous)
    setComparableFrom(res.comparableFrom)
    setMovementFailed(false)
  }, [])

  const refreshMovement = useCallback(() => {
    if (!currentPerson?.id) return
    getMovementWeekOverWeek(currentPerson.id)
      .then(applyMovement)
      .catch(err => {
        console.error('Movement refresh failed:', err)
        setMovementFailed(true)
      })
  }, [currentPerson?.id, applyMovement])

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [queueRes, fuRes, escRes, ctrRes, thresholds, moveRes] = await Promise.all([
        getTodayQueue(currentPerson.id),
        getFollowUpsDue(currentPerson.id),
        // Dev/admin sees escalations across every owner's book.
        getEscalations(isAdmin ? null : currentPerson.id),
        getTodayCounters(currentPerson.id),
        getTodayThresholds(),
        // Outcome metrics — what moved, vs last week.
        getMovementWeekOverWeek(currentPerson.id).catch(err => {
          console.error('Movement stats failed:', err)
          return null
        })
      ])
      setQueue(queueRes)
      setFollowUps(fuRes)
      setEscalations(escRes)
      setCounters(ctrRes)
      setSettings(thresholds.raw)
      applyMovement(moveRes)

      // Partners you own whose quarterly check-in is due (Dev, 2026-12-10).
      // Its own read: a failure here must not blank the lead queue.
      getPartnerCheckinsDue(currentPerson.id).then(setPartnerCheckins).catch(err => console.error('Partner check-ins failed:', err))
      // Your partners who got this month's partner email and have no reply marked.
      getMyPartnerEmailsAwaitingReply(currentPerson.id).then(setPartnerReplies).catch(err => console.error('Partner email replies failed:', err))

      if (showUnassigned) {
        getUnassignedLeads().then(setUnassigned).catch(err => console.error('Unassigned load failed:', err))
      }
      if (isAdmin) {
        getTeamMovementThisWeek().then(setRollup).catch(err => console.error('Rollup load failed:', err))
      }
    } catch (err) {
      console.error('Failed to load Today tab:', err)
      toast.error('Failed to load your day')
    } finally {
      setLoading(false)
    }
  }, [currentPerson?.id, isAdmin, showUnassigned, applyMovement]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (currentPerson?.id) loadAll()
  }, [currentPerson?.id, loadAll])


  // A lead due for follow-up renders once, in Follow-ups — not again in Touches.
  const followUpIds = useMemo(() => new Set(followUps.map(l => l.id)), [followUps])
  const touchLeads = useMemo(
    () => queue.leads.filter(l => !followUpIds.has(l.id)),
    [queue.leads, followUpIds]
  )

  // Bulk selection spans both Touches and Follow-ups — same row actions,
  // one action bar. Escalations aren't selectable (Ping Dev is idempotent
  // per-lead already and doesn't benefit from batching).
  const selectableLeads = useMemo(() => [...touchLeads, ...followUps], [touchLeads, followUps])
  const selectableById = useMemo(() => new Map(selectableLeads.map(l => [l.id, l])), [selectableLeads])
  const selectedLeads = useMemo(
    () => [...selectedIds].map(id => selectableById.get(id)).filter(Boolean),
    [selectedIds, selectableById]
  )

  // Drop any selected id that's fallen out of the selectable pool (touched,
  // snoozed, dismissed, or reloaded away) so the count never lies.
  useEffect(() => {
    setSelectedIds(prev => {
      const next = new Set([...prev].filter(id => selectableById.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [selectableById])

  function toggleSelect(id) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAll(ids) {
    setSelectedIds(prev => {
      const allSelected = ids.length > 0 && ids.every(id => prev.has(id))
      const next = new Set(prev)
      if (allSelected) ids.forEach(id => next.delete(id))
      else ids.forEach(id => next.add(id))
      return next
    })
  }

  function clearSelection() {
    setSelectedIds(new Set())
  }

  function removeFromQueues(ids) {
    const idSet = new Set(ids)
    setQueue(prev => ({
      leads: prev.leads.filter(l => !idSet.has(l.id)),
      total: Math.max(0, prev.total - ids.filter(id => !followUpIds.has(id)).length)
    }))
    setFollowUps(prev => prev.filter(l => !idSet.has(l.id)))
  }

  async function handleBulkTouch() {
    if (!selectedLeads.length) return
    setBulkBusy(true)
    try {
      const { succeeded, failed } = await bulkMarkTouched(selectedLeads, currentPerson.id, '', { followUpIds })
      removeFromQueues(succeeded)
      notifyFollowUpsChanged()
      clearSelection()
      if (succeeded.length) toast.success(`Logged touch on ${succeeded.length} lead${succeeded.length === 1 ? '' : 's'}`)
      if (failed.length) toast.error(`${failed.length} failed to log`)
    } catch (err) {
      console.error('Bulk touch failed:', err)
      toast.error('Bulk touch failed: ' + err.message)
    } finally {
      setBulkBusy(false)
    }
  }

  async function handleBulkSnooze(pick) {
    if (!selectedLeads.length) return
    setBulkBusy(true)
    try {
      const { succeeded, failed } = pick.date
        ? await bulkSnoozeLeadsTo(selectedLeads, pick.date, currentPerson.id)
        : await bulkSnoozeLeads(selectedLeads, pick.days, currentPerson.id)
      removeFromQueues(succeeded)
      notifyFollowUpsChanged()
      clearSelection()
      if (succeeded.length) toast.success(`Snoozed ${succeeded.length} lead${succeeded.length === 1 ? '' : 's'}`)
      if (failed.length) toast.error(`${failed.length} failed to snooze`)
    } catch (err) {
      console.error('Bulk snooze failed:', err)
      toast.error('Bulk snooze failed: ' + err.message)
    } finally {
      setBulkBusy(false)
    }
  }

  async function handleBulkDismiss() {
    if (!selectedLeads.length) return
    if (!window.confirm(`Mark ${selectedLeads.length} lead${selectedLeads.length === 1 ? '' : 's'} as dead (stage → Passed)? They leave your queue.`)) return
    setBulkBusy(true)
    try {
      const { succeeded, failed } = await bulkDismissLeads(selectedLeads, currentPerson.id)
      removeFromQueues(succeeded)
      notifyFollowUpsChanged()
      // Marking leads dead can drop them out of active_conversation /
      // meeting_booked, so the "live conversations" headline is now stale.
      refreshMovement()
      clearSelection()
      if (succeeded.length) toast.success(`Marked ${succeeded.length} lead${succeeded.length === 1 ? '' : 's'} dead`)
      if (failed.length) toast.error(`${failed.length} failed to update`)
    } catch (err) {
      console.error('Bulk dismiss failed:', err)
      toast.error('Bulk dismiss failed: ' + err.message)
    } finally {
      setBulkBusy(false)
    }
  }

  async function handleTouched(lead, note) {
    setPendingId(lead.id)
    try {
      await markLeadTouched(lead, currentPerson.id, note, { followUp: followUpIds.has(lead.id) })
      notifyFollowUpsChanged()
      setQueue(prev => ({
        leads: prev.leads.filter(l => l.id !== lead.id),
        total: Math.max(0, prev.total - 1)
      }))
      setFollowUps(prev => prev.filter(l => l.id !== lead.id))
      toast.success(`Logged touch on ${lead.name}`)
    } catch (err) {
      console.error('Failed to log touch:', err)
      toast.error('Failed: ' + err.message)
    } finally {
      setPendingId(null)
    }
  }

  // Routes through snoozeFollowUp / snoozeFollowUpTo. This used to write
  // next_follow_up_date raw, which left a running cadence on its old anchor
  // (the next touch silently reverted the snooze) — and the queue ignored the
  // date anyway, so the lead was back the next morning.
  async function handleSnooze(lead, pick) {
    setPendingId(lead.id)
    try {
      const opts = { note: snoozeNoteFor(lead) }
      const updated = pick.date
        ? await snoozeFollowUpTo(lead, pick.date, opts, currentPerson.id)
        : await snoozeFollowUp(lead, pick.days, opts, currentPerson.id)
      const until = updated?.next_follow_up_date || pick.date || istAddDays(istToday(), pick.days)
      notifyFollowUpsChanged()
      removeLeadFromLists(lead)
      toast.success(`Snoozed ${lead.name} until ${fmtDate(until)}`)
    } catch (err) {
      console.error('Failed to snooze:', err)
      toast.error('Failed: ' + err.message)
    } finally {
      setPendingId(null)
    }
  }

  function removeLeadFromLists(lead) {
    setQueue(prev => ({
      leads: prev.leads.filter(l => l.id !== lead.id),
      total: Math.max(0, prev.total - (prev.leads.some(l => l.id === lead.id) ? 1 : 0))
    }))
    setFollowUps(prev => prev.filter(l => l.id !== lead.id))
  }

  // A typed update ("reach out at the start of the new year") logs the note
  // and sets the reminder; the lead leaves today's lists until that date.
  function handleUpdated(lead) {
    notifyFollowUpsChanged()
    removeLeadFromLists(lead)
  }

  async function handleDismiss(lead) {
    setPendingId(lead.id)
    try {
      await updateLead(lead.id, { ...DEAD_LEAD_UPDATES }, currentPerson.id)
      setQueue(prev => ({
        leads: prev.leads.filter(l => l.id !== lead.id),
        total: Math.max(0, prev.total - 1)
      }))
      setFollowUps(prev => prev.filter(l => l.id !== lead.id))
      toast.success(`Marked ${lead.name} dead (Passed)`)
    } catch (err) {
      console.error('Failed to dismiss lead:', err)
      toast.error('Failed: ' + err.message)
    } finally {
      setPendingId(null)
    }
  }

  async function handlePingDev(lead) {
    setPendingId(lead.id)
    try {
      await pingDevOnLead(lead, currentPerson.id, currentPerson.name)
      setPingedIds(prev => new Set(prev).add(lead.id))
      toast.success(`Pinged Dev about ${lead.name}`)
    } catch (err) {
      console.error('Failed to ping Dev:', err)
      toast.error('Failed: ' + err.message)
    } finally {
      setPendingId(null)
    }
  }

  async function handleClaimAll() {
    setClaiming(true)
    try {
      const claimed = await bulkClaimLeads(unassigned.map(l => l.id), currentPerson.id)
      toast.success(`Claimed ${claimed} lead${claimed === 1 ? '' : 's'}`)
      setUnassigned([])
      await loadAll()
    } catch (err) {
      console.error('Bulk claim failed:', err)
      toast.error('Failed to claim leads: ' + err.message)
    } finally {
      setClaiming(false)
    }
  }

  async function handlePullMore() {
    setPullingMore(true)
    try {
      const next = await getTodayQueue(currentPerson.id)
      setQueue(next)
      if (next.total === 0) toast.info('Nothing left to touch today')
    } catch (err) {
      console.error('Failed to pull more:', err)
      toast.error('Failed: ' + err.message)
    } finally {
      setPullingMore(false)
    }
  }

  // null = the comparison isn't honest yet. Stage history starts when
  // migration 040 shipped, so the delta stays blank until tracking covers the
  // WHOLE previous window — not merely "some event exists before Monday",
  // which would compare a full week against a partial one.
  const canCompare = !!(prevMovement && movement?.sampleFrom && comparableFrom &&
    movement.sampleFrom <= comparableFrom)
  const movementDelta = canCompare ? movement.advanced - prevMovement.advanced : null

  if (loading) {
    return (
      <div className="page-container">
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div className="loading-spinner" style={{ margin: '0 auto 12px' }}></div>
          Loading your day…
        </div>
      </div>
    )
  }

  return (
    <div className="page-container">
      <div style={{ marginBottom: '20px' }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}>
          <Sun size={24} /> Follow-ups
        </h1>
        <p style={{ color: 'var(--text-muted)', marginTop: '4px', marginBottom: 0 }}>
          Your queue for {fmtDate(istToday())} — work top to bottom, every button logs itself.
        </p>
      </div>

      {/* Header counters */}
      {/* Outcomes lead. The queue size and touch count still matter — they're
          just not the score any more (Dev, Aug 2026). */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-value">{movementFailed ? '—' : movement?.advanced ?? '…'}</div>
          <div className="stat-label">Moved forward this wk</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: movementFailed ? 'var(--danger-text)' : 'var(--text-muted)', marginTop: '6px' }}>
            {movementFailed ? "couldn't load — retry"
              : movementDelta === null ? 'first week of tracking'
              : <>vs last wk <span style={{ color: movementDelta >= 0 ? 'var(--success-text)' : 'var(--danger)' }}>
                  {movementDelta >= 0 ? '+' : ''}{movementDelta}
                </span></>}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{movementFailed ? '—' : movement?.replies ?? '…'}</div>
          <div className="stat-label">Replies this wk</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '6px' }}>
            {movementFailed ? '' : `${movement?.meetings ?? 0} meeting${movement?.meetings === 1 ? '' : 's'} booked`}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{movementFailed ? '—' : movement?.live ?? '…'}</div>
          <div className="stat-label">Live conversations</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '6px' }}>
            {followUps.length} follow-up{followUps.length === 1 ? '' : 's'} due
          </div>
        </div>
        <div className={`stat-card ${escalations.length > 0 ? 'warning' : ''}`}>
          <div className="stat-value">{escalations.length}</div>
          <div className="stat-label">Escalations</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '6px' }}>
            {queue.total} to touch · {counters.overdueSLA} overdue
          </div>
        </div>
      </div>

      {/* Admin: per-person touches this week */}
      {isAdmin && rollup.length > 0 && (
        <div className="card" style={{ padding: '12px 16px', marginBottom: '16px' }}>
          <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '8px' }}>
            What moved this week — team
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {rollup.map(r => (
              <span
                key={r.personId}
                style={{
                  padding: '4px 10px', borderRadius: 'var(--radius-pill)', background: 'var(--gray-100)',
                  fontSize: 'var(--fs-base)', color: 'var(--text-2)'
                }}
              >
                {r.name} · <strong>{r.advanced}</strong> moved
                {r.meetings ? ` · ${r.meetings} mtg` : ''}
                {r.replies ? ` · ${r.replies} replies` : ''}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Unassigned banner (admins + pipeline owner) */}
      {showUnassigned && unassigned.length > 0 && (
        <div
          className="card"
          style={{
            padding: '12px 16px', marginBottom: '16px', display: 'flex',
            alignItems: 'center', justifyContent: 'space-between', gap: '12px',
            background: 'var(--warning-bg)', border: '1px solid var(--warning-border)'
          }}
        >
          <span style={{ fontSize: 'var(--fs-md)', color: 'var(--warning-text-strong)' }}>
            <strong>{unassigned.length}</strong> lead{unassigned.length === 1 ? '' : 's'} unassigned — nobody is working them.
          </span>
          <button className="btn btn-sm btn-primary" onClick={handleClaimAll} disabled={claiming}>
            {claiming ? 'Claiming…' : `Claim all ${unassigned.length}`}
          </button>
        </div>
      )}

      {/* Bulk action bar — appears once anything's checked in Touches/Follow-ups */}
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
            {selectedIds.size} lead{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button className="btn btn-sm btn-primary" onClick={handleBulkTouch} disabled={bulkBusy}>
              <Check size={14} /> {bulkBusy ? 'Working…' : 'Mark touched'}
            </button>
            <SnoozeMenu onPick={handleBulkSnooze} disabled={bulkBusy} title="Push every selected lead to a later day" />
            <button
              className="btn btn-sm btn-secondary"
              onClick={handleBulkDismiss}
              disabled={bulkBusy}
              style={{ color: 'var(--danger-text)' }}
            >
              <XCircle size={14} /> Mark dead
            </button>
            <button className="btn btn-sm btn-secondary" onClick={clearSelection} disabled={bulkBusy}>
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Section 1 — Today's touches */}
      <SectionCard
        icon={<Check size={16} />}
        title="Today's touches"
        subtitle={`Top ${touchLeads.length} of ${queue.total} — active in the last 2 weeks, ranked by stage weight × days stale × lead score`}
        headerExtra={touchLeads.length > 0 && (
          <SelectAllCheckbox
            ids={touchLeads.map(l => l.id)}
            selectedIds={selectedIds}
            onToggle={() => toggleSelectAll(touchLeads.map(l => l.id))}
          />
        )}
      >
        {touchLeads.length === 0 ? (
          queue.total === 0 ? (
            <EmptyState icon={<Inbox size={32} />} title="Queue clear 🎉">
              <button className="btn btn-primary btn-sm" onClick={handlePullMore} disabled={pullingMore}>
                <RefreshCw size={14} /> {pullingMore ? 'Checking…' : 'Pull 25 more'}
              </button>
            </EmptyState>
          ) : (
            <EmptyState title="All of today's top touches are in Follow-ups below." />
          )
        ) : (
          touchLeads.map(lead => (
            <TodayRow
              key={lead.id}
              lead={lead}
              settings={settings}
              busy={pendingId === lead.id}
              onTouched={handleTouched}
              onSnooze={handleSnooze}
              onDismiss={handleDismiss}
              onUpdated={handleUpdated}
              currentPerson={currentPerson}
              coveredOwner={coveredOwnerName(lead)}
              selected={selectedIds.has(lead.id)}
              onToggleSelect={() => toggleSelect(lead.id)}
            />
          ))
        )}
      </SectionCard>

      {/* Section 2 — Follow-ups due */}
      <SectionCard
        icon={<AlarmClock size={16} />}
        title="Follow-ups due"
        subtitle="Engaged leads hitting the day 3 / 7 / 14 marks, plus anything scheduled in the next 2 weeks"
        headerExtra={followUps.length > 0 && (
          <SelectAllCheckbox
            ids={followUps.map(l => l.id)}
            selectedIds={selectedIds}
            onToggle={() => toggleSelectAll(followUps.map(l => l.id))}
          />
        )}
      >
        {followUps.length === 0 ? (
          <EmptyState title="No follow-ups due." />
        ) : (
          followUps.map(lead => (
            <TodayRow
              key={lead.id}
              lead={lead}
              settings={settings}
              busy={pendingId === lead.id}
              onTouched={handleTouched}
              onSnooze={handleSnooze}
              onDismiss={handleDismiss}
              onUpdated={handleUpdated}
              currentPerson={currentPerson}
              isFollowUp
              coveredOwner={coveredOwnerName(lead)}
              contextOverride={followUpContext(lead)}
              selected={selectedIds.has(lead.id)}
              onToggleSelect={() => toggleSelect(lead.id)}
            />
          ))
        )}
      </SectionCard>

      {/* Partner check-ins — once a quarter, at least (Dev, 2026-12-10) */}
      <SectionCard
        icon={<Handshake size={16} />}
        title="Partner check-ins"
        subtitle="Your partners due their quarterly check-in: how they are doing, whether they see our mandates, anything interesting"
      >
        {partnerCheckins.length === 0 ? (
          <EmptyState title="No partner check-ins due." />
        ) : (
          partnerCheckins.map(p => (
            <PartnerCheckinRow
              key={p.id}
              partner={p}
              currentPersonId={currentPerson.id}
              onDone={() => setPartnerCheckins(list => list.filter(x => x.id !== p.id))}
            />
          ))
        )}
      </SectionCard>

      {partnerReplies.length > 0 && (
        <SectionCard
          icon={<Handshake size={16} />}
          title="Partner email: did they reply?"
          subtitle="Your partners on a partner email from the last 3 weeks with nothing marked yet"
        >
          {partnerReplies.map(r => (
            <div key={r.id} style={{ borderBottom: '1px solid var(--gray-100)', padding: '10px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: '220px' }}>
                <span style={{ fontWeight: 500, color: 'var(--text)' }}>{r.partner?.name}</span>
                {r.partner?.company_name && <span style={{ color: 'var(--text-muted)' }}> — {r.partner.company_name}</span>}
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>
                  <Link to={`/partners/emails/${r.campaign?.id}`}>{r.campaign?.name}</Link>, sent {r.campaign?.sent_at}
                </div>
              </div>
              {[['replied', 'Replied'], ['referred', 'Referred a deal'], ['meeting', 'Meeting']].map(([key, label]) => (
                <button
                  key={key}
                  className="btn btn-sm btn-secondary"
                  onClick={async () => {
                    try {
                      await setPartnerEmailStatus(r.id, key, {}, currentPerson.id)
                      setPartnerReplies(list => list.filter(x => x.id !== r.id))
                    } catch (err) {
                      toast.error(`Could not save: ${err.message}`)
                    }
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ))}
        </SectionCard>
      )}

      {/* Section 3 — Escalate to Dev */}
      <SectionCard
        icon={<Megaphone size={16} />}
        title="Escalate to Dev"
        subtitle={isAdmin ? 'Across all owners — deals going quiet that need Dev' : 'Deals going quiet that need Dev'}
      >
        {escalations.length === 0 ? (
          <EmptyState title="Nothing to escalate." />
        ) : (
          escalations.map(lead => (
            <EscalationRow
              key={lead.id}
              lead={lead}
              settings={settings}
              busy={pendingId === lead.id}
              pinged={pingedIds.has(lead.id)}
              ownerName={isAdmin ? (personById.get(leadOwnerId(lead))?.name || 'Unassigned') : coveredOwnerName(lead)}
              onPing={handlePingDev}
            />
          ))
        )}
      </SectionCard>
    </div>
  )
}

function PartnerCheckinRow({ partner, currentPersonId, onDone }) {
  const [open, setOpen] = useState(false)
  const due = nextCheckinDate(partner)
  return (
    <div style={{ borderBottom: '1px solid var(--gray-100)', padding: '12px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: '220px' }}>
          <span style={{ fontWeight: 500, color: 'var(--text)', fontSize: 'var(--fs-md)' }}>{partner.name}</span>
          {partner.company_name && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-base)' }}> — {partner.company_name}</span>}
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '2px' }}>
            {due ? `Check-in due ${due}` : 'No contact on record'}
            {partner.last_contact_date ? ` · last contact ${String(partner.last_contact_date).slice(0, 10)}` : ''}
            {(partner.working_with || []).length > 0 ? ` · ${partner.working_with.join(', ')}` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button className="btn btn-sm btn-primary" onClick={() => setOpen(v => !v)}>Check in</button>
          <Link to="/partners" className="btn btn-sm btn-secondary">Partners</Link>
          {partner.linkedin_url && (
            <a href={partner.linkedin_url} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-secondary" title="Open LinkedIn profile">
              <ExternalLink size={14} />
            </a>
          )}
        </div>
      </div>
      {open && (
        <PartnerCheckinForm
          partner={partner}
          currentPersonId={currentPersonId}
          onCancel={() => setOpen(false)}
          onSaved={onDone}
        />
      )}
    </div>
  )
}

function SectionCard({ icon, title, subtitle, headerExtra, children }) {
  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: '16px' }}>
      <div style={{ padding: '14px 18px', background: 'var(--surface-subtle)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, color: 'var(--text)', fontSize: '15px' }}>
            {icon} {title}
          </div>
          {subtitle && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '2px' }}>{subtitle}</div>}
        </div>
        {headerExtra}
      </div>
      <div style={{ padding: '10px' }}>{children}</div>
    </div>
  )
}

// Header checkbox for a section — selects/deselects every visible row.
function SelectAllCheckbox({ ids, selectedIds, onToggle }) {
  const allSelected = ids.length > 0 && ids.every(id => selectedIds.has(id))
  return (
    <button
      className="btn btn-sm btn-secondary"
      onClick={onToggle}
      title={allSelected ? 'Deselect all' : 'Select all'}
      style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}
    >
      {allSelected ? <CheckSquare size={14} /> : <Square size={14} />}
      Select all
    </button>
  )
}

function EmptyState({ icon, title, children }) {
  return (
    <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
      {icon && <div style={{ color: 'var(--text-muted)', marginBottom: '8px' }}>{icon}</div>}
      <div style={{ fontSize: 'var(--fs-md)', marginBottom: children ? '12px' : 0 }}>{title}</div>
      {children}
    </div>
  )
}

// One-line context: where the lead came from and when it was last worked.
function touchContext(lead) {
  const parts = []
  if (lead.lead_source) parts.push(lead.lead_source)
  if (lead.last_activity_date) {
    const type = (lead.last_activity_type || 'activity').replace(/_/g, ' ')
    parts.push(`last: ${type} ${fmtDate(String(lead.last_activity_date).slice(0, 10))} (${daysStaleFor(lead)}d ago)`)
  } else {
    parts.push('never touched')
  }
  return parts.join(' · ')
}

function followUpContext(lead) {
  const today = istToday()
  // The note is the whole point of scheduling — surface it in the row so the
  // rep doesn't have to open the lead to remember what they promised.
  const note = lead.follow_up_note ? ` — “${lead.follow_up_note}”` : ''
  const cadence = lead.follow_up_cadence?.offsets?.length
    ? ` · ${lead.follow_up_cadence.name} ${Math.min(lead.follow_up_cadence.step, lead.follow_up_cadence.offsets.length)}/${lead.follow_up_cadence.offsets.length}`
    : ''
  if (lead.next_follow_up_date) {
    const when = lead.next_follow_up_date === today
      ? 'follow-up scheduled for today'
      : lead.next_follow_up_date < today
        ? `follow-up was scheduled for ${fmtDate(lead.next_follow_up_date)}`
        : `follow-up coming up ${fmtDate(lead.next_follow_up_date)}`
    return when + cadence + note
  }
  return `day ${daysStaleFor(lead)} since last touch — cadence mark`
}

function TodayRow({ lead, settings, busy, onTouched, onSnooze, onDismiss, onUpdated, currentPerson, isFollowUp = false, contextOverride, coveredOwner, selected, onToggleSelect }) {
  const [note, setNote] = useState('')
  const [showNote, setShowNote] = useState(false)
  const [showUpdate, setShowUpdate] = useState(false)
  const [salesAction, setSalesAction] = useState(null)

  // Action menu: a contact action is one click (a touch with the action as its
  // note); a sales action opens that QuickLogBar form under the row.
  function pickAction(option) {
    setShowNote(false)
    setShowUpdate(false)
    if (option.kind === 'contact') onTouched(lead, option.note)
    else setSalesAction(option.key)
  }

  function submitTouch() {
    onTouched(lead, note)
    setNote('')
    setShowNote(false)
  }

  function confirmDismiss() {
    if (window.confirm(`Mark ${lead.name || 'this lead'} as a dead lead (stage → Passed)? It leaves your queue.`)) {
      onDismiss(lead)
    }
  }

  return (
    <div style={{ borderBottom: '1px solid var(--gray-100)', padding: '12px 10px', opacity: busy ? 0.5 : 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        {onToggleSelect && (
          <input
            type="checkbox"
            checked={!!selected}
            onChange={onToggleSelect}
            disabled={busy}
            aria-label={`Select ${lead.name || 'lead'}`}
            style={{ width: '16px', height: '16px', flexShrink: 0, cursor: 'pointer' }}
          />
        )}
        <div style={{ flex: 1, minWidth: '220px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 500, color: 'var(--text)', fontSize: 'var(--fs-md)' }}>
              {lead.name || 'Unknown'}
            </span>
            {lead.firm_name && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-base)' }}>— {lead.firm_name}</span>}
            <StageChip stage={lead.stage} />
            {settings && <StalenessBadge lead={lead} settings={settings} />}
            {coveredOwner && <CoveredOwnerChip name={coveredOwner} />}
          </div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '2px' }}>
            {contextOverride || touchContext(lead)}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <LeadActionMenu onPick={pickAction} disabled={busy} />
          <button
            className="btn btn-sm btn-secondary"
            onClick={submitTouch}
            disabled={busy}
            title="Log a touch and clear from today's queue"
          >
            <Check size={14} /> Touched
          </button>
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => { setShowNote(v => !v); setShowUpdate(false) }}
            disabled={busy}
            title="Add an optional one-line note to the touch"
          >
            + note
          </button>
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => { setShowUpdate(v => !v); setShowNote(false) }}
            disabled={busy}
            title="Type what happened and when to reach out (e.g. “start of the new year”) — it comes back on that day"
          >
            <MessageSquarePlus size={14} /> Update
          </button>
          <Link to={`/leads/${lead.id}`} className="btn btn-sm btn-secondary">
            Open
          </Link>
          {lead.linkedin_url ? (
            <a
              href={lead.linkedin_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm btn-secondary"
              title="Open LinkedIn profile"
            >
              <ExternalLink size={14} />
            </a>
          ) : (
            // Holds the slot so Touched/Snooze/Dead line up down the list
            // whether or not a lead has a LinkedIn on file.
            <span className="btn btn-sm btn-secondary btn-slot-empty" title="No LinkedIn on file" aria-hidden="true">
              <ExternalLink size={14} />
            </span>
          )}
          <SnoozeMenu onPick={pick => onSnooze(lead, pick)} disabled={busy} />
          <button
            className="btn btn-sm btn-secondary btn-danger-quiet"
            onClick={confirmDismiss}
            disabled={busy}
            title="Mark as a dead lead (stage → Passed) and remove from the queue"
          >
            <XCircle size={14} /> Dead
          </button>
        </div>
      </div>

      {salesAction && (
        <div style={{ marginTop: '4px', paddingLeft: onToggleSelect ? '28px' : 0 }}>
          <QuickLogBar
            key={salesAction}
            leadId={lead.id}
            action={salesAction}
            onClose={() => setSalesAction(null)}
            onSaved={() => onUpdated?.(lead)}
          />
        </div>
      )}

      {showUpdate && (
        <div style={{ marginTop: '10px', paddingLeft: onToggleSelect ? '28px' : 0 }}>
          <LeadUpdateBox
            lead={lead}
            currentPerson={currentPerson}
            followUp={isFollowUp}
            compact
            autoFocus
            onSaved={() => { setShowUpdate(false); onUpdated?.(lead) }}
            onCancel={() => setShowUpdate(false)}
          />
        </div>
      )}

      {showNote && (
        <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
          <input
            type="text"
            value={note}
            onChange={e => setNote(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !busy) submitTouch() }}
            placeholder="One-line note — logged with the touch (Enter to log)"
            autoFocus
            style={{
              flex: 1, padding: '6px 8px', fontSize: 'var(--fs-base)',
              border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)'
            }}
          />
        </div>
      )}
    </div>
  )
}

/** "Dev's lead" — marks a lead from a book the viewer covers, not their own. */
function CoveredOwnerChip({ name }) {
  return (
    <span
      title={`You cover ${name}'s leads. Still ${name}'s lead — your work on it is credited to you.`}
      style={{ fontSize: 'var(--fs-xs)', fontWeight: 500, color: '#5b21b6', background: '#ede9fe', borderRadius: 'var(--radius-pill)', padding: '1px 8px' }}
    >
      {name}&apos;s lead
    </span>
  )
}

function EscalationRow({ lead, settings, busy, pinged, ownerName, onPing }) {
  const days = daysStaleFor(lead)
  const reason = lead.stage === 'warm_active'
    ? `active conversation silent ${days}d`
    : `${lead.budget_discussed ? 'budget discussed' : 'close date set'}, stalling ${days}d`

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
      padding: '12px 10px', borderBottom: '1px solid var(--gray-100)', opacity: busy ? 0.5 : 1
    }}>
      <div style={{ flex: 1, minWidth: '220px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 500, color: 'var(--text)', fontSize: 'var(--fs-md)' }}>
            {lead.name || 'Unknown'}
          </span>
          {lead.firm_name && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-base)' }}>— {lead.firm_name}</span>}
          <StageChip stage={lead.stage} />
          {settings && <StalenessBadge lead={lead} settings={settings} />}
          {ownerName && (
            <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>owner: {ownerName}</span>
          )}
        </div>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--warning-text)', marginTop: '2px' }}>{reason}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <button
          className="btn btn-sm btn-primary"
          onClick={() => onPing(lead)}
          disabled={busy || pinged}
          title="Log an escalation note for Dev on this lead"
        >
          <Megaphone size={14} /> {pinged ? 'Pinged' : 'Ping Dev'}
        </button>
        <Link to={`/leads/${lead.id}`} className="btn btn-sm btn-secondary">
          Open
        </Link>
      </div>
    </div>
  )
}

export default Today
