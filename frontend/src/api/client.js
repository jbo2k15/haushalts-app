const BASE = '/api'

let accessToken = null
let refreshPromise = null

// Zählt An- und Abmeldungen. Eine Sitzungserneuerung, die davor losgeschickt
// wurde, gehört zur alten Sitzung: Ihr Ergebnis darf eine frische Anmeldung
// nicht wieder aufheben (siehe doRefresh).
let sessionEpoch = 0

export function setAccessToken(token) {
  accessToken = token
  sessionEpoch += 1
}

export function clearAccessToken() {
  accessToken = null
  sessionEpoch += 1
}

export function getAccessToken() {
  return accessToken
}

// Die Sitzungserneuerung hat eine Anfragegrenze, die je IP zählt, also für den
// ganzen Haushalt. Ist sie erreicht (429), nimmt der Server nur gerade keine
// Erneuerung an; eine bestehende Sitzung besteht weiter. Das ist kein
// "abgemeldet": Die App wartet, bis der Server wieder annimmt, statt zur
// Anmeldeseite zu springen. Bis dahin fragt sie auch nicht weiter nach; jede
// Anfrage in der Pause wäre vergeblich.
export const SESSION_PAUSED_EVENT = 'haushalt:session-paused'
const UNREACHABLE_MESSAGE = 'Der Server ist gerade nicht erreichbar.'
const PAUSE_FALLBACK_MS = 60 * 1000
const PAUSE_MIN_MS = 5 * 1000
export const PAUSE_MAX_MS = 15 * 60 * 1000 // länger läuft keine Grenze des Servers

// Das Ende der Pause in zwei Uhren. Die Geräteuhr kann verstellt werden; nach
// ihr allein hinge die App fest, sobald jemand die Uhr zurückstellt. Die
// Laufzeituhr des Browsers springt nicht, bleibt aber auf manchen Geräten im
// Ruhezustand stehen. Deshalb endet die Pause, sobald eine der beiden es sagt.
// Im Zweifel fragt die App einmal zu früh und bekommt eine neue Zeit.
let pauseWallEnd = 0
let pauseMonoEnd = 0

function pauseRemaining() {
  return Math.min(pauseWallEnd - Date.now(), pauseMonoEnd - performance.now())
}

function startPause(res) {
  const seconds = Number(res.headers.get('Retry-After'))
  const asked = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : PAUSE_FALLBACK_MS
  const wait = Math.min(Math.max(asked, PAUSE_MIN_MS), PAUSE_MAX_MS)
  pauseWallEnd = Date.now() + wait
  pauseMonoEnd = performance.now() + wait
}

// AuthContext zeigt daraufhin den Hinweis und versucht es zur genannten Zeit
// erneut, auch wenn die Pause mitten in der Nutzung eintritt.
function announcePause() {
  const pause = { paused: true, retryAt: Date.now() + pauseRemaining() }
  window.dispatchEvent(new CustomEvent(SESSION_PAUSED_EVENT, { detail: pause }))
  return pause
}

// Rückgabe: die Daten der Sitzung, `false` (keine gültige Sitzung),
// `{ paused: true, retryAt }` (Server nimmt gerade keine Erneuerung an) oder
// `{ superseded: true }` (inzwischen hat sich jemand an- oder abgemeldet).
// Wirft, wenn der Server nicht antwortet (Netz weg) oder mit einem
// Serverfehler antwortet (etwa 502, solange ein Deploy läuft). Beides sagt
// nichts darüber, ob die Sitzung besteht; "keine Sitzung" ist nur die klare
// Absage des Servers. Sonst landete auf der Anmeldeseite, wer die App im
// Funkloch oder während eines Deploys öffnet.
async function doRefresh() {
  if (pauseRemaining() > 0) return announcePause()
  const epoch = sessionEpoch
  const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
  // Die Antwort gilt der Sitzung von vorhin. Ohne diese Zeile meldete eine
  // späte 401 jemanden wieder ab, der sich gerade neu angemeldet hat.
  if (epoch !== sessionEpoch) return { superseded: true }
  if (res.status === 429) {
    startPause(res)
    return announcePause()
  }
  if (res.status >= 500) throw new Error(UNREACHABLE_MESSAGE)
  pauseWallEnd = 0
  pauseMonoEnd = 0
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
    // Nach einer An- oder Abmeldung zwischendurch gilt deren Token (oder keins);
    // der zweite Versuch nutzt, was jetzt da ist.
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
