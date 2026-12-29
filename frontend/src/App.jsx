import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router'
import { AuthProvider, useAuth } from './context/AuthContext.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'
import { ZoomProvider } from './context/ZoomContext.jsx'
import { ModalGateProvider, useModalGate } from './context/ModalGateContext.jsx'
import { DialogProvider } from './context/DialogContext.jsx'
import { NoticeProvider } from './context/NoticeContext.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import ReleaseNotesModal from './components/ReleaseNotesModal.jsx'
import BottomNav from './components/BottomNav.jsx'
import UpdatePrompt from './components/UpdatePrompt.jsx'
import NoticeBar from './components/ui/NoticeBar.jsx'
import Login from './pages/Login.jsx'
import PageCarousel from './components/PageCarousel.jsx'
import SessionPaused from './components/SessionPaused.jsx'
import { usePageTitle } from './hooks/usePageTitle.js'

const Register = lazy(() => import('./pages/Register.jsx'))
const ForgotPassword = lazy(() => import('./pages/ForgotPassword.jsx'))
const ResetPassword = lazy(() => import('./pages/ResetPassword.jsx'))
const Admin = lazy(() => import('./pages/Admin.jsx'))
const Storage = lazy(() => import('./pages/Storage.jsx'))
const Settings = lazy(() => import('./pages/Settings.jsx'))
const ChangePassword = lazy(() => import('./pages/ChangePassword.jsx'))

function PageFallback() {
  return (
    <div className="flex items-center justify-center h-screen">
      <div className="w-6 h-6 border-2 border-orange-400 border-t-transparent rounded-full animate-spin" />
    </div>
  )
}

function ProtectedRoute({ children, adminOnly = false }) {
  const { user, loading, pausedUntil, pauseReason, pauseChecking, retrySession } = useAuth()
  if (loading) return <div className="flex items-center justify-center h-screen text-gray-400">Laden…</div>
  // Vor der Weiterleitung zur Anmeldung: Hängt die Sitzungserneuerung an der
  // Anfragegrenze oder ist der Server nicht zu erreichen, ist offen, ob jemand
  // angemeldet ist. Dann wartet die App mit einem Hinweis, statt eine
  // Anmeldung zu verlangen, die meist gar nicht nötig ist. Geschützte Inhalte
  // zeigt sie in dieser Zeit nicht. `user` ist nur gesetzt, wenn die Pause
  // mitten in der Nutzung eintrat.
  if (pausedUntil !== null) {
    return <SessionPaused until={pausedUntil} reason={pauseReason} midSession={user !== null} checking={pauseChecking} onRetry={retrySession} />
  }
  if (!user) return <Navigate to="/login" replace />
  if (user.mustChangePassword && window.location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />
  }
  if (adminOnly && user.role !== 'admin') return <Navigate to="/" replace />
  return children
}

function ReleaseNotesGate() {
  const { user } = useAuth()
  if (!user || user.mustChangePassword) return null
  return <ReleaseNotesModal />
}

// Was über der Navigation schwebt, steht untereinander statt übereinander.
// Der Rahmen selbst fängt keine Tipps ab, nur sein Inhalt.
function BottomStack() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 px-4">
      <NoticeBar />
      <UpdatePrompt />
    </div>
  )
}

function AppRoutes() {
  const { releaseNotesOpen } = useModalGate()
  usePageTitle()
  return (
    <Suspense fallback={<PageFallback />}>
      {/* inert while the release notes modal is up (see ReleaseNotesGate
          below) - traps focus/pointer interaction inside the modal instead
          of letting Tab or a stray tap reach the page underneath. */}
      <div inert={releaseNotesOpen}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/change-password" element={<ProtectedRoute><ChangePassword /></ProtectedRoute>} />
          {/* Home and Hall of Fame are swipeable slides of the same carousel -
              both routes render it so direct navigation/bookmarks to either
              URL still work, PageCarousel itself decides which slide is active. */}
          <Route path="/" element={<ProtectedRoute><PageCarousel /></ProtectedRoute>} />
          <Route path="/hall-of-fame" element={<ProtectedRoute><PageCarousel /></ProtectedRoute>} />
          <Route path="/admin" element={<ProtectedRoute adminOnly><Admin /></ProtectedRoute>} />
          <Route path="/storage" element={<ProtectedRoute><Storage /></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <BottomNav />
      </div>
      <ReleaseNotesGate />
      <BottomStack />
    </Suspense>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ZoomProvider>
          <AuthProvider>
            <ModalGateProvider>
              <NoticeProvider>
                <DialogProvider>
                  <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                    <AppRoutes />
                  </BrowserRouter>
                </DialogProvider>
              </NoticeProvider>
            </ModalGateProvider>
          </AuthProvider>
        </ZoomProvider>
      </ThemeProvider>
    </ErrorBoundary>
  )
}
