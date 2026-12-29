import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { api } from '../api/client.js'
import { useAuth } from '../context/AuthContext.jsx'
import TaskBlock from '../components/TaskBlock.jsx'
import StatsSection from '../components/StatsSection.jsx'
import LogSection from '../components/LogSection.jsx'
import PushPromptBanner from '../components/PushPromptBanner.jsx'
import StorageLowStockBanner from '../components/StorageLowStockBanner.jsx'
import HeaderIllustration from '../components/HeaderIllustration.jsx'
import Button from '../components/ui/Button.jsx'

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

function getGreeting() {
  const h = new Date().getHours()
  if (h >= 5 && h < 11) return 'Guten Morgen'
  if (h >= 11 && h < 14) return 'Mahlzeit'
  if (h >= 14 && h < 18) return 'Schönen Nachmittag'
  if (h >= 18 && h < 22) return 'Guten Abend'
  return 'Gute Nacht'
}

const TASK_CATEGORIES = ['once', 'daily', 'weekly', 'monthly']

function buildTaskMap(data) {
  const map = new Map()
  for (const cat of TASK_CATEGORIES) {
    for (const task of data[cat] || []) {
      map.set(task.id, { title: task.title, completed: task.completed, skipped: !!task.skipped, count: task.count ?? null, completedBy: task.completedBy || null })
    }
  }
  return map
}

// Compares the previously known task state against a freshly loaded one to
// produce a human-readable summary of what changed - used to announce
// remote (SSE-triggered) changes via an aria-live region, since those
// otherwise only update the list visually with no signal for screen reader
// users. Only handles completed/uncompleted/count changes and newly added
// tasks plus skip/unskip - a task disappearing (no longer due today, or deleted) is
// ambiguous from this data alone, so that case is deliberately not announced
// rather than risk announcing something incorrect.
function describeTaskChanges(prevMap, data) {
  const messages = []
  for (const cat of TASK_CATEGORIES) {
    for (const task of data[cat] || []) {
      const prev = prevMap.get(task.id)
      if (!prev) {
        if (prevMap.size > 0) messages.push(`Neue Aufgabe "${task.title}" hinzugefügt`)
        continue
      }
      const by = task.completedBy ? ` von ${task.completedBy}` : ''
      // Uebersprungene Aufgaben bleiben seit 2026-11 sichtbar, der Wechsel ist
      // damit eindeutig erkennbar und wird ebenfalls angesagt.
      if (!!task.skipped !== prev.skipped) {
        messages.push(task.skipped ? `"${task.title}" ist heute nicht nötig` : `"${task.title}" wurde zurückgeholt`)
        continue
      }
      if (task.count != null && prev.count != null) {
        if (task.count > prev.count) messages.push(`"${task.title}" wurde${by} erledigt`)
        else if (task.count < prev.count) messages.push(`"${task.title}" wurde zurückgenommen`)
      } else if (task.completed && !prev.completed) {
        messages.push(`"${task.title}" wurde${by} erledigt`)
      } else if (!task.completed && prev.completed) {
        messages.push(`"${task.title}" wurde zurückgenommen`)
      }
    }
  }
  return messages.length > 0 ? messages.join('; ') : null
}

function getGreetingMessage(firstName, allDailyTasks) {
  // Heute uebersprungene Aufgaben sind weder offen noch erledigt.
  const dailyTasks = allDailyTasks.filter(t => !t.skipped)
  const completed = dailyTasks.filter(t => t.completed).length
  const open = dailyTasks.filter(t => !t.completed).length
  if (dailyTasks.length === 0) return `${getGreeting()}, ${firstName}!`
  if (open === 0) return `${getGreeting()}, ${firstName} — heute gibt es nichts mehr zu tun! 🎉`
  if (completed === 0) return `${getGreeting()}, ${firstName} — heute ${open === 1 ? 'liegt noch 1 Aufgabe' : `liegen noch ${open} Aufgaben`} vor dir.`
  return `${getGreeting()}, ${firstName} — heute hast du schon ${completed} Aufgabe${completed === 1 ? '' : 'n'} erledigt.`
}

export default function Home() {
  const { user } = useAuth()
  const [tasks, setTasks] = useState({ once: [], daily: [], weekly: [], monthly: [] })
  const [error, setError] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [logRefreshKey, setLogRefreshKey] = useState(0)
  const [liveMessage, setLiveMessage] = useState('')
  const prevTasksMapRef = useRef(new Map())

  const dateLabel = useMemo(() => {
    const now = new Date()
    return `${WEEKDAYS[now.getDay()]}, ${now.getDate()}. ${MONTHS[now.getMonth()]} ${now.getFullYear()}`
  }, [])

  const loadTasksPromise = useRef(null)
  // true, solange die SSE-Verbindung steht - dann reicht ein seltener
  // Sicherheits-Abgleich statt Polling alle 30 s (siehe Fallback-Polling unten).
  const sseConnectedRef = useRef(false)

  // `afterFailure`: nachladen, weil eine eigene Aktion gescheitert ist. Die
  // Meldung dazu steht schon da. Der Hinweis über der Liste schöbe sie direkt
  // nach dem Tipp nach unten, und der nächste träfe die falsche Aufgabe.
  const loadTasks = useCallback(async ({ announce = false, afterFailure = false } = {}) => {
    if (loadTasksPromise.current) return loadTasksPromise.current

    const promise = (async () => {
      try {
        const data = await api.get('/tasks')
        // Only remote-triggered refreshes (SSE, fallback polling) announce
        // what changed - the user's own toggle already gets immediate
        // visual+interactive feedback, so announcing it again would just be
        // noise for screen reader users.
        if (announce) {
          const message = describeTaskChanges(prevTasksMapRef.current, data)
          if (message) {
            // aria-live only announces on a text change - clear first so the
            // same message re-announces even if it's identical to the last one.
            setLiveMessage('')
            requestAnimationFrame(() => setLiveMessage(message))
          }
        }
        prevTasksMapRef.current = buildTaskMap(data)
        setTasks(data)
        setError(false)
        setLoaded(true)
        setLogRefreshKey(k => k + 1)
      } catch {
        if (!afterFailure) setError(true)
      } finally {
        loadTasksPromise.current = null
      }
    })()

    loadTasksPromise.current = promise
    return promise
  }, [])

  useEffect(() => { loadTasks() }, [loadTasks])

  // Nach einer eigenen Aktion. Läuft schon ein Laden, kann es vor ihr begonnen
  // haben und den alten Stand bringen; dann danach noch einmal.
  const reloadAfterAction = useCallback(async options => {
    if (loadTasksPromise.current) await loadTasksPromise.current
    return loadTasks(options)
  }, [loadTasks])

  // SSE: sofortiges Update wenn anderer Nutzer eine Aufgabe ändert
  useEffect(() => {
    let es = null
    let retryTimeout = null
    let cancelled = false

    async function connect() {
      if (cancelled) return
      // Erst ein kurzlebiges Einmal-Ticket holen (der Access-Token darf nicht in
      // die EventSource-URL, siehe Backend). Schlägt das fehl (z.B. nicht
      // eingeloggt), übernimmt das Fallback-Polling; später erneut versuchen.
      let ticket
      try {
        ({ ticket } = await api.get('/events/ticket'))
      } catch {
        if (!cancelled) retryTimeout = setTimeout(connect, 5000)
        return
      }
      if (cancelled || !ticket) return
      es = new EventSource(`/api/events?ticket=${encodeURIComponent(ticket)}`)
      es.onopen = () => { sseConnectedRef.current = true }
      es.addEventListener('tasks-updated', () => loadTasks({ announce: true }))
      es.onerror = () => {
        sseConnectedRef.current = false
        es?.close()
        es = null
        if (!cancelled) retryTimeout = setTimeout(connect, 5000)
      }
    }

    connect()
    return () => {
      cancelled = true
      sseConnectedRef.current = false
      es?.close()
      clearTimeout(retryTimeout)
    }
  }, [loadTasks])

  // Fallback-Polling: alle 30 s nur, wenn SSE NICHT verbunden ist. Steht die
  // Verbindung, genuegt ein Sicherheits-Abgleich alle 5 Minuten (falls ein
  // Event unterwegs verloren ging). Vorher lief das 30-s-Polling immer
  // zusaetzlich zu SSE - pro offenem Tab doppelte Last fuer Server und Akku.
  // Beim Zurueckkehren in die App (Tab/PWA wieder sichtbar) sofort abgleichen,
  // da Mobilgeraete SSE im Hintergrund oft still einfrieren.
  useEffect(() => {
    let ticks = 0
    const interval = setInterval(() => {
      ticks++
      if (document.hidden) return
      if (!sseConnectedRef.current || ticks % 10 === 0) loadTasks({ announce: true })
    }, 30000)
    const onVisible = () => { if (!document.hidden) loadTasks({ announce: true }) }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [loadTasks])

  return (
    <div className="min-h-screen bg-surface">
      <div role="status" aria-live="polite" className="sr-only">{liveMessage}</div>
      <div className="max-w-lg mx-auto px-4 pb-24">
        <header className="flex items-center justify-between py-2">
          <div>
            <h1 className="text-xl font-semibold text-ink">Haushalt</h1>
            <p className="text-xs text-ink-faint mt-0.5">{dateLabel}</p>
          </div>
          <HeaderIllustration />
        </header>

        <main>

        {error && !loaded && (
          <div className="flex flex-col items-center justify-center py-24 gap-4 text-center">
            <div className="text-4xl">📡</div>
            <p className="text-ink font-medium">Server nicht erreichbar</p>
            <p className="text-sm text-ink-faint">Bitte überprüfe deine Internetverbindung.</p>
            <Button onClick={loadTasks} variant="primary" className="mt-2">Erneut versuchen</Button>
          </div>
        )}
        {error && loaded && (
          <div className="bg-danger-container border border-danger text-on-danger-container rounded-card p-3 text-sm mb-4">
            Verbindung unterbrochen — Daten könnten veraltet sein.
          </div>
        )}

        {!loaded && !error && (
          <div className="flex justify-center py-24">
            <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {(loaded || error) && <>
          <div className="bg-primary-container rounded-card px-4 py-3 mb-2">
            <p className="text-sm text-on-primary-container font-medium">
              {getGreetingMessage(user?.name?.split(' ')[0] || '', tasks.daily)}
            </p>
          </div>

          <PushPromptBanner />
          <StorageLowStockBanner />

          <div className="space-y-4">
            <TaskBlock type="once" tasks={tasks.once} onToggle={reloadAfterAction} />
            <TaskBlock type="daily" tasks={tasks.daily} onToggle={reloadAfterAction} pauseInfo={tasks.pauseSummary?.daily} />
            <TaskBlock type="weekly" tasks={tasks.weekly} onToggle={reloadAfterAction} pauseInfo={tasks.pauseSummary?.weekly} />
            <TaskBlock type="monthly" tasks={tasks.monthly} onToggle={reloadAfterAction} pauseInfo={tasks.pauseSummary?.monthly} />
            <StatsSection refreshKey={logRefreshKey} />
            <LogSection refreshKey={logRefreshKey} />
          </div>
        </>}
        </main>
      </div>
    </div>
  )
}
