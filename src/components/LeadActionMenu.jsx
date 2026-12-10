import { useState, useEffect, useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { leadActionOptions } from '../lib/leadActions'

/**
 * "Action ▾" on a Follow-ups row — the same shape as SnoozeMenu (Dev,
 * 2026-12-10). The list lives in src/lib/leadActions.js. `onPick` receives
 * the option: `{ key, label, kind: 'contact' | 'sales', note? }`.
 */
function LeadActionMenu({ onPick, disabled, label = 'Action', title = 'Log what you did with this lead' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  // Close on a click anywhere else, so two open menus can't stack up.
  useEffect(() => {
    if (!open) return
    const onDown = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const itemStyle = {
    display: 'block', width: '100%', padding: '7px 12px', border: 'none',
    background: 'none', textAlign: 'left', cursor: 'pointer', fontSize: 'var(--fs-base)',
    color: 'var(--text-2)'
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="btn btn-sm btn-primary" onClick={() => setOpen(v => !v)} disabled={disabled} title={title}>
        {label} <ChevronDown size={12} />
      </button>
      {open && (
        <div
          role="menu"
          style={{
            position: 'absolute', right: 0, top: '100%', marginTop: '4px', zIndex: 20,
            background: 'white', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.08)', minWidth: '220px', overflow: 'hidden'
          }}
        >
          {leadActionOptions().map(o => (
            <button
              key={o.key}
              role="menuitem"
              onClick={() => { setOpen(false); onPick(o) }}
              style={{ ...itemStyle, borderTop: o.divider ? '1px solid var(--gray-100)' : 'none' }}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default LeadActionMenu
