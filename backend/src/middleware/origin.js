// Schutz für die zwei Routen, die das Sitzungs-Cookie lesen (/refresh und
// /logout, siehe routes/auth.js): Sie nehmen nur Anfragen an, die von der App
// selbst kommen. Dieselbe Prüfung steht vor allen Routen unter /api/auth
// (app.js), dort aus einem zweiten Grund: Abgelehntes soll die Anfragegrenzen
// nicht aufbrauchen. Aus demselben Grund steht sie auch vor allen übrigen
// Routen unter /api (requireOwnOriginForApi, unten), dort mit einem Schalter
// für den Rücksprung.
//
// Warum zusätzlich zu SameSite=Strict: "Site" meint die ganze Domain. Eine
// andere Subdomain derselben Domain gilt als dieselbe Site, ihr Browser-Skript
// bekäme das Cookie also mitgeschickt und könnte ein Abmelden oder eine
// Erneuerung auslösen. Der Browser sagt aber bei jeder Anfrage dazu, woher
// sie stammt, und das kann ein Skript nicht fälschen:
// - Sec-Fetch-Site: "same-origin" (genau diese Adresse), "same-site" (andere
//   Subdomain oder anderer Port), "cross-site" (fremde Seite), "none" (vom
//   Nutzer selbst ausgelöst). Browser senden ihn nur an https und localhost.
// - Origin: Schema, Host und Port der Seite, die die Anfrage stellt.
//
// Wer keine der beiden Kopfzeilen schickt, ist in aller Regel kein Browser
// (Skript, Test, Überwachung). Ohne Browser gibt es kein CSRF, und ohne Cookie
// bewirken die Routen nichts; solche Anfragen laufen deshalb durch. Zwei
// Ausnahmen, in denen doch ein Browser dahintersteckt: sehr alte Browser, die
// bei Formularen keine der beiden schickten (für sie bleibt es beim Schutz
// durch SameSite allein), und GET-Anfragen ohne https, etwa ein eingebettetes
// Bild (siehe unten in isOwnOrigin).
//
// Gegen ein untergeschobenes Cookie hilft diese Prüfung nicht; dafür trägt
// das Cookie in Produktion das Präfix "__Host-" (routes/auth.js).

function originOf(url) {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

// Die Adresse, die auch CORS freigibt (app.js). Bei jeder Anfrage gelesen,
// damit Tests sie umstellen können.
function frontendOrigin() {
  return process.env.FRONTEND_URL ? originOf(process.env.FRONTEND_URL) : null
}

export function isOwnOrigin(req) {
  const site = String(req.get('sec-fetch-site') || '').toLowerCase()
  if (site === 'same-origin' || site === 'none') return true

  const origin = req.get('origin')
  const isFrontend = Boolean(origin) && originOf(origin) !== null && originOf(origin) === frontendOrigin()

  // Der Browser meldet eine andere Herkunft: nur die eine freigegebene Adresse
  // darf das (Entwicklung mit getrenntem Frontend), keine Nachbar-Subdomain.
  if (site) return isFrontend

  // Ohne Sec-Fetch-Site: ein älterer Browser über https, oder ein Aufruf ohne
  // https (Heimnetz); dort schicken Browser den Kopf nicht. Dann entscheidet
  // Origin, das Browser bei POST mitschicken. nginx reicht den Host ohne Port
  // durch; auf einem anderen Port als 80 oder 443 passt deshalb nur noch
  // FRONTEND_URL (siehe README). Fehlt auch Origin, ist es ein Skript oder,
  // ohne https, eine GET-Anfrage aus einer beliebigen Seite (etwa ein
  // eingebettetes Bild). Die lässt sich hier nicht erkennen; deshalb zählen
  // die Grenzen der Anmelde-Routen nur POST (app.js).
  if (!origin) return true
  return isFrontend || (hostOf(origin) !== null && hostOf(origin) === req.get('host'))
}

export function requireOwnOrigin(req, res, next) {
  if (isOwnOrigin(req)) return next()
  res.status(403).json({ error: 'Diese Anfrage kommt nicht aus der App.' })
}

// ── Vor allen übrigen Routen unter /api ─────────────────────────────────────
//
// Die allgemeine Anfragegrenze (app.js) zählt je IP. Ohne diese Prüfung könnte
// eine beliebige Webseite den Browser eines Nutzers so viele Anfragen an die
// App schicken lassen, bis die Grenze erreicht ist; danach wäre die App für
// den ganzen Haushalt (eine gemeinsame IP) eine Viertelstunde gesperrt. Was
// hier abgelehnt wird, zählt nicht mit.
//
// Ausnahmen für einzelne Routen braucht es nicht: Wer ohne Browser anfragt
// (Familien-Display über Home Assistant, Partner-Schnittstellen, Überwachung,
// Smoke-Test), schickt keine der beiden Kopfzeilen und läuft durch
// (isOwnOrigin). Ein Browser auf einer anderen Adresse könnte diese Routen
// ohnehin nicht nutzen, weil CORS nur FRONTEND_URL freigibt.
//
// Rücksprung: Die Prüfung steht vor jeder Anfrage der App. Sperrt sie doch ein
// echtes Gerät aus, schaltet API_ORIGIN_CHECK=log sie auf "nur protokollieren"
// (Verhalten wie vor ihrer Einführung, dazu eine Zeile im Log); dafür genügt
// ein Neustart des Backends, kein neuer Stand. Der Wert wird bei jeder Anfrage
// gelesen, damit Tests ihn umstellen können. /api/auth ist davon ausgenommen:
// Dort gilt requireOwnOrigin immer.

export function isApiOriginCheckLogOnly() {
  return String(process.env.API_ORIGIN_CHECK || '').trim().toLowerCase() === 'log'
}

// Meldungen ins Log, damit sich ein ausgesperrtes Gerät finden lässt und die
// Betriebsart "nur protokollieren" etwas zum Auswerten liefert. Je Kombination
// höchstens eine Zeile pro Stunde und höchstens 200 Kombinationen: Wer die
// Prüfung absichtlich auslöst, soll damit nicht das Log füllen. Alle Werte
// kommen vom Anfragenden und werden deshalb auf feste Formen gekürzt; die
// Abfragezeichenkette (dort steht das Ticket für /api/events) wird nie
// protokolliert.
const REPORT_INTERVAL_MS = 60 * 60 * 1000
const REPORT_MAX_KEYS = 200
const KNOWN_SITES = ['cross-site', 'same-site', 'same-origin', 'none']
// Die Bereiche unter /api, die es gibt (app.js; ein Test vergleicht beides).
// Nur sie erscheinen namentlich im Log, alles andere als "/api/(andere)".
// Sonst könnte ein Anfragender mit frei erfundenen Adressen eigenen Text ins
// Log bringen und mit einer einzigen Seite alle Plätze belegen.
export const API_AREAS = [
  'auth', 'display', 'duty', 'events', 'fairness', 'health', 'pauses', 'release-notes',
  'storage', 'tasks', 'users', 'vapid-public-key', 'waste', 'weather',
]
const reports = new Map()
let limitReportedAt = 0

function describeRequest(req) {
  const method = /^[A-Z]{1,10}$/.test(req.method) ? req.method : 'ANDERE'
  const segment = req.path.split('/')[1] || ''
  const area = API_AREAS.includes(segment) ? `/api/${segment}` : '/api/(andere)'
  const rawSite = String(req.get('sec-fetch-site') || '').toLowerCase()
  const site = !rawSite ? 'fehlt' : KNOWN_SITES.includes(rawSite) ? rawSite : 'unbekannt'
  const rawOrigin = req.get('origin')
  const origin = !rawOrigin ? 'fehlt' : (originOf(rawOrigin) || 'ungültig').slice(0, 80)
  return { method, area, site, origin }
}

function reportForeignOrigin(req, action) {
  const { method, area, site, origin } = describeRequest(req)
  const key = [action, method, area, site, origin].join(' ')
  const now = Date.now()
  const known = reports.get(key)
  if (known && now - known.at < REPORT_INTERVAL_MS) {
    known.repeats += 1
    return
  }
  if (!known && reports.size >= REPORT_MAX_KEYS) {
    for (const [k, entry] of reports) {
      if (now - entry.at >= REPORT_INTERVAL_MS) reports.delete(k)
    }
    if (reports.size >= REPORT_MAX_KEYS) {
      // Einmal je Stunde sagen, dass das Log ab hier unvollständig ist: Wer
      // darin ein ausgesperrtes Gerät sucht, soll nicht aus einer fehlenden
      // Zeile schließen, es sei nichts abgelehnt worden.
      if (now - limitReportedAt >= REPORT_INTERVAL_MS) {
        limitReportedAt = now
        console.warn(`[HERKUNFT] Obergrenze von ${REPORT_MAX_KEYS} Meldungen je Stunde erreicht; weitere Kombinationen stehen bis dahin nicht im Log`)
      }
      return
    }
  }
  const repeats = known ? known.repeats : 0
  reports.set(key, { at: now, repeats: 0 })
  // Als fertiger Text: index.js setzt vor jede Zeile die Uhrzeit, Platzhalter
  // eines Format-Strings würden dann nicht mehr ersetzt. Die eingesetzten
  // Werte sind oben auf feste Formen gekürzt und enthalten kein "%".
  const more = repeats > 0 ? ` (seit der letzten Meldung ${repeats} weitere)` : ''
  console.warn(`[HERKUNFT] ${action}: ${method} ${area}, Sec-Fetch-Site ${site}, Origin ${origin}${more}`)
}

export function requireOwnOriginForApi(req, res, next) {
  // Hängt an /api: req.path beginnt hinter "/api". /api/auth hat seine eigene,
  // nicht abschaltbare Prüfung (app.js).
  if (req.path === '/auth' || req.path.startsWith('/auth/')) return next()
  if (isOwnOrigin(req)) return next()
  if (isApiOriginCheckLogOnly()) {
    reportForeignOrigin(req, 'nur protokolliert')
    return next()
  }
  reportForeignOrigin(req, 'abgelehnt')
  res.status(403).json({ error: 'Diese Anfrage kommt nicht aus der App.' })
}
