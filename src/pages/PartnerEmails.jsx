import { useState, useEffect, useMemo } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { Mail, ArrowLeft, Plus } from 'lucide-react'
import { getPartnerCampaigns, getPartnerCampaign, createPartnerCampaign, setPartnerEmailStatus, getPartners } from '../lib/crm-api'
import { useApp } from '../App'
import { useToast } from '../components/Toast'
import { istToday } from '../lib/dateUtils'
import { RECIPIENT_STATUSES, DEFAULT_RECIPIENT_STAGES, defaultCampaignName } from '../lib/partnerEmails'
import { PARTNER_STAGES } from '../lib/partners'

/**
 * Partner emails (Dev, 2026-12-10): the monthly partner email, tracked. Who it
 * went to, who replied, who referred a deal, who met, and the totals. No opens
 * or clicks; see src/lib/partnerEmails.js for why.
 *
 *   /partners/emails       every send with its numbers, and "Record a send"
 *   /partners/emails/:id   one send, a status per partner
 */
export default function PartnerEmails() {
  const { id } = useParams()
  return id ? <CampaignDetail id={id} /> : <CampaignList />
}

function StatCards({ stats }) {
  const cards = [
    { label: 'Sent', value: stats.sent },
    { label: 'Replied', value: stats.replied, sub: stats.replyRate == null ? '' : `${stats.replyRate}% reply rate` },
    { label: 'Referred a deal', value: stats.referred },
    { label: 'Meetings', value: stats.meetings },
    { label: 'Bounced', value: stats.bounced },
  ]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', marginBottom: '12px' }}>
      {cards.map(c => (
        <div key={c.label} className="card" style={{ padding: '12px', margin: 0 }}>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>{c.label}</div>
          <div style={{ fontSize: '22px', fontWeight: 600, color: 'var(--text)' }}>{c.value}</div>
          {c.sub && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{c.sub}</div>}
        </div>
      ))}
    </div>
  )
}

function Header({ back }) {
  return (
    <div className="page-header" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
      <Link to={back} className="btn btn-sm btn-secondary"><ArrowLeft size={14} /></Link>
      <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}><Mail size={22} /> Partner emails</h1>
    </div>
  )
}

function CampaignList() {
  const [campaigns, setCampaigns] = useState(null)
  const [error, setError] = useState(null)
  const [showNew, setShowNew] = useState(false)

  async function load() {
    try { setCampaigns(await getPartnerCampaigns()) } catch (e) { setError(e) }
  }
  useEffect(() => { getPartnerCampaigns().then(setCampaigns).catch(setError) }, [])

  return (
    <div className="page-container">
      <Header back="/partners" />
      <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
        Every partner email we send, who it went to and what came back. Record a send after it goes out, then mark replies here or from Follow-ups.
      </p>
      {!showNew && (
        <button className="btn btn-primary" style={{ marginBottom: '12px' }} onClick={() => setShowNew(true)}>
          <Plus size={16} /> Record a send
        </button>
      )}
      {showNew && <NewCampaignForm onCancel={() => setShowNew(false)} onCreated={() => { setShowNew(false); load() }} />}

      {error && <div className="card" style={{ color: 'var(--danger-text)' }}>Could not load partner emails: {error.message}</div>}
      {!error && !campaigns && <div className="card">Loading…</div>}
      {!error && campaigns && campaigns.length === 0 && <div className="card" style={{ color: 'var(--text-muted)' }}>No sends recorded yet.</div>}
      {!error && campaigns && campaigns.length > 0 && (
        <div className="card">
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr><th>Send</th><th>Date</th><th>Sent</th><th>Replied</th><th>Reply rate</th><th>Referred</th><th>Meetings</th></tr>
            </thead>
            <tbody>
              {campaigns.map(c => (
                <tr key={c.id}>
                  <td><Link to={`/partners/emails/${c.id}`}>{c.name}</Link>{c.subject && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{c.subject}</div>}</td>
                  <td>{c.sent_at}</td>
                  <td>{c.stats.sent}</td>
                  <td>{c.stats.replied}</td>
                  <td>{c.stats.replyRate == null ? '—' : `${c.stats.replyRate}%`}</td>
                  <td>{c.stats.referred}</td>
                  <td>{c.stats.meetings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function NewCampaignForm({ onCancel, onCreated }) {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const navigate = useNavigate()
  const today = istToday()
  const [partners, setPartners] = useState(null)
  const [form, setForm] = useState({ name: defaultCampaignName(today), subject: '', sent_at: today, sent_by: currentPerson?.id ?? '', notes: '' })
  const [stages, setStages] = useState(DEFAULT_RECIPIENT_STAGES)
  const [ownerId, setOwnerId] = useState('')
  const [picked, setPicked] = useState(() => new Set())
  const [saving, setSaving] = useState(false)

  useEffect(() => { getPartners().then(setPartners).catch(() => setPartners([])) }, [])

  const shown = useMemo(() => (partners || []).filter(p =>
    stages.includes(p.stage) && (ownerId === '' || String(p.assigned_to) === ownerId)
  ).sort((a, b) => String(a.name).localeCompare(String(b.name))), [partners, stages, ownerId])

  const nameById = useMemo(() => new Map((people || []).map(p => [p.id, p.name])), [people])

  function toggle(id) {
    setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    try {
      const c = await createPartnerCampaign({
        ...form,
        sent_by: form.sent_by === '' ? null : Number(form.sent_by),
        subject: form.subject || null,
        notes: form.notes || null,
        partnerIds: [...picked],
      }, currentPerson?.id)
      toast.success(`Recorded: ${c.name}, ${picked.size} partners`)
      onCreated?.()
      navigate(`/partners/emails/${c.id}`)
    } catch (err) {
      toast.error(`Could not record the send: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card" onSubmit={save} style={{ marginBottom: '12px' }}>
      <div className="form-row">
        <div className="form-group"><label>Name</label><input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required /></div>
        <div className="form-group"><label>Subject line</label><input value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} placeholder="What we're buying this month" /></div>
      </div>
      <div className="form-row">
        <div className="form-group"><label>Sent on</label><input type="date" value={form.sent_at} onChange={e => setForm(f => ({ ...f, sent_at: e.target.value }))} required /></div>
        <div className="form-group">
          <label>Sent by</label>
          <select value={form.sent_by} onChange={e => setForm(f => ({ ...f, sent_by: e.target.value }))}>
            <option value="">—</option>
            {(people || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      <div className="form-group"><label>Notes</label><input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="Which mandates it listed, a link to the email, anything else" /></div>

      <div className="form-group">
        <label>Who it went to ({picked.size} picked)</label>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
          {PARTNER_STAGES.map(s => (
            <label key={s.key} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: 'var(--fs-sm)' }}>
              <input type="checkbox" checked={stages.includes(s.key)} onChange={() => setStages(prev => prev.includes(s.key) ? prev.filter(x => x !== s.key) : [...prev, s.key])} />
              {s.label}
            </label>
          ))}
          <select value={ownerId} onChange={e => setOwnerId(e.target.value)} aria-label="Owner">
            <option value="">All owners</option>
            {(people || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setPicked(new Set(shown.map(p => p.id)))}>Pick all shown ({shown.length})</button>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
        <div style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: '6px' }}>
          {!partners && <div>Loading partners…</div>}
          {partners && shown.length === 0 && <div style={{ color: 'var(--text-muted)' }}>No partners match.</div>}
          {shown.map(p => (
            <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 2px', fontSize: 'var(--fs-sm)' }}>
              <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
              <span>{p.name}{p.company_name ? ` — ${p.company_name}` : ''}</span>
              <span style={{ color: 'var(--text-muted)' }}>{nameById.get(p.assigned_to) || 'no owner'}</span>
            </label>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px' }}>
        <button type="submit" className="btn btn-primary" disabled={saving || picked.size === 0}>{saving ? 'Saving…' : 'Record the send'}</button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function CampaignDetail({ id }) {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const [campaign, setCampaign] = useState(null)
  const [error, setError] = useState(null)
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [busy, setBusy] = useState(null)
  const nameById = useMemo(() => new Map((people || []).map(p => [p.id, p.name])), [people])

  async function load() {
    try { setCampaign(await getPartnerCampaign(id)) } catch (e) { setError(e) }
  }
  useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function setStatus(r, status) {
    setBusy(r.id)
    try {
      await setPartnerEmailStatus(r.id, status, {}, currentPerson?.id)
      await load()
    } catch (e) {
      toast.error(`Could not save: ${e.message}`)
    } finally {
      setBusy(null)
    }
  }

  async function saveNote(r, note) {
    if ((r.note || '') === note) return
    try {
      await setPartnerEmailStatus(r.id, r.status, { note }, currentPerson?.id)
      await load()
    } catch (e) {
      toast.error(`Could not save the note: ${e.message}`)
    }
  }

  if (error) return <div className="page-container"><Header back="/partners/emails" /><div className="card" style={{ color: 'var(--danger-text)' }}>Could not load this send: {error.message}</div></div>
  if (!campaign) return <div className="page-container"><Header back="/partners/emails" /><div className="card">Loading…</div></div>

  const rows = campaign.recipients.filter(r => !onlyOpen || r.status === 'sent')

  return (
    <div className="page-container">
      <Header back="/partners/emails" />
      <h2 style={{ margin: '4px 0' }}>{campaign.name}</h2>
      <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
        Sent {campaign.sent_at}{campaign.sent_by ? ` by ${nameById.get(campaign.sent_by) || 'someone'}` : ''}
        {campaign.subject ? ` · “${campaign.subject}”` : ''}{campaign.notes ? ` · ${campaign.notes}` : ''}
      </p>
      <StatCards stats={campaign.stats} />

      <div className="card">
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', fontSize: 'var(--fs-sm)' }}>
          <input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} /> Only show partners with no reply yet
        </label>
        <table className="data-table" style={{ width: '100%' }}>
          <thead><tr><th>Partner</th><th>Owner</th><th>What came back</th><th>Note</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td>{r.partner?.name}{r.partner?.company_name && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{r.partner.company_name}</div>}</td>
                <td>{nameById.get(r.partner?.assigned_to) || '—'}</td>
                <td>
                  <select value={r.status} disabled={busy === r.id} onChange={e => setStatus(r, e.target.value)} aria-label={`What came back from ${r.partner?.name}`}>
                    {RECIPIENT_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                  {r.replied_at && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>since {r.replied_at}</div>}
                </td>
                <td><NoteInput key={`${r.id}:${r.note || ''}`} initial={r.note || ''} onSave={note => saveNote(r, note)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function NoteInput({ initial, onSave }) {
  // Keyed by the saved note in the parent, so a fresh value remounts this
  // rather than being copied in by an effect.
  const [v, setV] = useState(initial)
  return (
    <input
      value={v}
      onChange={e => setV(e.target.value)}
      onBlur={() => onSave(v.trim())}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      placeholder="What they said"
      style={{ width: '100%' }}
    />
  )
}
