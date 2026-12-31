const BASE = '/api'

// Fehler mit einem deutschen Text, den die App zeigen darf. Alles andere, was
// in einer Aktion schiefgehen kann, trägt englische Texte des Browsers.
export class AppError extends Error {}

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
const PAUSE_FALLBACK_MS = 60 * 1000
const PAUSE_MIN_MS = 5 * 1000
export const PAUSE_MAX_MS = 15 * 60 * 1000 // länger läuft keine Grenze des Servers

// Ist der Server nicht zu erreichen, wächst der Abstand der Versuche: erst
// kurz (Handy wacht auf, WLAN steht noch nicht), dann seltener. Der Abstand
// gilt für alle Aufrufer gemeinsam. Sonst löste jede Abfrage im Hintergrund,
// die ein abgelaufenes Token bemerkt, sofort die nächste Erneuerung aus, und
// ein Server, der mit Fehlern antwortet, bekäme sie im Sekundentakt.
const UNREACHABLE_MESSAGE = 'Der Server ist gerade nicht erreichbar.'
const RETRY_FIRST_MS = 5 * 1000
const RETRY_LONGEST_MS = 60 * 1000
// Großzügig: Bricht die App ab, nachdem der Server das Token schon getauscht
// hat, ist die Sitzung verloren. Ohne Grenze hinge aber alles an einer
// Anfrage, die nie beantwortet wird.
const REFRESH_TIMEOUT_MS = 30 * 1000

// Ein Zeitfenster in zwei Uhren. Die Geräteuhr kann verstellt werden; nach ihr
// allein hinge die App fest, sobald jemand die Uhr zurückstellt. Die
// Laufzeituhr des Browsers springt nicht, bleibt aber auf manchen Geräten im
// Ruhezustand stehen. Deshalb endet das Fenster, sobald eine der beiden es
// sagt. Im Zweifel fragt die App einmal zu früh und bekommt eine neue Zeit.
function twoClockWindow() {
  let wallEnd = 0
  let monoEnd = 0
  return {
    start(ms) { wallEnd = Date.now() + ms; monoEnd = performance.now() + ms },
    clear() { wallEnd = 0; monoEnd = 0 },
    remaining() { return Math.min(wallEnd - Date.now(), monoEnd - performance.now()) },
  }
}

const limitPause = twoClockWindow()
const unreachableWait = twoClockWindow()
let unreachableFailures = 0

function startLimitPause(res) {
  const seconds = Number(res.headers.get('Retry-After'))
  const asked = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : PAUSE_FALLBACK_MS
  limitPause.start(Math.min(Math.max(asked, PAUSE_MIN_MS), PAUSE_MAX_MS))
}

// AuthContext zeigt daraufhin den Hinweis und versucht es zur genannten Zeit
// erneut, auch wenn die Pause mitten in der Nutzung eintritt.
function announcePause() {
  const pause = { paused: true, retryAt: Date.now() + limitPause.remaining() }
  window.dispatchEvent(new CustomEvent(SESSION_PAUSED_EVENT, { detail: pause }))
  return pause
}

// `retryAt` sagt dem Aufrufer, wann ein neuer Versuch frühestens lohnt.
function unreachableError() {
  const err = new AppError(UNREACHABLE_MESSAGE)
  err.retryAt = Date.now() + Math.max(unreachableWait.remaining(), 0)
  return err
}

function failedToReach() {
  unreachableFailures += 1
  unreachableWait.start(Math.min(RETRY_FIRST_MS * 2 ** (unreachableFailures - 1), RETRY_LONGEST_MS))
  return unreachableError()
}

function reached() {
  unreachableFailures = 0
  unreachableWait.clear()
}

async function fetchRefresh() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS)
  try {
    const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include', signal: controller.signal })
    // Der Inhalt gehört noch unter das Zeitlimit; gelesen wird er nur bei Erfolg.
    const data = res.ok ? await res.json() : null
    return { res, data }
  } finally {
    clearTimeout(timer)
  }
}

// Rückgabe: die Daten der Sitzung, `false` (keine gültige Sitzung),
// `{ paused: true, retryAt }` (Server nimmt gerade keine Erneuerung an) oder
// `{ superseded: true }` (inzwischen hat sich jemand an- oder abgemeldet).
// Wirft einen Fehler mit `retryAt`, wenn der Server nicht zu erreichen ist:
// keine Antwort (Netz weg, Zeitlimit), ein Serverfehler (etwa 502, solange
// ein Deploy läuft) oder eine Antwort, die nicht von der App stammen kann
// (etwa die Anmeldeseite eines WLAN-Portals). Das alles sagt nichts darüber,
// ob die Sitzung besteht. "Keine Sitzung" ist nur die Absage des Servers
// selbst: 401, oder 403 von der Herkunftsprüfung. Sonst landete auf der
// Anmeldeseite, wer die App im Funkloch oder während eines Deploys öffnet.
// `force` übergeht den Abstand nach Fehlversuchen: für den Knopf "Erneut
// versuchen" und wenn das Gerät meldet, dass das Netz zurück ist.
async function doRefresh({ force = false } = {}) {
  if (limitPause.remaining() > 0) return announcePause()
  if (!force && unreachableWait.remaining() > 0) throw unreachableError()
  const epoch = sessionEpoch
  let res, data
  try {
    ({ res, data } = await fetchRefresh())
  } catch {
    // Auch ein Abbruch gilt der Sitzung von vorhin, siehe unten.
    if (epoch !== sessionEpoch) return { superseded: true }
    throw failedToReach()
  }
  // Die Antwort gilt der Sitzung von vorhin. Ohne diese Zeile meldete eine
  // späte 401 jemanden wieder ab, der sich gerade neu angemeldet hat.
  if (epoch !== sessionEpoch) return { superseded: true }
  if (res.status === 429) {
    reached()
    startLimitPause(res)
    return announcePause()
  }
  if (res.status === 401 || res.status === 403) {
    reached()
    limitPause.clear()
    accessToken = null
    return false
  }
  if (!res.ok || !data?.token) throw failedToReach()
  reached()
  limitPause.clear()
  accessToken = data.token
  return data
}

// Alle Tabs und Fenster teilen sich ein Cookie, und jede Erneuerung tauscht
// es aus. Erneuern zwei gleichzeitig, bekommt der zweite eine Absage, und
// diese Absage löscht das eben erst getauschte Cookie: Die Sitzung wäre weg.
// Das passiert leicht, wenn mehrere Tabs im selben Moment merken, dass das
// Netz zurück ist. Die Sperre des Browsers lässt sie nacheinander laufen. Es
// gibt sie nur über https und auf localhost; ohne sie bleibt es beim Alten.
function oneTabAtATime(run, options = {}) {
  const locks = globalThis.navigator?.locks
  return locks?.request ? locks.request('haushalt-sitzungserneuerung', options, run) : run()
}

// Verhindert parallele Refresh-Requests, im Tab und über Tabs hinweg
export async function refreshSession(options) {
  if (!refreshPromise) refreshPromise = startRefresh(options).finally(() => { refreshPromise = null })
  return refreshPromise
}

let endingSession = null // läuft, solange das Abmelden unterwegs ist

async function startRefresh(options) {
  // Erst das Abmelden zu Ende bringen, siehe endSession. War es erfolgreich,
  // gibt es nichts mehr zu erneuern.
  if (endingSession) {
    const epoch = sessionEpoch
    await endingSession.catch(() => {})
    if (epoch !== sessionEpoch) return { superseded: true }
  }
  return oneTabAtATime(() => doRefresh(options))
}

async function request(method, path, body, retry = true, signal) {
  const headers = { 'Content-Type': 'application/json' }
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`

  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch {
    // Keine Antwort. Der Browser meldet das nur auf Englisch.
    throw new AppError(UNREACHABLE_MESSAGE)
  }

  // Access-Token abgelaufen → einmal refreshen und wiederholen
  if (res.status === 401 && retry && !path.includes('/auth/')) {
    const refreshed = await refreshSession()
    // Pause statt Abmeldung: nicht zur Anmeldeseite, der Hinweis steht schon da.
    if (refreshed?.paused) throw new AppError('Die App macht gerade eine kurze Pause. Gleich geht es weiter.')
    // Nach einer An- oder Abmeldung zwischendurch gilt deren Token (oder keins);
    // der zweite Versuch nutzt, was jetzt da ist.
    if (refreshed) return request(method, path, body, false)
    accessToken = null
    window.location.href = '/login'
    return
  }

  if (!res.ok) {
    // Ein Serverfehler ohne lesbaren Inhalt kommt nicht von der App, sondern
    // von einer Stelle davor (etwa 502, solange ein Deploy läuft).
    const fallback = res.status >= 500 ? UNREACHABLE_MESSAGE : 'Unbekannter Fehler'
    const err = await res.json().catch(() => ({}))
    // Bei einem unerwarteten Fehler antwortet das Backend mit einem Fachwort.
    if (res.status === 500 && err?.error) throw new AppError('Auf dem Server ist etwas schiefgegangen.')
    throw new AppError(err?.error || fallback)
  }

  // Kommt kein JSON, stammt die Antwort nicht von der App (etwa die
  // Anmeldeseite eines WLAN-Portals).
  return res.json().catch(() => { throw new AppError(UNREACHABLE_MESSAGE) })
}

// Abmelden. Wirft, wenn der Server es nicht bestätigt: Das Sitzungs-Cookie kann
// nur er löschen (HttpOnly). Ohne ihn stünde zwar die Anmeldeseite da, nach dem
// Neuladen wäre man aber wieder angemeldet.
//
// Abmelden und Sitzungserneuerung laufen nie zugleich, auch nicht über Tabs
// hinweg. Sonst könnte das frische Cookie der Erneuerung nach dem Löschen
// eintreffen, und die Sitzung bestünde weiter. Das Zeitlimit gilt für alles
// zusammen, auch für das Warten; niemand soll vor einem Knopf sitzen, der
// nichts sagt.
//
// Gibt false zurück, wenn sich inzwischen jemand neu angemeldet hat. Das
// Abmelden galt der alten Sitzung; die Ansicht der neuen bleibt stehen. War es
// schon beim Server, löscht seine Antwort trotzdem das neue Cookie (TODO.md).
const LOGOUT_TIMEOUT_MS = 15 * 1000

export function endSession() {
  if (!endingSession) endingSession = doEndSession().finally(() => { endingSession = null })
  return endingSession
}

async function doEndSession() {
  const epoch = sessionEpoch
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(() => controller.abort(), LOGOUT_TIMEOUT_MS)
  const timedOut = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new AppError(UNREACHABLE_MESSAGE)))
  })
  try {
    // Ohne https gibt es die Sperre des Browsers nicht; dann hilft nur das
    // Warten auf die Erneuerung im eigenen Tab.
    if (refreshPromise) await Promise.race([refreshPromise.catch(() => {}), timedOut])
    await Promise.race([
      timedOut,
      oneTabAtATime(async () => {
        if (epoch !== sessionEpoch) return
        await request('POST', '/auth/logout', undefined, false, signal)
      }, { signal }),
    ])
  } finally {
    clearTimeout(timer)
  }
  if (epoch !== sessionEpoch) return false
  clearAccessToken()
  return true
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
