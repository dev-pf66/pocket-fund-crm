import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { invitePerson } from '../lib/supabase'
import { useToast } from './Toast'

const field = { flex: '1 1 180px', padding: '7px 10px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', fontSize: 'var(--fs-md)' }

/**
 * CRM logins are invite-only (migration 080, Dev 2027-01-02). Adding someone
 * here IS the invite: the database refuses a new login for any email that is
 * not already on the team list. No email is sent; the admin shares the link.
 */
export default function InviteTeammate({ onInvited }) {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [invited, setInvited] = useState(null)
  const link = `${window.location.origin}/signup`

  async function handleInvite(e) {
    e.preventDefault()
    setSaving(true)
    try {
      const person = await invitePerson(name, email)
      setInvited(person)
      setName('')
      setEmail('')
      onInvited?.(person)
    } catch (err) {
      console.error('Invite failed:', err)
      toast.error(`Invite failed: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card" style={{ padding: '20px', marginBottom: '24px' }}>
      <h3 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--fs-lg)', fontWeight: '600' }}>
        <UserPlus size={18} /> Invite a teammate
      </h3>
      <p style={{ margin: '0 0 12px', color: 'var(--text-muted)', fontSize: 'var(--fs-base)' }}>
        Only people added here can create a CRM login. Then send them {link} and ask them to use the same email.
      </p>
      <form onSubmit={handleInvite} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', maxWidth: '620px' }}>
        <input aria-label="Name" type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Name" maxLength={80} required style={field} />
        <input aria-label="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" required style={field} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !name.trim() || !email.trim()}>
          {saving ? 'Adding…' : 'Invite'}
        </button>
      </form>
      {invited && (
        <p role="status" style={{ margin: '12px 0 0', fontSize: 'var(--fs-base)' }}>
          {invited.name} can now create a login at {link} with {invited.email}.
        </p>
      )}
    </div>
  )
}
