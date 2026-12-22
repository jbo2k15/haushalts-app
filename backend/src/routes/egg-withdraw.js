import express, { Router } from 'express'
import { randomUUID } from 'crypto'
import { rateLimit } from 'express-rate-limit'
import {
  eggWithdrawConfig, withdrawKeyMatches, withdrawEggs, cancelEggWithdrawal,
  VORGANG_RE, MAX_MENGE,
} from '../services/egg-withdraw.js'

// Entnahme-Schnittstelle für die Hühner-App (huhn-support #8), eingehängt
// unter /api/partner/eier - in app.js bewusst VOR dem allgemeinen JSON-Parser,
// damit hier die eigene Grenze von 1 KB gilt und jede Antwort eine
// X-Request-ID trägt. Grenzen und Vertrag: services/egg-withdraw.js und
// SCHNITTSTELLE-EIERBESTAND.md.
//
// Reihenfolge: Hauptschalter (404) -> Limit (429) -> Schlüssel (401) -> alles
// andere. Ohne gültigen Schlüssel wird kein Inhalt gelesen.

const router = Router()
export const MAX_BODY_BYTES = 1024
export const RATE_WINDOW_MS = 10 * 60 * 1000
export const RATE_LIMIT = 30

router.use((req, res, next) => {
  res.set('X-Request-ID', randomUUID())
  res.set('Cache-Control', 'no-store')
  const config = eggWithdrawConfig()
  if (!config) return res.status(404).json({ fehler: 'nicht_gefunden' })
  req.eggWithdraw = config
  next()
})

// Je Absenderadresse, damit Fremde das Limit der Hühner-App nicht aufbrauchen
// können. In Tests aus (alle Testdateien teilen sich eine Adresse), außer ein
// Test schaltet es mit EGG_WITHDRAW_TEST_LIMIT=true gezielt ein.
router.use(rateLimit({
  windowMs: RATE_WINDOW_MS,
  limit: RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  message: { fehler: 'zu_viele_anfragen' },
  skip: () => process.env.NODE_ENV === 'test' && process.env.EGG_WITHDRAW_TEST_LIMIT !== 'true',
}))

router.use((req, res, next) => {
  const header = req.headers.authorization
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!withdrawKeyMatches(req.eggWithdraw, token)) return res.status(401).json({ fehler: 'nicht_autorisiert' })
  next()
})

function send(res, result) {
  if (result.retryAfter) res.set('Retry-After', String(result.retryAfter))
  res.status(result.http).json(result.body)
}

function requireJson(req, res, next) {
  if (!req.is('application/json')) return res.status(415).json({ fehler: 'kein_json' })
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return res.status(413).json({ fehler: 'zu_gross' })
  next()
}

router.post('/entnahmen', requireJson, express.json({ limit: MAX_BODY_BYTES }), async (req, res) => {
  const body = req.body
  const invalid = hinweis => res.status(400).json({ fehler: 'ungueltig', hinweis })
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid('JSON-Objekt erwartet')
  // Nur die beiden vereinbarten Felder - insbesondere keine Personenangaben.
  const extra = Object.keys(body).filter(key => key !== 'vorgang' && key !== 'menge')
  if (extra.length) return invalid('nur vorgang und menge erlaubt')
  const { vorgang, menge } = body
  if (typeof vorgang !== 'string' || !VORGANG_RE.test(vorgang)) return invalid('vorgang: 16 bis 64 Zeichen aus A-Z a-z 0-9 . _ : -')
  if (!Number.isInteger(menge) || menge < 1 || menge > MAX_MENGE) return invalid(`menge: ganze Zahl von 1 bis ${MAX_MENGE}`)
  send(res, await withdrawEggs(req.eggWithdraw, { vorgang, menge }))
})

router.post('/entnahmen/:vorgang/storno', async (req, res) => {
  const { vorgang } = req.params
  if (!VORGANG_RE.test(vorgang)) return res.status(400).json({ fehler: 'ungueltig', hinweis: 'vorgang: 16 bis 64 Zeichen aus A-Z a-z 0-9 . _ : -' })
  send(res, await cancelEggWithdrawal(req.eggWithdraw, vorgang))
})

// Andere Methoden auf den bekannten Pfaden.
const methodNotAllowed = (req, res) => res.set('Allow', 'POST').status(405).json({ fehler: 'methode_nicht_erlaubt' })
router.all('/entnahmen', methodNotAllowed)
router.all('/entnahmen/:vorgang/storno', methodNotAllowed)

router.use((req, res) => res.status(404).json({ fehler: 'nicht_gefunden' }))

// Eigene Fehlerbehandlung: Antworten im Format der Schnittstelle, ohne interne
// Meldungen des Parsers.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ fehler: 'zu_gross' })
  const status = err?.status || err?.statusCode
  if (status >= 400 && status < 500) return res.status(400).json({ fehler: 'ungueltig', hinweis: 'JSON nicht lesbar' })
  console.error('Eier-Entnahme: interner Fehler:', err?.message)
  res.status(500).json({ fehler: 'intern' })
})

export default router
