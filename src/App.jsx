import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useState, useEffect, createContext, useContext, lazy, Suspense } from 'react'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { getPeople, supabase } from './lib/supabase'
import Layout from './components/Layout'
import ErrorBoundary from './components/ErrorBoundary'
import { ToastProvider } from './components/Toast'
import Login from './pages/Login'
import Signup from './pages/Signup'
import ResetPassword from './pages/ResetPassword'
import OAuthConsent from './pages/OAuthConsent'

// Eagerly loaded — these are the main pages users navigate between
import TodayWorkspace from './pages/TodayWorkspace'
import Dashboard from './pages/Dashboard'
import LeadsBoard from './pages/LeadsBoard'
import LeadDetail from './pages/LeadDetail'
import Investors from './pages/Investors'
import InvestorDetail from './pages/InvestorDetail'
import { isAdminUser } from './lib/admin'
import { normaliseEmail, findPersonByEmail } from './lib/identity'

// After a deploy, users with a cached index.html reference chunk filenames
// that no longer exist on the CDN. Detect that failure mode and reload once
// to pick up the fresh index.html + chunk hashes. The sessionStorage flag
// prevents an infinite reload loop if the error is genuinely something else.
function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      const mod = await importer()
      sessionStorage.removeItem('chunk-reload-attempted')
      return mod
    } catch (err) {
      const msg = String(err?.message || err || '')
      const isChunkLoadError = /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(msg)
      if (isChunkLoadError && !sessionStorage.getItem('chunk-reload-attempted')) {
        sessionStorage.setItem('chunk-reload-attempted', '1')
        window.location.reload()
        return { default: () => null }
      }
      throw err
    }
  })
}

// Lazy-loaded — less frequently visited pages
const EmailTemplates = lazyWithRetry(() => import('./pages/EmailTemplates'))
const SampleDeals = lazyWithRetry(() => import('./pages/SampleDeals'))
const OldLeads = lazyWithRetry(() => import('./pages/OldLeads'))
const Sops = lazyWithRetry(() => import('./pages/Sops'))
const PartnerEmails = lazyWithRetry(() => import('./pages/PartnerEmails'))
const ImportLeads = lazyWithRetry(() => import('./pages/ImportLeads'))
const Analytics = lazyWithRetry(() => import('./pages/Analytics'))
const OutreachTracker = lazyWithRetry(() => import('./pages/OutreachTracker'))
const OutreachAdmin = lazyWithRetry(() => import('./pages/OutreachAdmin'))
const OutreachQueue = lazyWithRetry(() => import('./pages/OutreachQueue'))
const ColdCalls = lazyWithRetry(() => import('./pages/ColdCalls'))
const Admin = lazyWithRetry(() => import('./pages/Admin'))
const Help = lazyWithRetry(() => import('./pages/Help'))
const HelpAdmin = lazyWithRetry(() => import('./pages/HelpAdmin'))
const ChatTerminal = lazyWithRetry(() => import('./components/ChatTerminal'))
const PartnersBoard = lazyWithRetry(() => import('./pages/PartnersBoard'))
const PEOSBoard = lazyWithRetry(() => import('./pages/PEOSBoard'))
const SellersBoard = lazyWithRetry(() => import('./pages/SellersBoard'))
const ItalyBoard = lazyWithRetry(() => import('./pages/ItalyBoard'))
const PodcastBoard = lazyWithRetry(() => import('./pages/PodcastBoard'))
const Notifications = lazyWithRetry(() => import('./pages/Notifications'))
const Sales = lazyWithRetry(() => import('./pages/Sales'))
const Clients = lazyWithRetry(() => import('./pages/Clients'))
const ClientDetail = lazyWithRetry(() => import('./pages/ClientDetail'))
const Profile = lazyWithRetry(() => import('./pages/Profile'))

// Signed out on the OAuth consent URL: sign in right here, then land back on
// the same URL (authorization_id included) instead of the dashboard.
function LoginThenReturn() {
  const location = useLocation()
  return <Login redirectTo={location.pathname + location.search} />
}

export const AppContext = createContext()

export function useApp() {
  return useContext(AppContext)
}

function AppContent() {
  const { user, loading: authLoading, isAuthenticated, signOut } = useAuth()
  const [currentPerson, setCurrentPerson] = useState(null)
  const [people, setPeople] = useState([])
  const [dataLoading, setDataLoading] = useState(false)
  // True when the signed-in account has been archived by an admin — we keep
  // their data but bounce them out of the app.
  const [archivedBlocked, setArchivedBlocked] = useState(false)
  const isAdmin = isAdminUser(currentPerson)

  useEffect(() => {
    if (isAuthenticated && user?.email) {
      loadData(user.email)
    }
  }, [isAuthenticated, user?.email])

  async function loadData(email) {
    setDataLoading(true)
    try {
      const allPeople = await getPeople()

      // Case-insensitive by way of the shared helper — see src/lib/identity.js
      // for why this must match how RLS resolves identity.
      const wanted = normaliseEmail(email)
      let person = findPersonByEmail(allPeople, email)

      if (!person) {
        const { data: newPerson, error } = await supabase
          .from('people')
          .insert([{ name: email.split('@')[0], email: wanted }])
          .select()
          .single()

        if (error) {
          // Don't let this fail silently: with no person row the app has no
          // identity, every per-user query returns nothing, and the screen
          // just looks empty. Surface it instead.
          console.error('Failed to self-heal missing person row:', error)
          throw error
        }
        person = newPerson
        allPeople.push(newPerson)
      }

      // Archived accounts keep their data but can't use the app.
      if (person?.is_archived) {
        setArchivedBlocked(true)
        setCurrentPerson(null)
        setPeople([])
        return
      }

      setArchivedBlocked(false)
      // Archived teammates are hidden everywhere the people list drives a
      // leaderboard / switcher / assignee picker. Admins manage them from
      // the Admin page, which fetches its own unfiltered list.
      setPeople(allPeople.filter(p => !p.is_archived))
      setCurrentPerson(person)
    } catch (err) {
      console.error('Failed to load data:', err)
    } finally {
      setDataLoading(false)
    }
  }

  if (authLoading) {
    return <div className="loading-screen"><div className="loading-spinner"></div><p>Loading...</p></div>
  }

  if (!isAuthenticated) {
    return (
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/oauth/consent" element={<LoginThenReturn />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // Archived account — keep them signed out of the app entirely.
  if (archivedBlocked) {
    return (
      <div className="loading-screen" style={{ flexDirection: 'column', gap: '16px', textAlign: 'center', padding: '24px' }}>
        <h2 style={{ margin: 0 }}>Account archived</h2>
        <p style={{ color: '#6b7280', maxWidth: '420px', margin: 0 }}>
          This account has been archived and can no longer access the CRM.
          Your data is retained. Contact an admin if you think this is a mistake.
        </p>
        <button className="btn btn-primary" onClick={() => signOut()}>Sign out</button>
      </div>
    )
  }

  // Only show the full-screen loader on the very first load (no person yet).
  // Background refreshes after token refresh must not unmount the app.
  if (dataLoading && !currentPerson) {
    return <div className="loading-screen"><div className="loading-spinner"></div><p>Loading...</p></div>
  }

  return (
    <AppContext.Provider value={{ currentPerson, people, setPeople, refreshPeople: () => loadData(user?.email) }}>
      <ToastProvider>
      <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<div className="loading-screen"><div className="loading-spinner"></div><p>Loading...</p></div>}>
          <Routes>
            <Route path="/reset-password" element={<ResetPassword />} />
            {/* MCP connector consent (Supabase OAuth server) — outside Layout. */}
            <Route path="/oauth/consent" element={<OAuthConsent />} />
            <Route path="/" element={<Layout />}>
              <Route index element={<Navigate to="/dashboard" replace />} />
              {/* /today is the merged workspace: Today + Notifications +
                  Numbers as sub-tabs under one menu entry (Sept 2026).
                  /notifications and /dashboard stay routed on purpose — deep
                  links, bookmarks and the command palette keep working, and
                  nothing is deleted. */}
              <Route path="today" element={<TodayWorkspace />} />
              <Route path="notifications" element={<Notifications />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="pipeline" element={<LeadsBoard />} />
              <Route path="leads/:id" element={<LeadDetail />} />
              <Route path="outreach" element={<OutreachTracker />} />
              <Route path="outreach-queue" element={<OutreachQueue />} />
              <Route path="cold-calls" element={<ColdCalls />} />
              <Route path="outreach-admin" element={<OutreachAdmin />} />
              <Route path="pe-os" element={<PEOSBoard />} />
              <Route path="sellers" element={<SellersBoard />} />
              <Route path="italy" element={<ItalyBoard />} />
              <Route path="podcast" element={<PodcastBoard />} />
              <Route path="admin" element={<Admin />} />
              <Route path="import" element={<ImportLeads />} />
              {/* Analytics is open to everyone — non-admins see only
                  their own numbers (auto-scoped by RLS + the page's
                  built-in admin check). The other admin pages stay gated. */}
              <Route path="analytics" element={<Analytics />} />
              <Route path="sales" element={<Sales />} />
              {/* Existing clients (Dev, 2026-12-11). Per-person under RLS like every lead read. */}
              <Route path="clients" element={<Clients />} />
              <Route path="clients/:id" element={<ClientDetail />} />
              <Route path="profile" element={<Profile />} />
              {/* Investors is the shared contact book — whole team can see it. */}
              <Route path="investors" element={<Investors />} />
              <Route path="investors/:id" element={<InvestorDetail />} />
              {isAdmin && <>
                <Route path="templates" element={<EmailTemplates />} />
                <Route path="samples" element={<SampleDeals />} />
                <Route path="old-leads" element={<OldLeads />} />
              </>}
              <Route path="help" element={<Help />} />
              <Route path="sops" element={<Sops />} />
              <Route path="help/admin" element={<HelpAdmin />} />
              {/* Partners is a shared team pipeline (like Investors) — open to
                  everyone, not just the original owner. */}
              <Route path="partners" element={<PartnersBoard />} />
              <Route path="partners/emails" element={<PartnerEmails />} />
              <Route path="partners/emails/:id" element={<PartnerEmails />} />
            </Route>
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
          <ChatTerminal />
        </Suspense>
      </BrowserRouter>
      </ErrorBoundary>
      </ToastProvider>
    </AppContext.Provider>
  )
}

function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  )
}

export default App
