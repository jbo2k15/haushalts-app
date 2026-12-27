const BASE = '/api'

let accessToken = null
let refreshPromise = null

export function setAccessToken(token) {
  accessToken = token
}

export function clearAccessToken() {
  accessToken = null
}

export function getAccessToken() {
  return accessToken
}

// Die Sitzungserneuerung hat eine Anfragegrenze, die je IP zählt, also für den
// ganzen Haushalt. Ist sie erreicht (429), besteht die Sitzung weiter, der
// Server nimmt nur gerade keine Erneuerung an. Das ist kein "abgemeldet": Die
// App wartet, bis der Server wieder annimmt, statt zur Anmeldeseite zu
// springen. Bis dahin fragt sie auch nicht weiter nach; jede Anfrage in der
// Pause wäre vergeblich.
export const SESSION_PAUSED_EVENT = 'haushalt:session-paused'
const PAUSE_FALLBACK_MS = 60 * 1000
const PAUSE_MIN_MS = 5 * 1000
const PAUSE_MAX_MS = 15 * 60 * 1000 // länger läuft keine Grenze des Servers
let refreshPausedUntil = 0

function pauseEnd(res) {
  const seconds = Number(res.headers.get('Retry-After'))
  const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : PAUSE_FALLBACK_MS
  return Date.now() + Math.min(Math.max(wait, PAUSE_MIN_MS), PAUSE_MAX_MS)
}

// Rückgabe: die Daten der Sitzung, `false` (keine gültige Sitzung) oder
// `{ paused: true, retryAt }` (Server nimmt gerade keine Erneuerung an).
async function doRefresh() {
  if (Date.now() < refreshPausedUntil) return { paused: true, retryAt: refreshPausedUntil }
  const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
  if (res.status === 429) {
    refreshPausedUntil = pauseEnd(res)
    const pause = { paused: true, retryAt: refreshPausedUntil }
    // AuthContext zeigt daraufhin den Hinweis und versucht es zur genannten
    // Zeit erneut, auch wenn die Pause mitten in der Nutzung eintritt.
    window.dispatchEvent(new CustomEvent(SESSION_PAUSED_EVENT, { detail: pause }))
    return pause
  }
  refreshPausedUntil = 0
  if (!res.ok) { accessToken = null; return false }
  const data = await res.json()
  accessToken = data.token
  return data
}

// Verhindert parallele Refresh-Requests
export async function refreshSession() {
  if (!refreshPromise) refreshPromise = doRefresh().finally(() => { refreshPromise = null })
  return refreshPromise
}

async function request(method, path, body, retry = true) {
  const headers = { 'Content-Type': 'application/json' }
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined,
  })

  // Access-Token abgelaufen → einmal refreshen und wiederholen
  if (res.status === 401 && retry && !path.includes('/auth/')) {
    const refreshed = await refreshSession()
    // Pause statt Abmeldung: nicht zur Anmeldeseite, der Hinweis steht schon da.
    if (refreshed?.paused) throw new Error('Die App macht gerade eine kurze Pause. Gleich geht es weiter.')
    if (refreshed) return request(method, path, body, false)
    accessToken = null
    window.location.href = '/login'
    return
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Serverfehler' }))
    throw new Error(err.error || 'Unbekannter Fehler')
  }

  return res.json()
}

// Deduplizierung gleichzeitig laufender identischer GETs: zwei parallel
// gemountete Komponenten (z.B. StatsSection in Home und HallOfFame, beide im
// Carousel dauerhaft gemountet) fragen dieselbe URL sonst doppelt ab. Teilen
// sich dieselbe in-flight-Promise; nach dem Auflösen wird der Eintrag entfernt,
// spätere Aufrufe lösen also wieder einen frischen Request aus (kein Caching).
const inflightGets = new Map()

export const api = {
  get: (path) => {
    const existing = inflightGets.get(path)
    if (existing) return existing
    const p = request('GET', path).finally(() => {
      if (inflightGets.get(path) === p) inflightGets.delete(path)
    })
    inflightGets.set(path, p)
    return p
  },
  post: (path, body) => request('POST', path, body),
  put: (path, body) => request('PUT', path, body),
  patch: (path, body) => request('PATCH', path, body),
  delete: (path, body) => request('DELETE', path, body),
}
