import { useEffect } from 'react'
import { useLocation } from 'react-router'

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

// Eigener Seitentitel je Ansicht (WCAG 2.4.2): Screenreader sagen ihn beim
// Wechsel an, und in der Liste offener Fenster ist zu erkennen, wo man ist.
export function usePageTitle() {
  const { pathname } = useLocation()
  useEffect(() => {
    const page = TITLES[pathname]
    document.title = page ? `${page} – ${APP_NAME}` : APP_NAME
  }, [pathname])
}
