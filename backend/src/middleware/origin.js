// Schutz für die zwei Routen, die das Sitzungs-Cookie lesen (/refresh und
// /logout, siehe routes/auth.js): Sie nehmen nur Anfragen an, die von der App
// selbst kommen.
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
// Wer keinen der beiden Kopfzeilen schickt, ist kein Browser (Skript, Test,
// Überwachung). Ohne Browser gibt es kein CSRF, und ohne Cookie bewirken die
// Routen nichts; solche Anfragen laufen deshalb durch.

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

  // Ohne Sec-Fetch-Site: unverschlüsselt im Heimnetz oder ein alter Browser.
  // Dann entscheidet Origin; nginx reicht den Host unverändert durch.
  if (!origin) return true
  return isFrontend || (hostOf(origin) !== null && hostOf(origin) === req.get('host'))
}

export function requireOwnOrigin(req, res, next) {
  if (isOwnOrigin(req)) return next()
  res.status(403).json({ error: 'Diese Anfrage kommt nicht aus der App.' })
}
