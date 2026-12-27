import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import authRoutes from './routes/auth.js'
import { requireOwnOrigin, requireOwnOriginForApi } from './middleware/origin.js'
import taskRoutes from './routes/tasks.js'
import userRoutes from './routes/users.js'
import releaseNotesRoutes from './routes/release-notes.js'
import weatherRoutes from './routes/weather.js'
import wasteRoutes from './routes/waste.js'
import storageRoutes from './routes/storage.js'
import pausesRoutes from './routes/pauses.js'
import fairnessRoutes from './routes/fairness.js' // Fairness-Statistik
import displayRoutes from './routes/display.js' // Familien-Display
import dutyRoutes from './routes/duty.js' // Dienstplan-Kalender: Meldestatus
import { requireAuth } from './middleware/auth.js'
import { addSSEClient, removeSSEClient } from './lib/sse.js'
import { issueTicket, consumeTicket } from './lib/sseTickets.js'
import prisma from './lib/prisma.js'
import { isProfile } from './lib/profiles.js'

export function createApp() {
  const app = express()

  app.set('trust proxy', 1)

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameSrc: ["'none'"],
      },
    },
  }))
  app.use(cors({ origin: process.env.FRONTEND_URL, credentials: true }))
  // Cookies liest die App bewusst nicht für alle Routen ein: Angemeldet ist,
  // wer das Token im Authorization-Kopf mitschickt. Das einzige Cookie (für die
  // Sitzungserneuerung) werten nur zwei Routen in routes/auth.js aus.
  app.use(express.json({ limit: '100kb' }))
  // Express 5 lässt req.body auf undefined, wenn eine Anfrage keinen (JSON-)
  // Inhalt mitbringt. Routen, die `const { x } = req.body` schreiben, würden
  // dann mit einem TypeError und damit 500 antworten statt mit ihrer eigenen
  // 400/401-Prüfung. Ein leeres Objekt lässt jede Route ihre Felder selbst
  // als "fehlt" erkennen.
  app.use((req, _res, next) => {
    if (req.body === undefined) req.body = {}
    next()
  })

  // Vor den Anfragegrenzen: Was die Herkunftsprüfung ablehnt, soll nicht
  // mitzählen. Die Grenzen zählen je IP; sonst könnte eine beliebige Webseite
  // den Browser eines Nutzers elfmal /login oder 30-mal /refresh aufrufen
  // lassen, und der ganze Haushalt (eine gemeinsame IP) käme bis zu einer
  // Stunde nicht mehr an Anmeldung, Erneuerung oder Passwort-Rücksetzung.
  // Gilt für alles unter /api/auth: Diese Routen ruft nur die App selbst auf
  // (oder ein Skript ohne Browser, das durchläuft). An /refresh und /logout
  // steht die Prüfung zusätzlich an den Routen selbst (routes/auth.js), weil
  // dort das Cookie gelesen wird und das nicht von dieser Zeile abhängen soll.
  app.use('/api/auth', requireOwnOrigin)
  // Dieselbe Prüfung vor allen übrigen Routen, damit eine fremde Seite auch
  // die allgemeine Grenze unten nicht aufbrauchen kann. Getrennt von der Zeile
  // darüber, weil sie sich mit API_ORIGIN_CHECK=log auf "nur protokollieren"
  // stellen lässt (Rücksprung, siehe middleware/origin.js); die Prüfung vor
  // /api/auth bleibt davon unberührt.
  app.use('/api', requireOwnOriginForApi)

  // Rate limiting — disabled in tests to avoid interference
  if (process.env.NODE_ENV !== 'test') {
    const limiter = (max, windowMs, message) => rateLimit({
      windowMs, max, message: { error: message }, standardHeaders: true, legacyHeaders: false,
    })
    // Höher als früher: mehrere Haushaltsmitglieder teilen sich oft dieselbe NAT-IP,
    // dazu kommen 30s-Polling + SSE-Reconnects pro offenem Tab.
    app.use('/api/', limiter(1500, 15 * 60 * 1000, 'Zu viele Anfragen. Bitte warte 15 Minuten.'))
    // Die engen Grenzen der Anmelde-Routen zählen nur POST; etwas anderes
    // kennen diese Routen nicht (GET und andere Methoden enden im 404 und
    // zählen weiter auf die allgemeine Grenze oben). Grund: Ohne https schickt ein Browser
    // bei einem eingebetteten Bild weder Sec-Fetch-Site noch Origin, die
    // Herkunftsprüfung hält das für ein Skript und lässt es durch. Eine fremde
    // Seite könnte sonst mit elf Bild-Adressen die Anmeldung sperren.
    const postLimiter = (max, windowMs, message) => rateLimit({
      windowMs, max, message: { error: message }, standardHeaders: true, legacyHeaders: false,
      skip: req => req.method !== 'POST',
    })
    app.use('/api/auth/login',           postLimiter(10, 15 * 60 * 1000, 'Zu viele Anmeldeversuche. Bitte warte 15 Minuten.'))
    app.use('/api/auth/register',        postLimiter(5,  60 * 60 * 1000, 'Zu viele Registrierungsversuche. Bitte warte eine Stunde.'))
    app.use('/api/auth/forgot-password', postLimiter(5,  60 * 60 * 1000, 'Zu viele Anfragen. Bitte warte eine Stunde.'))
    app.use('/api/auth/reset-password',  postLimiter(5,  15 * 60 * 1000, 'Zu viele Anfragen. Bitte warte 15 Minuten.'))
    app.use('/api/auth/change-password', postLimiter(5,  15 * 60 * 1000, 'Zu viele Anfragen. Bitte warte 15 Minuten.'))
    app.use('/api/auth/refresh',         postLimiter(30, 15 * 60 * 1000, 'Zu viele Anfragen. Bitte warte 15 Minuten.'))
    app.use('/api/auth/logout',          postLimiter(20, 15 * 60 * 1000, 'Zu viele Anfragen. Bitte warte 15 Minuten.'))
  }

  app.use('/api/auth', authRoutes)
  app.use('/api/tasks', taskRoutes)
  app.use('/api/users', userRoutes)
  app.use('/api/release-notes', releaseNotesRoutes)
  app.use('/api/weather', weatherRoutes)
  app.use('/api/waste', wasteRoutes)
  app.use('/api/storage', storageRoutes)
  app.use('/api/pauses', pausesRoutes)
  app.use('/api/fairness', fairnessRoutes) // Fairness-Statistik
  app.use('/api/display', displayRoutes) // Familien-Display
  app.use('/api/duty', dutyRoutes) // Dienstplan-Kalender: Meldestatus

  // Kurzlebiges Einmal-Ticket für die SSE-Verbindung ausgeben. requireAuth
  // stellt sicher, dass nur freigeschaltete Nutzer ohne offenen Passwortwechsel
  // ein Ticket erhalten. Das Ticket (statt des Access-Tokens) wandert gleich in
  // die EventSource-URL - siehe Hinweis am /api/events-Handler.
  app.get('/api/events/ticket', requireAuth, (req, res) => {
    res.json({ ticket: issueTicket(req.user.id) })
  })

  app.get('/api/events', async (req, res) => {
    // Auth über ein kurzlebiges Einmal-Ticket im Query-String statt über den
    // Access-Token: EventSource kann keine Header setzen, und Werte in der URL
    // können über Browser-History/Referer/Proxy-Logs leaken. Ein Ticket ist
    // nur ~30 s gültig und einmal einlösbar, minimiert das Leak-Risiko also.
    const userId = consumeTicket(req.query.ticket)
    if (!userId) return res.status(401).end()
    try {
      // Zustand beim Verbindungsaufbau erneut prüfen (das Ticket wurde bis zu
      // 30 s vorher ausgestellt): Freischaltung könnte entzogen oder ein
      // Passwortwechsel erzwungen worden sein.
      const user = await prisma.user.findUnique({ where: { id: userId } })
      if (!user || !user.approved || isProfile(user)) return res.status(401).end()
      if (user.mustChangePassword) return res.status(403).end()
    } catch {
      return res.status(401).end()
    }
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' })
    res.flushHeaders()
    res.write('event: connected\ndata: {}\n\n')
    addSSEClient(res)
    const keepalive = setInterval(() => { try { res.write(': keepalive\n\n') } catch { clearInterval(keepalive) } }, 25000)
    req.on('close', () => { clearInterval(keepalive); removeSSEClient(res) })
  })

  app.get('/api/vapid-public-key', requireAuth, (req, res) => {
    res.json({ key: process.env.VAPID_PUBLIC_KEY })
  })

  app.get('/api/health', async (req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`
      res.json({ status: 'ok' })
    } catch {
      res.status(503).json({ status: 'error', reason: 'database unavailable' })
    }
  })

  // Express erkennt einen Fehler-Handler an genau vier Parametern; der vierte
  // wird nicht gebraucht, muss aber dastehen.
  app.use((err, req, res, _next) => {
    const status = err.status || err.statusCode || 500
    // Fester erster Text ohne Platzhalter, die Werte der Anfrage folgen als
    // eigene Argumente. Ein Format-String ("%s %s →") kam im Betrieb
    // unausgefüllt im Log an: index.js setzt vor jede Zeile die Uhrzeit, der
    // Format-String stand dadurch nicht mehr an erster Stelle. So löst auch
    // ein "%" im Pfad nichts aus, mit und ohne Uhrzeit davor.
    if (status >= 500) console.error('Serverfehler:', req.method, req.path, '→', err.message)
    // Body-Parser-/Framework-Fehler (kaputtes JSON, zu großer Body, …) tragen
    // ein err.type und würden sonst interne Meldungen wie "Unexpected token o
    // in JSON at position 1" nach außen geben. Für die geben wir eine generische
    // Meldung zurück; anwendungseigene 4xx-Meldungen bleiben erhalten.
    const isParserError = typeof err.type === 'string'
    const message =
      status >= 500 ? 'Interner Serverfehler'
      : isParserError ? 'Ungültige Anfrage'
      : err.message
    res.status(status).json({ error: message })
  })

  return app
}
