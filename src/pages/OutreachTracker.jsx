import { useState, useEffect, useRef } from 'react'
import { getOutreachLog, logOutreach, logOutreachBatch, updateOutreach, deleteOutreach, getPersonDashboardStats, getLeads, createLead, findLeadByLinkedInUrl, updateLead, getEmailTemplates, getTags, createTag, addTagToLeads } from '../lib/crm-api'
import { isLinkedInUrl, nameFromLinkedInUrl, normalizeLinkedInUrl } from '../lib/linkedin'
import { useApp } from '../App'
import { Target, Mail, Linkedin, Phone, MessageSquare, Trash2, CheckCircle, XCircle, Clock, TrendingUp, Upload, Edit2, Zap, X, AlertTriangle, ExternalLink } from 'lucide-react'
import { useFieldOptions } from '../hooks/useFieldOptions'
import { useToast } from '../components/Toast'
import { useSessionState } from '../hooks/useSessionState'
import { dailyTargetOf, hasTarget } from '../lib/targets'
import { istToday } from '../lib/dateUtils'
import { parseCSVText } from '../lib/csv'
import { OUTREACH_STATUSES } from '../lib/outreachStatus'

// Map free-text CSV values into the canonical dropdown keys the table uses.
// Without this, a row that says "Cold Email" or "LinkedIn" would import as
// the literal string and not match the filter / status dropdowns.
// eslint-disable-next-line no-unused-vars -- unwired since the CSV-import/form rework; kept, not deleted (2026-11-30)
function normalizeOutreachType(raw) {
  const v = String(raw || '').toLowerCase().trim()
  if (!v) return null
  if (['cold_email', 'linkedin_message', 'phone_call', 'other'].includes(v)) return v
  if (v.includes('linkedin') || v === 'li' || v === 'li msg' || v === 'in mail' || v === 'inmail') return 'linkedin_message'
  if (v.includes('email') || v === 'mail' || v === 'cold') return 'cold_email'
  if (v.includes('phone') || v.includes('call')) return 'phone_call'
  return 'other'
}

const EMPTY_OUTREACH = {
  lead_id: null,
  lead_name: '',
  firm_name: '',
  outreach_type: 'cold_email',
  status: 'sent',
  notes: '',
  message_content: '',
  platform_details: '',
  fit_score: null,
  industry: '',
  deal_size: '',
  location: '',
  lead_source: ''
}

const EMPTY_LEAD_FORM = {
  lead_id: null,
  name: '',
  firm_name: '',
  linkedin_url: '',
  lead_type: '',
  lead_source: '',
  stage: 'outreach',
  outreach_stage: '',
  tags: '',
  email: '',
  phone: '',
  deal_criteria: '',
  notes: '',
  message_content: ''
}

function OutreachTracker() {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const industryOptions = useFieldOptions('industry')
  const dealSizeOptions = useFieldOptions('deal_size')
  const locationOptions = useFieldOptions('location')
  const leadSourceOptions = useFieldOptions('lead_source')
  const [outreaches, setOutreaches] = useState([])
  const [templates, setTemplates] = useState([])
  const [todayCount, setTodayCount] = useState(0)
  const [streak, setStreak] = useState(0)
  const [weeklyStats, setWeeklyStats] = useState([])
  const [leads, setLeads] = useState([])
  const [loading, setLoading] = useState(true)

  // Persist in-progress form input across page navigations within the tab.
  const [showForm, setShowForm] = useSessionState('ot:showForm', false)
  const [newOutreach, setNewOutreach, clearNewOutreach] = useSessionState('ot:newOutreach', EMPTY_OUTREACH)
  const [newLeadForm, setNewLeadForm, clearNewLeadForm] = useSessionState('ot:newLeadForm', EMPTY_LEAD_FORM)
  const [quickUrl, setQuickUrl] = useSessionState('ot:quickUrl', '')

  const [showCsvUpload, setShowCsvUpload] = useState(false)
  const [csvFile, setCsvFile] = useState(null)
  const [csvUploading, setCsvUploading] = useState(false)
  const [selectedOutreach, setSelectedOutreach] = useState(null)
  const [showDetailsModal, setShowDetailsModal] = useState(false)
  // Pending edits inside the details modal — only fields the user actually
  // changed are sent on save, so unrelated columns aren't clobbered.
  const [editedFields, setEditedFields] = useState({})
  const [savingEdits, setSavingEdits] = useState(false)

  const [quickLogging, setQuickLogging] = useState(false)

  // Real-time LinkedIn URL dedup check
  const urlCheckTimer = useRef(null)
  const [urlCheck, setUrlCheck] = useState({ status: 'idle', lead: null }) // idle|checking|found|not_found

  // Post-add result modal (single entry)
  const [entryResult, setEntryResult] = useState(null) // { lead, isNew, outreach } | null
  const [entryEdits, setEntryEdits] = useState({})
  const [entrySaving, setEntrySaving] = useState(false)

  // CSV preview modal (shown before actual import)
  const [csvPreview, setCsvPreview] = useState(null) // { rows: [{...fields, _dupe, _existingLead, _edits}] } | null
  const [csvImporting, setCsvImporting] = useState(false)

  useEffect(() => {
    clearTimeout(urlCheckTimer.current)
    const url = quickUrl.trim()
    if (!isLinkedInUrl(url)) {
      setUrlCheck(c => c.status === 'idle' ? c : { status: 'idle', lead: null })
      return
    }
    setUrlCheck({ status: 'checking', lead: null })
    urlCheckTimer.current = setTimeout(async () => {
      try {
        const lead = await findLeadByLinkedInUrl(url)
        setUrlCheck({ status: lead ? 'found' : 'not_found', lead: lead || null })
      } catch {
        setUrlCheck({ status: 'idle', lead: null })
      }
    }, 450)
    return () => clearTimeout(urlCheckTimer.current)
  }, [quickUrl])

  const [filter, setFilter] = useState({
    view: 'today', // 'today', 'week', 'all'
    type: 'all',
    status: 'all'
  })

  useEffect(() => {
    loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, currentPerson?.id])

  async function loadData() {
    if (!currentPerson?.id) return
    setLoading(true)
    try {
      const [dashStats, leadsData, templateData] = await Promise.all([
        getPersonDashboardStats(currentPerson.id, { weekDays: 7, daysBack: 30, dailyGoal: dailyTargetOf(currentPerson) }),
        getLeads({}, currentPerson.id),
        getEmailTemplates().catch(() => [])
      ])

      setTodayCount(dashStats.todayCount)
      setStreak(dashStats.streak)
      setWeeklyStats(dashStats.dailyStats)
      setLeads(leadsData)
      setTemplates(templateData)

      // Get outreaches based on filter
      const filters = {}
      if (filter.view === 'today') {
        filters.outreach_date = istToday()
      } else if (filter.view === 'week') {
        filters.days_back = 7
      } else {
        filters.days_back = 30
      }

      if (filter.type !== 'all') {
        filters.outreach_type = filter.type
      }

      if (filter.status !== 'all') {
        filters.status = filter.status
      }

      const outreachData = await getOutreachLog(filters, currentPerson.id)
      setOutreaches(outreachData)
    } catch (error) {
      console.error('Failed to load outreach data:', error)
    } finally {
      setLoading(false)
    }
  }

  async function handleQuickLog() {
    const url = quickUrl.trim()
    if (!url) {
      toast.warn('Paste a LinkedIn URL first')
      return
    }
    if (!isLinkedInUrl(url)) {
      toast.warn("That doesn't look like a LinkedIn URL")
      return
    }

    setQuickLogging(true)
    try {
      // Reuse existing lead if we already have one for this profile;
      // otherwise create a fresh lead so the outreach is linked.
      let lead = await findLeadByLinkedInUrl(url)
      let leadCreated = false
      if (!lead) {
        const guessedName = nameFromLinkedInUrl(url) || 'Unknown'
        lead = await createLead({
          name: guessedName,
          linkedin_url: url,
          stage: 'outreach',
          lead_source: ''
        }, currentPerson?.id)
        leadCreated = true
      }

      await logOutreach({
        lead_id: lead.id,
        lead_name: lead.name,
        firm_name: lead.firm_name || '',
        outreach_type: 'linkedin_message',
        status: 'sent',
        platform_details: url
      }, currentPerson?.id, currentPerson?.name)

      setQuickUrl('')
      setUrlCheck({ status: 'idle', lead: null })
      setEntryResult({ lead, isNew: leadCreated, outreach: { outreach_type: 'linkedin_message', status: 'sent', platform_details: url } })
      setEntryEdits({})
      await loadData()
    } catch (error) {
      console.error('Quick-log failed:', error)
      toast.error('Quick-log failed: ' + error.message)
    } finally {
      setQuickLogging(false)
    }
  }

  // eslint-disable-next-line no-unused-vars -- unwired since the CSV-import/form rework; kept, not deleted (2026-11-30)
  async function handleAddOutreach() {
    if (!newOutreach.lead_name && !newOutreach.lead_id) {
      toast.warn('Please enter a lead name or select from dropdown')
      return
    }

    try {
      let outreachData = { ...newOutreach }

      // Auto-create a lead record when the user typed a name manually
      // (no lead_id from the dropdown). Without this, the outreach entry
      // has a dangling lead_name string that never appears in the pipeline.
      if (outreachData.lead_name && !outreachData.lead_id) {
        const lead = await createLead({
          name: outreachData.lead_name.trim(),
          firm_name: outreachData.firm_name || null,
          lead_source: outreachData.lead_source || null,
          industry: outreachData.industry || null,
          stage: 'outreach'
        }, currentPerson?.id)
        outreachData = { ...outreachData, lead_id: lead.id }
      }

      await logOutreach(outreachData, currentPerson?.id, currentPerson?.name)
      const leadForModal = outreachData.lead_id
        ? leads.find(l => l.id === outreachData.lead_id) || { id: outreachData.lead_id, name: outreachData.lead_name, firm_name: outreachData.firm_name }
        : { name: outreachData.lead_name, firm_name: outreachData.firm_name }
      setEntryResult({ lead: leadForModal, isNew: !outreachData.lead_id || !newOutreach.lead_id, outreach: outreachData })
      setEntryEdits({})
      clearNewOutreach()
      setShowForm(false)
      await loadData()
    } catch (error) {
      console.error('Failed to log outreach:', error)
      toast.error('Failed to log outreach')
    }
  }

  function handleLeadSelectForForm(e) {
    const leadId = parseInt(e.target.value)
    if (!leadId) { setNewLeadForm(EMPTY_LEAD_FORM); return }
    const lead = leads.find(l => l.id === leadId)
    if (lead) {
      setNewLeadForm({
        ...EMPTY_LEAD_FORM,
        lead_id: lead.id,
        name: lead.name || '',
        firm_name: lead.firm_name || '',
        linkedin_url: lead.linkedin_url || '',
        lead_type: lead.lead_type || '',
        lead_source: lead.lead_source || '',
        stage: lead.stage || 'outreach',
        outreach_stage: lead.outreach_stage || '',
        email: lead.email || '',
        phone: lead.phone || '',
        deal_criteria: lead.deal_criteria || '',
        notes: lead.notes || '',
        message_content: lead.message_content || ''
      })
    }
  }

  async function handleAddLead() {
    if (!newLeadForm.name.trim() && !newLeadForm.lead_id) {
      toast.warn('Name is required')
      return
    }
    try {
      const { lead_id, tags: tagStr, ...leadFields } = newLeadForm
      const tagList = tagStr ? tagStr.split(',').map(t => t.trim()).filter(Boolean) : []
      const payload = { ...leadFields, outreach_stage: leadFields.outreach_stage || null }

      let leadId
      if (lead_id) {
        const existing = leads.find(l => l.id === lead_id)
        const changes = {}
        if (existing) {
          for (const k of Object.keys(leadFields)) {
            const newVal = leadFields[k]
            const oldVal = existing[k] ?? null
            // Treat '' and null as equivalent (no change) unless the form is
            // explicitly clearing a field that had a real value.
            const effectiveNew = newVal === '' ? null : newVal
            if (effectiveNew !== oldVal) {
              changes[k] = effectiveNew
            }
          }
        }
        if (Object.keys(changes).length) await updateLead(lead_id, changes, currentPerson?.id)
        leadId = lead_id
      } else {
        const created = await createLead(payload, currentPerson?.id)
        leadId = created?.id
      }

      if (tagList.length && leadId) {
        const allTags = await getTags()
        for (const tagName of tagList) {
          let tag = allTags.find(t => t.name.toLowerCase() === tagName.toLowerCase())
          if (!tag) tag = await createTag(tagName)
          if (tag?.id) await addTagToLeads([leadId], tag.id)
        }
      }

      toast.success(lead_id ? 'Lead updated' : 'Lead added')
      clearNewLeadForm()
      setShowForm(false)
      setLeads(await getLeads({}, currentPerson?.id))
    } catch (error) {
      console.error('Failed to save lead:', error)
      toast.error('Failed to save lead: ' + error.message)
    }
  }

  async function handleCsvUpload(e) {
    e.preventDefault()
    if (!csvFile) {
      toast.warn('Please select a CSV file')
      return
    }

    setCsvUploading(true)
    try {
      const text = await csvFile.text()
      const parsed = parseCSVText(text)
      if (parsed.length < 2) {
        toast.warn('CSV has no data rows')
        return
      }
      const headers = parsed[0].map(h => h.trim().toLowerCase())

      const LEAD_FIELDS = ['name', 'firm_name', 'linkedin_url', 'lead_type', 'lead_source',
        'stage', 'outreach_stage', 'email', 'phone', 'deal_criteria', 'notes', 'tags']

      const parsedRows = []
      let skipped = 0
      for (let i = 1; i < parsed.length; i++) {
        const lead = {}
        headers.forEach((header, idx) => {
          const raw = parsed[i][idx]
          if (!raw) return
          const value = String(raw).trim()
          if (!value) return
          if (header === 'name' || (header.includes('name') && !header.includes('firm') && !header.includes('company'))) lead.name = value
          else if (header.includes('firm') || header.includes('company')) lead.firm_name = value
          else if (header.includes('linkedin')) lead.linkedin_url = value
          else if (header === 'lead_type' || header === 'type') lead.lead_type = value
          else if (header === 'lead_source' || header === 'source') lead.lead_source = value
          else if (header === 'stage' || header === 'pipeline stage') {
            const STAGE_MAP = {
              'new lead / outreach': 'outreach', 'new lead': 'outreach', 'cold outreach': 'outreach', 'outreach': 'outreach',
              'responded': 'responded', 'response': 'responded',
              'meeting booked': 'meeting_booked', 'meeting_booked': 'meeting_booked', 'meeting scheduled': 'meeting_booked',
              'warm / active': 'warm_active', 'warm_active': 'warm_active', 'warm active': 'warm_active', 'warm lead': 'warm_active', 'active': 'warm_active', 'active conversation': 'warm_active',
              'client': 'client',
              'reach out later': 'reach_out_later', 'reach_out_later': 'reach_out_later', 'later': 'reach_out_later',
              'passed': 'passed', 'dead': 'passed',
            }
            lead.stage = STAGE_MAP[value.toLowerCase()] || value
          }
          else if (header === 'outreach_stage' || header === 'outreach stage') {
            const OUTREACH_STAGE_MAP = {
              'cold': 'cold', 'cold outreach': 'cold',
              'messaged': 'messaged', 'message sent': 'messaged',
              'follow-up 1': 'followup_1', 'followup 1': 'followup_1', 'followup_1': 'followup_1', 'follow up 1': 'followup_1', 'fu1': 'followup_1',
              'follow-up 2': 'followup_2', 'followup 2': 'followup_2', 'followup_2': 'followup_2', 'follow up 2': 'followup_2', 'fu2': 'followup_2',
              'replied': 'replied', 'reply': 'replied',
              'meeting': 'meeting', 'meeting booked': 'meeting',
            }
            lead.outreach_stage = OUTREACH_STAGE_MAP[value.toLowerCase()] || value
          }
          else if (header === 'tags' || header === 'tag') lead._tags = value.split(',').map(t => t.trim()).filter(Boolean)
          else if (header.includes('location')) lead.location = value
          else if (header.includes('fit') || header.includes('score')) {
            const n = parseInt(value, 10)
            if (n >= 1 && n <= 5) lead.fit_score = n
          }
          else if (header === 'date' || header.includes('contact date') || header.includes('first contact')) lead.first_contact_date = value
          else if (header.includes('email')) lead.email = value
          else if (header.includes('phone')) lead.phone = value
          else if (header.includes('criteria') || header.includes('deal')) lead.deal_criteria = value
          else if (header.includes('message') || header.includes('content')) lead.message_content = value
          else if (header.includes('note')) lead.notes = value
        })
        if (!lead.name) { skipped++; continue }
        parsedRows.push(lead)
      }

      if (parsedRows.length === 0) {
        toast.warn(skipped > 0 ? `All ${skipped} rows skipped — no Name found` : 'No valid rows in CSV')
        return
      }

      // Load existing leads once for dedup: match by linkedin_url → email → name+firm
      // includeArchived: true — dedup must see archived leads or they get re-created.
      const existingLeads = await getLeads({ includeArchived: true }, null)
      const byLinkedIn = new Map()
      const byEmail = new Map()
      const byNameFirm = new Map()
      for (const l of existingLeads || []) {
        if (l.linkedin_url) { const k = normalizeLinkedInUrl(l.linkedin_url); if (k) byLinkedIn.set(k, l) }
        if (l.email) byEmail.set(l.email.toLowerCase(), l)
        if (l.name && l.firm_name) byNameFirm.set(`${l.name.toLowerCase()}|${l.firm_name.toLowerCase()}`, l)
      }

      const COMPARABLE = [...LEAD_FIELDS.filter(f => f !== 'tags'), 'location', 'fit_score', 'first_contact_date', 'message_content']
      let createdCount = 0, updatedCount = 0, unchangedCount = 0

      const allTags = await getTags().catch(() => [])

      for (const row of parsedRows) {
        const { _tags, ...leadFields } = row
        const liKey = leadFields.linkedin_url ? normalizeLinkedInUrl(leadFields.linkedin_url) : null
        const emailKey = leadFields.email ? leadFields.email.toLowerCase() : null
        const nameFirmKey = (leadFields.name && leadFields.firm_name) ? `${leadFields.name.toLowerCase()}|${leadFields.firm_name.toLowerCase()}` : null

        const existing =
          (liKey && byLinkedIn.get(liKey)) ||
          (emailKey && byEmail.get(emailKey)) ||
          (nameFirmKey && byNameFirm.get(nameFirmKey))

        let leadId
        if (existing) {
          const changes = {}
          for (const field of COMPARABLE) {
            if (leadFields[field] !== undefined && String(leadFields[field]) !== String(existing[field] ?? '')) {
              changes[field] = leadFields[field]
            }
          }
          if (Object.keys(changes).length > 0) {
            await updateLead(existing.id, changes, currentPerson?.id)
            updatedCount++
          } else {
            unchangedCount++
          }
          leadId = existing.id
        } else {
          const created = await createLead({ ...leadFields, stage: leadFields.stage || 'outreach' }, currentPerson?.id)
          leadId = created?.id
          createdCount++
        }

        if (_tags?.length && leadId) {
          for (const tagName of _tags) {
            let tag = allTags.find(t => t.name.toLowerCase() === tagName.toLowerCase())
            if (!tag) tag = await createTag(tagName)
            if (tag?.id) await addTagToLeads([leadId], tag.id)
          }
        }
      }

      const parts = []
      if (createdCount > 0) parts.push(`${createdCount} added`)
      if (updatedCount > 0) parts.push(`${updatedCount} updated`)
      if (unchangedCount > 0) parts.push(`${unchangedCount} unchanged`)
      if (skipped > 0) parts.push(`${skipped} skipped (no name)`)
      toast.success(parts.join(' · ') || 'Nothing to import')

      setCsvFile(null)
      setShowCsvUpload(false)
      setLeads(await getLeads({}, currentPerson?.id))
    } catch (error) {
      console.error('CSV upload failed:', error)
      toast.error('Failed to upload CSV: ' + error.message)
    } finally {
      setCsvUploading(false)
    }
  }

  async function handleCsvImport() {
    if (!csvPreview) return
    setCsvImporting(true)
    try {
      // Apply any in-modal edits before importing
      const rows = csvPreview.rows.map(r => {
        const { _dupe, _existingLead, _edits, ...base } = r
        return { ...base, ..._edits }
      })
      const imported = await logOutreachBatch(rows, currentPerson?.id)
      setCsvPreview(null)
      toast.success(`Imported ${imported} outreach entr${imported === 1 ? 'y' : 'ies'}`)
      setFilter(f => ({ ...f, view: 'all' }))
      await loadData()
    } catch (err) {
      console.error('CSV import failed:', err)
      toast.error('Import failed: ' + err.message)
    } finally {
      setCsvImporting(false)
    }
  }

  async function handleEntrySave() {
    if (!entryResult?.lead?.id || Object.keys(entryEdits).length === 0) {
      setEntryResult(null)
      return
    }
    setEntrySaving(true)
    try {
      await updateLead(entryResult.lead.id, entryEdits)
      toast.success('Lead updated')
      setEntryResult(null)
      setEntryEdits({})
      await loadData()
    } catch (err) {
      console.error('Failed to save lead:', err)
      toast.error('Failed to save: ' + err.message)
    } finally {
      setEntrySaving(false)
    }
  }

  async function handleUpdateStatus(id, newStatus) {
    try {
      await updateOutreach(id, { status: newStatus })
      await loadData()
    } catch (error) {
      console.error('Failed to update status:', error)
      toast.error('Failed to update status')
    }
  }

  async function handleSaveEdits() {
    if (!selectedOutreach) return
    const dirtyKeys = Object.keys(editedFields)
    if (dirtyKeys.length === 0) {
      setShowDetailsModal(false)
      return
    }
    setSavingEdits(true)
    try {
      const updates = {}
      for (const k of dirtyKeys) {
        let v = editedFields[k]
        if (k === 'fit_score') {
          v = (v === null || v === '') ? null : Number(v)
          if (v !== null && (!Number.isFinite(v) || v < 1 || v > 5)) v = null
        }
        if (k === 'outreach_date' && !v) v = null
        updates[k] = v
      }
      await updateOutreach(selectedOutreach.id, updates)
      setOutreaches(prev => prev.map(o => o.id === selectedOutreach.id ? { ...o, ...updates } : o))
      toast.success('Outreach updated')
      setShowDetailsModal(false)
      setEditedFields({})
    } catch (err) {
      console.error('Failed to update outreach:', err)
      toast.error('Failed to update: ' + err.message)
    } finally {
      setSavingEdits(false)
    }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this outreach entry?')) return

    try {
      await deleteOutreach(id)
      await loadData()
    } catch (error) {
      console.error('Failed to delete outreach:', error)
      toast.error('Failed to delete outreach')
    }
  }

  // eslint-disable-next-line no-unused-vars -- unwired since the CSV-import/form rework; kept, not deleted (2026-11-30)
  function handleLeadSelect(e) {
    const leadId = parseInt(e.target.value)
    if (!leadId) {
      setNewOutreach({ ...newOutreach, lead_id: null, lead_name: '', firm_name: '' })
      return
    }

    const lead = leads.find(l => l.id === leadId)
    if (lead) {
      setNewOutreach({
        ...newOutreach,
        lead_id: lead.id,
        lead_name: lead.name,
        firm_name: lead.firm_name || ''
      })
    }
  }

  const outreachTypeIcons = {
    cold_email: <Mail size={16} />,
    linkedin_message: <Linkedin size={16} />,
    phone_call: <Phone size={16} />,
    other: <MessageSquare size={16} />
  }

  // Today's target comes from the person, not from a constant. The 10 that was
  // hardcoded here is the old DEFAULT_DAILY_TARGET, which was deliberately set to
  // 0 in Aug 2026 when sales moved to a low-volume, high-targeting motion — so
  // this card was telling every analyst their goal was 10 sends a day and
  // congratulating them for hitting a quota Dev had abandoned. Same bug as the
  // Dashboard's "Today's Outreach" card, which was replaced by the scoreboard.
  // Targets stay fluid: if someone HAS a target the meter means something, and if
  // they don't there is simply no meter rather than a false one.
  const myTarget = dailyTargetOf(currentPerson)
  const hasGoal = hasTarget(myTarget)
  const goalPercentage = hasGoal ? Math.min((todayCount / myTarget) * 100, 100) : 0
  const goalMet = hasGoal && todayCount >= myTarget

  if (loading && outreaches.length === 0) {
    return <div className="loading">Loading outreach tracker...</div>
  }

  return (
    <div>
      <div className="page-header">
        <h1>Tracker</h1>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="btn btn-secondary"
            onClick={() => setShowCsvUpload(!showCsvUpload)}
          >
            <Upload size={16} />
            CSV Upload
          </button>
          <button
            className="btn btn-primary"
            onClick={() => setShowForm(!showForm)}
          >
            {showForm ? 'Cancel' : '+ Log Outreach'}
          </button>
        </div>
      </div>

      {/* Quick log: paste LinkedIn URL → creates lead (if new) + logs DM */}
      <div className="card" style={{ marginBottom: '20px', padding: '16px', background: 'linear-gradient(to right, var(--primary-light), #f0f9ff)', border: '1px solid var(--primary-border-soft)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
          <Zap size={18} color="var(--primary-hover)" />
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '600', color: 'var(--primary-text)' }}>
            Quick log a LinkedIn DM
          </h3>
          <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>
            Paste a profile URL — we'll create the lead and log it.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Linkedin size={16} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="url"
              value={quickUrl}
              onChange={(e) => setQuickUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleQuickLog() }}
              placeholder="https://linkedin.com/in/..."
              disabled={quickLogging}
              style={{ width: '100%', padding: '10px 10px 10px 34px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)', background: 'white' }}
            />
          </div>
          <button
            className="btn btn-primary"
            onClick={handleQuickLog}
            disabled={quickLogging || !quickUrl.trim()}
            style={{ whiteSpace: 'nowrap' }}
          >
            {quickLogging ? 'Logging…' : 'Log DM'}
          </button>
        </div>
        {urlCheck.status === 'checking' && (
          <div style={{ marginTop: '8px', fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', border: '2px solid var(--gray-500)', borderTopColor: 'transparent', animation: 'spin 0.7s linear infinite' }} />
            Checking database…
          </div>
        )}
        {urlCheck.status === 'found' && urlCheck.lead && (
          <div style={{ marginTop: '8px', fontSize: 'var(--fs-sm)', display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', borderRadius: 'var(--radius)', padding: '5px 10px', color: 'var(--warning-text-strong)' }}>
            <AlertTriangle size={13} style={{ flexShrink: 0 }} />
            <span>Already in DB — <strong>{urlCheck.lead.name}</strong>{urlCheck.lead.firm_name ? ` · ${urlCheck.lead.firm_name}` : ''}{urlCheck.lead.stage ? ` · Stage: ${urlCheck.lead.stage.replace(/_/g, ' ')}` : ''}</span>
            {urlCheck.lead.id && (
              <a href={`/leads/${urlCheck.lead.id}`} target="_blank" rel="noreferrer" style={{ marginLeft: '4px', color: 'var(--warning-text)' }}>
                <ExternalLink size={11} />
              </a>
            )}
          </div>
        )}
        {urlCheck.status === 'not_found' && (
          <div style={{ marginTop: '8px', fontSize: 'var(--fs-sm)', display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--success-bg)', border: '1px solid var(--success-border)', borderRadius: 'var(--radius)', padding: '5px 10px', color: 'var(--success-text-strong)' }}>
            <CheckCircle size={13} style={{ flexShrink: 0 }} />
            New lead — not in the database yet
          </div>
        )}
      </div>

      {/* Stats Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        {/* Today's Progress */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
            <Target size={20} color={goalMet ? 'var(--success)' : 'var(--primary)'} />
            <h3 style={{ margin: 0, fontSize: 'var(--fs-lg)' }}>Today's Progress</h3>
          </div>
          <div style={{ fontSize: '32px', fontWeight: 'bold', color: goalMet ? 'var(--success)' : 'var(--primary)' }}>
            {todayCount}
            {hasGoal && <span style={{ fontSize: '18px', color: 'var(--text-muted)' }}>/{myTarget}</span>}
          </div>
          {!hasGoal && (
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: '4px' }}>
              touches logged today — no target set
            </div>
          )}
          {hasGoal && (
            <div style={{
              width: '100%',
              height: '8px',
              background: 'var(--gray-200)',
              borderRadius: 'var(--radius-sm)',
              overflow: 'hidden',
              marginTop: '12px'
            }}>
              <div style={{
                width: `${goalPercentage}%`,
                height: '100%',
                background: goalMet ? 'var(--success)' : 'var(--primary)',
                transition: 'width 0.3s'
              }} />
            </div>
          )}
          {goalMet && (
            <div style={{ marginTop: '8px', color: 'var(--success)', fontSize: 'var(--fs-md)', fontWeight: '600' }}>
              🎉 Goal Met!
            </div>
          )}
        </div>

        {/* Streak */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
            <TrendingUp size={20} color="var(--warning)" />
            <h3 style={{ margin: 0, fontSize: 'var(--fs-lg)' }}>Current Streak</h3>
          </div>
          <div style={{ fontSize: '32px', fontWeight: 'bold', color: 'var(--warning-text)' }}>
            {streak}
            <span style={{ fontSize: '18px', color: 'var(--text-muted)' }}> days</span>
          </div>
          {/* The bar is the person's own target, or "any outreach" when they have
              none. This copy used to hardcode 10 — so it told every analyst to hit
              a quota that was zeroed in Aug 2026 and that nobody has ever reached,
              which meant it permanently read "Hit 10 today to start a streak!". */}
          <div style={{ marginTop: '8px', fontSize: 'var(--fs-md)', color: 'var(--gray-600)' }}>
            {streak > 0
              ? `${streak} consecutive days ${hasGoal ? `hitting ${myTarget}` : 'with outreach'}`
              : hasGoal ? `Hit ${myTarget} today to start a streak` : 'Log outreach today to start a streak'}
          </div>
        </div>

        {/* Weekly Average */}
        <div className="card">
          <h3 style={{ margin: '0 0 12px 0', fontSize: 'var(--fs-lg)' }}>Last 7 Days</h3>
          <div style={{ fontSize: '32px', fontWeight: 'bold', color: 'var(--primary)' }}>
            {weeklyStats.length > 0
              ? Math.round(weeklyStats.reduce((sum, day) => sum + Number(day.total_outreaches), 0) / weeklyStats.length)
              : 0}
            <span style={{ fontSize: '18px', color: 'var(--text-muted)' }}>/day</span>
          </div>
          <div style={{ marginTop: '8px', fontSize: 'var(--fs-md)', color: 'var(--gray-600)' }}>
            {/* "days hit goal" with no target set read as a quota nobody agreed
                to (targets zeroed Aug 2026). With no target, goal_met is
                "any outreach that day" — so say that. */}
            {weeklyStats.filter(d => d.goal_met).length}/{weeklyStats.length} {hasGoal ? 'days hit goal' : 'days with outreach'}
          </div>
        </div>
      </div>

      {/* CSV Upload Form */}
      {showCsvUpload && (
        <div className="card" style={{ marginBottom: '24px', background: '#f0f9ff' }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Upload size={20} />
            Bulk Upload from CSV
          </h3>
          <div style={{ marginBottom: '16px', fontSize: '13px', color: 'var(--gray-600)', lineHeight: 1.6 }}>
            <div><strong>Required:</strong> Name, Firm Name, LinkedIn URL, Lead Type, Lead Source, Stage, Outreach Stage, Tags (comma-separated)</div>
            <div><strong>Optional:</strong> Email, Phone, Deal Criteria, Notes, Message Content</div>
            <div style={{ marginTop: '4px' }}>Existing leads are matched by LinkedIn URL → Email → Name + Firm and updated with any new information.</div>
          </div>

          <form onSubmit={handleCsvUpload}>
            <div className="form-group">
              <label>Select CSV File</label>
              <input
                type="file"
                accept=".csv"
                onChange={(e) => setCsvFile(e.target.files[0])}
                style={{ padding: '8px' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="submit" className="btn btn-primary" disabled={!csvFile || csvUploading}>
                {csvUploading ? 'Uploading...' : 'Upload CSV'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setShowCsvUpload(false)
                  setCsvFile(null)
                }}
              >
                Cancel
              </button>
            </div>
          </form>

          <details style={{ marginTop: '16px', padding: '12px', background: 'white', borderRadius: 'var(--radius-md)' }}>
            <summary style={{ cursor: 'pointer', fontWeight: '600' }}>Example CSV Format</summary>
            <pre style={{ marginTop: '8px', fontSize: 'var(--fs-sm)', overflow: 'auto' }}>
{`name,firm_name,linkedin_url,lead_type,lead_source,stage,outreach_stage,tags,email,phone,deal_criteria,notes
John Smith,Acme Capital,https://linkedin.com/in/johnsmith,PE Firm,LinkedIn,outreach,messaged,"High Priority,Q1 Target",,+91 98765 43210,,Met at conference
Sarah Johnson,Growth Partners,https://linkedin.com/in/sarahjohnson,Family Office,Conference,responded,replied,,sarah@growthpartners.com,,$1-5M revenue,Interested in Q1`}
            </pre>
          </details>
        </div>
      )}

      {/* Quick Add Form */}
      {showForm && (
        <div className="card" style={{ marginBottom: '24px' }}>
          <h3>{newLeadForm.lead_id ? 'Update Lead' : 'Add New Lead'}</h3>
          <div className="form-grid">
            <div className="form-group">
              <label>Select existing lead to update (optional)</label>
              <select value={newLeadForm.lead_id || ''} onChange={handleLeadSelectForForm}>
                <option value="">-- Or enter new lead below --</option>
                {leads.map(lead => (
                  <option key={lead.id} value={lead.id}>
                    {lead.name}{lead.firm_name ? ` — ${lead.firm_name}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label>Name *</label>
              <input
                type="text"
                value={newLeadForm.name}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, name: e.target.value })}
                placeholder="Full Name"
              />
            </div>

            <div className="form-group">
              <label>Firm Name</label>
              <input
                type="text"
                value={newLeadForm.firm_name}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, firm_name: e.target.value })}
                placeholder="Company/Fund Name"
              />
            </div>

            <div className="form-group full-width">
              <label>LinkedIn URL</label>
              <input
                type="url"
                value={newLeadForm.linkedin_url}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, linkedin_url: e.target.value })}
                placeholder="https://linkedin.com/in/..."
              />
            </div>

            <div className="form-group">
              <label>Lead Type</label>
              <select value={newLeadForm.lead_type} onChange={(e) => setNewLeadForm({ ...newLeadForm, lead_type: e.target.value })}>
                <option value="">Select type…</option>
                <option value="PE Firm">PE Firm</option>
                <option value="Family Office">Family Office</option>
                <option value="Independent Sponsor">Independent Sponsor</option>
                <option value="Search Fund (Funded)">Search Fund (Funded)</option>
                <option value="Self-Funded Searcher">Self-Funded Searcher</option>
                <option value="Aspiring Searcher">Aspiring Searcher</option>
                <option value="Holdco / Roll-up">Holdco / Roll-up</option>
                <option value="Search Fund Investor">Search Fund Investor</option>
                <option value="Intermediary / Advisor">Intermediary / Advisor</option>
                <option value="Partner">Partner</option>
                <option value="Corporate Strategic">Corporate Strategic</option>
                <option value="PE OS">PE OS</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div className="form-group">
              <label>Lead Source</label>
              <select value={newLeadForm.lead_source} onChange={(e) => setNewLeadForm({ ...newLeadForm, lead_source: e.target.value })}>
                <option value="">Select source…</option>
                <option value="Dev's LinkedIn">Dev's LinkedIn</option>
                <option value="Aum's LinkedIn">Aum's LinkedIn</option>
                <option value="Siddhant's LinkedIn">Siddhant's LinkedIn</option>
                <option value="LinkedIn">LinkedIn</option>
                <option value="Referral">Referral</option>
                <option value="Conference">Conference</option>
                <option value="Cold Email">Cold Email</option>
                <option value="Website">Website</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div className="form-group">
              <label>Stage</label>
              <select value={newLeadForm.stage} onChange={(e) => setNewLeadForm({ ...newLeadForm, stage: e.target.value })}>
                <option value="outreach">New Lead / Outreach</option>
                <option value="accepted">Accepted (no reply yet)</option>
                <option value="responded">Responded</option>
                <option value="meeting_booked">Meeting Booked</option>
                <option value="warm_active">Warm / Active</option>
                <option value="client">Client</option>
                <option value="reach_out_later">Reach Out Later</option>
                <option value="passed">Passed</option>
              </select>
            </div>

            <div className="form-group">
              <label>Outreach Stage</label>
              <select value={newLeadForm.outreach_stage} onChange={(e) => setNewLeadForm({ ...newLeadForm, outreach_stage: e.target.value })}>
                <option value="">Not set</option>
                <option value="cold">Cold</option>
                <option value="messaged">Messaged</option>
                <option value="followup_1">Follow-up 1</option>
                <option value="followup_2">Follow-up 2</option>
                <option value="replied">Replied</option>
                <option value="meeting">Meeting</option>
              </select>
            </div>

            <div className="form-group full-width">
              <label>Tags (comma-separated)</label>
              <input
                type="text"
                value={newLeadForm.tags}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, tags: e.target.value })}
                placeholder="e.g. SaaS, PE, Conference"
              />
            </div>

            <div className="form-group">
              <label>Email</label>
              <input
                type="email"
                value={newLeadForm.email}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, email: e.target.value })}
                placeholder="email@example.com"
              />
            </div>

            <div className="form-group">
              <label>Phone</label>
              <input
                type="tel"
                value={newLeadForm.phone}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, phone: e.target.value })}
                placeholder="+1 (555) 123-4567"
              />
            </div>

            <div className="form-group full-width">
              <label>Deal Criteria</label>
              <textarea
                value={newLeadForm.deal_criteria}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, deal_criteria: e.target.value })}
                placeholder="e.g., B2B SaaS, $1-5M revenue, 80%+ margins"
                rows={2}
              />
            </div>

            <div className="form-group full-width">
              <label>Notes</label>
              <textarea
                value={newLeadForm.notes}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, notes: e.target.value })}
                placeholder="Initial conversation notes, context, etc."
                rows={2}
              />
            </div>

            <div className="form-group full-width">
              <label>Message Content</label>
              <textarea
                value={newLeadForm.message_content}
                onChange={(e) => setNewLeadForm({ ...newLeadForm, message_content: e.target.value })}
                placeholder="The outreach message sent to this lead…"
                rows={3}
              />
            </div>

            <div className="form-group full-width" style={{ display: 'flex', gap: '8px' }}>
              <button className="btn btn-primary" onClick={handleAddLead}>
                {newLeadForm.lead_id ? 'Update Lead' : 'Add Lead'}
              </button>
              <button className="btn btn-secondary" onClick={() => { clearNewLeadForm(); setShowForm(false) }}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div>
            <label style={{ display: 'block', marginBottom: '4px', fontSize: 'var(--fs-md)', fontWeight: '600' }}>View</label>
            <select
              value={filter.view}
              onChange={(e) => setFilter({ ...filter, view: e.target.value })}
              style={{ padding: '8px 12px' }}
            >
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="all">Last 30 Days</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '4px', fontSize: 'var(--fs-md)', fontWeight: '600' }}>Type</label>
            <select
              value={filter.type}
              onChange={(e) => setFilter({ ...filter, type: e.target.value })}
              style={{ padding: '8px 12px' }}
            >
              <option value="all">All Types</option>
              <option value="cold_email">Cold Email</option>
              <option value="linkedin_message">LinkedIn</option>
              <option value="phone_call">Phone Call</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '4px', fontSize: 'var(--fs-md)', fontWeight: '600' }}>Status</label>
            <select
              value={filter.status}
              onChange={(e) => setFilter({ ...filter, status: e.target.value })}
              style={{ padding: '8px 12px' }}
            >
              <option value="all">All Status</option>
              {OUTREACH_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>

          <div style={{ marginLeft: 'auto' }}>
            <div style={{ fontSize: 'var(--fs-md)', fontWeight: '600', color: 'var(--gray-600)' }}>
              {outreaches.length} outreach{outreaches.length !== 1 ? 'es' : ''}
            </div>
          </div>
        </div>
      </div>

      {/* Outreach List */}
      <div className="card">
        <h2>Outreach Log</h2>
        {outreaches.length === 0 ? (
          <div className="empty-state">
            {filter.view === 'today'
              ? "No outreaches logged today. Let's get started! 🚀"
              : "No outreaches found for this filter."}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--gray-200)', textAlign: 'left' }}>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Date</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Lead</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Firm</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Industry</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Fit</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Type</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Status</th>
                  <th style={{ padding: '12px 8px', fontWeight: '600', fontSize: 'var(--fs-md)' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {outreaches.map(outreach => (
                  <tr key={outreach.id} style={{ borderBottom: '1px solid var(--gray-100)' }}>
                    <td style={{ padding: '12px 8px', fontSize: 'var(--fs-md)' }}>
                      {new Date(outreach.outreach_date).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric'
                      })}
                    </td>
                    <td style={{ padding: '12px 8px', fontSize: 'var(--fs-md)', fontWeight: '500' }}>
                      {outreach.lead_name || outreach.lead?.name}
                    </td>
                    <td style={{ padding: '12px 8px', fontSize: 'var(--fs-md)', color: 'var(--gray-600)' }}>
                      {outreach.firm_name || outreach.lead?.firm_name || '-'}
                    </td>
                    <td style={{ padding: '12px 8px', fontSize: 'var(--fs-base)', color: 'var(--gray-600)' }}>
                      {outreach.industry || '-'}
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      {outreach.fit_score ? (
                        <span style={{
                          padding: '4px 8px',
                          borderRadius: '12px',
                          fontSize: 'var(--fs-base)',
                          fontWeight: '600',
                          background:
                            outreach.fit_score >= 4 ? '#d1fae5' :
                            outreach.fit_score >= 3 ? 'var(--warning-bg-strong)' : 'var(--danger-bg-strong)',
                          color:
                            outreach.fit_score >= 4 ? '#065f46' :
                            outreach.fit_score >= 3 ? 'var(--warning-text-strong)' : 'var(--danger-text-strong)'
                        }}>
                          {outreach.fit_score}/5
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>-</span>
                      )}
                    </td>
                    <td style={{ padding: '12px 8px', fontSize: 'var(--fs-md)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {outreachTypeIcons[outreach.outreach_type]}
                        <span style={{ textTransform: 'capitalize' }}>
                          {outreach.outreach_type.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <select
                        value={outreach.status}
                        onChange={(e) => handleUpdateStatus(outreach.id, e.target.value)}
                        style={{
                          padding: '4px 8px',
                          fontSize: 'var(--fs-base)',
                          border: '1px solid var(--gray-300)',
                          borderRadius: 'var(--radius-sm)',
                          background: 'white'
                        }}
                      >
                        {OUTREACH_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </select>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          className="icon-btn"
                          onClick={() => {
                            setSelectedOutreach(outreach)
                            setEditedFields({})
                            setShowDetailsModal(true)
                          }}
                          title="View / Edit"
                        >
                          <Edit2 size={16} />
                        </button>
                        <button
                          className="icon-btn"
                          onClick={() => handleDelete(outreach.id)}
                          title="Delete"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Entry Result Modal — shown after quick-log or manual add */}
      {entryResult && (
        <EntryResultModal
          lead={entryResult.lead}
          isNew={entryResult.isNew}
          outreach={entryResult.outreach}
          edits={entryEdits}
          setEdits={setEntryEdits}
          saving={entrySaving}
          people={people}
          currentPersonId={currentPerson?.id}
          industryOptions={industryOptions}
          dealSizeOptions={dealSizeOptions}
          locationOptions={locationOptions}
          leadSourceOptions={leadSourceOptions}
          onSave={handleEntrySave}
          onClose={() => { setEntryResult(null); setEntryEdits({}) }}
        />
      )}

      {/* CSV Preview Modal — shown after parsing, before import */}
      {csvPreview && (
        <CsvPreviewModal
          rows={csvPreview.rows}
          skipped={csvPreview.skipped}
          importing={csvImporting}
          people={people}
          currentPersonId={currentPerson?.id}
          industryOptions={industryOptions}
          dealSizeOptions={dealSizeOptions}
          locationOptions={locationOptions}
          onRowEdit={(idx, field, value) => {
            setCsvPreview(prev => {
              const rows = [...prev.rows]
              rows[idx] = { ...rows[idx], _edits: { ...rows[idx]._edits, [field]: value } }
              return { ...prev, rows }
            })
          }}
          onImport={handleCsvImport}
          onClose={() => setCsvPreview(null)}
        />
      )}

      {/* Details Modal */}
      {showDetailsModal && selectedOutreach && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000
          }}
          onClick={() => setShowDetailsModal(false)}
        >
          <div
            className="card"
            style={{
              width: '90%',
              maxWidth: '700px',
              maxHeight: '90vh',
              overflow: 'auto',
              margin: '20px'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h2 style={{ margin: 0 }}>Edit Outreach</h2>
              <button
                className="icon-btn"
                onClick={() => { setShowDetailsModal(false); setEditedFields({}) }}
                style={{ fontSize: 'var(--fs-2xl)' }}
              >
                ×
              </button>
            </div>

            {(() => {
              const fv = (field) => editedFields[field] !== undefined ? editedFields[field] : (selectedOutreach[field] ?? '')
              const setField = (field, value) => setEditedFields(prev => ({ ...prev, [field]: value }))
              return (
                <div className="info-grid">
                  <div className="info-item">
                    <label>Lead</label>
                    <input
                      type="text"
                      value={fv('lead_name')}
                      onChange={(e) => setField('lead_name', e.target.value)}
                      placeholder="Lead name"
                    />
                  </div>

                  <div className="info-item">
                    <label>Firm</label>
                    <input
                      type="text"
                      value={fv('firm_name')}
                      onChange={(e) => setField('firm_name', e.target.value)}
                      placeholder="Firm / company"
                    />
                  </div>

                  <div className="info-item">
                    <label>Industry</label>
                    <select value={fv('industry')} onChange={(e) => setField('industry', e.target.value)}>
                      <option value="">Select industry…</option>
                      {industryOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                    </select>
                  </div>

                  <div className="info-item">
                    <label>Fit Score (1-5)</label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={fv('fit_score') || ''}
                      onChange={(e) => setField('fit_score', e.target.value === '' ? null : parseInt(e.target.value, 10))}
                      placeholder="1-5"
                    />
                  </div>

                  <div className="info-item">
                    <label>Deal Size</label>
                    <select value={fv('deal_size')} onChange={(e) => setField('deal_size', e.target.value)}>
                      <option value="">Select deal size…</option>
                      {dealSizeOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                    </select>
                  </div>

                  <div className="info-item">
                    <label>Location</label>
                    <select value={fv('location')} onChange={(e) => setField('location', e.target.value)}>
                      <option value="">Select location…</option>
                      {locationOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                    </select>
                  </div>

                  <div className="info-item">
                    <label>Lead Source</label>
                    <select value={fv('lead_source')} onChange={(e) => setField('lead_source', e.target.value)}>
                      <option value="">Select source…</option>
                      {leadSourceOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                    </select>
                  </div>

                  {selectedOutreach?.lead?.id && (
                    <div className="info-item">
                      <label>Lead Stage</label>
                      <select
                        defaultValue={selectedOutreach.lead?.outreach_stage || ''}
                        onChange={async (e) => {
                          const val = e.target.value
                          try {
                            await updateLead(selectedOutreach.lead.id, { outreach_stage: val || null })
                            setOutreaches(prev => prev.map(o =>
                              o.id === selectedOutreach.id
                                ? { ...o, lead: { ...o.lead, outreach_stage: val } }
                                : o
                            ))
                          } catch (err) {
                            toast.error('Failed to save lead stage: ' + err.message)
                          }
                        }}
                      >
                        <option value="">—</option>
                        <option value="cold">Cold</option>
                        <option value="messaged">Messaged</option>
                        <option value="followup_1">Follow-up 1</option>
                        <option value="followup_2">Follow-up 2</option>
                        <option value="replied">Replied</option>
                        <option value="meeting">Meeting</option>
                      </select>
                    </div>
                  )}

                  <div className="info-item">
                    <label>Date</label>
                    <input
                      type="date"
                      value={fv('outreach_date') ? String(fv('outreach_date')).slice(0, 10) : ''}
                      onChange={(e) => setField('outreach_date', e.target.value)}
                    />
                  </div>

                  <div className="info-item">
                    <label>Type</label>
                    <select
                      value={fv('outreach_type') || 'cold_email'}
                      onChange={(e) => setField('outreach_type', e.target.value)}
                    >
                      <option value="cold_email">Cold Email</option>
                      <option value="linkedin_message">LinkedIn Message</option>
                      <option value="phone_call">Phone Call</option>
                      <option value="other">Other</option>
                    </select>
                  </div>

                  <div className="info-item">
                    <label>Status</label>
                    <select
                      value={fv('status') || 'sent'}
                      onChange={(e) => setField('status', e.target.value)}
                    >
                      {OUTREACH_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  </div>

                  <div className="info-item full-width">
                    <label>Platform / Where Contacted</label>
                    <input
                      type="text"
                      value={fv('platform_details')}
                      onChange={(e) => setField('platform_details', e.target.value)}
                      placeholder="e.g., LinkedIn DM, john@acme.com"
                    />
                  </div>

                  <div className="info-item full-width">
                    <label>Message Sent</label>
                    {templates.length > 0 && (
                      <select
                        style={{ marginBottom: '6px' }}
                        defaultValue=""
                        onChange={(e) => {
                          const t = templates.find(t => String(t.id) === e.target.value)
                          if (t) setField('message_content', t.body)
                          e.target.value = ''
                        }}
                      >
                        <option value="">Use a template…</option>
                        {templates.map(t => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                    )}
                    <textarea
                      value={fv('message_content')}
                      onChange={(e) => setField('message_content', e.target.value)}
                      rows={5}
                      placeholder="The actual message you sent..."
                    />
                  </div>

                  <div className="info-item full-width">
                    <label>Additional Notes</label>
                    <textarea
                      value={fv('notes')}
                      onChange={(e) => setField('notes', e.target.value)}
                      rows={3}
                      placeholder="Any other notes..."
                    />
                  </div>
                </div>
              )
            })()}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '20px', paddingTop: '16px', borderTop: '1px solid var(--gray-200)' }}>
              <button
                className="btn btn-secondary"
                onClick={() => { setShowDetailsModal(false); setEditedFields({}) }}
                disabled={savingEdits}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleSaveEdits}
                disabled={savingEdits || Object.keys(editedFields).length === 0}
              >
                {savingEdits ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const STAGE_LABELS = {
  cold_outreach: 'Cold Outreach', outreach: 'Outreach', accepted: 'Accepted', responded: 'Responded',
  meeting_booked: 'Meeting Booked', warm_active: 'Warm / Active', client: 'Client', passed: 'Passed'
}

const OUTREACH_TYPE_LABELS = { cold_email: 'Cold Email', linkedin_message: 'LinkedIn', phone_call: 'Phone', other: 'Other' }
const STATUS_LABELS = { sent: 'Sent', replied: 'Replied', no_response: 'No Response', bounced: 'Bounced' }

const overlayStyle = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  zIndex: 2000, padding: '16px'
}
const modalBoxStyle = {
  background: 'white', borderRadius: '12px', width: '100%', maxWidth: '560px',
  maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.2)'
}

function EntryResultModal({ lead, isNew, outreach, edits, setEdits, saving, people = [], currentPersonId, industryOptions, dealSizeOptions, locationOptions, leadSourceOptions, onSave, onClose }) {
  const fv = k => edits[k] !== undefined ? edits[k] : (lead?.[k] ?? '')
  const set = (k, v) => setEdits(prev => ({ ...prev, [k]: v }))
  const dirty = Object.keys(edits).length > 0 && !!lead?.id
  const inputStyle = { width: '100%', padding: '7px 10px', border: '1px solid var(--border)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-base)', background: 'white', boxSizing: 'border-box' }

  return (
    <div style={overlayStyle} onClick={onClose}>
      <div style={modalBoxStyle} onClick={e => e.stopPropagation()}>
        <div style={{ padding: '20px 20px 16px', borderBottom: '1px solid var(--gray-100)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)', marginBottom: '6px' }}>
                Outreach logged ✓
              </div>
              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: '5px',
                padding: '4px 10px', borderRadius: 'var(--radius-pill)', fontSize: 'var(--fs-sm)', fontWeight: 600,
                background: isNew ? 'var(--success-bg)' : 'var(--warning-bg)',
                color: isNew ? 'var(--success-text-strong)' : 'var(--warning-text-strong)',
                border: `1px solid ${isNew ? 'var(--success-border)' : 'var(--warning-border)'}`
              }}>
                {isNew ? <><CheckCircle size={12} /> New lead created</> : <><AlertTriangle size={12} /> Already in database</>}
              </div>
            </div>
            <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '2px' }}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Outreach</div>
            <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text-2)', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <span>{OUTREACH_TYPE_LABELS[outreach?.outreach_type] || '—'}</span>
              <span style={{ color: 'var(--text-muted)' }}>·</span>
              <span>{STATUS_LABELS[outreach?.status] || 'Sent'}</span>
              {outreach?.platform_details && <><span style={{ color: 'var(--text-muted)' }}>·</span><span style={{ color: 'var(--text-muted)' }}>{outreach.platform_details}</span></>}
            </div>
          </div>

          {lead?.id ? (
            <>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Name</div>
                <input style={inputStyle} value={fv('name')} onChange={e => set('name', e.target.value)} />
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Firm</div>
                <input style={inputStyle} value={fv('firm_name')} onChange={e => set('firm_name', e.target.value)} />
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Industry</div>
                <select style={inputStyle} value={fv('industry')} onChange={e => set('industry', e.target.value)}>
                  <option value="">—</option>
                  {industryOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Deal Size</div>
                <select style={inputStyle} value={fv('deal_size')} onChange={e => set('deal_size', e.target.value)}>
                  <option value="">—</option>
                  {dealSizeOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Location</div>
                <select style={inputStyle} value={fv('location')} onChange={e => set('location', e.target.value)}>
                  <option value="">—</option>
                  {locationOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Lead Source</div>
                <select style={inputStyle} value={fv('lead_source')} onChange={e => set('lead_source', e.target.value)}>
                  <option value="">—</option>
                  {leadSourceOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Fit Score</div>
                <select style={inputStyle} value={fv('fit_score') || ''} onChange={e => set('fit_score', e.target.value ? parseInt(e.target.value) : null)}>
                  <option value="">—</option>
                  {[5,4,3,2,1].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              {lead.stage && (
                <div>
                  <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Stage</div>
                  <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text-2)', padding: '7px 0' }}>{STAGE_LABELS[lead.stage] || lead.stage}</div>
                </div>
              )}
              {people.length > 0 && (
                <div>
                  <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Assign to</div>
                  <select style={inputStyle} value={fv('assigned_to') || ''} onChange={e => set('assigned_to', e.target.value ? parseInt(e.target.value) : null)}>
                    <option value="">— Unassigned</option>
                    {people.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.id === currentPersonId ? ' (me)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          ) : (
            <div style={{ gridColumn: '1 / -1', fontSize: 'var(--fs-md)', color: 'var(--text-2)' }}>
              <strong>{lead?.name}</strong>{lead?.firm_name ? ` · ${lead.firm_name}` : ''}
            </div>
          )}
        </div>

        <div style={{ padding: '12px 20px 20px', display: 'flex', justifyContent: 'flex-end', gap: '8px', borderTop: '1px solid var(--gray-100)' }}>
          <button className="btn btn-secondary" onClick={onClose} disabled={saving}>Close</button>
          {dirty && (
            <button className="btn btn-primary" onClick={onSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function CsvPreviewModal({ rows, skipped, importing, people = [], currentPersonId, industryOptions, dealSizeOptions, locationOptions, onRowEdit, onImport, onClose }) {
  const [expandedIdx, setExpandedIdx] = useState(null)
  const dupeCount = rows.filter(r => r._dupe).length
  const newCount = rows.length - dupeCount
  const inputStyle = { width: '100%', padding: '6px 8px', border: '1px solid var(--border)', borderRadius: '5px', fontSize: 'var(--fs-sm)', background: 'white', boxSizing: 'border-box' }

  const fv = (row, k) => row._edits?.[k] !== undefined ? row._edits[k] : (row[k] ?? '')

  return (
    <div style={overlayStyle} onClick={onClose}>
      <div style={{ ...modalBoxStyle, maxWidth: '740px' }} onClick={e => e.stopPropagation()}>
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--gray-100)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)', marginBottom: '6px' }}>
                CSV Preview — {rows.length} row{rows.length !== 1 ? 's' : ''}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, padding: '3px 8px', borderRadius: 'var(--radius-pill)', background: 'var(--success-bg)', border: '1px solid var(--success-border)', color: 'var(--success-text-strong)' }}>
                  {newCount} new
                </span>
                {dupeCount > 0 && (
                  <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, padding: '3px 8px', borderRadius: 'var(--radius-pill)', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', color: 'var(--warning-text-strong)' }}>
                    {dupeCount} already in DB
                  </span>
                )}
                {skipped > 0 && (
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>
                    {skipped} skipped (no name)
                  </span>
                )}
              </div>
            </div>
            <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '2px' }} disabled={importing}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div style={{ overflowY: 'auto', maxHeight: 'calc(90vh - 140px)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-base)' }}>
            <thead style={{ position: 'sticky', top: 0, background: 'var(--surface-subtle)', zIndex: 1 }}>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-2)', textAlign: 'left', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Lead Name</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-2)', textAlign: 'left', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Firm</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-2)', textAlign: 'left', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Type</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-2)', textAlign: 'left', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Fit</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-2)', textAlign: 'left', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Status</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-2)', textAlign: 'left', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em' }}></th>
                <th style={{ padding: '10px 12px', width: '32px' }}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <>
                  <tr
                    key={idx}
                    style={{ borderBottom: expandedIdx === idx ? 'none' : '1px solid var(--gray-100)', background: expandedIdx === idx ? 'var(--surface-subtle)' : 'white', cursor: 'pointer' }}
                    onClick={() => setExpandedIdx(expandedIdx === idx ? null : idx)}
                  >
                    <td style={{ padding: '10px 12px', fontWeight: 500, color: 'var(--text)' }}>{fv(row, 'lead_name') || '—'}</td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{fv(row, 'firm_name') || '—'}</td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{OUTREACH_TYPE_LABELS[row.outreach_type] || '—'}</td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{row.fit_score || '—'}</td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{STATUS_LABELS[row.status] || '—'}</td>
                    <td style={{ padding: '10px 12px' }}>
                      {row._dupe ? (
                        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 7px', borderRadius: 'var(--radius-pill)', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', color: 'var(--warning-text-strong)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <AlertTriangle size={10} /> In DB
                        </span>
                      ) : (
                        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, padding: '2px 7px', borderRadius: 'var(--radius-pill)', background: 'var(--success-bg)', border: '1px solid var(--success-border)', color: 'var(--success-text-strong)' }}>
                          New
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--fs-xs)' }}>
                      {expandedIdx === idx ? '▲' : '▼'}
                    </td>
                  </tr>
                  {expandedIdx === idx && (
                    <tr key={`${idx}-edit`} style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-subtle)' }}>
                      <td colSpan={7} style={{ padding: '0 12px 14px' }}>
                        {row._dupe && row._existingLead && (
                          <div style={{ marginBottom: '10px', fontSize: 'var(--fs-sm)', color: 'var(--warning-text-strong)', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', borderRadius: 'var(--radius)', padding: '6px 10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <AlertTriangle size={12} />
                            Matches existing lead: <strong>{row._existingLead.name}</strong>{row._existingLead.firm_name ? ` · ${row._existingLead.firm_name}` : ''}
                            {row._existingLead.stage ? ` · Stage: ${STAGE_LABELS[row._existingLead.stage] || row._existingLead.stage}` : ''}
                          </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                          <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Lead Name</div>
                            <input style={inputStyle} value={fv(row, 'lead_name')} onChange={e => onRowEdit(idx, 'lead_name', e.target.value)} /></div>
                          <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Firm</div>
                            <input style={inputStyle} value={fv(row, 'firm_name')} onChange={e => onRowEdit(idx, 'firm_name', e.target.value)} /></div>
                          <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Industry</div>
                            <select style={inputStyle} value={fv(row, 'industry')} onChange={e => onRowEdit(idx, 'industry', e.target.value)}>
                              <option value="">—</option>
                              {industryOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                            </select></div>
                          <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Deal Size</div>
                            <select style={inputStyle} value={fv(row, 'deal_size')} onChange={e => onRowEdit(idx, 'deal_size', e.target.value)}>
                              <option value="">—</option>
                              {dealSizeOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                            </select></div>
                          <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Location</div>
                            <select style={inputStyle} value={fv(row, 'location')} onChange={e => onRowEdit(idx, 'location', e.target.value)}>
                              <option value="">—</option>
                              {locationOptions.map(o => <option key={o.id} value={o.value}>{o.value}</option>)}
                            </select></div>
                          <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Fit Score</div>
                            <select style={inputStyle} value={fv(row, 'fit_score') || ''} onChange={e => onRowEdit(idx, 'fit_score', e.target.value ? parseInt(e.target.value) : null)}>
                              <option value="">—</option>
                              {[5,4,3,2,1].map(n => <option key={n} value={n}>{n}</option>)}
                            </select></div>
                          {people.length > 0 && (
                            <div><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Assign to</div>
                              <select style={inputStyle} value={fv(row, 'assigned_to') || ''} onChange={e => onRowEdit(idx, 'assigned_to', e.target.value ? parseInt(e.target.value) : null)}>
                                <option value="">— Unassigned</option>
                                {people.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === currentPersonId ? ' (me)' : ''}</option>)}
                              </select>
                            </div>
                          )}
                          <div style={{ gridColumn: '1 / -1' }}><div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Notes</div>
                            <input style={inputStyle} value={fv(row, 'notes')} onChange={e => onRowEdit(idx, 'notes', e.target.value)} placeholder="Optional notes…" /></div>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ padding: '14px 20px', borderTop: '1px solid var(--gray-100)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button className="btn btn-secondary" onClick={onClose} disabled={importing}>Cancel</button>
          <button className="btn btn-primary" onClick={onImport} disabled={importing}>
            {importing ? 'Importing…' : `Import ${rows.length} row${rows.length !== 1 ? 's' : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

export default OutreachTracker
