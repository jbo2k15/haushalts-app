import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import { format } from 'util'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import prisma from '../../src/lib/prisma.js'
import { readFileSync } from 'fs'
import { createApp } from '../../src/app.js'
import { API_AREAS } from '../../src/middleware/origin.js'

// Herkunftsprüfung vor allen Routen unter /api, die nicht zu /api/auth gehören
// (requireOwnOriginForApi). Die Prüfung unter /api/auth selbst steht in
// tests/routes/auth.test.js; dass Abgelehntes die Anfragegrenzen nicht
// aufbraucht, in tests/routes/rate-limit.test.js.

const app = createApp()
const JWT_SECRET = process.env.JWT_SECRET
const FRONTEND = 'http://localhost:3000' // FRONTEND_URL aus vitest.config.js
const FOREIGN = { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://boese.example.org' }
const NEIGHBOUR = { 'Sec-Fetch-Site': 'same-site', Origin: 'https://nachbar.example.com' }
const MESSAGE = 'Diese Anfrage kommt nicht aus der App.'

let warn
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => {
  warn.mockRestore()
  vi.useRealTimers()
  delete process.env.API_ORIGIN_CHECK
  delete process.env.DISPLAY_API_ENABLED
})

async function createUser(overrides = {}) {
  return prisma.user.create({
    data: {
      email: `o-${Math.random().toString(36).slice(2)}@test.com`,
      passwordHash: await bcrypt.hash('Test1234!x', 4),
      name: 'Nutzer',
      role: 'user',
      approved: true,
      ...overrides,
    },
  })
}

function authHeader(userId) {
  return { Authorization: `Bearer ${jwt.sign({ userId }, JWT_SECRET, { expiresIn: '15m' })}` }
}

// Jede Zeile des Logs so, wie console.warn sie nach dem Einsetzen der Werte
// schreibt.
function logLines() {
  return warn.mock.calls
    .filter(args => String(args[0]).startsWith('[HERKUNFT]'))
    .map(args => format(...args))
}

describe('Herkunftsprüfung vor allen übrigen Routen unter /api', () => {
  it.each([
    ['get', '/api/health'],
    ['get', '/api/tasks'],
    ['post', '/api/tasks/admin'],
    ['put', '/api/users/me'],
    ['delete', '/api/users/irgendwer'],
    ['get', '/api/storage/locations'],
    ['get', '/api/display/overview'],
    ['get', '/api/events'],
    ['get', '/api/vapid-public-key'],
    ['get', '/api/gibt-es-nicht'],
  ])('%s %s lehnt fremde Seite und Nachbar-Subdomain mit 403 ab', async (method, path) => {
    for (const headers of [FOREIGN, NEIGHBOUR]) {
      const res = await request(app)[method](path).set(headers).send({})
      expect(res.status).toBe(403)
      expect(res.body.error).toBe(MESSAGE)
    }
  })

  // Mit gültigem Token: Die Prüfung steht vor der Anmeldung, eine fremde Seite
  // kommt auch dann nicht durch. (Ein Browser gäbe ihr das Token ohnehin nicht.)
  it('lehnt eine fremde Seite auch mit gültigem Token ab und führt nichts aus', async () => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).post('/api/tasks/admin').set({ ...authHeader(admin.id), ...FOREIGN })
      .send({ title: 'Von fremder Seite', type: 'daily' })
    expect(res.status).toBe(403)
    expect(await prisma.task.count()).toBe(0)
  })

  it.each([
    ['die App selbst (same-origin)', { 'Sec-Fetch-Site': 'same-origin' }],
    ['vom Nutzer ausgelöst (none)', { 'Sec-Fetch-Site': 'none' }],
    ['Großschreibung im Kopfwert', { 'Sec-Fetch-Site': 'Same-Origin' }],
    ['getrenntes Frontend unter FRONTEND_URL', { 'Sec-Fetch-Site': 'same-site', Origin: FRONTEND }],
    ['ohne Sec-Fetch-Site, Origin ist FRONTEND_URL', { Origin: FRONTEND }],
    ['kein Browser: weder Sec-Fetch-Site noch Origin', {}],
  ])('lässt durch: %s', async (_label, headers) => {
    const user = await createUser()
    const health = await request(app).get('/api/health').set(headers)
    expect(health.status).toBe(200)
    const tasks = await request(app).get('/api/tasks').set({ ...authHeader(user.id), ...headers })
    expect(tasks.status).toBe(200)
    expect(logLines()).toEqual([])
  })

  // Heimnetz ohne https: Der Browser schickt kein Sec-Fetch-Site, bei POST aber
  // Origin. Der Host der Seite ist der Host der Anfrage.
  it('lässt im Heimnetz ohne https die eigene Adresse durch und lehnt eine andere ab', async () => {
    const admin = await createUser({ role: 'admin' })
    const own = await request(app).post('/api/tasks/admin')
      .set({ ...authHeader(admin.id), Host: 'haushalt.test', Origin: 'http://haushalt.test' })
      .send({ title: 'Aus dem Heimnetz', type: 'daily' })
    expect(own.status).toBe(200)
    const other = await request(app).post('/api/tasks/admin')
      .set({ ...authHeader(admin.id), Host: 'haushalt.test', Origin: 'http://anderes-geraet.test' })
      .send({ title: 'Von nebenan', type: 'daily' })
    expect(other.status).toBe(403)
    expect(await prisma.task.count()).toBe(1)
  })

  // Das Familien-Display braucht keine Ausnahme: Home Assistant fragt ohne
  // Browser an und schickt deshalb keine der beiden Kopfzeilen.
  it('lässt das Familien-Display ohne Browser-Kopfzeilen durch', async () => {
    process.env.DISPLAY_API_ENABLED = 'true'
    const admin = await createUser({ role: 'admin' })
    const created = await request(app).post('/api/display/tokens').set(authHeader(admin.id)).send({ name: 'Wanddisplay' })
    expect(created.status).toBe(201)
    const key = { Authorization: `Bearer ${created.body.token}` }

    const overview = await request(app).get('/api/display/overview').set(key)
    expect(overview.status).toBe(200)

    const fromBrowserElsewhere = await request(app).get('/api/display/overview').set({ ...key, ...FOREIGN })
    expect(fromBrowserElsewhere.status).toBe(403)
  })

  it('lässt /api/auth von der eigenen Prüfung dort entscheiden und meldet es nicht doppelt', async () => {
    const res = await request(app).get('/api/auth/config').set(FOREIGN)
    expect(res.status).toBe(403)
    expect(logLines()).toEqual([])
  })
})

// Vorab-Anfragen des Browsers (OPTIONS) beantwortet cors() in app.js selbst,
// vor Herkunftsprüfung und Anfragegrenze. Sie tragen kein Token, führen nichts
// aus und geben einer fremden Herkunft nichts frei. Festgehalten, damit ein
// Umstellen der Reihenfolge in app.js auffällt.
describe('CORS-Vorabanfragen (OPTIONS)', () => {
  const preflight = origin => request(app).options('/api/tasks')
    .set({ Origin: origin, 'Sec-Fetch-Site': origin === FRONTEND ? 'same-site' : 'cross-site', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' })

  it('beantwortet cors() für die Adresse unter FRONTEND_URL mit einer Freigabe', async () => {
    const res = await preflight(FRONTEND)
    expect(res.status).toBe(204)
    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND)
  })

  it('gibt einer fremden Herkunft nichts frei und meldet sie nicht', async () => {
    const res = await preflight(FOREIGN.Origin)
    expect(res.status).toBe(204)
    expect(res.headers['access-control-allow-origin']).not.toBe(FOREIGN.Origin)
    expect(res.headers['access-control-allow-origin']).not.toBe('*')
    expect(logLines()).toEqual([])
  })
})

describe('Rücksprung: API_ORIGIN_CHECK=log protokolliert nur', () => {
  it.each(['log', 'LOG', ' Log '])('lässt mit dem Wert "%s" fremde Herkunft durch und schreibt eine Zeile', async (value) => {
    process.env.API_ORIGIN_CHECK = value
    const res = await request(app).get('/api/health').set({ 'Sec-Fetch-Site': 'cross-site', Origin: `https://probe-${value.trim().toLowerCase()}-${Math.random().toString(36).slice(2)}.example.org` })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok' })
    const lines = logLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('nur protokolliert')
    expect(lines[0]).toContain('GET')
    expect(lines[0]).toContain('/api/health')
    expect(lines[0]).toContain('cross-site')
  })

  it('schaltet die Prüfung unter /api/auth nicht ab', async () => {
    process.env.API_ORIGIN_CHECK = 'log'
    const res = await request(app).post('/api/auth/login').set(FOREIGN).send({ email: 'x@test.com', password: 'Test1234!x' })
    expect(res.status).toBe(403)
  })

  // Nur der eine Wert lockert. Ein Tippfehler oder "false" darf die Prüfung
  // nicht still abschalten.
  it.each(['', 'off', 'false', '0', 'enforce', 'logs'])('prüft weiter mit dem Wert "%s"', async (value) => {
    process.env.API_ORIGIN_CHECK = value
    const res = await request(app).get('/api/health').set(FOREIGN)
    expect(res.status).toBe(403)
  })
})

describe('Meldungen der Herkunftsprüfung im Log', () => {
  const HOUR = 60 * 60 * 1000

  function foreign(tag) {
    return { 'Sec-Fetch-Site': 'cross-site', Origin: `https://${tag}-${Math.random().toString(36).slice(2)}.example.org` }
  }

  it('schreibt beim Ablehnen eine Zeile mit Methode, Bereich und Herkunft', async () => {
    const headers = foreign('ablehnen')
    await request(app).post('/api/tasks').set(headers).send({})
    const lines = logLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('abgelehnt')
    expect(lines[0]).toContain('POST')
    expect(lines[0]).toContain('/api/tasks')
    expect(lines[0]).toContain('cross-site')
    expect(lines[0]).toContain(headers.Origin)
  })

  it('meldet dieselbe Kombination höchstens einmal je Stunde und nennt danach die Zahl der weiteren', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-01T10:00:00Z'))
    const headers = foreign('wiederholt')
    for (let i = 0; i < 5; i++) await request(app).get('/api/tasks').set(headers)
    expect(logLines()).toHaveLength(1)

    vi.setSystemTime(new Date(Date.now() + HOUR - 1000))
    await request(app).get('/api/tasks').set(headers)
    expect(logLines()).toHaveLength(1)

    vi.setSystemTime(new Date(Date.now() + 2000))
    await request(app).get('/api/tasks').set(headers)
    const lines = logLines()
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('seit der letzten Meldung 5 weitere')
  })

  it('unterscheidet Methode, Bereich und Herkunft, nicht aber einzelne Adressen eines Bereichs', async () => {
    const headers = foreign('bereich')
    await request(app).get('/api/tasks').set(headers)
    await request(app).get('/api/tasks/abc/irgendwas').set(headers)
    await request(app).get('/api/tasks?seite=2').set(headers)
    expect(logLines()).toHaveLength(1)
    await request(app).post('/api/tasks').set(headers).send({})
    await request(app).get('/api/users').set(headers)
    expect(logLines()).toHaveLength(3)
  })

  // Sonst brächte eine fremde Seite mit erfundenen Adressen eigenen Text ins
  // Log und belegte allein alle 200 Plätze; ein danach abgelehntes echtes
  // Gerät bekäme keine Zeile mehr.
  it('führt Adressen, die es nicht gibt, gemeinsam als "/api/(andere)"', async () => {
    const headers = foreign('erfunden')
    for (let i = 0; i < 30; i++) await request(app).get(`/api/kauf-jetzt-${i}`).set(headers)
    const lines = logLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('/api/(andere)')
    expect(lines[0]).not.toContain('kauf-jetzt')
  })

  // Kommt ein Bereich unter /api dazu, gehört er in die Liste, sonst stünde er
  // im Log nur als "(andere)".
  it('kennt genau die Bereiche, die app.js unter /api einhängt', () => {
    const source = readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8')
    const mounted = [...source.matchAll(/app\.(?:use|get|post|put|delete)\('\/api\/([a-z-]+)/g)].map(m => m[1])
    expect(mounted.length).toBeGreaterThan(10)
    expect([...new Set(mounted)].sort()).toEqual([...API_AREAS].sort())
  })

  // In der Adresse von /api/events steht das Ticket für die Verbindung.
  it('schreibt weder die Abfragezeichenkette noch Teile der Adresse hinter dem Bereich ins Log', async () => {
    await request(app).get('/api/events?ticket=streng-geheim-123').set(foreign('ticket'))
    await request(app).get('/api/tasks/nutzer-kennung-456/complete').set(foreign('kennung'))
    const text = logLines().join('\n')
    expect(text).toContain('/api/events')
    expect(text).not.toContain('streng-geheim-123')
    expect(text).not.toContain('ticket=')
    expect(text).not.toContain('nutzer-kennung-456')
  })

  // Alle Werte kommen vom Anfragenden. Sie landen nur in fester Form im Log.
  it('kürzt unerwartete Werte auf feste Formen', async () => {
    await request(app).get('/api/Tasks%0aEINGESCHLEUST').set({ 'Sec-Fetch-Site': 'irgendwas %s %d', Origin: 'kein-origin %s' })
    await request(app).get('/api/tasks').set({ 'Sec-Fetch-Site': 'same-site' })
    await request(app).get('/api/tasks').set({ Origin: 'null' })
    const lines = logLines()
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('/api/(andere)')
    expect(lines[0]).toContain('unbekannt')
    expect(lines[0]).toContain('ungültig')
    expect(lines[0]).not.toContain('EINGESCHLEUST')
    expect(lines[0]).not.toContain('irgendwas')
    expect(lines[0]).not.toContain('kein-origin')
    expect(lines[1]).toContain('Sec-Fetch-Site same-site, Origin fehlt')
    expect(lines[2]).toContain('Sec-Fetch-Site fehlt, Origin ungültig')
  })

  // index.js setzt vor jede Zeile die Uhrzeit. Ein Format-String mit
  // Platzhaltern stünde dann nicht mehr an erster Stelle und käme unersetzt
  // im Log an; ein "%" aus der Anfrage dürfte dort ebenso wenig landen.
  it('übergibt die Zeile als einen fertigen Text ohne Platzhalter', async () => {
    await request(app).get('/api/tasks').set({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://prozent%25s.example.org' })
    // PATCH, damit die Kombination in dieser Datei noch nicht gemeldet wurde.
    await request(app).patch('/api/%25s').set({ 'Sec-Fetch-Site': '%s', Origin: '%d' })
    expect(warn.mock.calls).toHaveLength(2)
    for (const args of warn.mock.calls) {
      expect(args).toHaveLength(1)
      expect(args[0]).toMatch(/^\[HERKUNFT\] abgelehnt: (GET|PATCH) \/api\//)
      expect(args[0]).not.toContain('%')
    }
  })

  it('kürzt eine überlange Herkunft', async () => {
    const long = `https://${'a'.repeat(60)}.${'b'.repeat(60)}.example.org`
    await request(app).get('/api/tasks').set({ 'Sec-Fetch-Site': 'cross-site', Origin: long })
    const [line] = logLines()
    expect(line.match(/Origin (\S+)$/)[1]).toHaveLength(80)
  })

  // Wer die Prüfung absichtlich mit immer neuen Herkünften auslöst, füllt
  // damit nicht das Log: höchstens 200 Kombinationen je Stunde.
  it('schreibt für mehr als 200 verschiedene Kombinationen in einer Stunde höchstens 200 Zeilen', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Weit hinter allen Tests davor: Deren Einträge sind dann älter als eine
    // Stunde und werden weggeräumt, sobald die Obergrenze erreicht ist.
    vi.setSystemTime(new Date('2031-01-01T10:00:00Z'))
    for (let i = 0; i < 230; i++) {
      const res = await request(app).get('/api/tasks').set({ 'Sec-Fetch-Site': 'cross-site', Origin: `https://viele-${i}.example.org` })
      expect(res.status).toBe(403)
    }
    const lines = logLines()
    expect(lines.filter(line => line.includes('abgelehnt'))).toHaveLength(200)
    // Dass das Log ab hier unvollständig ist, steht genau einmal darin.
    expect(lines.filter(line => line.includes('Obergrenze von 200 Meldungen'))).toHaveLength(1)
    expect(lines).toHaveLength(201)

    // Nach einer Stunde ist wieder Platz.
    vi.setSystemTime(new Date(Date.now() + HOUR + 1000))
    await request(app).get('/api/tasks').set({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://spaeter.example.org' })
    expect(logLines().filter(line => line.includes('abgelehnt'))).toHaveLength(201)
  })
})
