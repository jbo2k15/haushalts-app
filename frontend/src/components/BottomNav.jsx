import { useLocation, useNavigate } from 'react-router'
import { ListChecks, Package, Trophy, Wrench, Settings } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'

// Einheitliche Bottom-Navigation (Redesign Phase 3) - ersetzt das frühere
// Header-Menü. Zeigt die aktive Position und ist zugleich Tap-Shortcut zu
// allen Zielen. Aufgaben/Ruhmeshalle sind Carousel-Slides (replace-Navigation,
// konsistent mit dem Wischen), Verwaltung/Einstellungen eigene Routen (push).
const ITEMS = [
  { path: '/', label: 'Aufgaben', testid: 'nav-home', Icon: ListChecks, replace: true },
  { path: '/storage', label: 'Vorrat', testid: 'nav-storage', Icon: Package },
  { path: '/hall-of-fame', label: 'Ruhmeshalle', testid: 'nav-hall-of-fame', Icon: Trophy, replace: true },
  { path: '/admin', label: 'Verwaltung', testid: 'nav-admin', Icon: Wrench, adminOnly: true },
  { path: '/settings', label: 'Einstellungen', testid: 'nav-settings', Icon: Settings },
]

// Login/Registrierung/Passwort-Flows haben keine Bottom-Nav.
const HIDDEN_ON = ['/login', '/register', '/forgot-password', '/reset-password', '/change-password']

export default function BottomNav() {
  const { user, pausedUntil } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  // Während der Pause (SessionPaused) führt keine der Ansichten weiter.
  if (!user || pausedUntil !== null || HIDDEN_ON.includes(location.pathname)) return null

  const items = ITEMS.filter(item => !item.adminOnly || user.role === 'admin')

  return (
    <nav
      aria-label="Hauptnavigation"
      className="fixed bottom-0 inset-x-0 z-30 flex justify-around bg-surface-container border-t border-outline pb-[env(safe-area-inset-bottom)]"
    >
      {items.map(({ path, label, testid, Icon, replace }) => {
        const active = location.pathname === path
        return (
          <button
            key={path}
            type="button"
            data-testid={testid}
            onClick={() => navigate(path, replace ? { replace: true } : undefined)}
            aria-current={active ? 'page' : undefined}
            className={`flex-auto min-w-0 min-h-[3.25rem] flex flex-col items-center justify-center gap-0.5 px-[3px] py-2 text-[length:min(0.75rem,3.4vw)] font-medium transition-colors ${
              active ? 'text-primary' : 'text-ink-faint'
            }`}
          >
            <Icon size={22} strokeWidth={active ? 2.4 : 2} aria-hidden="true" />
            {/* 12 px, mit dem Zoom skalierend, aber höchstens so groß, dass
                alle fünf Wörter nebeneinander passen (3,4 % der Breite; der
                seitliche Abstand ist dafür fest und wächst nicht mit). Das
                Kürzen ist nur das Netz für sehr schmale Fenster. */}
            <span className="max-w-full truncate">{label}</span>
          </button>
        )
      })}
    </nav>
  )
}
