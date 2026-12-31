import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, AppError } from '../api/client.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useNotice } from '../context/NoticeContext.jsx'
import { useTheme } from '../context/ThemeContext.jsx'
import { useZoom, ZOOM_LEVELS, DEFAULT_ZOOM } from '../context/ZoomContext.jsx'
import { urlBase64ToUint8Array } from '../lib/push.js'
import { HIDE_EXIT_CONFIRM_KEY } from '../components/ExitConfirmModal.jsx'
import Card from '../components/ui/Card.jsx'
import Switch from '../components/ui/Switch.jsx'
import Button from '../components/ui/Button.jsx'
import { ChevronRight } from 'lucide-react'
import { describeReminderTimes, DEFAULT_REMINDER_TIMES } from '../lib/reminderTimes.js'

const THEME_OPTIONS = [
  { value: 'system', label: 'System', icon: '💻' },
  { value: 'light',  label: 'Hell',   icon: '☀️' },
  { value: 'dark',   label: 'Dunkel', icon: '🌙' },
]

// Einstellungen: nur, was für die angemeldete Person und ihr Gerät gilt.
// Alles Haushaltsweite (Personen, Erinnerungszeiten, Fairness, Display) steht
// in der Verwaltung (DESIGN.md, Bedienmuster 1).
export default function Settings() {
  const { user, setUser, logout } = useAuth()
  const { attempt } = useNotice()
  const { theme, setTheme } = useTheme()
  const { zoom, increaseZoom, decreaseZoom, resetZoom } = useZoom()
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushSupported, setPushSupported] = useState(false)
  // Erinnerungszeiten des Haushalts; hier nur zur Anzeige.
  const [reminderTimes, setReminderTimes] = useState(null)
  const [name, setName] = useState(user?.name || '')
  const [nameSaved, setNameSaved] = useState(false)
  const [nameError, setNameError] = useState('')
  const [vacationMode, setVacationMode] = useState(user?.vacationMode || false)
  const [weatherNotify, setWeatherNotify] = useState(user?.notifyOnWeatherSkip ?? true)
  const [loggingOut, setLoggingOut] = useState(false)
  const [exitConfirmEnabled, setExitConfirmEnabled] = useState(() => localStorage.getItem(HIDE_EXIT_CONFIRM_KEY) !== 'true')

  useEffect(() => {
    setPushSupported('serviceWorker' in navigator && 'PushManager' in window)
    // Verschickt wird ausschließlich nach den Zeiten des Haushalts (in der
    // Verwaltung festgelegt) - deshalb diese anzeigen, nicht etwaige alte
    // persönliche Werte, die nie eine Wirkung hatten.
    api.get('/users/notifications').then(data => {
      setReminderTimes(data.global ?? DEFAULT_REMINDER_TIMES)
    }).catch(() => {})

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(async reg => {
        const sub = await reg.pushManager.getSubscription()
        if (!sub) return setPushEnabled(false)
        // The browser keeps a subscription regardless of whether the server
        // still recognizes it (e.g. after a VAPID key rotation) - confirm
        // with the backend so the toggle reflects reality.
        try {
          const { exists } = await api.get(`/users/push-subscription?endpoint=${encodeURIComponent(sub.endpoint)}`)
          setPushEnabled(exists)
        } catch {
          setPushEnabled(true)
        }
      })
    }
  }, [])

  // Der Knopf bleibt bedienbar (ein gesperrter verlöre den Fokus); weitere
  // Tipps laufen ins Leere, solange der erste unterwegs ist.
  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    // „Vermutlich“: Ging nur die Antwort verloren, ist man doch abgemeldet.
    await attempt('logout', 'Das Abmelden hat nicht geklappt. Vermutlich bist du noch angemeldet.', logout)
    setLoggingOut(false)
  }

  function togglePush() {
    return attempt(
      'push',
      `Push-Benachrichtigungen ließen sich nicht ${pushEnabled ? 'ausschalten' : 'einschalten'}.`,
      switchPush,
    )
  }

  async function switchPush() {
    const reg = await navigator.serviceWorker.ready
    if (pushEnabled) {
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        // Erst beim Server abmelden: Scheitert das, ist noch nichts passiert,
        // und der Schalter zeigt weiter das Richtige.
        await api.delete('/users/push-subscription', { endpoint: sub.endpoint })
        // Ab hier kommt nichts mehr an, auch wenn der Browser das Abo behält.
        setPushEnabled(false)
        await sub.unsubscribe().catch(() => {})
      }
      setPushEnabled(false)
    } else {
      // A stale subscription from before a VAPID key rotation can still be
      // present even though pushEnabled reads false server-side - browsers
      // refuse to subscribe() with a new applicationServerKey while one is
      // already active, so drop it first.
      const existing = await reg.pushManager.getSubscription()
      if (existing) await existing.unsubscribe()
      const keyData = await api.get('/vapid-public-key')
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.key),
      }).catch(err => {
        if (Notification.permission === 'denied') throw new AppError('Bitte erlaube Benachrichtigungen in den Browser-Einstellungen für diese Seite.')
        throw err
      })
      const json = sub.toJSON()
      await api.post('/users/push-subscription', { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth })
      setPushEnabled(true)
    }
  }

  function toggleVacation() {
    return attempt('vacation', `Der Urlaubsmodus ließ sich nicht ${vacationMode ? 'ausschalten' : 'einschalten'}.`, async () => {
      const updated = await api.put('/users/me/vacation', { vacationMode: !vacationMode })
      setVacationMode(updated.vacationMode)
      setUser(updated)
    })
  }

  function toggleExitConfirm() {
    const next = !exitConfirmEnabled
    setExitConfirmEnabled(next)
    if (next) localStorage.removeItem(HIDE_EXIT_CONFIRM_KEY)
    else localStorage.setItem(HIDE_EXIT_CONFIRM_KEY, 'true')
  }

  function toggleWeatherNotify() {
    return attempt('weather-notify', `Die Benachrichtigung bei Regen ließ sich nicht ${weatherNotify ? 'ausschalten' : 'einschalten'}.`, async () => {
      const updated = await api.put('/users/me/weather-notifications', { enabled: !weatherNotify })
      setWeatherNotify(updated.notifyOnWeatherSkip)
      setUser(updated)
    })
  }

  async function saveName() {
    setNameError('')
    try {
      const updated = await api.put('/users/me', { name })
      setUser(updated)
      setNameSaved(true)
      setTimeout(() => setNameSaved(false), 2000)
    } catch (err) {
      setNameError(err.message)
    }
  }

  const isAdmin = user?.role === 'admin'
  const inputCls = 'border border-outline rounded-control px-3 py-2 text-sm bg-surface-container-high text-ink focus:outline-hidden focus:ring-2 focus:ring-primary disabled:cursor-not-allowed'

  return (
    <div className="min-h-screen bg-surface">
      <div className="max-w-lg mx-auto px-4 pb-24">
        <header className="py-4">
          <h1 className="text-xl font-semibold text-ink">Einstellungen</h1>
        </header>

        <main className="space-y-4">

          {/* Erscheinungsbild */}
          <Card className="p-4 space-y-3">
            <h2 className="font-medium text-ink">Erscheinungsbild</h2>
            <div className="flex gap-2">
              {THEME_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  onClick={() => setTheme(opt.value)}
                  aria-pressed={theme === opt.value}
                  data-testid={`theme-${opt.value}`}
                  className={`flex-1 flex flex-col items-center gap-1 py-2.5 rounded-control border text-xs font-medium transition-colors ${
                    theme === opt.value
                      ? 'bg-primary border-primary text-on-primary'
                      : 'bg-surface-container-high border-outline text-ink-muted hover:border-primary'
                  }`}
                >
                  <span className="text-base" aria-hidden="true">{opt.icon}</span>
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="border-t border-outline pt-3 flex items-center justify-between">
              <span className="text-sm text-ink-muted">Zoom</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={decreaseZoom}
                  disabled={zoom === ZOOM_LEVELS[0]}
                  data-testid="zoom-decrease"
                  className="w-11 h-11 flex items-center justify-center rounded-control border border-outline text-ink-muted font-medium disabled:opacity-40"
                >
                  −
                </button>
                <span data-testid="zoom-level" className="text-sm font-medium text-ink w-12 text-center">{zoom}%</span>
                <button
                  type="button"
                  onClick={increaseZoom}
                  disabled={zoom === ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                  data-testid="zoom-increase"
                  className="w-11 h-11 flex items-center justify-center rounded-control border border-outline text-ink-muted font-medium disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>
            {zoom !== DEFAULT_ZOOM && (
              <button type="button" onClick={resetZoom} data-testid="zoom-reset" className="min-h-11 text-xs text-primary hover:underline">
                Auf Standardgröße zurücksetzen
              </button>
            )}
          </Card>

          {/* Profil */}
          <Card className="p-4 space-y-4">
            <h2 className="font-medium text-ink">Mein Profil</h2>
            {nameError && <p role="alert" className="text-sm text-danger">{nameError}</p>}
            <div>
              <p className="block text-sm text-ink-muted mb-1">E-Mail</p>
              <p className="text-sm text-ink-muted px-3 py-2 bg-surface-container-high rounded-control border border-outline">{user?.email}</p>
            </div>
            <div>
              <label htmlFor="settings-name" className="block text-sm text-ink-muted mb-1">Anzeigename</label>
              <input
                id="settings-name"
                type="text"
                data-testid="name-input"
                className={`w-full ${inputCls}`}
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </div>
            <Button variant="primary" onClick={saveName} data-testid="save-name">
              {nameSaved ? 'Gespeichert ✓' : 'Name speichern'}
            </Button>
          </Card>

          {/* Push */}
          <Card className="p-4 space-y-4">
            <h2 className="font-medium text-ink">Push-Benachrichtigungen</h2>
            {!pushSupported ? (
              <p className="text-sm text-ink-faint">Dein Browser unterstützt keine Push-Benachrichtigungen.</p>
            ) : (
              <div className="flex items-center justify-between">
                <span className="text-sm text-ink-muted">Auf diesem Gerät aktivieren</span>
                <Switch checked={pushEnabled} onChange={togglePush} aria-label="Push-Benachrichtigungen auf diesem Gerät aktivieren" />
              </div>
            )}
            <div className="border-t border-outline pt-3 flex items-center justify-between">
              <div className="pr-3">
                <span className="text-sm text-ink-muted">Wetterbedingt erledigte Aufgaben</span>
                <p className="text-xs text-ink-faint mt-0.5">Benachrichtigt dich, wenn eine Aufgabe wegen Regen automatisch erledigt wurde.</p>
              </div>
              <Switch
                checked={weatherNotify}
                onChange={toggleWeatherNotify}
                aria-label="Benachrichtigung bei wetterbedingt erledigten Aufgaben"
                data-testid="weather-notify-toggle"
                data-weather-notify-enabled={weatherNotify}
              />
            </div>
            {reminderTimes && (
              <p className="border-t border-outline pt-3 text-xs text-ink-muted" data-testid="reminder-times-readonly-hint">
                Erinnert wird {describeReminderTimes(reminderTimes)}. Die Zeiten gelten für den ganzen Haushalt{isAdmin ? ' und stehen in der Verwaltung.' : '; ein Admin legt sie fest.'}
              </p>
            )}
          </Card>

          {/* Urlaub */}
          <Card className="p-4 space-y-3">
            <h2 className="font-medium text-ink">Urlaubsmodus</h2>
            <p className="text-sm text-ink-muted">Im Urlaubsmodus erhältst du keine Push-Benachrichtigungen.</p>
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink-muted">Aktivieren</span>
              <Switch
                checked={vacationMode}
                onChange={toggleVacation}
                aria-label="Urlaubsmodus aktivieren"
                data-testid="vacation-toggle"
                data-vacation-enabled={vacationMode}
              />
            </div>
          </Card>

          {/* Navigation */}
          <Card className="p-4 space-y-3">
            <h2 className="font-medium text-ink">Navigation</h2>
            <div className="flex items-center justify-between">
              <div className="pr-3">
                <span className="text-sm text-ink-muted">Bestätigung beim Schließen der App</span>
                <p className="text-xs text-ink-faint mt-0.5">Fragt nach, bevor ein Zurück-Tastendruck auf der Startseite die App verlässt.</p>
              </div>
              <Switch
                checked={exitConfirmEnabled}
                onChange={toggleExitConfirm}
                aria-label="Bestätigung beim Schließen der App"
                data-testid="exit-confirm-toggle"
                data-exit-confirm-enabled={exitConfirmEnabled}
              />
            </div>
          </Card>

          {/* Haushaltsweites liegt in der Verwaltung; Admins finden von hier
              aus dorthin, weil es früher auf dieser Seite stand. */}
          {isAdmin && (
            <Link
              to="/admin?tab=haushalt"
              data-testid="household-link"
              className="flex items-center gap-3 min-h-16 px-4 py-3 rounded-card border border-outline bg-surface-container hover:bg-surface-container-high"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-ink">Haushalt verwalten</span>
                <span className="block text-xs text-ink-muted mt-0.5">Personen, Erinnerungszeiten, Fairness und Display stehen jetzt unter Verwaltung.</span>
              </span>
              <ChevronRight aria-hidden="true" size={20} className="shrink-0 text-ink-muted" />
            </Link>
          )}

          <Card className="p-4">
            <Button variant="secondary" onClick={handleLogout} className="w-full min-h-11" data-testid="logout">{loggingOut ? 'Wird abgemeldet …' : 'Abmelden'}</Button>
          </Card>
          <p className="text-center text-xs text-ink-faint">Version {__APP_VERSION__}</p>
        </main>
      </div>
    </div>
  )
}
