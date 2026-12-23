import { useState, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import { BookOpen, ChevronDown, ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../App'
import { isAdminUser } from '../lib/admin'
import { visibleTabs, sopTab, SOP_EDITOR_LABEL } from '../lib/sops'
import { getHiddenHelpCategories } from '../lib/api/sopAccess'
import SopAccessPanel from '../components/SopAccessPanel'

/**
 * SOPs (Dev, 2026-12-10): "add SOP docs into the sales CRM ... for the
 * meetings themselves and how to handle leads, how to take leads forward ...
 * let's build it first and then obviously we'll add."
 *
 * Stored as crm_help_articles with category 'sops', so admins write and edit
 * them in the existing Help editor (/help/admin) and nothing new has to be
 * kept in sync. Everyone can read them here, except a tab an admin has
 * limited (Dev, 2026-12-24): the database hides it (migration 077) and the
 * tab only appears once crm_hidden_help_categories() says it may.
 */
function Sops() {
  const { currentPerson } = useApp()
  const isAdmin = isAdminUser(currentPerson)
  // What was last loaded, and for which tab, so switching tabs shows Loading… without a reset in the effect.
  const [loaded, setLoaded] = useState({ category: null, articles: null, error: null })
  const [open, setOpen] = useState({})
  // Sales | Analysts (Dev, 2026-12-24; was Buyers | Sellers from 2026-12-12). The tab is in the URL so /sops?tab=analysts can be shared.
  const [params, setParams] = useSearchParams()
  const [hidden, setHidden] = useState(null)
  useEffect(() => {
    getHiddenHelpCategories().then(setHidden).catch(() => setHidden(null))
  }, [])
  const tabs = visibleTabs(hidden)
  const tab = sopTab(params.get('tab'), tabs)

  const current = loaded.category === tab.category
  const articles = current ? loaded.articles : null
  const error = current ? loaded.error : null

  useEffect(() => {
    supabase
      .from('crm_help_articles')
      .select('*')
      .eq('category', tab.category)
      .eq('is_published', true)
      .order('order_index')
      .then(({ data, error: err }) => {
        setLoaded({ category: tab.category, articles: err ? null : (data || []), error: err || null })
      })
  }, [tab.category])

  return (
    <div className="page-container">
      <div className="page-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}><BookOpen size={24} /> SOPs</h1>
        {isAdmin && <Link to="/help/admin" className="btn btn-secondary">Write or edit SOPs</Link>}
      </div>
      <div className="filter-chips" style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
        {tabs.map(t => (
          <button
            key={t.key}
            className={`filter-chip ${t.key === tab.key ? 'active' : ''}`}
            onClick={() => setParams(t.key === tabs[0].key ? {} : { tab: t.key })}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p style={{ color: 'var(--text-muted)', marginTop: '8px' }}>
        {tab.blurb}
        {isAdmin && ` To add one: Write or edit SOPs → New article → category "${SOP_EDITOR_LABEL[tab.category] || tab.label}".`}
      </p>
      {isAdmin && <SopAccessPanel category={tab.category} label={tab.label} currentPersonId={currentPerson?.id} />}

      <div className="card">
        {error && <div style={{ color: 'var(--danger-text)' }}>Could not load the SOPs: {error.message}</div>}
        {!error && !articles && <div>Loading…</div>}
        {!error && articles && articles.length === 0 && (
          <div style={{ color: 'var(--text-muted)' }}>No {tab.label.toLowerCase()} SOPs written yet.</div>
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
