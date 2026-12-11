import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getSalesDashboard } from '../lib/crm-api'
import { useApp } from '../App'
import { isAdminUser } from '../lib/admin'
import { istToday } from '../lib/dateUtils'
import { PERIODS, periodBounds, targetsFor, touchLabel } from '../lib/salesPeriods'
import { termsText } from '../components/QuickLogBar'

const th = (right) => ({ textAlign: right ? 'right' : 'left', padding: '8px' })
const td = (right, extra = {}) => ({ padding: '8px', textAlign: right ? 'right' : 'left', fontVariantNumeric: 'tabular-nums', ...extra })
const red = { color: 'var(--danger-text)', fontWeight: 700 }

function Stat({ title, value, target }) {
  return (
    <div style={{ flex: '1 1 140px' }}>
      <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>{title}</div>
      <div style={{ fontSize: '1.75rem', fontWeight: 700 }}>
        {value}{target != null && <span style={{ fontSize: 'var(--fs-base)', fontWeight: 500, color: 'var(--text-muted)' }}> of {target}</span>}
      </div>
    </div>
  )
}

const pct = (v) => (v == null ? '—' : `${v}%`)

function Sales() {
  const { people, currentPerson } = useApp()
  const isAdmin = isAdminUser(currentPerson)
  const [period, setPeriod] = useState('this_month')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const bounds = useMemo(() => periodBounds(period, istToday()), [period])
  const targets = targetsFor(bounds)

  useEffect(() => {
    if (!people?.length) return
    let cancelled = false
    getSalesDashboard({ ...bounds, people })
      .then(d => { if (!cancelled) { setData(d); setError(null) } })
      .catch(e => { if (!cancelled) { console.error('Sales failed:', e); setError(e) } })
    return () => { cancelled = true }
  }, [bounds, people])

  const body = () => {
    if (error) return <div className="card" style={{ color: 'var(--danger-text)' }}>Could not load Sales: {error.message}</div>
    if (!data) return <div className="card">Loading…</div>
    const { team, rows, proposals, meetingSources, partners } = data
    const sources = Object.entries(meetingSources).sort((a, b) => b[1] - a[1])
    return (
      <>
        <div className="card">
          <h2>Team funnel</h2>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <Stat title="Meetings held (new people)" value={team.meetingsHeld} target={targets?.meetings} />
            <Stat title="Follow-up meetings" value={team.followUpMeetings} />
            <Stat title="Proposals sent" value={team.proposalsSent} target={targets?.proposals} />
            <Stat title="Clients signed" value={team.clientsSigned} target={targets?.clients} />
            <Stat title="Meeting → proposal" value={pct(team.meetingToProposalPct)} />
            <Stat title="Proposal → client" value={pct(team.proposalToClientPct)} />
          </div>
        </div>

        <div className="card">
          <h2>By person</h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-base)' }}>
              <thead><tr style={{ background: 'var(--surface-subtle)' }}>
                <th style={th()}>Person</th>
                <th style={th(true)} title="First meeting or call with a new person: buyer, seller or partner">New meetings</th>
                <th style={th(true)} title="Every later meeting or call with someone already met">Follow-ups</th>
                <th style={th(true)}>Proposals</th>
                <th style={th(true)}>Signed</th>
                <th style={th(true)}>Open proposals</th>
                <th style={th(true)}>Overdue</th>
                <th style={th(true)} title="Replied, no next step for 2+ days">Replies waiting</th>
                <th style={th(true)} title="Meeting booked a week ago or more, no outcome logged">Booked, no outcome</th>
                <th style={th(true)}>Partners added</th>
              </tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td style={td()} colSpan={10}>Nothing logged in this period.</td></tr>}
                {rows.map(r => (
                  <tr key={r.person.id} style={{ borderTop: '1px solid var(--gray-100)' }}>
                    <td style={td(false, { fontWeight: 500 })}>{r.person.name}</td>
                    <td style={td(true)}>{r.meetingsHeld}</td>
                    <td style={td(true)}>{r.followUpMeetings}</td>
                    <td style={td(true)}>{r.proposalsSent}</td>
                    <td style={td(true)}>{r.clientsSigned}</td>
                    <td style={td(true)}>{r.openProposals}</td>
                    <td style={td(true, r.proposalsOverdue > 0 ? red : {})}>{r.proposalsOverdue}</td>
                    <td style={td(true)}>{r.repliesWaiting}</td>
                    <td style={td(true)}>{r.bookedNoOutcome}</td>
                    <td style={td(true)}>{r.partnersAdded}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h2>Proposals</h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-base)' }}>
              <thead><tr style={{ background: 'var(--surface-subtle)' }}>
                <th style={th()}>Lead</th><th style={th()}>Owner</th><th style={th()}>Terms</th>
                <th style={th()}>Sent</th><th style={th(true)}>Since touch</th><th style={th()}>Status</th>
              </tr></thead>
              <tbody>
                {proposals.length === 0 && <tr><td style={td()} colSpan={6}>No proposals.</td></tr>}
                {proposals.map(p => (
                  <tr key={p.id} style={{ borderTop: '1px solid var(--gray-100)', ...(p.overdue ? red : {}) }}>
                    <td style={td()}><Link to={`/leads/${p.lead_id}`}>{p.lead?.name || `Lead ${p.lead_id}`}</Link></td>
                    <td style={td()}>{p.owner?.name || '—'}</td>
                    <td style={td()}>{termsText(p)}</td>
                    <td style={td()}>{p.sent_at}</td>
                    <td style={td(true)}>{p.status === 'open' ? touchLabel(p.days_since_touch) : '—'}</td>
                    <td style={td()}>{p.status}{p.overdue ? ' — overdue' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h2>Where meetings came from</h2>
          {sources.length === 0 ? <p>No meetings in this period.</p> : (
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {sources.map(([k, n]) => <li key={k}>{k.replace(/_/g, ' ')}: <strong>{n}</strong></li>)}
            </ul>
          )}
        </div>

        <div className="card">
          <h2>Partners</h2>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <Stat title="Added" value={partners.addedThisPeriod} />
            <Stat title="Active" value={partners.active} />
            <Stat title="Touched in last 14 days" value={partners.touchedLast14} />
            <Stat title="New, in conversation" value={partners.newInConversation} />
            <Stat title="Referred leads" value={partners.referredLeads} />
          </div>
        </div>
      </>
    )
  }

  return (
    <div>
      <div className="page-header"><h1>Sales</h1></div>
      {/* Leads, activities and stage moves are per-person under RLS (migration
          018), so an analyst's browser can only count their own book. Say so
          rather than show a "team" number that is really one person's. */}
      {!isAdmin && (
        <p className="text-muted" style={{ margin: '0 0 12px' }}>
          You see the numbers for your own leads. The whole-team view is for admins.
        </p>
      )}
      <div className="tabs">
        {PERIODS.map(p => (
          <button key={p.key} className={`tab ${period === p.key ? 'active' : ''}`} onClick={() => { setData(null); setPeriod(p.key) }}>{p.label}</button>
        ))}
      </div>
      {body()}
    </div>
  )
}

export default Sales
