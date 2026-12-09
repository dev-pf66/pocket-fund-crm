import { useEffect, useState, useCallback } from 'react'
import { getProfile, getProfiles, saveProfile } from '../lib/crm-api'
import { TEAM_OPTIONS, GOAL_METRICS } from '../lib/salesFunnel'
import { updatedAgo } from '../lib/salesPeriods'
import { useApp } from '../App'
import { useToast } from '../components/Toast'
import { isAdminUser } from '../lib/admin'

const OTHER = '__other__'
const emptyGoal = () => ({ goal: '', target: '', metric: '', due: '' })

function Profile() {
  const { currentPerson, people } = useApp()
  const { toast } = useToast()
  const isAdmin = isAdminUser(currentPerson)
  const [subjectId, setSubjectId] = useState(currentPerson?.id)
  const [profile, setProfile] = useState(null)
  const [all, setAll] = useState([])
  const [teamSel, setTeamSel] = useState('')
  const [teamOther, setTeamOther] = useState('')
  const [workingOn, setWorkingOn] = useState('')
  const [goals, setGoals] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!subjectId) return
    setLoading(true)
    try {
      const [p, list] = await Promise.all([getProfile(subjectId), getProfiles()])
      setProfile(p)
      setAll(list)
      const team = p?.team || ''
      if (!team) { setTeamSel(''); setTeamOther('') }
      else if (TEAM_OPTIONS.includes(team)) { setTeamSel(team); setTeamOther('') }
      else { setTeamSel(OTHER); setTeamOther(team) }
      setWorkingOn(p?.working_on || '')
      setGoals((p?.goals || []).map(g => ({ goal: g.goal || '', target: g.target ?? '', metric: g.metric || '', due: g.due || '' })))
    } catch (e) {
      toast.error(`Could not load profile: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }, [subjectId, toast])

  useEffect(() => { load() }, [load])

  const subject = (people || []).find(p => p.id === subjectId)
  const editingOther = subjectId !== currentPerson?.id
  const team = teamSel === OTHER ? teamOther.trim() : teamSel

  async function save(confirmOnly = false) {
    setSaving(true)
    try {
      const fields = confirmOnly
        ? { team: profile?.team, working_on: profile?.working_on, goals: profile?.goals || [] }
        : { team, working_on: workingOn, goals }
      await saveProfile(subjectId, fields, currentPerson.id)
      toast.success(confirmOnly ? 'Confirmed' : 'Profile saved')
      await load()
    } catch (e) {
      toast.error(`Could not save: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }

  const setGoal = (i, k, v) => setGoals(gs => gs.map((g, j) => (j === i ? { ...g, [k]: v } : g)))
  const ago = updatedAgo(profile?.updated_at)
  const needsConfirm = profile?.source === 'suggested' && !profile?.confirmed_at && !editingOther
  const roster = (people || []).filter(p => !p.is_archived && !/\+localtest/.test(p.email || ''))

  return (
    <div>
      <div className="page-header"><h1>{editingOther ? `${subject?.name || 'Profile'} (editing as admin)` : 'My profile'}</h1></div>

      {isAdmin && (
        <div className="form-group" style={{ maxWidth: 320 }}>
          <label>Whose profile</label>
          <select value={subjectId || ''} onChange={e => setSubjectId(Number(e.target.value))}>
            {roster.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === currentPerson?.id ? ' (me)' : ''}</option>)}
          </select>
        </div>
      )}

      {needsConfirm && (
        <div className="card" style={{ background: 'var(--surface-subtle)', display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>This was pre-filled for you — confirm or edit it.</span>
          <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => save(true)}>Confirm</button>
        </div>
      )}

      <div className="card">
        {loading ? 'Loading…' : (
          <form onSubmit={(e) => { e.preventDefault(); save(false) }}>
            <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
              {ago ? `Last updated ${ago}` : 'Not filled in yet'}
              {profile?.source === 'suggested' && !profile?.confirmed_at ? ' (pre-filled, not confirmed)' : ''}
            </p>
            <div className="form-row">
              <div className="form-group">
                <label>Team</label>
                <select value={teamSel} onChange={e => setTeamSel(e.target.value)}>
                  <option value="">Pick a team…</option>
                  {TEAM_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
                  <option value={OTHER}>Other…</option>
                </select>
              </div>
              {teamSel === OTHER && (
                <div className="form-group">
                  <label>Team name</label>
                  <input value={teamOther} onChange={e => setTeamOther(e.target.value)} />
                </div>
              )}
            </div>
            <div className="form-group">
              <label>What I'm working on</label>
              <textarea rows={4} value={workingOn} onChange={e => setWorkingOn(e.target.value)} />
            </div>

            <h3 style={{ margin: '1rem 0 0.5rem' }}>Goals</h3>
            {goals.map((g, i) => (
              <div key={i} className="form-row" style={{ alignItems: 'flex-end' }}>
                <div className="form-group" style={{ flex: 3 }}><label>Goal</label>
                  <input value={g.goal} onChange={e => setGoal(i, 'goal', e.target.value)} /></div>
                <div className="form-group"><label>Target</label>
                  <input type="number" value={g.target} onChange={e => setGoal(i, 'target', e.target.value)} /></div>
                <div className="form-group"><label>Metric</label>
                  <select value={g.metric} onChange={e => setGoal(i, 'metric', e.target.value)}>
                    <option value="">None</option>
                    {Object.entries(GOAL_METRICS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select></div>
                <div className="form-group"><label>Due</label>
                  <input type="date" value={g.due} onChange={e => setGoal(i, 'due', e.target.value)} /></div>
                <button type="button" className="btn btn-secondary btn-sm" style={{ marginBottom: '1rem' }}
                  onClick={() => setGoals(gs => gs.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setGoals(gs => [...gs, emptyGoal()])}>Add goal</button>

            <div style={{ marginTop: '1rem' }}>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        )}
      </div>

      <div className="card">
        <h2>Team</h2>
        {all.length === 0 && <p>No profiles yet.</p>}
        {all.filter(p => !p.person?.is_archived).sort((a, b) => (a.person?.name || '').localeCompare(b.person?.name || '')).map(p => (
          <div key={p.person_id} style={{ padding: '0.75rem 0', borderTop: '1px solid var(--gray-100)' }}>
            <strong>{p.person?.name || `Person ${p.person_id}`}</strong>
            {p.team && <span style={{ color: 'var(--text-muted)' }}> · {p.team}</span>}
            {p.working_on && <div style={{ whiteSpace: 'pre-wrap' }}>{p.working_on}</div>}
            {(p.goals || []).length > 0 && (
              <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.25rem' }}>
                {p.goals.map((g, i) => (
                  <li key={i}>{g.goal}{g.target != null ? ` — target ${g.target}` : ''}{g.metric ? ` (${GOAL_METRICS[g.metric] || g.metric})` : ''}{g.due ? `, due ${g.due}` : ''}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export default Profile
