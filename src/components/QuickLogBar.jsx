import { useState, useEffect, useCallback } from 'react'
import { getProposals, getPartners, logMeeting, createProposal, touchProposal, closeProposal } from '../lib/crm-api'
import { DEFAULT_PROPOSAL_TERMS, PROPOSAL_REASONS, MEETING_OUTCOMES, LEAD_SOURCES, isProposalOverdue, daysSince } from '../lib/salesFunnel'
import { touchLabel } from '../lib/salesPeriods'
import { useApp } from '../App'
import { useToast } from './Toast'
import { istToday } from '../lib/dateUtils'
import { SALES_ACTIONS as ACTIONS } from '../lib/leadActions'

const label = (s) => String(s).replace(/_/g, ' ')
const money = (n) => `$${Number(n).toLocaleString('en-US')}`

export function termsText(p) {
  const parts = []
  if (Number(p.retainer_usd) > 0) parts.push(`${money(p.retainer_usd)}/mo`)
  if (p.min_months) parts.push(`${p.min_months} mo`)
  if (p.success_fee_pct != null) parts.push(`${p.success_fee_pct}% fee`)
  return parts.join(' · ') || 'no terms'
}


/**
 * One-click sales logging on the lead page. With `action` set it renders just
 * that one form, inline, with no card or proposal list: the Follow-ups row's
 * Action menu uses it that way (Dev, 2026-12-10), and `onClose` ends it. Each button opens one short inline
 * form; every save goes through src/lib/api/sales.js (the same functions the
 * MCP tools use), then onSaved() reloads the lead page.
 */
export default function QuickLogBar({ leadId, onSaved, action = null, onClose }) {
  const inline = action != null
  const { currentPerson } = useApp()
  const { toast } = useToast()
  const [open, setOpen] = useState(action)
  const [proposals, setProposals] = useState([])
  const [partners, setPartners] = useState([])
  const [saving, setSaving] = useState(false)
  const [reminder, setReminder] = useState(false)

  const loadProposals = useCallback(async () => {
    try { setProposals(await getProposals({ leadId })) } catch (e) { console.error('Proposals failed:', e) }
  }, [leadId])

  useEffect(() => { loadProposals() }, [loadProposals])
  useEffect(() => {
    getPartners().then(setPartners).catch(() => setPartners([]))
  }, [])

  const openProposals = proposals.filter(p => p.status === 'open')

  async function run(fn, message) {
    setSaving(true)
    try {
      await fn()
      toast.success(message)
      if (!inline) setOpen(null)
      await loadProposals()
      await onSaved?.()
      if (inline) onClose?.()
      return true
    } catch (e) {
      toast.error(`Could not save: ${e.message}`)
      return false
    } finally {
      setSaving(false)
    }
  }

  const pid = currentPerson?.id
  const close = () => (inline ? onClose?.() : setOpen(null))

  return (
    <div className={inline ? undefined : 'card'} style={inline ? undefined : { marginBottom: '1rem' }}>
      {!inline && <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ marginRight: '0.5rem' }}>Quick log</strong>
        {ACTIONS.map(a => (
          <button key={a.key} className={`btn btn-sm ${open === a.key ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setReminder(false); setOpen(open === a.key ? null : a.key) }}>
            {a.text}
          </button>
        ))}
      </div>}

      {reminder && (
        <p style={{ margin: '0.75rem 0 0', color: 'var(--text-muted)' }}>
          Tag it Mandate: Buy-side or Sell-side and set the fee type.
        </p>
      )}

      {open === 'meeting' && (
        <MeetingForm partners={partners} saving={saving} onCancel={close}
          onSave={(f) => run(() => logMeeting(leadId, f, pid), 'Meeting logged')} />
      )}
      {open === 'proposal' && (
        <ProposalForm saving={saving} onCancel={close}
          onSave={(f) => run(() => createProposal({ ...f, lead_id: leadId }, pid), 'Proposal logged')} />
      )}
      {open === 'followup' && (
        openProposals.length === 0
          ? <NoProposal onLog={() => setOpen('proposal')} />
          : <FollowUpForm proposals={openProposals} saving={saving} onCancel={close}
              onSave={(id, f) => run(() => touchProposal(id, f, pid), 'Follow-up logged')} />
      )}
      {open === 'signed' && (
        openProposals.length === 0
          ? <NoProposal signing onLog={() => setOpen('proposal')} />
          : <CloseForm mode="won" proposals={openProposals} saving={saving} onCancel={close}
              onSave={async (id, f) => { if (await run(() => closeProposal(id, { status: 'won', note: f.note || null }, pid), 'Signed — lead moved to client')) setReminder(true) }} />
      )}
      {open === 'lost' && (
        openProposals.length === 0
          ? <NoProposal onLog={() => setOpen('proposal')} />
          : <CloseForm mode="lost" proposals={openProposals} saving={saving} onCancel={close}
              onSave={(id, f) => run(() => closeProposal(id, { status: 'lost', reason: f.reason, note: f.note || null }, pid), 'Marked lost')} />
      )}

      {!inline && <ProposalList proposals={proposals} />}
    </div>
  )
}

function Row({ children }) {
  return <div className="form-row" style={{ marginTop: '0.75rem' }}>{children}</div>
}

function Actions({ saving, disabled, onCancel, text = 'Save' }) {
  return (
    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
      <button type="submit" className="btn btn-primary btn-sm" disabled={saving || disabled}>{saving ? 'Saving…' : text}</button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
    </div>
  )
}

function NoProposal({ onLog, signing = false }) {
  return (
    <p style={{ marginTop: '0.75rem' }}>
      No open proposal on this lead.{signing && ' Signing must come through a proposal, so log the proposal first.'}{' '}
      <button className="btn btn-secondary btn-sm" onClick={onLog}>Log a proposal instead</button>
    </p>
  )
}

function MeetingForm({ partners, saving, onSave, onCancel }) {
  const [outcome, setOutcome] = useState('held')
  const [source, setSource] = useState('')
  const [partnerId, setPartnerId] = useState('')
  const [notes, setNotes] = useState('')
  const [next, setNext] = useState('')
  const needsPartner = source === 'partner' || source === 'referral'
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({
      outcome, source: source || null, partner_id: needsPartner && partnerId ? Number(partnerId) : null,
      notes, next_follow_up_date: next || null }) }}>
      <Row>
        <div className="form-group"><label>Outcome</label>
          <select value={outcome} onChange={e => setOutcome(e.target.value)}>
            {MEETING_OUTCOMES.map(o => <option key={o} value={o}>{label(o)}</option>)}
          </select></div>
        <div className="form-group"><label>Source</label>
          <select value={source} onChange={e => setSource(e.target.value)}>
            <option value="">Not sure</option>
            {LEAD_SOURCES.map(o => <option key={o} value={o}>{label(o)}</option>)}
          </select></div>
        {needsPartner && (
          <div className="form-group"><label>Partner (optional)</label>
            <select value={partnerId} onChange={e => setPartnerId(e.target.value)}>
              <option value="">None</option>
              {partners.map(p => <option key={p.id} value={p.id}>{p.name}{p.company_name ? ` — ${p.company_name}` : ''}</option>)}
            </select></div>
        )}
      </Row>
      <Row>
        <div className="form-group" style={{ flex: 2 }}><label>Notes</label>
          <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="What happened" /></div>
        <div className="form-group"><label>Next follow-up</label>
          <input type="date" value={next} onChange={e => setNext(e.target.value)} /></div>
      </Row>
      <Actions saving={saving} onCancel={onCancel} text="Log meeting" />
    </form>
  )
}

function ProposalForm({ saving, onSave, onCancel }) {
  const [retainer, setRetainer] = useState(String(DEFAULT_PROPOSAL_TERMS.retainer_usd))
  const [months, setMonths] = useState(String(DEFAULT_PROPOSAL_TERMS.min_months))
  const [fee, setFee] = useState(String(DEFAULT_PROPOSAL_TERMS.success_fee_pct))
  const [feeOnly, setFeeOnly] = useState(false)
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [next, setNext] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({
      retainer_usd: feeOnly ? 0 : Number(retainer) || 0,
      min_months: feeOnly ? null : (months === '' ? null : Number(months)),
      success_fee_pct: fee === '' ? null : Number(fee),
      document_url: url || null, terms_note: note || null,
      sent_at: istToday(), next_follow_up_date: next || null }) }}>
      <Row>
        <div className="form-group"><label>Retainer $/mo</label>
          <input type="number" min="0" value={feeOnly ? 0 : retainer} disabled={feeOnly} onChange={e => setRetainer(e.target.value)} /></div>
        <div className="form-group"><label>Min months</label>
          <input type="number" min="0" value={feeOnly ? '' : months} disabled={feeOnly} onChange={e => setMonths(e.target.value)} /></div>
        <div className="form-group"><label>Success fee %</label>
          <input type="number" min="0" step="0.5" value={fee} onChange={e => setFee(e.target.value)} /></div>
        <div className="form-group"><label>&nbsp;</label>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
            <input type="checkbox" checked={feeOnly} onChange={e => setFeeOnly(e.target.checked)} style={{ width: 'auto' }} /> Success fee only
          </label></div>
      </Row>
      <Row>
        <div className="form-group" style={{ flex: 2 }}><label>Document link</label>
          <input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" /></div>
        <div className="form-group"><label>Next follow-up</label>
          <input type="date" value={next} onChange={e => setNext(e.target.value)} /></div>
      </Row>
      <Row>
        <div className="form-group" style={{ flex: 1 }}><label>Note</label>
          <input value={note} onChange={e => setNote(e.target.value)} /></div>
      </Row>
      <Actions saving={saving} onCancel={onCancel} text="Log proposal" />
    </form>
  )
}

function ProposalPicker({ proposals, value, onChange }) {
  return (
    <div className="form-group"><label>Proposal</label>
      <select value={value} onChange={e => onChange(e.target.value)}>
        {proposals.map(p => <option key={p.id} value={p.id}>{termsText(p)} — sent {p.sent_at}</option>)}
      </select></div>
  )
}

function FollowUpForm({ proposals, saving, onSave, onCancel }) {
  const [id, setId] = useState(String(proposals[0].id)) // list is newest first
  const [note, setNote] = useState('')
  const [next, setNext] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(Number(id), { note, next_follow_up_date: next || null }) }}>
      <Row>
        {proposals.length > 1 && <ProposalPicker proposals={proposals} value={id} onChange={setId} />}
        <div className="form-group" style={{ flex: 2 }}><label>Note</label>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="What you said / heard" /></div>
        <div className="form-group"><label>Next follow-up</label>
          <input type="date" value={next} onChange={e => setNext(e.target.value)} /></div>
      </Row>
      <Actions saving={saving} onCancel={onCancel} text="Log follow-up" />
    </form>
  )
}

function CloseForm({ mode, proposals, saving, onSave, onCancel }) {
  const [id, setId] = useState(String(proposals[0].id))
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const lost = mode === 'lost'
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(Number(id), { reason, note }) }}>
      <Row>
        {proposals.length > 1 && <ProposalPicker proposals={proposals} value={id} onChange={setId} />}
        {lost && (
          <div className="form-group"><label>Reason (required)</label>
            <select value={reason} onChange={e => setReason(e.target.value)} required>
              <option value="">Pick a reason…</option>
              {PROPOSAL_REASONS.map(r => <option key={r} value={r}>{label(r)}</option>)}
            </select></div>
        )}
        <div className="form-group" style={{ flex: 2 }}><label>Note</label>
          <input value={note} onChange={e => setNote(e.target.value)} /></div>
      </Row>
      <Actions saving={saving} disabled={lost && !reason} onCancel={onCancel} text={lost ? 'Mark lost' : 'Mark signed'} />
    </form>
  )
}

function ProposalList({ proposals }) {
  if (proposals.length === 0) return null
  const now = new Date()
  return (
    <div style={{ marginTop: '1rem', overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-base)' }}>
        <thead>
          <tr style={{ background: 'var(--surface-subtle)' }}>
            <th style={{ textAlign: 'left', padding: '6px' }}>Proposals</th>
            <th style={{ textAlign: 'left', padding: '6px' }}>Sent</th>
            <th style={{ textAlign: 'left', padding: '6px' }}>Status</th>
            <th style={{ textAlign: 'right', padding: '6px' }}>Since last touch</th>
          </tr>
        </thead>
        <tbody>
          {proposals.map(p => {
            const overdue = isProposalOverdue(p, now)
            const days = daysSince(p.last_touch_at || p.sent_at, now)
            return (
              <tr key={p.id} style={{ borderTop: '1px solid var(--gray-100)', color: overdue ? 'var(--danger-text)' : undefined, fontWeight: overdue ? 600 : 400 }}>
                <td style={{ padding: '6px' }}>
                  {p.document_url ? <a href={p.document_url} target="_blank" rel="noreferrer">{termsText(p)}</a> : termsText(p)}
                </td>
                <td style={{ padding: '6px' }}>{p.sent_at}</td>
                <td style={{ padding: '6px' }}>{p.status}{p.status === 'open' && overdue ? ' — overdue' : ''}</td>
                <td style={{ padding: '6px', textAlign: 'right' }}>{p.status === 'open' ? touchLabel(days) : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

