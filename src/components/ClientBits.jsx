// Small pieces shared by the Clients list and a client's page.

const STATUS_STYLE = {
  green: { color: 'var(--success-text)', background: 'var(--success-bg)', label: 'On track' },
  amber: { color: 'var(--warning-text)', background: 'var(--warning-bg)', label: 'Watch' },
  red: { color: 'var(--danger-text)', background: 'var(--danger-bg)', label: 'Needs work' },
}

export function StatusPill({ status }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.amber
  return (
    <span style={{ color: s.color, background: s.background, borderRadius: 999, padding: '2px 10px', fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
      {s.label}
    </span>
  )
}

export function Meter({ label, value, target, range }) {
  return (
    <div style={{ flex: '1 1 110px' }}>
      <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>{label}</div>
      <div style={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
        {value}
        {(target != null || range) && (
          <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 500, color: 'var(--text-muted)' }}> of {range || target}</span>
        )}
      </div>
    </div>
  )
}
