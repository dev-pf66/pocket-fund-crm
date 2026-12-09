import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPartner, updatePartner, getPartners } from '../lib/crm-api'
import { normalizeLinkedInUrl } from '../lib/linkedin'
import { useApp } from '../App'
import { Upload, Check, AlertCircle, Download } from 'lucide-react'
import { useToast } from '../components/Toast'
import { parseCSVText, parseDateCell } from '../lib/csv'

const FIELD_LIMITS = {
  name: 200,
  handle: 200,
  company_name: 200,
  industry: 100,
  linkedin_url: 500,
  url: 500,
  email: 255,
  audience_size: 100,
}

// Fields compared to decide create vs update vs unchanged (not CRM state like stage/categories)
const COMPARABLE = [
  'name', 'handle', 'company_name', 'industry', 'linkedin_url',
  'url', 'email', 'audience_size', 'notes', 'last_contact_date', 'next_follow_up_date',
]

// Maps board stage keys: potential, reached_out, in_conversation, active_partner, passed
function normalizeStage(raw) {
  if (!raw) return 'potential'
  const v = String(raw).toLowerCase().trim()
  if (v === 'potential') return 'potential'
  if (v === 'reached_out' || v.includes('reached') || v.includes('reach out')) return 'reached_out'
  if (v === 'in_conversation' || v.includes('conversation') || v.includes('talking')) return 'in_conversation'
  if (v === 'active_partner' || v.includes('active')) return 'active_partner'
  if (v === 'passed') return 'passed'
  return 'potential'
}

function categoryKeyFromLabel(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50)
}

function parseCategories(raw) {
  if (!raw) return []
  return String(raw).split(',').map(s => categoryKeyFromLabel(s)).filter(Boolean)
}

function hasChanged(existing, incoming) {
  return COMPARABLE.some(field => {
    let a = (existing[field] ?? '').toString().trim()
    let b = (incoming[field] ?? '').toString().trim()
    if (field === 'last_contact_date' || field === 'next_follow_up_date') {
      a = a.slice(0, 10)
      b = b.slice(0, 10)
    }
    // DB may store un-normalized LinkedIn URLs; b is already normalized by getMappedPartners
    if (field === 'linkedin_url') {
      a = normalizeLinkedInUrl(a) || a
    }
    return b !== '' && a !== b
  })
}

function ImportPartners() {
  const navigate = useNavigate()
  const { currentPerson } = useApp()
  const { toast } = useToast()
  const [file, setFile] = useState(null)
  const [csvData, setCsvData] = useState([])
  const [headers, setHeaders] = useState([])
  const [mapping, setMapping] = useState({})
  const [step, setStep] = useState(1)
  const [results, setResults] = useState({ added: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0, errors: [] })

  const fieldOptions = [
    { value: '', label: '-- Skip --' },
    { value: 'name', label: 'Name *' },
    { value: 'handle', label: 'Handle' },
    { value: 'categories', label: 'Categories (comma-separated)' },
    { value: 'stage', label: 'Stage' },
    { value: 'company_name', label: 'Company Name' },
    { value: 'industry', label: 'Industry' },
    { value: 'linkedin_url', label: 'LinkedIn URL' },
    { value: 'url', label: 'Website URL' },
    { value: 'email', label: 'Email' },
    { value: 'audience_size', label: 'Audience Size' },
    { value: 'last_contact_date', label: 'Last Contact Date' },
    { value: 'next_follow_up_date', label: 'Next Follow-up Date' },
    { value: 'notes', label: 'Notes' },
  ]

  function downloadTemplate() {
    const headers = 'Name,Handle,Categories,Stage,Company Name,Industry,LinkedIn URL,Website URL,Email,Audience Size,Last Contact Date,Next Follow-up Date,Notes'
    const example = 'Example Partner,@examplehandle,"creator,podcast",potential,Example Co,Media,https://linkedin.com/in/example,https://example.com,contact@example.com,50K subs,2024-01-15,2024-02-01,Met at conference'
    const csv = headers + '\n' + example
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'partner-import-template.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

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
        if (lower.includes('name') && !lower.includes('company') && !lower.includes('org')) {
          autoMapping[header] = 'name'
        } else if (lower.includes('handle') || lower === '@') {
          autoMapping[header] = 'handle'
        } else if (lower.includes('categor') || lower === 'type') {
          autoMapping[header] = 'categories'
        } else if (lower === 'stage' || lower === 'status') {
          autoMapping[header] = 'stage'
        } else if (lower.includes('company') || lower.includes('org')) {
          autoMapping[header] = 'company_name'
        } else if (lower.includes('industry') || lower.includes('sector') || lower.includes('niche')) {
          autoMapping[header] = 'industry'
        } else if (lower.includes('linkedin')) {
          autoMapping[header] = 'linkedin_url'
        } else if (lower === 'url' || lower.includes('website') || lower.includes('link')) {
          autoMapping[header] = 'url'
        } else if (lower.includes('email')) {
          autoMapping[header] = 'email'
        } else if (lower.includes('audience') || lower.includes('subs') || lower.includes('followers')) {
          autoMapping[header] = 'audience_size'
        } else if (lower.includes('last contact') || lower.includes('last_contact')) {
          autoMapping[header] = 'last_contact_date'
        } else if (lower.includes('follow') || lower.includes('next')) {
          autoMapping[header] = 'next_follow_up_date'
        } else if (lower.includes('note')) {
          autoMapping[header] = 'notes'
        }
      })
      setMapping(autoMapping)
      setStep(2)
    }
    reader.readAsText(selectedFile)
  }

  function getMappedPartners() {
    return csvData.map(row => {
      const partner = {}
      Object.entries(mapping).forEach(([csvHeader, fieldName]) => {
        if (!fieldName) return
        const raw = row[csvHeader]
        if (!raw) return
        if (fieldName === 'categories') {
          partner.categories = parseCategories(raw)
        } else {
          const limit = FIELD_LIMITS[fieldName]
          partner[fieldName] = limit ? String(raw).slice(0, limit) : raw
        }
      })
      if (partner.stage) partner.stage = normalizeStage(partner.stage)
      if (partner.last_contact_date) partner.last_contact_date = parseDateCell(partner.last_contact_date) || undefined
      if (partner.next_follow_up_date) partner.next_follow_up_date = parseDateCell(partner.next_follow_up_date) || undefined
      if (partner.linkedin_url) partner.linkedin_url = normalizeLinkedInUrl(partner.linkedin_url) || partner.linkedin_url
      return partner
    }).filter(p => p.name)
  }

  async function handleImport() {
    const partners = getMappedPartners()
    if (partners.length === 0) {
      toast.warn('No valid rows — make sure the Name column is mapped.')
      return
    }

    setStep(4)

    let existing = []
    try {
      existing = await getPartners()
    } catch (err) {
      toast.error('Failed to load existing partners for deduplication')
      setStep(3)
      return
    }

    const byLinkedIn = new Map()
    const byEmail = new Map()
    const byName = new Map()
    existing.forEach(p => {
      if (p.linkedin_url) {
        const norm = normalizeLinkedInUrl(p.linkedin_url)
        if (norm) byLinkedIn.set(norm, p)
      }
      if (p.email) byEmail.set(p.email.toLowerCase().trim(), p)
      if (p.name) byName.set(p.name.toLowerCase().trim(), p)
    })

    const counts = { added: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0, errors: [] }

    for (const partner of partners) {
      try {
        let found = null
        if (partner.linkedin_url) {
          const norm = normalizeLinkedInUrl(partner.linkedin_url)
          if (norm) found = byLinkedIn.get(norm) || null
        }
        if (!found && partner.email) found = byEmail.get(partner.email.toLowerCase().trim()) || null
        if (!found && partner.name) found = byName.get(partner.name.toLowerCase().trim()) || null

        if (found) {
          const profileChanged = hasChanged(found, partner)
          const catChanged = partner.categories?.length &&
            JSON.stringify((found.categories || []).slice().sort()) !== JSON.stringify((partner.categories || []).slice().sort())

          if (profileChanged || catChanged) {
            const updates = {}
            COMPARABLE.forEach(f => {
              if (partner[f] !== undefined && partner[f] !== '') updates[f] = partner[f]
            })
            if (partner.stage) updates.stage = partner.stage
            if (partner.categories?.length) updates.categories = partner.categories
            await updatePartner(found.id, updates)
            counts.updated++
            // Update maps so within-CSV duplicates don't double-match
            if (partner.linkedin_url) {
              const norm = normalizeLinkedInUrl(partner.linkedin_url)
              if (norm) byLinkedIn.set(norm, { ...found, ...updates })
            }
            if (partner.email) byEmail.set(partner.email.toLowerCase().trim(), { ...found, ...updates })
            byName.set(partner.name.toLowerCase().trim(), { ...found, ...updates })
          } else {
            counts.unchanged++
          }
        } else {
          const created = await createPartner({
            ...partner,
            stage: partner.stage || 'potential',
            categories: partner.categories?.length ? partner.categories : ['creator'],
          }, currentPerson?.id)
          counts.added++
          // Update maps so within-CSV duplicates don't create twice
          if (created?.linkedin_url) {
            const norm = normalizeLinkedInUrl(created.linkedin_url)
            if (norm) byLinkedIn.set(norm, created)
          }
          if (created?.email) byEmail.set(created.email.toLowerCase().trim(), created)
          if (created?.name) byName.set(created.name.toLowerCase().trim(), created)
        }
      } catch (err) {
        counts.failed++
        counts.errors.push(`${partner.name}: ${err.message}`)
      }
    }

    setResults({ ...counts, total: partners.length })
    setStep(5)
  }

  const previewRows = getMappedPartners().slice(0, 5)
  const mappedFieldCount = Object.values(mapping).filter(Boolean).length
  const hasNameMapped = Object.values(mapping).includes('name')

  return (
    <div>
      <div className="page-header">
        <h1>Import Partners from CSV</h1>
        {step < 5 && (
          <button className="btn btn-secondary" onClick={() => navigate('/partners')}>
            Back to Partners
          </button>
        )}
      </div>

      {/* Step 1: Upload */}
      {step === 1 && (
        <div className="import-card">
          <div className="import-step-header">
            <span className="import-step-number">1</span>
            <h2>Upload CSV File</h2>
          </div>

          <p style={{ color: '#6b7280', marginBottom: '20px' }}>
            Upload a CSV with your partner data. Each row is one partner. The file must have a header row.
          </p>

          <div style={{ marginBottom: '16px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={downloadTemplate}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <Download size={14} /> Download Template CSV
            </button>
            <span style={{ marginLeft: '10px', fontSize: '12px', color: '#9ca3af' }}>
              All columns: Name, Handle, Categories, Stage, Company Name, Industry, LinkedIn URL, Website URL, Email, Audience Size, Last Contact Date, Next Follow-up Date, Notes
            </span>
          </div>

          <div
            style={{
              border: '2px dashed #d1d5db',
              borderRadius: '8px',
              padding: '40px',
              textAlign: 'center',
              cursor: 'pointer',
              background: '#f9fafb'
            }}
            onClick={() => document.getElementById('partner-csv-input').click()}
          >
            <Upload size={32} style={{ color: '#9ca3af', marginBottom: '12px' }} />
            <p style={{ margin: 0, color: '#374151', fontWeight: 500 }}>Click to upload a CSV file</p>
            <p style={{ margin: '4px 0 0', color: '#9ca3af', fontSize: '13px' }}>or drag and drop</p>
          </div>
          <input
            id="partner-csv-input"
            type="file"
            accept=".csv"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />

          <div style={{ marginTop: '16px', padding: '12px', background: '#f0fdf4', borderRadius: '6px', fontSize: '13px', color: '#166534' }}>
            <strong>Deduplication:</strong> Partners are matched by LinkedIn URL → Email → Name. Uploading the same CSV multiple times will show "unchanged" instead of creating duplicates.
          </div>
        </div>
      )}

      {/* Step 2: Map columns */}
      {step === 2 && (
        <div className="import-card">
          <div className="import-step-header">
            <span className="import-step-number">2</span>
            <h2>Map Columns — <span style={{ fontWeight: 400, color: '#6b7280' }}>{file?.name}</span></h2>
          </div>

          <p style={{ color: '#6b7280', marginBottom: '16px' }}>
            {csvData.length} row{csvData.length !== 1 ? 's' : ''} detected. Match each CSV column to a partner field.
          </p>

          <table className="mapping-table">
            <thead>
              <tr>
                <th>CSV Column</th>
                <th>Sample Value</th>
                <th>Maps To</th>
              </tr>
            </thead>
            <tbody>
              {headers.map(header => (
                <tr key={header}>
                  <td style={{ fontWeight: 500 }}>{header}</td>
                  <td style={{ color: '#6b7280', fontSize: '12px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {csvData[0]?.[header] || '—'}
                  </td>
                  <td>
                    <select
                      value={mapping[header] || ''}
                      onChange={e => setMapping(prev => ({ ...prev, [header]: e.target.value }))}
                      className="form-control"
                      style={{ fontSize: '13px', padding: '4px 8px' }}
                    >
                      {fieldOptions.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ marginTop: '20px', display: 'flex', gap: '10px', alignItems: 'center' }}>
            <button className="btn btn-secondary" onClick={() => setStep(1)}>Back</button>
            <button
              className="btn btn-primary"
              onClick={() => setStep(3)}
              disabled={!hasNameMapped}
            >
              Preview Import ({getMappedPartners().length} partners)
            </button>
            {!hasNameMapped && (
              <span style={{ color: '#dc2626', fontSize: '13px' }}>Map the Name column to continue</span>
            )}
          </div>
        </div>
      )}

      {/* Step 3: Preview */}
      {step === 3 && (
        <div className="import-card">
          <div className="import-step-header">
            <span className="import-step-number">3</span>
            <h2>Preview</h2>
          </div>

          <p style={{ color: '#6b7280', marginBottom: '16px' }}>
            Showing first {previewRows.length} of {getMappedPartners().length} valid partners.
            {mappedFieldCount} field{mappedFieldCount !== 1 ? 's' : ''} mapped.
          </p>

          <div style={{ overflowX: 'auto', marginBottom: '20px' }}>
            <table className="mapping-table">
              <thead>
                <tr>
                  {Object.values(mapping).filter(Boolean).map(f => (
                    <th key={f}>{fieldOptions.find(o => o.value === f)?.label || f}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewRows.map((partner, i) => (
                  <tr key={i}>
                    {Object.values(mapping).filter(Boolean).map(f => (
                      <td key={f} style={{ fontSize: '12px', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f === 'categories'
                          ? (Array.isArray(partner[f]) ? partner[f].join(', ') : '')
                          : (partner[f] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', gap: '10px' }}>
            <button className="btn btn-secondary" onClick={() => setStep(2)}>Back</button>
            <button className="btn btn-primary" onClick={handleImport}>
              Import {getMappedPartners().length} Partners
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Importing */}
      {step === 4 && (
        <div className="import-card" style={{ textAlign: 'center', padding: '60px 40px' }}>
          <div style={{ fontSize: '32px', marginBottom: '16px' }}>⏳</div>
          <h2>Importing partners…</h2>
          <p style={{ color: '#6b7280' }}>Deduplicating and saving. Please wait.</p>
        </div>
      )}

      {/* Step 5: Results */}
      {step === 5 && (
        <div className="import-card">
          <div className="import-step-header">
            <Check size={24} style={{ color: '#16a34a' }} />
            <h2>Import Complete</h2>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '12px', marginBottom: '24px' }}>
            {[
              { label: 'Added', value: results.added, color: '#16a34a' },
              { label: 'Updated', value: results.updated, color: '#2563eb' },
              { label: 'Unchanged', value: results.unchanged, color: '#6b7280' },
              { label: 'Failed', value: results.failed, color: '#dc2626' },
              { label: 'Total rows', value: results.total, color: '#374151' },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ textAlign: 'center', padding: '16px', background: '#f9fafb', borderRadius: '8px' }}>
                <div style={{ fontSize: '28px', fontWeight: 700, color }}>{value}</div>
                <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>{label}</div>
              </div>
            ))}
          </div>

          {results.errors.length > 0 && (
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '12px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                <AlertCircle size={14} style={{ color: '#dc2626' }} />
                <strong style={{ fontSize: '13px', color: '#dc2626' }}>Failed rows</strong>
              </div>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12px', color: '#7f1d1d' }}>
                {results.errors.slice(0, 10).map((e, i) => <li key={i}>{e}</li>)}
                {results.errors.length > 10 && <li>…and {results.errors.length - 10} more</li>}
              </ul>
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px' }}>
            <button className="btn btn-primary" onClick={() => navigate('/partners')}>
              View Partners
            </button>
            <button className="btn btn-secondary" onClick={() => { setStep(1); setFile(null); setCsvData([]); setHeaders([]); setMapping({}) }}>
              Import Another File
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default ImportPartners
