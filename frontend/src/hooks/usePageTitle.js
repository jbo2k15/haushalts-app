import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { useAuth } from '../context/AuthContext.jsx'

const APP_NAME = 'Haushalt'
const TITLES = {
  '/': 'Aufgaben',
  '/hall-of-fame': 'Ruhmeshalle',
  '/storage': 'Vorrat',
  '/admin': 'Verwaltung',
  '/settings': 'Einstellungen',
  '/login': 'Anmelden',
  '/register': 'Registrieren',
  '/forgot-password': 'Passwort vergessen',
  '/reset-password': 'Neues Passwort',
  '/change-password': 'Passwort ändern',
}

// Ansichten ohne Anmeldung. Nur dort steht nie der Hinweis zur pausierten
// Sitzung (components/SessionPaused.jsx); alle anderen Routen in App.jsx
// laufen über ProtectedRoute.
const PUBLIC = ['/login', '/register', '/forgot-password', '/reset-password']
const PAUSED_TITLE = 'Einen Moment bitte'

// Eigener Seitentitel je Ansicht (WCAG 2.4.2): Screenreader sagen ihn beim
// Wechsel an, und in der Liste offener Fenster ist zu erkennen, wo man ist.
// Der Hinweis zur pausierten Sitzung steht an der Stelle einer Ansicht, ohne
// dass sich die Adresse ändert. Sein Titel wird deshalb hier gesetzt und nicht
// im Hinweis selbst: Sonst überschriebe ihn der nächste Wechsel der Adresse.
export function usePageTitle() {
  const { pathname } = useLocation()
  const { loading, pausedUntil } = useAuth()
  const paused = !loading && pausedUntil !== null && !PUBLIC.includes(pathname)
  useEffect(() => {
    const page = paused ? PAUSED_TITLE : TITLES[pathname]
    document.title = page ? `${page} – ${APP_NAME}` : APP_NAME
  }, [pathname, paused])
}
