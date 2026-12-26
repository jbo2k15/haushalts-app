// Schutz für die zwei Routen, die das Sitzungs-Cookie lesen (/refresh und
// /logout, siehe routes/auth.js): Sie nehmen nur Anfragen an, die von der App
// selbst kommen. Dieselbe Prüfung steht vor allen Routen unter /api/auth
// (app.js), dort aus einem zweiten Grund: Abgelehntes soll die Anfragegrenzen
// nicht aufbrauchen.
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
