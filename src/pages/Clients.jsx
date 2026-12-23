import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getClients } from '../lib/crm-api'
import { useApp } from '../App'
import { isAdminUser } from '../lib/admin'
import { istToday } from '../lib/dateUtils'
import { periodBounds } from '../lib/salesPeriods'
import { CLIENT_PROMISE, TOUCH_LIMIT_DAYS, touchStatus, touchText } from '../lib/clientHealth'
import { StatusPill, Meter } from '../components/ClientBits'

// Existing clients (Dev, 2026-12-11): "we can see each client the work thats been happening and
// what are the touch points and what are we doing good or not good". One card per client, worst
// first; the card opens the client's page.

const PERIODS = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
]

function ClientCard({ c, ownerName }) {
  const n = c.numbers
  const p = c.promise
  const ts = touchStatus(n.daysSinceTouch)
  return (
    <Link to={`/clients/${c.lead.id}`} className="card" style={{ display: 'block', color: 'inherit', textDecoration: 'none', marginBottom: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>{c.lead.firm_name || c.lead.name}</h2>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {c.missing.length > 0 && (
            <span className="text-muted" title={c.missing.map(m => m.label).join(', ')} style={{ fontSize: 'var(--fs-sm)' }}>{c.missing.length} to fill</span>
          )}
          <StatusPill status={c.health.status} />
        </span>
      </div>
      <div className="text-muted" style={{ fontSize: 'var(--fs-sm)', margin: '4px 0 10px' }}>
        {[c.lead.firm_name ? c.lead.name : null, ownerName, c.mandate, c.lead.engagement_model,
          c.signed_at ? `signed ${c.signed_at.slice(0, 10)}` : null].filter(Boolean).join(' · ')}
      </div>
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
        <Meter label="Last client touch" value={touchText(n.daysSinceTouch)} />
        {p ? <>
          <Meter label="Outreach" value={n.outreachLogged ? n.outreach : '—'} target={p.outreach} />
          <Meter label="Owner conversations" value={n.conversations} range={`${p.conversationsMin}–${p.conversationsMax}`} />
          <Meter label="Deals sent" value={n.dealsSent} target={p.deals} />
        </> : <Meter label="Targets in flight" value={n.openTargets} />}
      </div>
      {c.health.bad.length > 0 && (
        <ul style={{ margin: '10px 0 0', paddingLeft: '1.1rem', color: ts === 'red' ? 'var(--danger-text)' : 'inherit' }}>
          {c.health.bad.slice(0, 3).map(b => <li key={b}>{b}</li>)}
        </ul>
      )}
    </Link>
  )
}

function Clients() {
  const { people, currentPerson } = useApp()
  const isAdmin = isAdminUser(currentPerson)
  const [period, setPeriod] = useState('this_month')
  const [clients, setClients] = useState(null)
  const [error, setError] = useState(null)
  const bounds = useMemo(() => periodBounds(period, istToday()), [period])
  const nameOf = (id) => people?.find(p => p.id === id)?.name || 'No owner'

  useEffect(() => {
    let cancelled = false
    getClients(bounds)
      .then(d => { if (!cancelled) { setClients(d); setError(null) } })
      .catch(e => { if (!cancelled) { console.error('Clients failed:', e); setError(e) } })
    return () => { cancelled = true }
  }, [bounds])

  const counts = (clients || []).reduce((m, c) => ({ ...m, [c.health.status]: (m[c.health.status] || 0) + 1 }), {})

  return (
    <div>
      <div className="page-header"><h1>Clients</h1></div>
      <p className="text-muted" style={{ margin: '0 0 12px' }}>
        Every signed client, the work for them and how it is going. Buy-side clients are measured against the
        promise: {CLIENT_PROMISE.deals} solid deals a month, from {CLIENT_PROMISE.conversationsMin}–{CLIENT_PROMISE.conversationsMax} owner
        conversations and {CLIENT_PROMISE.outreach}+ outreach. Every client gets a touch every 7 days, {TOUCH_LIMIT_DAYS} at most.
        {!isAdmin && ' You see your own clients; admins see everyone\'s.'}
      </p>
      <div className="tabs">
        {PERIODS.map(p => (
          <button key={p.key} className={`tab ${period === p.key ? 'active' : ''}`} onClick={() => { setClients(null); setPeriod(p.key) }}>{p.label}</button>
        ))}
      </div>
      {error && <div className="card" style={{ color: 'var(--danger-text)' }}>Could not load clients: {error.message}</div>}
      {!error && !clients && <div className="card">Loading…</div>}
      {clients && clients.length === 0 && <div className="card">No clients yet. A lead moved to the Client stage shows up here.</div>}
      {clients && clients.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: 12, margin: '0 0 12px', flexWrap: 'wrap' }}>
            {['red', 'amber', 'green'].map(s => (
              <span key={s}><StatusPill status={s} /> <strong>{counts[s] || 0}</strong></span>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 12 }}>
            {clients.map(c => <ClientCard key={c.lead.id} c={c} ownerName={nameOf(c.lead.assigned_to)} />)}
          </div>
        </>
      )}
    </div>
  )
}

export default Clients
