import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getClient, logClientOutreach, logActivity, updateLead, addClientKpi, archiveClientKpi, logClientKpiReading } from '../lib/crm-api'
import { useApp } from '../App'
import { istToday } from '../lib/dateUtils'
import { periodBounds } from '../lib/salesPeriods'
import { SELLER_STAGES } from '../lib/pipelines'
import { isClientTouch, touchText } from '../lib/clientHealth'
import { StatusPill, Meter } from '../components/ClientBits'
import { AGREEMENT_STATUSES, RETAINER_CURRENCIES, KPI_PERIODS, agreementFieldsError, normaliseAgreementFields, periodStartFor, previousPeriodStart } from '../lib/clientAgreement'
import { MANDATE_LINK_FIELDS, mandateFieldsError, normaliseMandateFields, trackerClientUrl } from '../lib/mandateFile'

// One client (Dev, 2026-12-11): the numbers against the promise, what is going well and what is
// not, the targets we are working for them, and every touch point and piece of work as a
// day-grouped feed. Cards first, then the feed.

const PERIODS = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
]

// Client-facing types first; `note` is internal and never counts as a touch.
const TOUCH_TYPES = [
  { key: 'call', label: 'Call' },
  { key: 'meeting', label: 'Meeting' },
  { key: 'client_update', label: 'Friday update' },
  { key: 'email', label: 'Email' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'linkedin_message', label: 'LinkedIn message' },
  { key: 'note', label: 'Internal note' },
]
const TYPE_LABEL = {
  ...Object.fromEntries(TOUCH_TYPES.map(t => [t.key, t.label])),
  outreach_batch: 'Outreach', proposal_sent: 'Proposal sent', sample_sent: 'Sample deals sent',
}

/** Activities plus seller milestones, newest first, grouped by day. */
function buildFeed(activities, sellers) {
  const items = [
    ...activities.map(a => ({
      key: `a${a.id}`, date: String(a.activity_date || a.created_at || ''),
      kind: isClientTouch(a) ? 'touch' : a.activity_type === 'outreach_batch' ? 'work' : 'note',
      title: TYPE_LABEL[a.activity_type] || a.activity_type, text: a.notes, by: a.logged_by,
    })),
    ...sellers.filter(s => s.sent_to_client_at).map(s => ({
      key: `s${s.id}`, date: String(s.sent_to_client_at), kind: 'deal',
      title: 'Deal sent to client', text: [s.business_name, s.name].filter(Boolean).join(' — '),
    })),
    ...sellers.filter(s => s.meeting_date).map(s => ({
      key: `m${s.id}`, date: String(s.meeting_date), kind: 'work',
      title: 'Owner conversation', text: [s.business_name, s.name].filter(Boolean).join(' — '),
    })),
  ].sort((a, b) => b.date.localeCompare(a.date))
  const days = []
  for (const it of items) {
    const day = it.date.slice(0, 10)
    if (!days.length || days[days.length - 1].day !== day) days.push({ day, items: [] })
    days[days.length - 1].items.push(it)
  }
  return days
}

const KIND_COLOR = { touch: 'var(--primary)', deal: 'var(--success)', work: 'var(--warning-text)', note: 'var(--gray-400)' }

// The one mandate page (Dev, 2026-12-24): the business name and every document for this mandate,
// in one place, the same as in the task tracker. A missing item is shown as "not linked yet",
// never hidden, so the gaps are visible.
function MandateFilePanel({ lead, personId, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const trackerUrl = trackerClientUrl(lead.tracker_client_id)

  const startEdit = () => {
    setForm({
      firm_name: lead.firm_name || '',
      ...Object.fromEntries(MANDATE_LINK_FIELDS.map(f => [f.key, lead[f.key] || ''])),
      tracker_client_id: lead.tracker_client_id ?? '',
    })
    setErr(null); setEditing(true)
  }

  const save = async (e) => {
    e.preventDefault()
    const bad = mandateFieldsError(form)
    if (bad) { setErr(bad); return }
    const clean = normaliseMandateFields(form)
    clean.firm_name = String(form.firm_name || '').trim() || null
    setSaving(true); setErr(null)
    try {
      await updateLead(lead.id, clean, personId)
      setEditing(false)
      await onSaved()
    } catch (e2) { setErr(e2.message) } finally { setSaving(false) }
  }

  const row = (label, node) => (
    <div style={{ display: 'flex', gap: 8, padding: '4px 0' }}>
      <span className="text-muted" style={{ width: 150, flex: '0 0 150px' }}>{label}</span>{node}
    </div>
  )
  const link = (url) => url
    ? <a href={url} target="_blank" rel="noreferrer">Open</a>
    : <span className="text-muted">not linked yet</span>

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: 0 }}>Mandate file</h2>
        {!editing && <button type="button" className="btn" onClick={startEdit}>Edit</button>}
      </div>
      {!editing ? (
        <div style={{ marginTop: 8 }}>
          {row('Business name', lead.firm_name ? <strong>{lead.firm_name}</strong> : <span className="text-muted">not set (showing contact name)</span>)}
          {MANDATE_LINK_FIELDS.map(f => <div key={f.key}>{row(f.label, link(lead[f.key]))}</div>)}
          {row('Task tracker', trackerUrl
            ? <a href={trackerUrl} target="_blank" rel="noreferrer">Open in task tracker</a>
            : <span className="text-muted">not linked yet</span>)}
        </div>
      ) : (
        <form onSubmit={save} style={{ marginTop: 8 }}>
          <div className="form-group">
            <label>Business name</label>
            <input value={form.firm_name} onChange={e => setForm({ ...form, firm_name: e.target.value })} />
          </div>
          {MANDATE_LINK_FIELDS.map(f => (
            <div className="form-group" key={f.key}>
              <label>{f.label} link</label>
              <input value={form[f.key]} placeholder="https://…" onChange={e => setForm({ ...form, [f.key]: e.target.value })} />
            </div>
          ))}
          <div className="form-group">
            <label>Task tracker client id</label>
            <input inputMode="numeric" value={form.tracker_client_id} placeholder="e.g. 12" onChange={e => setForm({ ...form, tracker_client_id: e.target.value })} />
          </div>
          {err && <div style={{ color: 'var(--danger-text)', marginBottom: 8 }}>{err}</div>}
          <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>{' '}
          <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      )}
    </div>
  )
}

// What this client record still needs (Dev, 2026-12-24: "certain stuff that we have to put in ...
// make sure to ask them to put that in"). Same rules as GET /api/leads?resource=client-gaps.
function MissingStrip({ missing }) {
  if (!missing.length) return null
  return (
    <div className="card" style={{ borderLeft: '3px solid var(--warning-text)' }}>
      <strong>To complete this client ({missing.length})</strong>
      <div className="text-muted" style={{ marginTop: 4 }}>{missing.map(m => m.label).join(' · ')}</div>
    </div>
  )
}

const money = (amount, currency) => `${currency || ''} ${Number(amount).toLocaleString('en-US')}`.trim()
const statusLabel = (key) => AGREEMENT_STATUSES.find(s => s.key === key)?.label

// The agreement (Dev, 2026-12-24: the CRM tracks all the agreements). Edited in place like the
// Mandate file panel and saved through the browser-side updateLead.
function AgreementCard({ lead, signedAt, personId, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  const startEdit = () => {
    setForm({
      agreement_status: lead.agreement_status || '',
      agreement_signed_on: lead.agreement_signed_on || '',
      retainer_amount: lead.retainer_amount ?? '',
      retainer_currency: lead.retainer_currency || '',
      success_fee_terms: lead.success_fee_terms || '',
      // The day they closed is the day they became a client, so it is the default start.
      engagement_start_on: lead.engagement_start_on || (signedAt ? signedAt.slice(0, 10) : ''),
      engagement_end_on: lead.engagement_end_on || '',
    })
    setErr(null); setEditing(true)
  }

  const save = async (e) => {
    e.preventDefault()
    const bad = agreementFieldsError(form)
    if (bad) { setErr(bad); return }
    const clean = normaliseAgreementFields(form)
    if (clean.retainer_amount != null && !clean.retainer_currency) { setErr('Pick the currency for the retainer'); return }
    setSaving(true); setErr(null)
    try {
      await updateLead(lead.id, clean, personId)
      setEditing(false)
      await onSaved()
    } catch (e2) { setErr(e2.message) } finally { setSaving(false) }
  }

  const row = (label, node) => (
    <div style={{ display: 'flex', gap: 8, padding: '4px 0' }}>
      <span className="text-muted" style={{ width: 150, flex: '0 0 150px' }}>{label}</span>{node}
    </div>
  )
  const empty = <span className="text-muted">not recorded yet</span>
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: 0 }}>Agreement</h2>
        {!editing && <button type="button" className="btn" onClick={startEdit}>Edit</button>}
      </div>
      {!editing ? (
        <div style={{ marginTop: 8 }}>
          {row('Status', lead.agreement_status ? <strong>{statusLabel(lead.agreement_status)}</strong> : empty)}
          {row('Signed on', lead.agreement_signed_on || empty)}
          {row('Retainer', lead.retainer_amount != null ? `${money(lead.retainer_amount, lead.retainer_currency)} per month` : empty)}
          {row('Success fee', lead.success_fee_terms || empty)}
          {row('Engagement', lead.engagement_start_on || lead.engagement_end_on
            ? `${lead.engagement_start_on || '?'} to ${lead.engagement_end_on || 'open-ended'}` : empty)}
          {row('Service agreement', lead.service_agreement_url
            ? <a href={lead.service_agreement_url} target="_blank" rel="noreferrer">Open</a>
            : <span className="text-muted">not linked yet (add it under Mandate file)</span>)}
        </div>
      ) : (
        <form onSubmit={save} style={{ marginTop: 8 }}>
          <div className="form-group">
            <label>Status</label>
            <select value={form.agreement_status} onChange={set('agreement_status')}>
              <option value="">Not set</option>
              {AGREEMENT_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Signed on</label>
            <input type="date" value={form.agreement_signed_on} onChange={set('agreement_signed_on')} />
          </div>
          <div className="form-group">
            <label>Retainer per month</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input type="number" min="0" step="any" value={form.retainer_amount} onChange={set('retainer_amount')} placeholder="Amount" />
              <select value={form.retainer_currency} onChange={set('retainer_currency')}>
                <option value="">Currency</option>
                {RETAINER_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div className="form-group">
            <label>Success fee terms</label>
            <textarea value={form.success_fee_terms} onChange={set('success_fee_terms')} placeholder="e.g. 2% of enterprise value on close" />
          </div>
          <div className="form-group">
            <label>Engagement starts</label>
            <input type="date" value={form.engagement_start_on} onChange={set('engagement_start_on')} />
          </div>
          <div className="form-group">
            <label>Engagement ends (leave empty if open-ended)</label>
            <input type="date" value={form.engagement_end_on} onChange={set('engagement_end_on')} />
          </div>
          {err && <div style={{ color: 'var(--danger-text)', marginBottom: 8 }}>{err}</div>}
          <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>{' '}
          <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      )}
    </div>
  )
}

const NO_KPI_FORM = { name: '', set_by: 'client', target: '', unit: '', period: 'month' }

// KPIs (Dev, 2026-12-24: "KPIs that they give us and us"). Two groups; the promise numbers card
// above is the built-in "us" set and is not repeated here.
function KpiCard({ lead, signedAt, kpis, readings, personId, onSaved }) {
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState(NO_KPI_FORM)
  const [logging, setLogging] = useState(null) // { kpiId, actual, note }
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const today = istToday()
  const fallbackStart = lead.engagement_start_on || (signedAt ? signedAt.slice(0, 10) : null)

  const readingAt = (kpiId, start) => start ? readings.find(r => r.kpi_id === kpiId && r.period_start === start) : null
  const perLabel = { month: 'a month', quarter: 'a quarter', engagement: 'the engagement' }

  const run = async (fn) => {
    setBusy(true); setErr(null)
    try { await fn(); await onSaved() } catch (e) { setErr(e.message); return false } finally { setBusy(false) }
    return true
  }

  const add = async (e) => {
    e.preventDefault()
    if (await run(() => addClientKpi(lead.id, form, personId))) { setForm(NO_KPI_FORM); setAdding(false) }
  }
  const saveLog = async (e, start) => {
    e.preventDefault()
    if (await run(() => logClientKpiReading(logging.kpiId, { periodStart: start, actual: logging.actual, note: logging.note }, personId))) setLogging(null)
  }

  const group = (title, setBy, blurb) => {
    const rows = kpis.filter(k => k.set_by === setBy)
    return (
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        {rows.length === 0 ? <p className="text-muted" style={{ margin: '4px 0 0' }}>{blurb}</p> : rows.map(k => {
          const start = periodStartFor(k.period, today, fallbackStart)
          const prev = previousPeriodStart(k.period, start)
          const now = readingAt(k.id, start), before = readingAt(k.id, prev)
          const unit = k.unit ? ` ${k.unit}` : ''
          return (
            <div key={k.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--gray-100)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span><strong>{k.name}</strong>{' '}
                  <span className="text-muted">{k.target != null ? `target ${Number(k.target)}${unit} per ${k.period}` : `no target, per ${k.period}`}</span></span>
                <span>
                  <button type="button" className="btn" disabled={busy} onClick={() => setLogging({ kpiId: k.id, actual: now?.actual ?? '', note: '' })}>Log</button>{' '}
                  <button type="button" className="btn" disabled={busy} onClick={() => run(() => archiveClientKpi(k.id))}>Archive</button>
                </span>
              </div>
              <div className="text-muted">
                This {k.period === 'engagement' ? 'engagement' : k.period}: {now ? <strong style={{ color: 'inherit' }}>{Number(now.actual)}{unit}</strong> : 'not logged'}
                {prev && <> · last {k.period}: {before ? `${Number(before.actual)}${unit}` : 'not logged'}</>}
              </div>
              {logging?.kpiId === k.id && (
                <form onSubmit={(e) => saveLog(e, start)} style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                  <input type="number" step="any" required autoFocus placeholder={`Actual for ${perLabel[k.period]}`} value={logging.actual}
                    onChange={e => setLogging({ ...logging, actual: e.target.value })} />
                  <input placeholder="Note (optional)" value={logging.note} onChange={e => setLogging({ ...logging, note: e.target.value })} />
                  <button className="btn btn-primary" disabled={busy}>Save</button>
                  <button type="button" className="btn" onClick={() => setLogging(null)}>Cancel</button>
                </form>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: 0 }}>KPIs</h2>
        {!adding && <button type="button" className="btn" onClick={() => { setForm(NO_KPI_FORM); setAdding(true) }}>Add KPI</button>}
      </div>
      <p className="text-muted" style={{ margin: '4px 0 10px' }}>The promise numbers below ("Against the promise") are our built-in KPIs; these are the extra ones.</p>
      {group('Their KPIs for us', 'client', 'None yet. Ask the client what they will judge us on, and add it.')}
      {group('Our KPIs', 'us', 'None yet beyond the promise numbers.')}
      {adding && (
        <form onSubmit={add}>
          <div className="form-group">
            <label>KPI name</label>
            <input required value={form.name} onChange={set('name')} placeholder="e.g. Qualified owner conversations" />
          </div>
          <div className="form-group">
            <label>Set by</label>
            <select value={form.set_by} onChange={set('set_by')}>
              <option value="client">The client (their KPI for us)</option>
              <option value="us">Us</option>
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <div className="form-group"><label>Target</label><input type="number" step="any" value={form.target} onChange={set('target')} /></div>
            <div className="form-group"><label>Unit</label><input value={form.unit} onChange={set('unit')} placeholder="deals, calls, %" /></div>
            <div className="form-group"><label>Per</label>
              <select value={form.period} onChange={set('period')}>{KPI_PERIODS.map(p => <option key={p} value={p}>{p}</option>)}</select>
            </div>
          </div>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add'}</button>{' '}
          <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
        </form>
      )}
      {err && <div style={{ color: 'var(--danger-text)', marginTop: 8 }}>{err}</div>}
    </div>
  )
}

function ClientDetail() {
  const { id } = useParams()
  const { people, currentPerson } = useApp()
  const [period, setPeriod] = useState('this_month')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [outreach, setOutreach] = useState({ count: '', date: istToday(), notes: '' })
  const [touch, setTouch] = useState({ activity_type: 'call', date: istToday(), notes: '' })
  const [saving, setSaving] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const bounds = useMemo(() => periodBounds(period, istToday()), [period])
  const nameOf = (pid) => people?.find(p => p.id === pid)?.name || null

  const load = useCallback(() => {
    return getClient(Number(id), bounds)
      .then(d => { setData(d); setError(null) })
      .catch(e => { console.error('Client failed:', e); setError(e) })
  }, [id, bounds])

  useEffect(() => { load() }, [load])

  const submitOutreach = async (e) => {
    e.preventDefault()
    setSaving('outreach'); setSaveError(null)
    try {
      await logClientOutreach(Number(id), outreach, currentPerson?.id)
      setOutreach({ count: '', date: istToday(), notes: '' })
      await load()
    } catch (err) { setSaveError(err.message) } finally { setSaving(null) }
  }

  const submitTouch = async (e) => {
    e.preventDefault()
    if (!touch.notes.trim()) { setSaveError('Say what happened.'); return }
    setSaving('touch'); setSaveError(null)
    try {
      await logActivity(Number(id), {
        activity_type: touch.activity_type,
        activity_date: `${touch.date}T12:00:00+05:30`,
        notes: touch.notes.trim(),
      }, currentPerson?.id)
      setTouch({ activity_type: touch.activity_type, date: istToday(), notes: '' })
      await load()
    } catch (err) { setSaveError(err.message) } finally { setSaving(null) }
  }

  if (error) return <div className="card" style={{ color: 'var(--danger-text)' }}>Could not load this client: {error.message}</div>
  if (!data) return <div className="card">Loading…</div>
  if (!data.lead) return <div className="card">Client not found, or not one of yours.</div>

  const { lead, numbers: n, promise: p, health } = data
  const byStage = SELLER_STAGES.map(s => ({ ...s, rows: data.sellers.filter(x => x.stage === s.key) })).filter(s => s.rows.length)
  const feed = buildFeed(data.activities, data.sellers)

  return (
    <div>
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>{lead.firm_name || lead.name}</h1>
        <StatusPill status={health.status} />
      </div>
      <p className="text-muted" style={{ margin: '0 0 12px' }}>
        <Link to="/clients">← All clients</Link>
        {' · '}{[lead.firm_name ? lead.name : null, nameOf(lead.assigned_to) || 'No owner', data.mandate,
          lead.engagement_model, data.signed_at ? `signed ${data.signed_at.slice(0, 10)}` : null].filter(Boolean).join(' · ')}
        {' · '}<Link to={`/leads/${lead.id}`}>Lead page</Link>
        {lead.service_agreement_url && <> · <a href={lead.service_agreement_url} target="_blank" rel="noreferrer">Service agreement</a></>}
        {lead.nda_url && <> · <a href={lead.nda_url} target="_blank" rel="noreferrer">NDA</a></>}
      </p>
      {!data.is_client && (
        <div className="card" style={{ color: 'var(--danger-text)' }}>This lead is not at the Client stage (or is archived), so it is not on the Clients list.</div>
      )}

      <MissingStrip missing={data.missing} />

      <MandateFilePanel lead={lead} personId={currentPerson?.id} onSaved={load} />

      <AgreementCard lead={lead} signedAt={data.signed_at} personId={currentPerson?.id} onSaved={load} />

      <div className="tabs">
        {PERIODS.map(x => (
          <button key={x.key} className={`tab ${period === x.key ? 'active' : ''}`} onClick={() => { setData(null); setPeriod(x.key) }}>{x.label}</button>
        ))}
      </div>

      <div className="card">
        <h2>{p ? 'Against the promise' : 'This period'}</h2>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          <Meter label="Last client touch" value={touchText(n.daysSinceTouch)} />
          <Meter label="Client touches" value={n.touchesInPeriod} />
          {p && <Meter label="Outreach" value={n.outreachLogged ? n.outreach : '—'} target={p.outreach} />}
          <Meter label="Owner conversations" value={n.conversations} range={p ? `${p.conversationsMin}–${p.conversationsMax}` : null} />
          <Meter label="Deals sent" value={n.dealsSent} target={p?.deals} />
          <Meter label="Targets in flight" value={n.openTargets} />
        </div>
        {data.proposal && (
          <p className="text-muted" style={{ margin: '10px 0 0' }}>
            Terms: {[Number(data.proposal.retainer_usd) > 0 ? `$${Number(data.proposal.retainer_usd).toLocaleString('en-US')}/mo` : null,
              data.proposal.min_months ? `${data.proposal.min_months}-month minimum` : null,
              data.proposal.success_fee_pct != null ? `${data.proposal.success_fee_pct}% success fee` : null].filter(Boolean).join(', ') || 'not recorded'}
          </p>
        )}
      </div>

      <KpiCard lead={lead} signedAt={data.signed_at} kpis={data.kpis} readings={data.readings} personId={currentPerson?.id} onSaved={load} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div className="card" style={{ marginBottom: 0 }}>
          <h2>Going well</h2>
          {health.good.length ? <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>{health.good.map(g => <li key={g}>{g}</li>)}</ul>
            : <p className="text-muted" style={{ margin: 0 }}>Nothing yet this period.</p>}
        </div>
        <div className="card" style={{ marginBottom: 0 }}>
          <h2>Not going well</h2>
          {health.bad.length ? <ul style={{ margin: 0, paddingLeft: '1.1rem', color: 'var(--danger-text)' }}>{health.bad.map(b => <li key={b}>{b}</li>)}</ul>
            : <p className="text-muted" style={{ margin: 0 }}>Nothing flagged.</p>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12, marginTop: 12 }}>
        <form className="card" style={{ marginBottom: 0 }} onSubmit={submitTouch}>
          <h2>Log a touch point</h2>
          <div className="form-group">
            <label>Type</label>
            <select value={touch.activity_type} onChange={e => setTouch({ ...touch, activity_type: e.target.value })}>
              {TOUCH_TYPES.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Date</label>
            <input type="date" value={touch.date} onChange={e => setTouch({ ...touch, date: e.target.value })} />
          </div>
          <div className="form-group">
            <label>What happened</label>
            <textarea value={touch.notes} onChange={e => setTouch({ ...touch, notes: e.target.value })} placeholder="Sent the Friday update: 2 deals, 14 conversations…" />
          </div>
          <button className="btn btn-primary" disabled={saving === 'touch'}>{saving === 'touch' ? 'Saving…' : 'Log it'}</button>
        </form>
        <form className="card" style={{ marginBottom: 0 }} onSubmit={submitOutreach}>
          <h2>Log outreach for this client</h2>
          <p className="text-muted" style={{ marginTop: 0 }}>Owners reached for them, from the email or LinkedIn tool. Log it weekly.</p>
          <div className="form-group">
            <label>Owners reached</label>
            <input type="number" min="0" step="1" required value={outreach.count} onChange={e => setOutreach({ ...outreach, count: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Date</label>
            <input type="date" value={outreach.date} onChange={e => setOutreach({ ...outreach, date: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Note (optional)</label>
            <input value={outreach.notes} onChange={e => setOutreach({ ...outreach, notes: e.target.value })} placeholder="Campaign, list, channel" />
          </div>
          <button className="btn btn-primary" disabled={saving === 'outreach'}>{saving === 'outreach' ? 'Saving…' : 'Log outreach'}</button>
        </form>
      </div>
      {saveError && <div className="card" style={{ color: 'var(--danger-text)', marginTop: 12 }}>{saveError}</div>}

      <div className="card" style={{ marginTop: 12 }}>
        <h2>Targets we are working for them</h2>
        {byStage.length === 0 ? (
          <p className="text-muted" style={{ margin: 0 }}>
            None linked yet. On <Link to="/sellers">Indian Sellers</Link>, set "For client" on a target to put it here.
          </p>
        ) : byStage.map(s => (
          <div key={s.key} style={{ marginBottom: 10 }}>
            <div style={{ fontWeight: 600, color: s.color }}>{s.label} · {s.rows.length}</div>
            <ul style={{ margin: '4px 0 0', paddingLeft: '1.1rem' }}>
              {s.rows.map(r => (
                <li key={r.id}>
                  {[r.business_name, r.name].filter(Boolean).join(' — ')}
                  <span className="text-muted">
                    {r.meeting_date ? ` · spoke ${r.meeting_date}` : ''}
                    {r.sent_to_client_at ? ` · sent ${r.sent_to_client_at}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Touch points and work</h2>
        {feed.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>Nothing logged yet.</p> : feed.map(d => (
          <div key={d.day} style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 600, fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>{d.day}</div>
            {d.items.map(it => (
              <div key={it.key} style={{ display: 'flex', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--gray-100)' }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: KIND_COLOR[it.kind], marginTop: 7, flex: '0 0 8px' }} />
                <div>
                  <strong>{it.title}</strong>
                  {it.by && nameOf(it.by) && <span className="text-muted"> · {nameOf(it.by)}</span>}
                  {it.text && <div style={{ whiteSpace: 'pre-wrap' }}>{it.text}</div>}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export default ClientDetail
