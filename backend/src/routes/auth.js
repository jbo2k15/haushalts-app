import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import cookieParser from 'cookie-parser'
import { requireOwnOrigin } from '../middleware/origin.js'
import { randomUUID, createHash } from 'crypto'
import prisma from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'
import { sendPasswordResetEmail } from '../services/email.js'
import { recordFailedLogin } from '../lib/loginMonitor.js'
import { sendPushToAdmins } from '../services/push.js'
import { isRegistrationEnabled } from '../lib/appSettings.js'
import { isProfile } from '../lib/profiles.js'

const router = Router()

const BCRYPT_ROUNDS = 12
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

// Name und Geltungsbereich des Sitzungs-Cookies.
//
// In Produktion heißt es "__Host-refresh_token". Das Präfix ist eine Zusage
// des Browsers: Er nimmt ein solches Cookie nur über https, ohne Domain-Angabe
// und mit Path=/ an. Eine andere Subdomain derselben Domain kann der App damit
// kein eigenes Cookie gleichen Namens unterschieben. Ohne das Präfix ging das:
// Der Browser schickte dann beide, die Erneuerung scheiterte, bis das fremde
// Cookie wieder weg war.
// Preis: Path=/ statt /api/auth, das Cookie geht also bei jeder Anfrage an
// die App mit. Gelesen wird es weiter nur an /refresh und /logout.
//
// Ohne https (Entwicklung, Tests) lehnen Browser das Präfix ab; dort bleibt es
// beim alten Namen und Pfad.
const LEGACY_COOKIE = { name: 'refresh_token', path: '/api/auth' }

export function refreshCookie(isProduction = process.env.NODE_ENV === 'production') {
  const base = { httpOnly: true, sameSite: 'strict' }
  return isProduction
    ? { name: '__Host-refresh_token', options: { ...base, secure: true, path: '/' } }
    : { name: LEGACY_COOKIE.name, options: { ...base, secure: false, path: LEGACY_COOKIE.path } }
}

function setRefreshCookie(res, token) {
  const { name, options } = refreshCookie()
  res.cookie(name, token, { ...options, maxAge: SEVEN_DAYS_MS })
}

function readRefreshCookie(req) {
  return req.cookies?.[refreshCookie().name]
}

// Räumt auch das Cookie unter dem alten Namen weg, das Browser aus der Zeit
// vor der Umstellung noch bis zu sieben Tage mitschicken.
function clearRefreshCookie(res) {
  const { name, options } = refreshCookie()
  res.clearCookie(name, options)
  if (name !== LEGACY_COOKIE.name) res.clearCookie(LEGACY_COOKIE.name, { path: LEGACY_COOKIE.path })
}

// Das Sitzungs-Cookie lesen nur /refresh und /logout; alle anderen Routen der
// App bekommen gar keine Cookies zu sehen und können sich deshalb auch nicht
// versehentlich darauf verlassen. Angemeldet ist dort, wer das Token im
// Authorization-Kopf mitschickt, und das kennt eine andere Seite nicht.
// Für die zwei Routen hier gilt: Von einer fremden Site schickt der Browser
// das Cookie nicht mit (SameSite=Strict). Das schützt nicht vor einer anderen
// Subdomain derselben Domain; dagegen steht requireOwnOrigin vor beiden Routen
// (middleware/origin.js): Es lässt nur Anfragen durch, die laut Browser von
// der App selbst kommen.
const readCookies = cookieParser()

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && EMAIL_REGEX.test(email)
}

function validatePassword(pw) {
  // Typprüfung zuerst: Eine Liste oder ein Objekt hätte ebenfalls eine Länge
  // bzw. ließe sich von den Regex-Tests in Text umwandeln und käme so bis zu
  // bcrypt.hash(), das dann mit einem 500 abbricht.
  if (typeof pw !== 'string' || pw.length < 10) return 'Passwort muss mindestens 10 Zeichen haben'
  if (pw.length > 64) return 'Passwort darf maximal 64 Zeichen haben'
  if (!/[A-Z]/.test(pw)) return 'Passwort muss mindestens einen Großbuchstaben enthalten'
  if (!/[a-z]/.test(pw)) return 'Passwort muss mindestens einen Kleinbuchstaben enthalten'
  if (!/[0-9]/.test(pw)) return 'Passwort muss mindestens eine Zahl enthalten'
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Passwort muss mindestens ein Sonderzeichen enthalten'
  return null
}

function signAccessToken(userId) {
  return jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '15m' })
}

async function issueRefreshToken(userId, res) {
  await prisma.refreshToken.deleteMany({ where: { userId } })
  const token = randomUUID()
  const expiresAt = new Date(Date.now() + SEVEN_DAYS_MS)
  await prisma.refreshToken.create({ data: { userId, token: hashToken(token), expiresAt } })
  setRefreshCookie(res, token)
}

// Öffentlich (ohne Login): die Anmeldeseite muss wissen, ob sie den
// "Registrieren"-Link zeigen darf. Verrät nichts, was ein POST /register nicht
// ohnehin verraten würde. Umgeschaltet wird per PUT /api/users/registration
// (nur Admins, siehe routes/users.js).
router.get('/config', async (req, res) => {
  res.json({ registrationEnabled: await isRegistrationEnabled() })
})

router.post('/register', async (req, res) => {
  // Selbst-Registrierung ist standardmäßig AUS (siehe lib/appSettings.js).
  if (!(await isRegistrationEnabled())) return res.status(404).json({ error: 'Registrierung ist deaktiviert' })

  const { email, password, name, website } = req.body ?? {}
  // Honeypot: unsichtbares Feld, das nur Bots ausfüllen. Vorgetäuschter Erfolg, kein Account angelegt.
  if (website) return res.json({ message: 'Registrierung erfolgreich. Warte auf Freischaltung durch einen Admin.' })

  if (!email || !password || !name) return res.status(400).json({ error: 'Alle Felder sind erforderlich' })
  // Typprüfung vor name.trim()/Regex-Tests: ein Objekt/Array/eine Zahl würde
  // sonst eine TypeError-Exception und damit einen 500 auslösen statt 400.
  if (typeof name !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'Ungültige Eingabe' })
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' })
  if (name.trim().length === 0 || name.length > 100) return res.status(400).json({ error: 'Name muss zwischen 1 und 100 Zeichen lang sein' })
  const pwError = validatePassword(password)
  if (pwError) return res.status(400).json({ error: pwError })

  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
  if (existing) {
    // Enumerierungssicher: KEINE abweichende Antwort (früher 409), die verrät,
    // ob die Adresse bereits registriert ist. Es wird kein zweiter Account
    // angelegt; wir geben dieselbe generische Erfolgsmeldung wie unten zurück
    // und verbrennen mit einem bcrypt.hash ungefähr denselben Zeitaufwand wie
    // der echte Pfad, damit auch die Antwortzeit nichts verrät (Timing-Enum).
    await bcrypt.hash(password, BCRYPT_ROUNDS)
    return res.json({ message: 'Registrierung erfolgreich. Warte auf Freischaltung durch einen Admin.' })
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS)
  await prisma.user.create({
    data: { email: email.toLowerCase(), passwordHash, name, role: 'user', approved: false },
  })

  // Admins per Push informieren, damit eine neue (auch unerwartete)
  // Registrierung nicht unbemerkt bleibt. Bewusst NICHT awaited: der variable
  // Push-Versand würde sonst die Antwortzeit gegenüber dem "E-Mail existiert
  // bereits"-Pfad verlängern (Timing-Enumeration, siehe oben). Der Name ist
  // Fremdeingabe - gekürzt, und Benachrichtigungen rendern nur Text.
  sendPushToAdmins({
    title: 'Neue Registrierung',
    body: `${name.trim().slice(0, 40)} wartet auf Freischaltung (Verwaltung → Nutzer).`,
  }).catch(err => console.error('[Push] Admin-Hinweis zur Registrierung fehlgeschlagen:', err.message))

  res.json({ message: 'Registrierung erfolgreich. Warte auf Freischaltung durch einen Admin.' })
})

// Dummy hash for timing-safe login (prevents user enumeration via response time)
const DUMMY_HASH = await bcrypt.hash('dummy-timing-protection', BCRYPT_ROUNDS)

// Per-Account-Lockout (TODO.md "L1"), ergaenzt den IP-basierten Rate-Limiter
// in app.js: der IP-Limiter sperrt bei geteiltem NAT (ein Haushalt, eine
// oeffentliche IP) versehentlich alle Mitbewohner gemeinsam aus, wenn sich
// nur einer vertippt. Dieser Zaehler sperrt stattdessen gezielt nur das
// betroffene Konto. Schwelle niedriger als das IP-Limit (5 statt 10), da er
// auf ein einzelnes Konto zielt statt auf die gesamte Anfrage-Last einer IP.
const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_MS = 15 * 60 * 1000

router.post('/login', async (req, res) => {
  const { email, password } = req.body
  // Muss typgeprüft werden, bevor email.toLowerCase() aufgerufen wird - ein
  // Nicht-String (Objekt/Array/Zahl) würde sonst eine TypeError-Exception und
  // damit einen 500 auslösen statt eines sauberen 401.
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return res.status(401).json({ error: 'Ungültige Anmeldedaten' })
  }
  // Profile (ohne Anmeldung) werden wie eine unbekannte Adresse behandelt:
  // gleiche Antwort, gleicher Zeitaufwand, kein Lockout-Zaehler.
  const found = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
  const user = isProfile(found) ? null : found

  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000)
    return res.status(429).json({ error: `Zu viele fehlgeschlagene Anmeldeversuche für dieses Konto. Bitte warte ${minutes} Minute${minutes === 1 ? '' : 'n'}.` })
  }

  // Always run bcrypt compare to prevent timing-based user enumeration
  const hash = user?.passwordHash ?? DUMMY_HASH
  const valid = await bcrypt.compare(password ?? '', hash)

  if (!user || !valid) {
    // req.ip: Client-IP laut 'trust proxy' (app.js) bzw. X-Forwarded-For von nginx.
    recordFailedLogin({ ip: req.ip, email, knownUser: !!user })
    if (user) {
      // failedLoginAttempts wird beim Sperren auf 0 zurückgesetzt (siehe
      // shouldLock unten), daher zählt der erste Fehlversuch nach Ablauf
      // eines Lockouts wieder bei 1 an - kein separater Reset-Job nötig.
      const attempts = user.failedLoginAttempts + 1
      const shouldLock = attempts >= MAX_FAILED_ATTEMPTS
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: shouldLock ? 0 : attempts,
          lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_MS) : null,
        },
      })
    }
    return res.status(401).json({ error: 'Ungültige Anmeldedaten' })
  }
  if (!user.approved) return res.status(403).json({ error: 'Dein Account wurde noch nicht freigeschaltet' })

  await prisma.user.update({ where: { id: user.id }, data: { lastActiveAt: new Date(), failedLoginAttempts: 0, lockedUntil: null } })
  await issueRefreshToken(user.id, res)
  const accessToken = signAccessToken(user.id)

  res.json({
    token: accessToken,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, mustChangePassword: user.mustChangePassword, vacationMode: user.vacationMode, hasSeenSwipeTip: user.hasSeenSwipeTip, notifyOnWeatherSkip: user.notifyOnWeatherSkip },
  })
})

router.post('/refresh', requireOwnOrigin, readCookies, async (req, res) => {
  const token = readRefreshCookie(req)
  if (!token) {
    // Nur ein Cookie unter dem alten Namen: gilt nicht mehr. Stammt es von
    // der App aus der Zeit vor der Umstellung, räumt die Löschzeile es weg;
    // ein von einer Nachbar-Subdomain gesetztes trägt eine Domain-Angabe und
    // bleibt im Browser liegen, wird hier aber nie gelesen.
    if (req.cookies?.[LEGACY_COOKIE.name]) clearRefreshCookie(res)
    return res.status(401).json({ error: 'Kein Refresh-Token' })
  }

  const stored = await prisma.refreshToken.findUnique({ where: { token: hashToken(token) } })
  if (!stored || new Date() > stored.expiresAt) {
    clearRefreshCookie(res)
    return res.status(401).json({ error: 'Session abgelaufen' })
  }

  const user = await prisma.user.findUnique({ where: { id: stored.userId } })
  if (!user || !user.approved || isProfile(user)) {
    clearRefreshCookie(res)
    return res.status(401).json({ error: 'Nicht autorisiert' })
  }

  await issueRefreshToken(user.id, res)
  const accessToken = signAccessToken(user.id)

  res.json({
    token: accessToken,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, mustChangePassword: user.mustChangePassword, vacationMode: user.vacationMode, hasSeenSwipeTip: user.hasSeenSwipeTip, notifyOnWeatherSkip: user.notifyOnWeatherSkip },
  })
})

router.post('/logout', requireOwnOrigin, readCookies, async (req, res) => {
  const token = readRefreshCookie(req)
  if (token) {
    await prisma.refreshToken.deleteMany({ where: { token: hashToken(token) } })
  }
  clearRefreshCookie(res)
  res.json({ message: 'Abgemeldet' })
})

router.get('/me', requireAuth, async (req, res) => {
  const { id, email, name, role, mustChangePassword, hasSeenSwipeTip } = req.user
  res.json({ id, email, name, role, mustChangePassword, hasSeenSwipeTip })
})

router.post('/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body
  if (!currentPassword || typeof currentPassword !== 'string') {
    return res.status(400).json({ error: 'Aktuelles Passwort fehlt' })
  }
  const pwError = validatePassword(newPassword)
  if (pwError) return res.status(400).json({ error: pwError })

  const valid = await bcrypt.compare(currentPassword, req.user.passwordHash)
  if (!valid) return res.status(401).json({ error: 'Aktuelles Passwort ist falsch' })

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS)
  await prisma.user.update({ where: { id: req.user.id }, data: { passwordHash, mustChangePassword: false } })
  await prisma.refreshToken.deleteMany({ where: { userId: req.user.id } })
  clearRefreshCookie(res)

  res.json({ message: 'Passwort geändert' })
})

router.post('/forgot-password', async (req, res) => {
  const { email } = req.body
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' })

  const foundUser = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
  // Profile haben kein Passwort und keine zustellbare Adresse.
  const user = isProfile(foundUser) ? null : foundUser
  if (!user) {
    // Timing-safe: burn roughly the same time as the real path (token hashing + DB writes)
    // would take, so response time doesn't reveal whether the email is registered.
    await bcrypt.compare('dummy-timing-protection', DUMMY_HASH)
    return res.json({ message: 'Falls die E-Mail existiert, wurde ein Link gesendet.' })
  }

  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } })
  const token = randomUUID()
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
  await prisma.passwordResetToken.create({ data: { userId: user.id, token: hashToken(token), expiresAt } })

  const resetLink = `${process.env.FRONTEND_URL}/reset-password?token=${token}`
  // Fire-and-forget: der Token ist bereits persistiert (ein transienter
  // SMTP-Fehler soll keinen 500 auslösen, der Nutzer kann es neu versuchen).
  // Bewusst NICHT awaited - der variable SMTP-Versand würde sonst die
  // Antwortzeit des realen Pfads gegenüber dem Fake-Pfad verlängern und so
  // verraten, ob die Adresse existiert (Timing-Enumeration).
  sendPasswordResetEmail(user.email, user.name, resetLink).catch(() => {})

  res.json({ message: 'Falls die E-Mail existiert, wurde ein Link gesendet.' })
})

router.post('/reset-password', async (req, res) => {
  const { token, newPassword } = req.body
  if (typeof token !== 'string' || !token) return res.status(400).json({ error: 'Link ungültig oder abgelaufen' })
  const pwErr = validatePassword(newPassword)
  if (pwErr) return res.status(400).json({ error: pwErr })

  const hashedToken = hashToken(token)
  // Atomic claim: mark used before any other work to prevent race-condition double-use
  const claimed = await prisma.passwordResetToken.updateMany({
    where: { token: hashedToken, used: false, expiresAt: { gt: new Date() } },
    data: { used: true },
  })
  if (claimed.count === 0) {
    return res.status(400).json({ error: 'Link ungültig oder abgelaufen' })
  }
  const resetToken = await prisma.passwordResetToken.findUnique({ where: { token: hashedToken } })

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS)
  await prisma.user.update({ where: { id: resetToken.userId }, data: { passwordHash, mustChangePassword: false } })
  await prisma.refreshToken.deleteMany({ where: { userId: resetToken.userId } })
  await prisma.passwordResetToken.delete({ where: { token: hashedToken } })

  res.json({ message: 'Passwort erfolgreich geändert' })
})

export default router
