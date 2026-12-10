import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import { BookOpen, ChevronDown, ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../App'
import { isAdminUser } from '../lib/admin'
import { SOP_CATEGORY } from '../lib/sops'

/**
 * SOPs (Dev, 2026-12-10): "add SOP docs into the sales CRM ... for the
 * meetings themselves and how to handle leads, how to take leads forward ...
 * let's build it first and then obviously we'll add."
 *
 * Stored as crm_help_articles with category 'sops', so admins write and edit
 * them in the existing Help editor (/help/admin) and nothing new has to be
 * kept in sync. Everyone can read them here.
 */
function Sops() {
  const { currentPerson } = useApp()
  const isAdmin = isAdminUser(currentPerson)
  const [articles, setArticles] = useState(null)
  const [error, setError] = useState(null)
  const [open, setOpen] = useState({})

  useEffect(() => {
    supabase
      .from('crm_help_articles')
      .select('*')
      .eq('category', SOP_CATEGORY)
      .eq('is_published', true)
      .order('order_index')
      .then(({ data, error: err }) => {
        if (err) setError(err)
        else setArticles(data || [])
      })
  }, [])

  return (
    <div className="page-container">
      <div className="page-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}><BookOpen size={24} /> SOPs</h1>
        {isAdmin && <Link to="/help/admin" className="btn btn-secondary">Write or edit SOPs</Link>}
      </div>
      <p style={{ color: 'var(--text-muted)', marginTop: '4px' }}>
        How we run meetings, handle leads and take them forward.
        {isAdmin && ' To add one: Write or edit SOPs → New article → category "Sales SOPs".'}
      </p>

      <div className="card">
        {error && <div style={{ color: 'var(--danger-text)' }}>Could not load the SOPs: {error.message}</div>}
        {!error && !articles && <div>Loading…</div>}
        {!error && articles && articles.length === 0 && (
          <div style={{ color: 'var(--text-muted)' }}>No SOPs written yet.</div>
        )}
        {!error && articles && articles.map(a => (
          <div key={a.id} style={{ borderBottom: '1px solid var(--gray-100)', padding: '12px 4px' }}>
            <button
              onClick={() => setOpen(o => ({ ...o, [a.id]: !o[a.id] }))}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text)', textAlign: 'left' }}
            >
              {open[a.id] ? <ChevronDown size={16} /> : <ChevronRight size={16} />} {a.title}
            </button>
            {open[a.id] && (
              <div className="help-content" style={{ lineHeight: '1.8', color: 'var(--gray-700)', marginTop: '8px', paddingLeft: '24px' }}>
                <ReactMarkdown rehypePlugins={[rehypeSanitize]}>{a.content}</ReactMarkdown>
                {a.updated_at && (
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: '8px' }}>
                    Updated {String(a.updated_at).slice(0, 10)}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export default Sops
