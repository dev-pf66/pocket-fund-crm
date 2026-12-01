import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createLead, updateLead, getLeads, cacheClear } from '../lib/crm-api'
import { normalizeLinkedInUrl } from '../lib/linkedin'
import { useApp } from '../App'
import { Upload, Check, AlertCircle } from 'lucide-react'
import { useToast } from '../components/Toast'
import { parseCSVText, parseDateCell } from '../lib/csv'

const FIELD_LIMITS = {
  name: 200,
  firm_name: 200,
  email: 255,
  phone: 50,
  linkedin_url: 500,
  lead_type: 50,
  lead_source: 100,
  location: 200,
}

// Fields compared to decide create vs update vs skip (not CRM state like stage/outreach_stage)
const COMPARABLE = [
  'name', 'firm_name', 'email', 'phone', 'linkedin_url',
  'lead_type', 'lead_source', 'deal_criteria', 'notes',
  'location', 'fit_score', 'first_contact_date', 'message_content',
]

// Maps CSV stage strings to the actual stage keys used by the Pipeline board.
// Board columns: new_lead, cold_outreach, responded, warm_lead, active_conversation, client
function normalizeStage(raw) {
  if (!raw) return 'new_lead'
  const v = String(raw).toLowerCase().trim()
  if (v === 'new_lead' || v.includes('new lead')) return 'new_lead'
  if (v === 'cold_outreach' || v === 'cold outreach' || v === 'outreach') return 'cold_outreach'
  if (v === 'responded') return 'responded'
  if (v === 'warm_lead' || v === 'warm lead' || v.includes('warm')) return 'warm_lead'
  if (v === 'active_conversation' || v.includes('active') || v.includes('meeting')) return 'active_conversation'
  if (v === 'client') return 'client'
  if (v === 'passed') return 'passed'
  if (v === 'reach_out_later' || v.includes('later')) return 'reach_out_later'
  return 'new_lead'
}

function normalizeOutreachStage(raw) {
  if (!raw) return ''
  const v = String(raw).toLowerCase().trim()
  if (v === 'cold') return 'cold'
  if (v === 'messaged') return 'messaged'
  if (v === 'followup_1' || v === 'follow-up 1' || v === 'follow up 1') return 'followup_1'
  if (v === 'followup_2' || v === 'follow-up 2' || v === 'follow up 2') return 'followup_2'
  if (v === 'replied' || v === 'reply') return 'replied'
  if (v === 'meeting') return 'meeting'
  return ''
}

function hasChanged(existing, incoming) {
  return COMPARABLE.some(field => {
    let a = (existing[field] ?? '').toString().trim()
    let b = (incoming[field] ?? '').toString().trim()
    // Normalize date fields: DB may store full ISO timestamp, CSV has date-only
    if (field === 'first_contact_date') {
      a = a.slice(0, 10)
      b = b.slice(0, 10)
    }
    return b !== '' && a !== b
  })
}

function ImportLeads() {
  const navigate = useNavigate()
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const [file, setFile] = useState(null)
  const [csvData, setCsvData] = useState([])
  const [headers, setHeaders] = useState([])
  const [mapping, setMapping] = useState({})
  const [assignedToId, setAssignedToId] = useState('')
  const [step, setStep] = useState(1)
  const [results, setResults] = useState({ added: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0, errors: [] })

  const fieldOptions = [
    { value: '', label: '-- Skip --' },
    { value: 'name', label: 'Name *' },
    { value: 'firm_name', label: 'Firm Name' },
    { value: 'email', label: 'Email' },
    { value: 'phone', label: 'Phone' },
    { value: 'linkedin_url', label: 'LinkedIn URL' },
    { value: 'lead_type', label: 'Lead Type' },
    { value: 'lead_source', label: 'Lead Source' },
    { value: 'stage', label: 'Stage' },
    { value: 'outreach_stage', label: 'Outreach Stage' },
    { value: 'deal_criteria', label: 'Deal Criteria' },
    { value: 'notes', label: 'Notes' },
    { value: 'location', label: 'Location' },
    { value: 'fit_score', label: 'Fit Score' },
    { value: 'first_contact_date', label: 'First Contact Date' },
    { value: 'message_content', label: 'Message Content' },
  ]

  function handleFileChange(e) {
    const selectedFile = e.target.files[0]
    if (!selectedFile) return
    if (!selectedFile.name.endsWith('.csv')) {
      toast.warn('Please upload a CSV file')
      return
    }
    setFile(selectedFile)
    parseCSV(selectedFile)
  }

  function parseCSV(selectedFile) {
    const reader = new FileReader()
    reader.onload = (e) => {
      const text = e.target.result
      const parsed = parseCSVText(text)
      if (parsed.length === 0) {
        toast.warn('CSV file is empty')
        return
      }
      const hdrs = parsed[0].map(h => h.trim())
      const rows = parsed.slice(1).map(values =>
        hdrs.reduce((obj, header, i) => {
          obj[header] = (values[i] || '').trim()
          return obj
        }, {})
      )
      setHeaders(hdrs)
      setCsvData(rows)

      const autoMapping = {}
      hdrs.forEach(header => {
        const lower = header.toLowerCase()
        if (lower.includes('name') && !lower.includes('firm') && !lower.includes('company')) {
          autoMapping[header] = 'name'
        } else if (lower.includes('firm') || lower.includes('company')) {
          autoMapping[header] = 'firm_name'
        } else if (lower.includes('email')) {
          autoMapping[header] = 'email'
        } else if (lower.includes('phone')) {
          autoMapping[header] = 'phone'
        } else if (lower.includes('linkedin')) {
          autoMapping[header] = 'linkedin_url'
        } else if (lower === 'lead type' || lower === 'type') {
          autoMapping[header] = 'lead_type'
        } else if (lower.includes('source')) {
          autoMapping[header] = 'lead_source'
        } else if (lower === 'outreach stage' || lower === 'outreach_stage') {
          autoMapping[header] = 'outreach_stage'
        } else if (lower === 'stage') {
          autoMapping[header] = 'stage'
        } else if (lower.includes('criteria')) {
          autoMapping[header] = 'deal_criteria'
        } else if (lower.includes('note')) {
          autoMapping[header] = 'notes'
        } else if (lower.includes('location') || lower.includes('city') || lower.includes('country')) {
          autoMapping[header] = 'location'
        } else if (lower.includes('fit') || lower === 'score') {
          autoMapping[header] = 'fit_score'
        } else if (lower.includes('first contact') || lower.includes('contact date')) {
          autoMapping[header] = 'first_contact_date'
        } else if (lower.includes('message')) {
          autoMapping[header] = 'message_content'
        }
      })
      setMapping(autoMapping)
      setStep(2)
    }
    reader.readAsText(selectedFile)
  }

  function getMappedLeads() {
    return csvData.map(row => {
      const lead = {}
      Object.entries(mapping).forEach(([csvHeader, fieldName]) => {
        if (!fieldName) return
        const raw = row[csvHeader]
        if (!raw) return
        const limit = FIELD_LIMITS[fieldName]
        lead[fieldName] = limit ? String(raw).slice(0, limit) : raw
      })
      // Normalise stage values
      if (lead.stage) lead.stage = normalizeStage(lead.stage)
      if (lead.outreach_stage) lead.outreach_stage = normalizeOutreachStage(lead.outreach_stage)
      // Parse fit_score as integer 0–10
      if (lead.fit_score !== undefined) {
        const parsed = parseInt(lead.fit_score, 10)
        lead.fit_score = isNaN(parsed) ? undefined : Math.min(10, Math.max(0, parsed))
      }
      // Normalise date to ISO YYYY-MM-DD so Postgres accepts it
      if (lead.first_contact_date) {
        lead.first_contact_date = parseDateCell(lead.first_contact_date) || undefined
      }
      return lead
    }).filter(lead => lead.name)
  }

  async function handleImport() {
    const leads = getMappedLeads()
    if (leads.length === 0) {
      toast.warn('No valid leads to import. Make sure you map the Name column.')
      return
    }

    setStep(4)

    // Load all existing leads for dedup matching (bypass 15s cache)
    cacheClear('leads')
    let existingLeads = []
    try {
      existingLeads = await getLeads({}, null)
    } catch (err) {
      toast.error('Failed to load existing leads for deduplication')
      setStep(3)
      return
    }

    // Build dedup lookup maps
    const byLinkedIn = new Map()
    const byEmail = new Map()
    const byNameFirm = new Map()
    existingLeads.forEach(lead => {
      if (lead.linkedin_url) {
        const norm = normalizeLinkedInUrl(lead.linkedin_url)
        if (norm) byLinkedIn.set(norm, lead)
      }
      if (lead.email) {
        byEmail.set(lead.email.toLowerCase().trim(), lead)
      }
      if (lead.name && lead.firm_name) {
        const key = `${lead.name.toLowerCase().trim()}|${lead.firm_name.toLowerCase().trim()}`
        byNameFirm.set(key, lead)
      }
    })

    const counts = { added: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0, errors: [] }
    const assignTo = assignedToId || currentPerson?.id

    for (const lead of leads) {
      try {
        // Find existing lead by priority: LinkedIn > email > name+firm
        let existing = null
        if (lead.linkedin_url) {
          const norm = normalizeLinkedInUrl(lead.linkedin_url)
          if (norm) existing = byLinkedIn.get(norm) || null
        }
        if (!existing && lead.email) {
          existing = byEmail.get(lead.email.toLowerCase().trim()) || null
        }
        if (!existing && lead.name && lead.firm_name) {
          const key = `${lead.name.toLowerCase().trim()}|${lead.firm_name.toLowerCase().trim()}`
          existing = byNameFirm.get(key) || null
        }

        if (existing) {
          if (hasChanged(existing, lead)) {
            // Only update profile fields — preserve CRM state (stage, outreach_stage) unless CSV explicitly sets them
            const updates = {}
            COMPARABLE.forEach(f => {
              if (lead[f] !== undefined && lead[f] !== '') updates[f] = lead[f]
            })
            if (lead.stage) updates.stage = lead.stage
            if (lead.outreach_stage) updates.outreach_stage = lead.outreach_stage
            await updateLead(existing.id, updates)
            counts.updated++
            // Update maps so later rows don't double-match
            if (lead.linkedin_url) {
              const norm = normalizeLinkedInUrl(lead.linkedin_url)
              if (norm) byLinkedIn.set(norm, { ...existing, ...updates })
            }
          } else {
            counts.unchanged++
          }
        } else {
          const newLead = {
            ...lead,
            stage: lead.stage || 'new_lead',
            assigned_to: assignTo,
          }
          const created = await createLead(newLead, currentPerson?.id)
          counts.added++
          // Add to dedup maps so subsequent rows don't create duplicates
          if (created?.linkedin_url) {
            const norm = normalizeLinkedInUrl(created.linkedin_url)
            if (norm) byLinkedIn.set(norm, created)
          }
          if (created?.email) byEmail.set(created.email.toLowerCase().trim(), created)
          if (created?.name && created?.firm_name) {
            const key = `${created.name.toLowerCase().trim()}|${created.firm_name.toLowerCase().trim()}`
            byNameFirm.set(key, created)
          }
        }
      } catch (err) {
        counts.failed++
        counts.errors.push(`${lead.name}: ${err.message}`)
      }
    }

    setResults(counts)
    setStep(5)
  }

  const mappedLeads = step >= 3 ? getMappedLeads() : []
  const totalInCSV = csvData.length

  return (
    <div>
      <div className="page-header">
        <h1>Import Leads from CSV</h1>
        {step < 5 && (
          <button className="btn btn-secondary" onClick={() => navigate('/pipeline')}>
            Cancel
          </button>
        )}
      </div>

      {/* Step 1: Upload */}
      {step === 1 && (
        <div className="card import-card">
          <div className="upload-zone" onClick={() => document.getElementById('csv-upload').click()}>
            <Upload size={48} color="#9ca3af" />
            <h3>Upload CSV File</h3>
            <p>Click to browse or drag and drop</p>
            <input
              id="csv-upload"
              type="file"
              accept=".csv"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
          </div>

          <div className="import-instructions">
            <h4>CSV Format Tips:</h4>
            <ul>
              <li>First row should contain column headers</li>
              <li>Required: Name column</li>
              <li>Recommended: Firm Name, Email, LinkedIn URL</li>
              <li>Duplicate detection: LinkedIn URL → Email → Name + Firm</li>
              <li>Re-uploading the same CSV will update changed fields, skip unchanged leads</li>
            </ul>
          </div>
        </div>
      )}

      {/* Step 2: Map Columns */}
      {step === 2 && (
        <div className="card">
          <h2>Map CSV Columns</h2>
          <p style={{ marginBottom: '24px', color: 'var(--gray-600)' }}>
            Match your CSV columns to lead fields. Name is required.
          </p>

          <div className="mapping-grid">
            {headers.map(header => (
              <div key={header} className="mapping-row">
                <div className="csv-column">
                  <strong>{header}</strong>
                  <span className="preview-value">{csvData[0]?.[header]}</span>
                </div>
                <div className="arrow">→</div>
                <select
                  value={mapping[header] || ''}
                  onChange={(e) => setMapping({ ...mapping, [header]: e.target.value })}
                >
                  {fieldOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {people && people.length > 1 && (
            <div className="form-group" style={{ marginTop: '24px', maxWidth: '300px' }}>
              <label>Assign new leads to</label>
              <select
                value={assignedToId}
                onChange={(e) => setAssignedToId(e.target.value)}
              >
                <option value="">Myself ({currentPerson?.name})</option>
                {people
                  .filter(p => p.id !== currentPerson?.id)
                  .map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
              </select>
            </div>
          )}

          <div style={{ marginTop: '24px', display: 'flex', gap: '8px' }}>
            <button className="btn btn-primary" onClick={() => setStep(3)}>
              Preview ({csvData.length} rows)
            </button>
            <button className="btn btn-secondary" onClick={() => setStep(1)}>
              Back
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Preview */}
      {step === 3 && (
        <div className="card">
          <h2>Preview Import</h2>
          <p style={{ marginBottom: '16px', color: 'var(--gray-600)' }}>
            {mappedLeads.length} leads ready · existing leads will be updated or skipped, not duplicated
          </p>

          <div className="preview-table-container">
            <table className="preview-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Firm</th>
                  <th>Email</th>
                  <th>LinkedIn</th>
                  <th>Type</th>
                </tr>
              </thead>
              <tbody>
                {mappedLeads.slice(0, 10).map((lead, idx) => (
                  <tr key={idx}>
                    <td>{lead.name}</td>
                    <td>{lead.firm_name || '-'}</td>
                    <td>{lead.email || '-'}</td>
                    <td>{lead.linkedin_url ? '✓' : '-'}</td>
                    <td>{lead.lead_type || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {mappedLeads.length > 10 && (
              <p style={{ textAlign: 'center', marginTop: '12px', color: 'var(--gray-500)' }}>
                ... and {mappedLeads.length - 10} more
              </p>
            )}
          </div>

          <div style={{ marginTop: '24px', display: 'flex', gap: '8px' }}>
            <button className="btn btn-primary" onClick={handleImport}>
              Import {mappedLeads.length} Leads
            </button>
            <button className="btn btn-secondary" onClick={() => setStep(2)}>
              Back
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Importing */}
      {step === 4 && (
        <div className="card import-card">
          <div className="importing-state">
            <div className="spinner"></div>
            <h3>Importing leads...</h3>
            <p>Processing {totalInCSV} rows...</p>
          </div>
        </div>
      )}

      {/* Step 5: Complete */}
      {step === 5 && (
        <div className="card import-card">
          <div className="import-results">
            {results.failed === 0 ? (
              <Check size={64} color="#22c55e" />
            ) : (
              <AlertCircle size={64} color="#f59e0b" />
            )}
            <h2>Import Complete</h2>
            <div style={{ textAlign: 'left', margin: '16px auto', maxWidth: '280px' }}>
              <p>✓ {results.added} new lead{results.added !== 1 ? 's' : ''} added</p>
              <p>↑ {results.updated} lead{results.updated !== 1 ? 's' : ''} updated</p>
              <p>= {results.unchanged} unchanged (already up to date)</p>
              {results.skipped > 0 && <p>⊘ {results.skipped} skipped (no name)</p>}
              {results.failed > 0 && <p>✗ {results.failed} failed</p>}
              <p style={{ marginTop: '8px', color: 'var(--gray-500)', fontSize: '13px' }}>
                {totalInCSV} total rows in CSV
              </p>
            </div>

            {results.errors.length > 0 && (
              <div className="error-list">
                <h4>Errors:</h4>
                {results.errors.slice(0, 5).map((err, idx) => (
                  <div key={idx} className="error-item">{err}</div>
                ))}
              </div>
            )}

            <button
              className="btn btn-primary"
              onClick={() => navigate('/pipeline')}
              style={{ marginTop: '24px' }}
            >
              View Pipeline
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default ImportLeads
