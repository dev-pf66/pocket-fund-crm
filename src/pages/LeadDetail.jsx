import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { getLeadById, getLeadActivities, logActivity, updateLead, deleteLead, getLeadTranscripts, createTranscript, deleteTranscript, getTags, getLeadTags, addTagToLead, removeTagFromLead, calculateLeadScore, enrichLeadFromLinkedIn, assignLead, analyzeTranscript, getOutreachForLead, getDemosForLead, createTrackerTask, getCallsForLead, setLeadArchived } from '../lib/crm-api'
import { useApp } from '../App'
import { ArrowLeft, Phone, Mail, Linkedin, Calendar, FileText, Trash2, Edit2, Save, X, TrendingUp, Tag, Sparkles, UserCheck, CheckSquare, Archive, ArchiveRestore, Plus } from 'lucide-react'
import { useToast } from '../components/Toast'
import StageChip from '../components/StageChip'
import LeadHealthFlag from '../components/LeadHealthFlag'
import TranscriptDigest from '../components/TranscriptDigest'
import QuickLogBar from '../components/QuickLogBar'
import AgreementLinks from '../components/AgreementLinks'
import FollowUpCard from '../components/FollowUpCard'
import { useSessionState } from '../hooks/useSessionState'
import { useLeadTypes } from '../hooks/useLeadTypes'
import { useFieldOptions } from '../hooks/useFieldOptions'
import { istToday, istAddDays } from '../lib/dateUtils'
import { outcomeLabel, outcomeColor, fmtDuration } from '../lib/callOutcomes'

const today = istToday
const emptyActivity = () => ({ activity_type: 'call', notes: '', transcript: '', activity_date: today() })
const emptyTranscript = () => ({ title: '', transcript: '', call_date: today() })

// Click-to-edit field: renders value, clicks open an input, blur/Enter saves,
// Escape cancels. For multiline, use Cmd/Ctrl+Enter to save.
function InlineField({ value, onSave, type = 'text', options = null, placeholder = 'Click to add', multiline = false, renderValue = null, inputStyle = {} }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value ?? '')
  const [saving, setSaving] = useState(false)
  const savedRef = useRef(false)
  const keyNavRef = useRef(false)

  useEffect(() => {
    if (!editing) setDraft(value ?? '')
    keyNavRef.current = false
  }, [value, editing])

  // `override` lets a select save on pick. It used to save only on blur, so
  // choosing a new stage did nothing visible until you clicked somewhere else
  // — and navigating away first could drop the change.
  async function commit(override) {
    if (savedRef.current) return
    savedRef.current = true
    const raw = override !== undefined ? override : draft
    const next = typeof raw === 'string' ? raw.trim() : raw
    const current = value ?? ''
    if (next === current) {
      setEditing(false)
      savedRef.current = false
      return
    }
    setSaving(true)
    try {
      await onSave(next)
      setEditing(false)
    } catch {
      setDraft(current)
    } finally {
      setSaving(false)
      savedRef.current = false
    }
  }

  function cancel() {
    setDraft(value ?? '')
    setEditing(false)
  }

  if (!editing) {
    const displayed = value
      ? (renderValue ? renderValue(value) : value)
      : <span className="inline-field-empty">{placeholder}</span>
    return (
      <div
        className="inline-field-display"
        onClick={() => setEditing(true)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true) } }}
      >
        {displayed}
      </div>
    )
  }

  if (type === 'select') {
    return (
      <select
        autoFocus
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          // A pick saves at once. Arrow keys on a closed select (Windows)
          // fire onChange per step, and a stage change runs side effects that
          // can't be undone (meeting auto-log, Sage events) — so keyboard
          // stepping only moves the draft; Enter or leaving the field saves.
          if (!keyNavRef.current) commit(e.target.value)
        }}
        onBlur={() => commit()}
        onMouseDown={() => { keyNavRef.current = false }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel()
          else if (e.key === 'Enter') { e.preventDefault(); commit() }
          else if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.length === 1) keyNavRef.current = true
        }}
        disabled={saving}
        style={inputStyle}
      >
        {options.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
      </select>
    )
  }

  if (multiline) {
    return (
      <textarea
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel()
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit()
        }}
        disabled={saving}
        rows={3}
        style={inputStyle}
      />
    )
  }

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel()
        if (e.key === 'Enter') commit()
      }}
      disabled={saving}
      style={inputStyle}
    />
  )
}

const STAGE_OPTIONS = [
  { value: 'outreach', label: 'New Lead / Outreach' },
  { value: 'accepted', label: 'Accepted (no reply yet)' },
  { value: 'responded', label: 'Responded' },
  { value: 'meeting_booked', label: 'Meeting Booked' },
  { value: 'warm_active', label: 'Warm / Active' },
  { value: 'client', label: 'Client' },
  { value: 'passed', label: 'Passed' }
]

function LeadDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const [lead, setLead] = useState(null)
  const [activities, setActivities] = useState([])
  const [transcripts, setTranscripts] = useState([])
  const [loading, setLoading] = useState(true)
  const [isEditing, setIsEditing] = useState(false)
  const [editedLead, setEditedLead] = useState(null)
  // Every dial at this person — the lead-side answer to "have we called them,
  // how many times, and what happened". Calls live in crm_outreach_log rather
  // than the activity table, so the timeline below never showed them.
  const [calls, setCalls] = useState([])
  useEffect(() => {
    let alive = true
    async function loadCalls() {
      try {
        const c = await getCallsForLead(id)
        if (alive) setCalls(c)
      } catch { /* the rest of the page must still render */ }
    }
    loadCalls()
    return () => { alive = false }
  }, [id])

  const [showActivityForm, setShowActivityForm] = useSessionState(`ld:${id}:showActivityForm`, false)
  // The header's "Log activity" opens the form in the timeline card and brings
  // it into view — that card sits ~1,500px down the page on a laptop.
  const activityCardRef = useRef(null)
  function openActivityForm() {
    setShowActivityForm(true)
    requestAnimationFrame(() => {
      const card = activityCardRef.current
      if (!card) return
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      card.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
      card.querySelector('select, input, textarea')?.focus({ preventScroll: true })
    })
  }
  const [showTranscriptForm, setShowTranscriptForm] = useSessionState(`ld:${id}:showTranscriptForm`, false)
  const [newActivity, setNewActivity, clearNewActivity] = useSessionState(`ld:${id}:newActivity`, emptyActivity())
  const [newTranscript, setNewTranscript, clearNewTranscript] = useSessionState(`ld:${id}:newTranscript`, emptyTranscript())
  const [allTags, setAllTags] = useState([])
  const [leadTags, setLeadTags] = useState([])
  const [outreachHistory, setOutreachHistory] = useState([])
  const [demos, setDemos] = useState([])
  const [enriching, setEnriching] = useState(false)
  const [calculating, setCalculating] = useState(false)
  const [analysingTranscriptId, setAnalysingTranscriptId] = useState(null)
  const [showTaskModal, setShowTaskModal] = useState(false)

  const rawLeadTypes = useLeadTypes()
  const leadTypeOptions = [
    { value: '', label: 'Select type...' },
    ...rawLeadTypes.map(t => ({ value: t.name, label: t.name }))
  ]
  // The required-info vocabularies (migration 052). Admin-editable, not frozen
  // in the bundle — same reason the hardcoded lead_type list was removed.
  const channelOptions = useFieldOptions('lead_channel', 'How did they find us?')
  const timelineOptions = useFieldOptions('buying_timeline', 'How soon are they buying?')
  const engagementOptions = useFieldOptions('engagement_model', 'Retainer or success fee?')

  useEffect(() => {
    loadData()
  }, [id])

  async function loadData() {
    setLoading(true)
    try {
      const [leadData, activitiesData, transcriptsData, tagsData, leadTagsData, outreachData, demosData] = await Promise.all([
        getLeadById(id),
        getLeadActivities(id),
        getLeadTranscripts(id),
        getTags(),
        getLeadTags(id),
        getOutreachForLead(id).catch(() => []),
        getDemosForLead(id).catch(() => [])
      ])
      setLead(leadData)
      setEditedLead(leadData)
      setActivities(activitiesData)
      setTranscripts(transcriptsData)
      setAllTags(tagsData)
      setLeadTags(leadTagsData)
      setOutreachHistory(outreachData)
      setDemos(demosData)
    } catch (error) {
      console.error('Failed to load lead:', error)
    } finally {
      setLoading(false)
    }
  }

  async function refreshLead() {
    const leadData = await getLeadById(id)
    setLead(leadData)
    setEditedLead(leadData)
  }

  async function refreshActivities() {
    const [leadData, activitiesData] = await Promise.all([
      getLeadById(id),
      getLeadActivities(id)
    ])
    setLead(leadData)
    setEditedLead(leadData)
    setActivities(activitiesData)
  }

  async function refreshTranscripts() {
    const transcriptsData = await getLeadTranscripts(id)
    setTranscripts(transcriptsData)
  }

  async function refreshTags() {
    const leadTagsData = await getLeadTags(id)
    setLeadTags(leadTagsData)
  }

  async function handleSave() {
    try {
      // Assignment is staged in the draft like any other field (committing it
      // on change used to refetch the lead mid-edit and silently throw away
      // every unsaved field). Commit it through assignLead so assigned_by and
      // assigned_date get stamped, then drop those three keys from the
      // general update — editedLead still holds the pre-assignment values for
      // them and would overwrite the fresh stamps.
      let base = editedLead
      if (editedLead.assigned_to !== lead.assigned_to) {
        await assignLead(id, editedLead.assigned_to ?? null, currentPerson?.id)
        // eslint-disable-next-line no-unused-vars
        const { assigned_to, assigned_by, assigned_date, ...rest } = editedLead
        base = rest
      }
      const updatedLead = await updateLead(id, base, currentPerson?.id)
      setLead(updatedLead)
      setEditedLead(updatedLead)
      setIsEditing(false)
    } catch (error) {
      console.error('Failed to update lead:', error)
      toast.error(`Failed to update lead: ${error.message}`)
    }
  }

  // Single-field save for inline editing. Updates local state optimistically,
  // rolls back on error.
  async function saveField(field, value) {
    const prev = lead[field]
    const normalized = value === '' ? null : value
    setLead(l => ({ ...l, [field]: normalized }))
    setEditedLead(l => ({ ...l, [field]: normalized }))
    try {
      await updateLead(id, { [field]: normalized }, currentPerson?.id)
    } catch (error) {
      console.error(`Failed to update ${field}:`, error)
      toast.error(`Failed to save: ${error.message}`)
      setLead(l => ({ ...l, [field]: prev }))
      setEditedLead(l => ({ ...l, [field]: prev }))
      throw error
    }
  }

  async function handleDelete() {
    if (!confirm(`Delete ${lead.name}? This cannot be undone.`)) return

    try {
      await deleteLead(id)
      navigate('/pipeline')
    } catch (error) {
      console.error('Failed to delete lead:', error)
      toast.error('Failed to delete lead')
    }
  }

  // Archive is the reversible sibling of Delete: the row, its activities and
  // its calls all stay, it just leaves the boards, the counts and the
  // notification feed. It also keeps blocking duplicate imports.
  async function handleToggleArchived() {
    const next = !lead.is_archived
    try {
      const updated = await setLeadArchived(id, next, { currentPersonId: currentPerson?.id })
      setLead(updated)
      toast.success(next
        ? `${lead.name} archived — out of the boards, still fully here`
        : `${lead.name} restored to the pipeline`)
    } catch (error) {
      console.error('Failed to change archived state:', error)
      toast.error(`Failed to ${next ? 'archive' : 'restore'} lead`)
    }
  }

  async function handleAddActivity() {
    try {
      const { transcript, ...activityPayload } = newActivity
      await logActivity(id, activityPayload, currentPerson?.id)

      if (transcript?.trim()) {
        const saved = await createTranscript({
          lead_id: parseInt(id),
          title: `${newActivity.activity_type} — ${newActivity.activity_date}`,
          transcript,
          call_date: newActivity.activity_date,
          created_by: currentPerson?.id,
        })
        if (saved?.id) triggerAnalysis(saved.id, transcript)
      }

      clearNewActivity()
      setShowActivityForm(false)
      await refreshActivities()
      if (transcript?.trim()) await refreshTranscripts()
    } catch (error) {
      console.error('Failed to log activity:', error)
      toast.error(`Failed to log activity: ${error.message}`)
    }
  }

  async function handleAddTranscript() {
    try {
      const saved = await createTranscript({
        lead_id: parseInt(id),
        ...newTranscript,
        created_by: currentPerson?.id
      })
      clearNewTranscript()
      setShowTranscriptForm(false)
      await refreshTranscripts()

      // Auto-trigger AI analysis in the background
      if (saved?.id) {
        triggerAnalysis(saved.id, newTranscript.transcript)
      }
    } catch (error) {
      console.error('Failed to add transcript:', error)
      toast.error('Failed to add transcript')
    }
  }

  async function triggerAnalysis(transcriptId, transcriptText) {
    setAnalysingTranscriptId(transcriptId)
    try {
      await analyzeTranscript(transcriptId, transcriptText)
      await refreshTranscripts()
    } catch (error) {
      console.error('AI analysis failed:', error)
    } finally {
      setAnalysingTranscriptId(null)
    }
  }

  async function handleDeleteTranscript(transcriptId) {
    if (!confirm('Delete this transcript?')) return

    try {
      await deleteTranscript(transcriptId)
      await refreshTranscripts()
    } catch (error) {
      console.error('Failed to delete transcript:', error)
      toast.error('Failed to delete transcript')
    }
  }

  async function handleCalculateScore() {
    setCalculating(true)
    try {
      const score = await calculateLeadScore(id)
      await refreshLead()
      toast.success(`Lead score calculated: ${score}/100`)
    } catch (error) {
      console.error('Failed to calculate score:', error)
      toast.error('Failed to calculate score')
    } finally {
      setCalculating(false)
    }
  }

  async function handleEnrichFromLinkedIn() {
    if (!editedLead.linkedin_url) {
      toast.warn('Please add a LinkedIn URL first')
      return
    }

    setEnriching(true)
    try {
      await enrichLeadFromLinkedIn(id, editedLead.linkedin_url)
      await refreshLead()
    } catch (error) {
      console.error('Failed to enrich:', error)
      toast.error('Failed to enrich from LinkedIn: ' + error.message)
    } finally {
      setEnriching(false)
    }
  }

  async function handleAddTag(tagId) {
    try {
      await addTagToLead(id, tagId)
      await refreshTags()
    } catch (error) {
      console.error('Failed to add tag:', error)
      toast.error('Failed to add tag')
    }
  }

  async function handleRemoveTag(tagId) {
    try {
      await removeTagFromLead(id, tagId)
      await refreshTags()
    } catch (error) {
      console.error('Failed to remove tag:', error)
      toast.error('Failed to remove tag')
    }
  }

  async function handleAssignment(assignedToId) {
    try {
      const assignToPersonId = assignedToId ? parseInt(assignedToId) : null
      await assignLead(id, assignToPersonId, currentPerson?.id)
      await refreshLead()
    } catch (error) {
      console.error('Failed to assign lead:', error)
      toast.error('Failed to assign lead: ' + error.message)
    }
  }

  if (loading) {
    return <div className="loading">Loading lead...</div>
  }

  if (!lead) {
    return <div>Lead not found</div>
  }

  const activityTypeIcons = {
    call: <Phone size={16} />,
    email: <Mail size={16} />,
    linkedin_message: <Linkedin size={16} />,
    meeting: <Calendar size={16} />,
    sample_sent: <FileText size={16} />,
    proposal_sent: <FileText size={16} />,
    note: <FileText size={16} />
  }

  return (
    <div>
      <div className="page-header lead-detail-header">
        <div className="lead-detail-title">
          <Link to="/pipeline" className="back-btn" aria-label="Back to the pipeline">
            <ArrowLeft size={20} />
          </Link>
          <h1>{lead.name}</h1>
          {/* Stage lives in the header (Nov 2026): it is the thing most often
              changed on this page, and it used to sit mid-card below eight
              other fields. Same InlineField, same saveField('stage') path. */}
          <div className="lead-detail-stage" title="Change stage">
            <InlineField
              value={lead.stage}
              onSave={(v) => saveField('stage', v)}
              type="select"
              options={STAGE_OPTIONS}
              renderValue={(v) => <StageChip stage={v} />}
            />
          </div>
        </div>
        <div className="lead-detail-actions">
          {!isEditing ? (
            <>
              <button className="btn btn-primary" onClick={openActivityForm} title="Log a call, email, meeting or note on this lead">
                <Plus size={16} />
                Log activity
              </button>
              <button className="btn btn-secondary" onClick={() => setShowTaskModal(true)} title="Create a task in the Sage task tracker for this lead">
                <CheckSquare size={16} />
                Add Task
              </button>
              <button className="btn btn-secondary" onClick={() => setIsEditing(true)} title="Edit firmographics, decision timeline, and relationship fields">
                <Edit2 size={16} />
                More Fields
              </button>
              <button
                className="btn btn-secondary"
                onClick={handleToggleArchived}
                title={lead.is_archived
                  ? 'Put this lead back on the boards'
                  : 'Take this lead off the boards and out of notifications. Nothing is deleted.'}
              >
                {lead.is_archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                {lead.is_archived ? 'Restore' : 'Archive'}
              </button>
              <button className="btn btn-secondary btn-danger-quiet" onClick={handleDelete}>
                <Trash2 size={16} />
                Delete
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-secondary" onClick={() => {
                setIsEditing(false)
                setEditedLead(lead)
              }}>
                <X size={16} />
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleSave}>
                <Save size={16} />
                Save
              </button>
            </>
          )}
        </div>
      </div>

      {/* An archived lead still opens normally — it just isn't on any board.
          Say so plainly, or the page looks identical and the sweep looks like
          data loss. */}
      {lead.is_archived && (
        <div className="card" style={{
          padding: '12px 16px', marginBottom: '16px',
          background: 'var(--surface-subtle)', border: '1px solid var(--border)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--fs-base)', color: 'var(--text-2)' }}>
            <Archive size={15} />
            <span>
              <strong>Archived</strong>
              {lead.archived_at && ` on ${new Date(lead.archived_at).toLocaleDateString()}`}
              {lead.archived_reason && ` — ${lead.archived_reason}`}.
              {' '}Off the boards and out of notifications. Nothing was deleted; Restore puts it back.
            </span>
          </div>
        </div>
      )}

      <QuickLogBar leadId={lead.id} onSaved={refreshActivities} />

      <AgreementLinks
        lead={lead}
        currentPersonId={currentPerson?.id}
        onUpdated={(updated) => { if (updated) { setLead(updated); setEditedLead(updated) } }}
      />

      {/* The required-info / stale / no-transcript flag. A flag, never a gate —
          it names what is missing and blocks nothing. transcripts is already
          loaded on this page, so the transcript check is real rather than
          guessed; passing null would make it claim nothing. */}
      <LeadHealthFlag
        lead={lead}
        hasTranscript={transcripts.length > 0}
        onUpdated={(updated) => { setLead(updated); setEditedLead(updated) }}
      />

      {/* Every call with this lead, summarised, at the top — Om's "that's all
          I'd need to jog my memory up". Pure read of ai_analysis, which is
          already computed and stored when a transcript is pasted, so this costs
          no API credits. The full per-transcript detail stays below. */}
      <TranscriptDigest transcripts={transcripts} />

      <div className="lead-detail-grid">
        {/* Lead Info Card */}
        <div className="card">
          <h2>Lead Information</h2>

          {isEditing ? (
            <div className="form-grid">
              <div className="form-group">
                <label>Name *</label>
                <input
                  type="text"
                  value={editedLead.name}
                  onChange={(e) => setEditedLead({ ...editedLead, name: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>Firm</label>
                <input
                  type="text"
                  value={editedLead.firm_name || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, firm_name: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>Email</label>
                <input
                  type="email"
                  value={editedLead.email || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, email: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>Phone</label>
                <input
                  type="tel"
                  value={editedLead.phone || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, phone: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>LinkedIn URL</label>
                <input
                  type="url"
                  value={editedLead.linkedin_url || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, linkedin_url: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>Lead Type</label>
                <select
                  value={editedLead.lead_type || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, lead_type: e.target.value })}
                >
                  <option value="">Select type</option>
                  {rawLeadTypes.map(t => (
                    <option key={t.id} value={t.name}>{t.name}</option>
                  ))}
                </select>
              </div>

              <div className="form-group full-width">
                <label>Deal Criteria</label>
                <textarea
                  value={editedLead.deal_criteria || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, deal_criteria: e.target.value })}
                  rows={2}
                />
              </div>

              <div className="form-group full-width">
                <label>Notes</label>
                <textarea
                  value={editedLead.notes || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, notes: e.target.value })}
                  rows={3}
                />
              </div>

              <div className="form-group">
                <label>Stage</label>
                <select
                  value={editedLead.stage}
                  onChange={(e) => setEditedLead({ ...editedLead, stage: e.target.value })}
                >
                  <option value="outreach">New Lead / Outreach</option>
                  <option value="accepted">Accepted (no reply yet)</option>
                  <option value="responded">Responded</option>
                  <option value="meeting_booked">Meeting Booked</option>
                  <option value="warm_active">Warm / Active</option>
                  <option value="client">Client</option>
                  <option value="passed">Passed</option>
                </select>
              </div>

              <div className="form-group">
                <label>Outreach Stage</label>
                <select
                  value={editedLead.outreach_stage || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, outreach_stage: e.target.value })}
                >
                  <option value="">Not set</option>
                  <option value="cold">Cold</option>
                  <option value="messaged">Messaged</option>
                  <option value="followup_1">Follow-up 1</option>
                  <option value="followup_2">Follow-up 2</option>
                  <option value="replied">Replied</option>
                  <option value="meeting">Meeting</option>
                </select>
              </div>

              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <UserCheck size={16} />
                  Assigned To
                </label>
                <select
                  value={editedLead.assigned_to || ''}
                  onChange={(e) => setEditedLead(l => ({
                    ...l,
                    assigned_to: e.target.value ? parseInt(e.target.value) : null
                  }))}
                >
                  <option value="">Unassigned</option>
                  {people.map(person => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>
                  <input
                    type="checkbox"
                    checked={editedLead.needs_sample_deals || false}
                    onChange={(e) => setEditedLead({ ...editedLead, needs_sample_deals: e.target.checked })}
                  />
                  {' '}Needs Sample Deals
                </label>
              </div>

              {/* LinkedIn Enrichment Section */}
              <div className="form-group full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={16} />
                  CRM Context Summary
                  {editedLead.enrichment_status && (
                    <span className={`enrichment-badge enrichment-badge-${editedLead.enrichment_status}`}>
                      {editedLead.enrichment_status}
                    </span>
                  )}
                </label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' }}>
                  <input
                    type="url"
                    value={editedLead.linkedin_url || ''}
                    onChange={(e) => setEditedLead({ ...editedLead, linkedin_url: e.target.value })}
                    placeholder="Paste LinkedIn URL..."
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={handleEnrichFromLinkedIn}
                    disabled={!editedLead.linkedin_url || enriching}
                  >
                    {enriching && <span className="enrichment-spinner" />}
                    {enriching ? 'Summarising...' : 'Summarise'}
                  </button>
                </div>
                <div className="enrichment-disclaimer">
                  Summarises the fields already on this lead. It does not read LinkedIn — the URL is just the identifier.
                </div>

                {/* Rows from the era when this endpoint invented biographies from
                    a URL slug and wrote them here as fact. Kept, never trusted. */}
                {editedLead.enrichment_status === 'unverified_ai' && (
                  <div className="enrichment-unverified">
                    <strong>Unverified — AI-generated, never checked against LinkedIn.</strong>
                    <p>
                      The fields below were invented by a model that could not see this
                      person&apos;s profile. Treat every one of them as wrong until someone
                      confirms it. Do not repeat them on a call.
                    </p>
                    {editedLead.linkedin_headline && (
                      <div className="enrichment-field">
                        <span className="enrichment-field-label">Headline</span>
                        <span className="enrichment-field-value">{editedLead.linkedin_headline}</span>
                      </div>
                    )}
                    {editedLead.current_position && (
                      <div className="enrichment-field">
                        <span className="enrichment-field-label">Current Role</span>
                        <span className="enrichment-field-value">{editedLead.current_position}</span>
                      </div>
                    )}
                    {editedLead.education && (
                      <div className="enrichment-field">
                        <span className="enrichment-field-label">Education</span>
                        <span className="enrichment-field-value">{editedLead.education}</span>
                      </div>
                    )}
                    {editedLead.past_experience && (
                      <div className="enrichment-field">
                        <span className="enrichment-field-label">Past Experience</span>
                        <span className="enrichment-field-value enrichment-field-pre">{editedLead.past_experience}</span>
                      </div>
                    )}
                  </div>
                )}

                {editedLead.enrichment_status === 'summarized' && (
                  <div className="enrichment-results">
                    <div className="enrichment-timestamp">
                      Summarised {editedLead.enriched_at ? new Date(editedLead.enriched_at).toLocaleDateString() : ''} — the note is in the activity log below.
                    </div>
                  </div>
                )}

                {editedLead.enrichment_status === 'no_context' && (
                  <div className="enrichment-results">
                    <div className="enrichment-timestamp">
                      Nothing on file to summarise yet — add a firm, lead type or notes first.
                    </div>
                  </div>
                )}

                {editedLead.enrichment_status === 'failed' && (
                  <div className="enrichment-failed">
                    Enrichment failed. Check the LinkedIn URL and try again.
                  </div>
                )}

                {enriching && (
                  <div className="enrichment-loading">
                    <span className="enrichment-spinner" />
                    Summarising what the CRM knows...
                  </div>
                )}
              </div>

              {/* Firmographics Section */}
              <div className="form-group full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                <h3 style={{ marginBottom: '12px', fontSize: 'var(--fs-lg)', color: 'var(--gray-700)' }}>Firmographics</h3>
              </div>

              <div className="form-group">
                <label>AUM</label>
                <input
                  type="text"
                  value={editedLead.aum || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, aum: e.target.value })}
                  placeholder="e.g., $50M-$100M"
                />
              </div>

              <div className="form-group">
                <label>Portfolio Size</label>
                <input
                  type="number"
                  value={editedLead.portfolio_size || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, portfolio_size: parseInt(e.target.value) || null })}
                  placeholder="# of companies"
                />
              </div>

              <div className="form-group">
                <label>Fund Vintage</label>
                <input
                  type="text"
                  value={editedLead.fund_vintage || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, fund_vintage: e.target.value })}
                  placeholder="e.g., 2022"
                />
              </div>

              <div className="form-group full-width">
                <label>Investment Thesis</label>
                <textarea
                  value={editedLead.investment_thesis || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, investment_thesis: e.target.value })}
                  rows={2}
                  placeholder="What types of deals are they looking for?"
                />
              </div>

              <div className="form-group full-width">
                <label>Recent Deals</label>
                <textarea
                  value={editedLead.recent_deals || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, recent_deals: e.target.value })}
                  rows={2}
                  placeholder="Notable recent acquisitions or investments"
                />
              </div>

              {/* Decision Timeline Section */}
              <div className="form-group full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                <h3 style={{ marginBottom: '12px', fontSize: 'var(--fs-lg)', color: 'var(--gray-700)' }}>Decision Timeline</h3>
              </div>

              <div className="form-group">
                <label>Expected Close Date</label>
                <input
                  type="date"
                  value={editedLead.expected_close_date || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, expected_close_date: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>Budget Discussed</label>
                <input
                  type="text"
                  value={editedLead.budget_discussed || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, budget_discussed: e.target.value })}
                  placeholder="e.g., $5K-10K/month"
                />
              </div>

              <div className="form-group">
                <label>Decision Process Stage</label>
                <select
                  value={editedLead.decision_process_stage || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, decision_process_stage: e.target.value })}
                >
                  <option value="">Select stage</option>
                  <option value="Evaluation">Evaluation</option>
                  <option value="Approval">Approval</option>
                  <option value="Legal Review">Legal Review</option>
                  <option value="Contracting">Contracting</option>
                  <option value="Ready to Sign">Ready to Sign</option>
                </select>
              </div>

              <div className="form-group full-width">
                <label>Key Blockers</label>
                <textarea
                  value={editedLead.key_blockers || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, key_blockers: e.target.value })}
                  rows={2}
                  placeholder="What's preventing them from closing?"
                />
              </div>

              {/* Relationship Strength Section */}
              <div className="form-group full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                <h3 style={{ marginBottom: '12px', fontSize: 'var(--fs-lg)', color: 'var(--gray-700)' }}>Relationship Strength</h3>
              </div>

              <div className="form-group">
                <label>Relationship Strength</label>
                <select
                  value={editedLead.relationship_strength || 'cold'}
                  onChange={(e) => setEditedLead({ ...editedLead, relationship_strength: e.target.value })}
                >
                  <option value="cold">Cold</option>
                  <option value="warm">Warm</option>
                  <option value="strong">Strong</option>
                </select>
              </div>

              <div className="form-group">
                <label>Trust Level</label>
                <select
                  value={editedLead.trust_level || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, trust_level: e.target.value })}
                >
                  <option value="">Select level</option>
                  <option value="building">Building</option>
                  <option value="established">Established</option>
                  <option value="trusted_advisor">Trusted Advisor</option>
                </select>
              </div>

              <div className="form-group full-width">
                <label>Mutual Connections</label>
                <textarea
                  value={editedLead.mutual_connections || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, mutual_connections: e.target.value })}
                  rows={2}
                  placeholder="Who do we both know?"
                />
              </div>

              <div className="form-group full-width">
                <label>Referral Details</label>
                <textarea
                  value={editedLead.referral_details || ''}
                  onChange={(e) => setEditedLead({ ...editedLead, referral_details: e.target.value })}
                  rows={2}
                  placeholder="How were we introduced?"
                />
              </div>
            </div>
          ) : (
            <div className="info-grid">
              <div className="info-item">
                <label>Firm</label>
                <InlineField value={lead.firm_name} onSave={(v) => saveField('firm_name', v)} placeholder="Click to add firm" />
              </div>

              <div className="info-item">
                <label>Email</label>
                <InlineField
                  value={lead.email}
                  onSave={(v) => saveField('email', v)}
                  type="email"
                  placeholder="Click to add email"
                  renderValue={(v) => <a href={`mailto:${v}`} onClick={(e) => e.stopPropagation()}>{v}</a>}
                />
              </div>

              <div className="info-item">
                <label>Phone</label>
                <InlineField
                  value={lead.phone}
                  onSave={(v) => saveField('phone', v)}
                  type="tel"
                  placeholder="Click to add phone"
                  renderValue={(v) => <a href={`tel:${v}`} onClick={(e) => e.stopPropagation()}>{v}</a>}
                />
              </div>

              <div className="info-item">
                <label>LinkedIn</label>
                <InlineField
                  value={lead.linkedin_url}
                  onSave={(v) => saveField('linkedin_url', v)}
                  type="url"
                  placeholder="Click to add LinkedIn"
                  renderValue={(v) => <a href={v} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>View Profile</a>}
                />
              </div>

              <div className="info-item">
                <label>Lead Type</label>
                <InlineField
                  value={lead.lead_type || ''}
                  onSave={(v) => saveField('lead_type', v)}
                  type="select"
                  options={leadTypeOptions}
                  placeholder="Click to set type"
                  renderValue={(v) => <span className="lead-type-badge">{v}</span>}
                />
              </div>

              {/* Required info (migration 052 + src/lib/leadHealth.js). These are
                  the questions Dev and Om agreed every lead should answer;
                  LeadHealthFlag above names whichever are still blank. Channel is
                  first because it is the one that answers "is inbound or outbound
                  working" and it is missing on every lead in the database. */}
              <div className="info-item">
                <label>How they found us</label>
                <InlineField
                  value={lead.lead_channel || ''}
                  onSave={(v) => saveField('lead_channel', v)}
                  type="select"
                  options={channelOptions}
                  placeholder="Click to set channel"
                />
              </div>

              <div className="info-item">
                <label>Buying timeline</label>
                <InlineField
                  value={lead.buying_timeline || ''}
                  onSave={(v) => saveField('buying_timeline', v)}
                  type="select"
                  options={timelineOptions}
                  placeholder="Click to set timeline"
                />
              </div>

              <div className="info-item">
                <label>Acquisitions so far</label>
                <InlineField
                  value={lead.prior_acquisitions || ''}
                  onSave={(v) => saveField('prior_acquisitions', v)}
                  multiline
                  placeholder="Click to add — how many, what kind"
                />
              </div>

              {/* investment_thesis is also editable in the "More Fields" form, but
                  that form only DISPLAYS it when non-empty — so the one lead that
                  needs it most showed nothing at all and the flag pointed at a
                  field with no visible input. Surfaced here with the rest. */}
              <div className="info-item">
                <label>Do they have a thesis</label>
                <InlineField
                  value={lead.investment_thesis || ''}
                  onSave={(v) => saveField('investment_thesis', v)}
                  multiline
                  placeholder="Click to add — what are they actually looking for"
                />
              </div>

              <div className="info-item">
                <label>Retainer or success fee</label>
                <InlineField
                  value={lead.engagement_model || ''}
                  onSave={(v) => saveField('engagement_model', v)}
                  type="select"
                  options={engagementOptions}
                  placeholder="Click to set"
                />
              </div>

              <div className="info-item">
                <label>Outreach Stage</label>
                <InlineField
                  value={lead.outreach_stage || ''}
                  onSave={(v) => saveField('outreach_stage', v)}
                  type="select"
                  options={[
                    { value: '',         label: 'Not set' },
                    { value: 'cold',       label: 'Cold' },
                    { value: 'messaged',   label: 'Messaged' },
                    { value: 'followup_1', label: 'Follow-up 1' },
                    { value: 'followup_2', label: 'Follow-up 2' },
                    { value: 'replied',    label: 'Replied' },
                    { value: 'meeting',    label: 'Meeting' },
                  ]}
                  placeholder="Click to set"
                  renderValue={(v) => <span className="stage-badge">{v.charAt(0).toUpperCase() + v.slice(1)}</span>}
                />
              </div>

              <div className="info-item">
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <UserCheck size={16} />
                  Assigned To
                </label>
                <InlineField
                  value={lead.assigned_to ? String(lead.assigned_to) : ''}
                  onSave={(v) => handleAssignment(v)}
                  type="select"
                  options={[{ value: '', label: 'Unassigned' }, ...people.map(p => ({ value: String(p.id), label: p.name }))]}
                  placeholder="Click to assign"
                  renderValue={(v) => {
                    const person = people.find(p => p.id === parseInt(v))
                    return person ? person.name : 'Unknown'
                  }}
                />
                {lead.assigned_date && (
                  <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--gray-500)', marginTop: '4px' }}>
                    Assigned {new Date(lead.assigned_date).toLocaleDateString()}
                  </div>
                )}
              </div>

              <div className="info-item">
                <label>Added By</label>
                <div style={{ padding: '8px 0', color: 'var(--gray-700)' }}>
                  {people.find(p => p.id === lead.created_by)?.name || 'Unknown'}
                </div>
              </div>

              <div className="info-item full-width">
                <label>Next Steps</label>
                <InlineField
                  value={lead.next_steps}
                  onSave={(v) => saveField('next_steps', v)}
                  multiline
                  placeholder="Click to note what happens next on this lead (Cmd+Enter to save)"
                  renderValue={(v) => <span style={{ whiteSpace: 'pre-wrap' }}>{v}</span>}
                />
              </div>

              <div className="info-item full-width">
                <label>Deal Criteria</label>
                <InlineField
                  value={lead.deal_criteria}
                  onSave={(v) => saveField('deal_criteria', v)}
                  multiline
                  placeholder="Click to add deal criteria (Cmd+Enter to save)"
                />
              </div>

              <div className="info-item full-width">
                <label>Notes</label>
                <InlineField
                  value={lead.notes}
                  onSave={(v) => saveField('notes', v)}
                  multiline
                  placeholder="Click to add notes (Cmd+Enter to save)"
                  renderValue={(v) => <span style={{ whiteSpace: 'pre-wrap' }}>{v}</span>}
                />
              </div>

              {lead.needs_sample_deals && (
                <div className="info-item">
                  <div className="lead-flag">📋 Needs Sample Deals</div>
                </div>
              )}

              {/* Lead Score */}
              {lead.lead_score !== null && lead.lead_score !== undefined && (
                <div className="info-item full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <TrendingUp size={16} />
                    Lead Score
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '8px' }}>
                    <div style={{
                      fontSize: '32px',
                      fontWeight: 'bold',
                      color: lead.lead_score >= 75 ? 'var(--success)' : lead.lead_score >= 50 ? 'var(--warning)' : 'var(--gray-500)'
                    }}>
                      {lead.lead_score}
                      <span style={{ fontSize: '18px', color: 'var(--text-muted)' }}>/100</span>
                    </div>
                    <button className="btn btn-sm btn-secondary" onClick={handleCalculateScore} disabled={calculating}>
                      {calculating ? 'Calculating...' : 'Recalculate'}
                    </button>
                  </div>
                  {lead.score_last_calculated && (
                    <div style={{ fontSize: 'var(--fs-base)', color: 'var(--gray-500)', marginTop: '4px' }}>
                      Last calculated: {new Date(lead.score_last_calculated).toLocaleString()}
                    </div>
                  )}
                </div>
              )}

              {/* Firmographics */}
              {(lead.aum || lead.investment_thesis || lead.portfolio_size || lead.fund_vintage || lead.recent_deals) && (
                <>
                  <div className="info-item full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                    <h3 style={{ fontSize: 'var(--fs-lg)', color: 'var(--gray-700)', margin: 0 }}>Firmographics</h3>
                  </div>

                  {lead.aum && (
                    <div className="info-item">
                      <label>AUM</label>
                      <div>{lead.aum}</div>
                    </div>
                  )}

                  {lead.portfolio_size && (
                    <div className="info-item">
                      <label>Portfolio Size</label>
                      <div>{lead.portfolio_size} companies</div>
                    </div>
                  )}

                  {lead.fund_vintage && (
                    <div className="info-item">
                      <label>Fund Vintage</label>
                      <div>{lead.fund_vintage}</div>
                    </div>
                  )}

                  {lead.investment_thesis && (
                    <div className="info-item full-width">
                      <label>Investment Thesis</label>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{lead.investment_thesis}</div>
                    </div>
                  )}

                  {lead.recent_deals && (
                    <div className="info-item full-width">
                      <label>Recent Deals</label>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{lead.recent_deals}</div>
                    </div>
                  )}
                </>
              )}

              {/* Decision Timeline */}
              {(lead.expected_close_date || lead.budget_discussed || lead.decision_process_stage || lead.key_blockers) && (
                <>
                  <div className="info-item full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                    <h3 style={{ fontSize: 'var(--fs-lg)', color: 'var(--gray-700)', margin: 0 }}>Decision Timeline</h3>
                  </div>

                  {lead.expected_close_date && (
                    <div className="info-item">
                      <label>Expected Close Date</label>
                      <div>{new Date(lead.expected_close_date).toLocaleDateString()}</div>
                    </div>
                  )}

                  {lead.budget_discussed && (
                    <div className="info-item">
                      <label>Budget Discussed</label>
                      <div>{lead.budget_discussed}</div>
                    </div>
                  )}

                  {lead.decision_process_stage && (
                    <div className="info-item">
                      <label>Decision Process Stage</label>
                      <div><span className="stage-badge">{lead.decision_process_stage}</span></div>
                    </div>
                  )}

                  {lead.key_blockers && (
                    <div className="info-item full-width">
                      <label>Key Blockers</label>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{lead.key_blockers}</div>
                    </div>
                  )}
                </>
              )}

              {/* Relationship Strength */}
              {(lead.relationship_strength || lead.trust_level || lead.mutual_connections || lead.referral_details) && (
                <>
                  <div className="info-item full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                    <h3 style={{ fontSize: 'var(--fs-lg)', color: 'var(--gray-700)', margin: 0 }}>Relationship Strength</h3>
                  </div>

                  {lead.relationship_strength && (
                    <div className="info-item">
                      <label>Relationship</label>
                      <div><span className={`relationship-badge ${lead.relationship_strength}`}>{lead.relationship_strength}</span></div>
                    </div>
                  )}

                  {lead.trust_level && (
                    <div className="info-item">
                      <label>Trust Level</label>
                      <div>{lead.trust_level.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}</div>
                    </div>
                  )}

                  {lead.mutual_connections && (
                    <div className="info-item full-width">
                      <label>Mutual Connections</label>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{lead.mutual_connections}</div>
                    </div>
                  )}

                  {lead.referral_details && (
                    <div className="info-item full-width">
                      <label>Referral Details</label>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{lead.referral_details}</div>
                    </div>
                  )}
                </>
              )}

              {/* Legacy AI-invented profile fields. Nothing writes these any more;
                  they are shown only so the fabricated values aren't mistaken for fact. */}
              {(lead.current_position || lead.linkedin_headline || lead.education || lead.past_experience) && (
                <>
                  <div className="info-item full-width" style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '16px', marginTop: '16px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Linkedin size={16} />
                      LinkedIn Profile
                      <span className="enrichment-badge enrichment-badge-unverified_ai">unverified</span>
                    </label>
                    <div className="enrichment-disclaimer">
                      AI-generated from the profile URL alone and never verified. Assume it is wrong.
                    </div>
                  </div>

                  {lead.linkedin_headline && (
                    <div className="info-item full-width">
                      <div style={{ fontStyle: 'italic', color: 'var(--gray-600)' }}>{lead.linkedin_headline}</div>
                    </div>
                  )}

                  {lead.current_position && (
                    <div className="info-item">
                      <label>Current Position</label>
                      <div>{lead.current_position}</div>
                    </div>
                  )}

                  {lead.education && (
                    <div className="info-item">
                      <label>Education</label>
                      <div>{lead.education}</div>
                    </div>
                  )}

                  {lead.past_experience && (
                    <div className="info-item full-width">
                      <label>Past Experience</label>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{lead.past_experience}</div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Reach back out — scheduled follow-up + cadence for this lead */}
        <FollowUpCard
          lead={lead}
          currentPerson={currentPerson}
          onChange={updated => {
            // A lead row comes back for plain schedule edits; null means the
            // action also wrote an activity, so refetch both.
            if (updated) {
              setLead(updated)
              setEditedLead(updated)
            } else {
              refreshActivities()
            }
          }}
        />

        {/* Tags Card */}
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Tag size={20} />
              Tags
            </h2>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
            {leadTags.length === 0 && (
              <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-md)' }}>No tags yet</div>
            )}
            {leadTags.map(tag => (
              <div
                key={tag.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 12px',
                  background: tag.color || '#3b82f6',
                  color: 'white',
                  borderRadius: '16px',
                  fontSize: 'var(--fs-base)',
                  fontWeight: '500'
                }}
              >
                {tag.name}
                <button
                  onClick={() => handleRemoveTag(tag.id)}
                  style={{
                    background: 'rgba(255,255,255,0.3)',
                    border: 'none',
                    borderRadius: '50%',
                    width: '18px',
                    height: '18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    color: 'white',
                    fontSize: 'var(--fs-md)',
                    fontWeight: 'bold',
                    padding: 0
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '8px', fontSize: 'var(--fs-md)', fontWeight: '600' }}>Add Tag</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {allTags.filter(tag => !leadTags.find(lt => lt.id === tag.id)).map(tag => (
                <button
                  key={tag.id}
                  onClick={() => handleAddTag(tag.id)}
                  style={{
                    padding: '4px 12px',
                    background: 'white',
                    border: `2px solid ${tag.color || '#3b82f6'}`,
                    color: tag.color || '#3b82f6',
                    borderRadius: '16px',
                    fontSize: 'var(--fs-base)',
                    fontWeight: '500',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                  onMouseOver={(e) => {
                    e.target.style.background = tag.color || '#3b82f6'
                    e.target.style.color = 'white'
                  }}
                  onMouseOut={(e) => {
                    e.target.style.background = 'white'
                    e.target.style.color = tag.color || '#3b82f6'
                  }}
                >
                  + {tag.name}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Outreach History — every logged touch on this person, so the
            person-hub actually shows the outreach → reply journey. */}
        {outreachHistory.length > 0 && (
          <div className="card">
            <h2 style={{ marginBottom: '12px' }}>Outreach History <span style={{ fontSize: 'var(--fs-base)', fontWeight: 500, color: 'var(--text-muted)' }}>({outreachHistory.length})</span></h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {outreachHistory.map(o => (
                <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: '#fafafa', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', minWidth: '84px' }}>{o.outreach_date}</span>
                  <span style={{ fontSize: 'var(--fs-base)', fontWeight: 600, color: 'var(--text-2)' }}>{(o.outreach_type || '').replace(/_/g, ' ')}</span>
                  <span style={{
                    fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 8px', borderRadius: 'var(--radius-pill)',
                    background: o.status === 'replied' ? 'var(--success-bg)' : o.status === 'bounced' ? 'var(--danger-bg)' : 'var(--gray-100)',
                    color: o.status === 'replied' ? 'var(--success-text-strong)' : o.status === 'bounced' ? 'var(--danger-text-strong)' : 'var(--text-muted)'
                  }}>
                    {(o.status || 'sent').replace(/_/g, ' ')}
                  </span>
                  {o.logged_by_person?.name && (
                    <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>by {o.logged_by_person.name}</span>
                  )}
                  {o.message_content && (
                    <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', flex: '1 1 100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {o.message_content}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* PE OS Demos with this person */}
        {demos.length > 0 && (
          <div className="card">
            <h2 style={{ marginBottom: '12px' }}>PE OS Demos <span style={{ fontSize: 'var(--fs-base)', fontWeight: 500, color: 'var(--text-muted)' }}>({demos.length})</span></h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {demos.map(d => (
                <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: '#fafafa', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', minWidth: '84px' }}>{d.demo_date || 'unscheduled'}</span>
                  <span style={{
                    fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 8px', borderRadius: 'var(--radius-pill)',
                    background: d.stage === 'signed_up' ? 'var(--success-bg)' : d.stage === 'passed' ? 'var(--danger-bg)' : 'var(--primary-light)',
                    color: d.stage === 'signed_up' ? 'var(--success-text-strong)' : d.stage === 'passed' ? 'var(--danger-text-strong)' : 'var(--primary-text)'
                  }}>
                    {(d.stage || '').replace(/_/g, ' ')}
                  </span>
                  {d.use_case && <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>{d.use_case}</span>}
                  {d.next_steps && <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>→ {d.next_steps}</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Call history — separate from the activity timeline because calls
            are logged as outreach rows, not activities, and because "how many
            times have we tried this person" is its own question. */}
        {calls.length > 0 && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Calls</h2>
              <span style={{ color: 'var(--gray-600)', fontSize: 'var(--fs-base)' }}>
                {calls.length} dial{calls.length === 1 ? '' : 's'} ·{' '}
                {calls.filter(c => c.connected).length} connected
              </span>
            </div>
            <table style={{ width: '100%', fontSize: 'var(--fs-md)', borderCollapse: 'collapse' }}>
              <tbody>
                {calls.map(c => (
                  <tr key={c.id} style={{ borderTop: '1px solid var(--gray-100)' }}>
                    <td style={{ padding: '7px 6px', width: '150px', color: 'var(--gray-600)', fontVariantNumeric: 'tabular-nums' }}>
                      {c.called_at
                        ? new Date(c.called_at).toLocaleString('en-US', {
                            month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                            timeZone: 'Asia/Kolkata'
                          })
                        : c.outreach_date}
                    </td>
                    <td style={{ padding: '7px 6px', width: '14px' }}>
                      <span
                        title={c.connected ? 'The line connected' : 'Never picked up'}
                        style={{
                          display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%',
                          background: c.connected ? 'var(--success)' : 'var(--border-strong)'
                        }}
                      />
                    </td>
                    <td style={{ padding: '7px 6px' }}>
                      {c.logged_by_person?.name
                        || <span style={{ color: 'var(--warning-text)' }}>unclaimed</span>}
                    </td>
                    <td style={{ padding: '7px 6px', color: outcomeColor(c.call_outcome), fontWeight: 500 }}>
                      {c.call_outcome
                        ? outcomeLabel(c.call_outcome)
                        : <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>no outcome</span>}
                    </td>
                    <td style={{ padding: '7px 6px', width: '70px', textAlign: 'right', color: 'var(--gray-600)' }}>
                      {c.call_duration_seconds > 0 ? fmtDuration(c.call_duration_seconds) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {calls.some(c => c.notes) && (
              <div style={{ marginTop: '10px', fontSize: 'var(--fs-base)', color: 'var(--gray-600)' }}>
                {calls.filter(c => c.notes).map(c => (
                  <div key={c.id} style={{ padding: '4px 0' }}>
                    <strong>{c.outreach_date}:</strong> {c.notes}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Activity Timeline */}
        <div className="card" ref={activityCardRef}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h2>Activity Timeline</h2>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => (showActivityForm ? setShowActivityForm(false) : openActivityForm())}
            >
              {showActivityForm ? 'Cancel' : '+ Log Activity'}
            </button>
          </div>

          {showActivityForm && (
            <div className="activity-form">
              <div className="form-group">
                <label>Activity Type</label>
                <select
                  value={newActivity.activity_type}
                  onChange={(e) => setNewActivity({ ...newActivity, activity_type: e.target.value })}
                >
                  <option value="call">Phone Call</option>
                  <option value="email">Email</option>
                  <option value="linkedin_message">LinkedIn Message</option>
                  <option value="meeting">Meeting</option>
                  <option value="sample_sent">Sample Deals Sent</option>
                  <option value="proposal_sent">Proposal Sent</option>
                  <option value="note">Note</option>
                </select>
              </div>

              <div className="form-group">
                <label>Notes</label>
                <textarea
                  value={newActivity.notes}
                  onChange={(e) => setNewActivity({ ...newActivity, notes: e.target.value })}
                  placeholder="What happened?"
                  rows={3}
                />
              </div>

              {(newActivity.activity_type === 'call' || newActivity.activity_type === 'meeting') && (
                <div className="form-group">
                  <label>Call Transcript (Optional)</label>
                  <textarea
                    value={newActivity.transcript}
                    onChange={(e) => setNewActivity({ ...newActivity, transcript: e.target.value })}
                    placeholder="Paste full call transcript here..."
                    rows={8}
                    style={{ fontFamily: 'monospace', fontSize: 'var(--fs-base)' }}
                  />
                </div>
              )}

              <button className="btn btn-primary" onClick={handleAddActivity}>
                Log Activity
              </button>
            </div>
          )}

          <div className="activity-timeline">
            {activities.length === 0 && (
              <div className="empty-state">No activities yet</div>
            )}

            {activities.map((activity) => (
              <div key={activity.id} className="activity-item">
                <div className="activity-icon">
                  {activityTypeIcons[activity.activity_type] || <FileText size={16} />}
                </div>
                <div className="activity-content">
                  <div className="activity-header">
                    <strong>{activity.activity_type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}</strong>
                    <span className="activity-date">
                      {new Date(activity.activity_date).toLocaleString()}
                    </span>
                  </div>
                  {activity.notes && (
                    <div className="activity-notes">{activity.notes}</div>
                  )}
                  {activity.transcript && (
                    <details className="activity-transcript" style={{ marginTop: '12px' }}>
                      <summary style={{ cursor: 'pointer', color: 'var(--primary)', fontWeight: '600', marginBottom: '8px' }}>
                        📝 View Call Transcript
                      </summary>
                      <div style={{
                        background: 'var(--gray-50)',
                        padding: '16px',
                        borderRadius: 'var(--radius-md)',
                        whiteSpace: 'pre-wrap',
                        fontFamily: 'monospace',
                        fontSize: 'var(--fs-base)',
                        lineHeight: '1.6',
                        color: 'var(--gray-700)',
                        maxHeight: '400px',
                        overflowY: 'auto'
                      }}>
                        {activity.transcript}
                      </div>
                    </details>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Call Transcripts */}
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h2><Phone size={20} /> Call Transcripts</h2>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => setShowTranscriptForm(!showTranscriptForm)}
            >
              {showTranscriptForm ? 'Cancel' : '+ Add Transcript'}
            </button>
          </div>

          {showTranscriptForm && (
            <div className="activity-form" style={{ marginBottom: '24px' }}>
              <div className="form-group">
                <label>Title (Optional)</label>
                <input
                  type="text"
                  value={newTranscript.title}
                  onChange={(e) => setNewTranscript({ ...newTranscript, title: e.target.value })}
                  placeholder="e.g., Discovery Call - Feb 10"
                />
              </div>

              <div className="form-group">
                <label>Call Date</label>
                <input
                  type="date"
                  value={newTranscript.call_date}
                  onChange={(e) => setNewTranscript({ ...newTranscript, call_date: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label>Transcript *</label>
                <textarea
                  value={newTranscript.transcript}
                  onChange={(e) => setNewTranscript({ ...newTranscript, transcript: e.target.value })}
                  placeholder="Paste full call transcript here..."
                  rows={10}
                  style={{ fontFamily: 'monospace', fontSize: 'var(--fs-base)' }}
                />
              </div>

              <button
                className="btn btn-primary"
                onClick={handleAddTranscript}
                disabled={!newTranscript.transcript}
              >
                Save Transcript
              </button>
            </div>
          )}

          <div className="transcripts-list">
            {transcripts.length === 0 && !showTranscriptForm && (
              <div className="empty-state">No transcripts yet</div>
            )}

            {transcripts.map((transcript) => (
              <div key={transcript.id} className="transcript-item">
                <div className="transcript-header">
                  <div>
                    <h4>{transcript.title || `Call - ${new Date(transcript.call_date).toLocaleDateString()}`}</h4>
                    <span className="transcript-date">
                      {new Date(transcript.call_date).toLocaleDateString('en-US', {
                        weekday: 'short',
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric'
                      })}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    {!transcript.ai_analysis && analysingTranscriptId !== transcript.id && (
                      <button
                        className="btn btn-sm"
                        style={{ fontSize: 'var(--fs-sm)' }}
                        onClick={() => triggerAnalysis(transcript.id, transcript.transcript)}
                        title="Analyse with AI"
                      >
                        <Sparkles size={14} /> Analyse
                      </button>
                    )}
                    {analysingTranscriptId === transcript.id && (
                      <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <span className="loading-spinner" style={{ width: '14px', height: '14px', borderWidth: '2px' }}></span>
                        Analysing…
                      </span>
                    )}
                    {transcript.ai_analysis && (
                      <button
                        className="btn btn-sm"
                        style={{ fontSize: 'var(--fs-sm)' }}
                        onClick={() => triggerAnalysis(transcript.id, transcript.transcript)}
                        title="Re-analyse"
                      >
                        <Sparkles size={14} /> Re-analyse
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      onClick={() => handleDeleteTranscript(transcript.id)}
                      title="Delete transcript"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                <div className="transcript-content">
                  {transcript.transcript}
                </div>

                {/* AI Analysis Panel */}
                {transcript.ai_analysis && (
                  <div className="ai-analysis-panel">
                    <div className="ai-analysis-header">
                      <Sparkles size={14} />
                      <span>AI Analysis</span>
                      {transcript.ai_analysis.analysed_at && (
                        <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginLeft: 'auto' }}>
                          {new Date(transcript.ai_analysis.analysed_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <p style={{ margin: '0 0 12px', fontSize: 'var(--fs-md)', lineHeight: '1.6', color: 'var(--text-2)' }}>
                      {transcript.ai_analysis.summary}
                    </p>

                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '12px', alignItems: 'center' }}>
                      {/* Sentiment badge */}
                      <span className={`ai-sentiment ai-sentiment--${(transcript.ai_analysis.sentiment || 'Neutral').toLowerCase()}`}>
                        {transcript.ai_analysis.sentiment}
                      </span>

                      {/* Fit score stars */}
                      <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-muted)' }}>
                        Fit:{' '}
                        {Array.from({ length: 5 }, (_, i) => (
                          <span key={i} style={{ color: i < transcript.ai_analysis.fit_score ? 'var(--warning-text)' : 'var(--gray-300)' }}>★</span>
                        ))}
                        {' '}<span style={{ color: 'var(--text-muted)' }}>({transcript.ai_analysis.fit_reasoning})</span>
                      </span>
                    </div>

                    {/* Next step callout */}
                    <div className="ai-next-step">
                      <strong>Next step:</strong> {transcript.ai_analysis.next_step}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {showTaskModal && (
        <TaskModal
          leadId={lead.id}
          firm={lead.firm_name || lead.name}
          people={people}
          defaultAssigneeId={lead.assigned_to || currentPerson?.id || ''}
          onClose={() => setShowTaskModal(false)}
        />
      )}
    </div>
  )
}

// The five task types Dev signed off on. Each seeds the title/description/
// priority/due-date; the user can tweak any field before creating.
const TASK_PRESETS = [
  { key: 'follow_up',    label: 'Follow up',         priority: 'high',   dueDays: 2, title: f => `Follow up with ${f}`,        desc: (f, id) => `Follow up with ${f}. CRM lead #${id}.` },
  { key: 'reply',        label: 'Reply',             priority: 'high',   dueDays: 1, title: f => `Reply to ${f}`,              desc: (f, id) => `Reply to ${f}. CRM lead #${id}.` },
  { key: 'meeting_prep', label: 'Prep for meeting',  priority: 'medium', dueDays: 1, title: f => `Prep for meeting with ${f}`, desc: (f, id) => `Prepare for the meeting / intro call with ${f}. CRM lead #${id}.` },
  { key: 'send_samples', label: 'Send sample deals', priority: 'medium', dueDays: 1, title: f => `Send sample deals to ${f}`,  desc: (f, id) => `Send sample deals to ${f}. CRM lead #${id}.` },
  { key: 'custom',       label: 'Custom',            priority: 'medium', dueDays: 2, title: () => '',                          desc: () => '' },
]

function TaskModal({ leadId, firm, people, defaultAssigneeId, onClose }) {
  const { toast } = useToast()
  const [taskType, setTaskType] = useState('follow_up')
  const [saving, setSaving] = useState(false)

  const presetFor = (key) => {
    const p = TASK_PRESETS.find(x => x.key === key) || TASK_PRESETS[0]
    return { title: p.title(firm), description: p.desc(firm, leadId), priority: p.priority, dueDate: istAddDays(istToday(), p.dueDays) }
  }
  const [form, setForm] = useState(() => ({ ...presetFor('follow_up'), assigneePersonId: defaultAssigneeId ? String(defaultAssigneeId) : '' }))

  function selectType(key) {
    setTaskType(key)
    setForm(f => ({ ...f, ...presetFor(key) }))
  }
  const update = (field, value) => setForm(f => ({ ...f, [field]: value }))

  async function submit(e) {
    e.preventDefault()
    if (!form.title.trim() || !form.dueDate || saving) return
    setSaving(true)
    try {
      await createTrackerTask({
        entityType: 'lead', leadId, taskType,
        title: form.title, description: form.description,
        dueDate: form.dueDate, priority: form.priority,
        assigneePersonId: form.assigneePersonId ? parseInt(form.assigneePersonId, 10) : null,
      })
      toast.success('Task added to tracker')
      onClose()
    } catch (err) {
      console.error('Failed to create task:', err)
      toast.error('Failed to create task: ' + err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Add Task</h2>
        <form onSubmit={submit}>
          <div className="form-group">
            <label>Task Type</label>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {TASK_PRESETS.map(p => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => selectType(p.key)}
                  style={{
                    padding: '5px 12px', borderRadius: 'var(--radius-pill)', fontSize: 'var(--fs-sm)', cursor: 'pointer',
                    border: taskType === p.key ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                    background: taskType === p.key ? 'var(--primary-light)' : 'white',
                    color: taskType === p.key ? 'var(--primary-strong)' : 'var(--text-muted)',
                    fontWeight: taskType === p.key ? 600 : 500,
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label>Title *</label>
            <input type="text" value={form.title} onChange={e => update('title', e.target.value)} placeholder="Task title" required autoFocus />
          </div>

          <div className="form-group">
            <label>Description</label>
            <textarea value={form.description} onChange={e => update('description', e.target.value)} rows={3} placeholder="Details (optional)" />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Due Date *</label>
              <input type="date" value={form.dueDate} onChange={e => update('dueDate', e.target.value)} required />
            </div>
            <div className="form-group">
              <label>Priority</label>
              <select value={form.priority} onChange={e => update('priority', e.target.value)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>Assign To</label>
            <select value={form.assigneePersonId} onChange={e => update('assigneePersonId', e.target.value)}>
              <option value="">Me / unassigned</option>
              {people.map(p => (
                <option key={p.id} value={String(p.id)}>{p.name}</option>
              ))}
            </select>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !form.title.trim() || !form.dueDate}>
              {saving ? 'Adding…' : 'Add Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default LeadDetail
