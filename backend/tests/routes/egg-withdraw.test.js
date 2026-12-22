import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import prisma from '../../src/lib/prisma.js'

vi.mock('../../src/services/push.js', () => ({
  sendPushToUser: vi.fn(),
  sendPushToAdmins: vi.fn(),
}))

const { createApp } = await import('../../src/app.js')
const { syncEggStock, resetEggStockState } = await import('../../src/services/egg-stock.js')
const {
  hashWithdrawKey, purgeEggWithdrawals, resetEggWithdrawState,
  CANCEL_WINDOW_MS, DETAIL_RETENTION_MS, LOCK_RETENTION_MS, MAX_MENGE, UNKNOWN_RETRY_S,
} = await import('../../src/services/egg-withdraw.js')
const { RATE_LIMIT } = await import('../../src/routes/egg-withdraw.js')

// Entnahmen aus dem Eierbestand über die Hühner-App (huhn-support #8).
const app = createApp()
const BASE = '/api/partner/eier/entnahmen'
const KEY = `he_${'k'.repeat(43)}`
const ENV_KEYS = [
  'EGG_WITHDRAW_ENABLED', 'EGG_WITHDRAW_KEY_SHA256', 'EGG_WITHDRAW_TEST_LIMIT',
  'EGG_STOCK_URL', 'EGG_STOCK_KEY', 'EGG_STOCK_ITEM_ID', 'EGG_STOCK_LOCATION', 'EGG_STOCK_RESERVE',
]
const ORIGINAL = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))

let item
let counter = 0
const newId = () => `vorgang-${String(++counter).padStart(4, '0')}-abcdefgh`
const auth = { Authorization: `Bearer ${KEY}` }
const book = (vorgang, menge, headers = auth) => request(app).post(BASE).set(headers).send({ vorgang, menge })
const storno = (vorgang, headers = auth) => request(app).post(`${BASE}/${vorgang}/storno`).set(headers)
const quantity = async () => (await prisma.storageItem.findUnique({ where: { id: item.id } })).quantity
const stored = vorgang => prisma.eggWithdrawal.findUnique({ where: { vorgang } })
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

async function makeItem({ location = 'Garage', unit = 'Stück', quantity: qty = 20 } = {}) {
  const loc = await prisma.storageLocation.create({ data: { name: location } })
  const cat = await prisma.storageCategory.create({ data: { name: 'Kühlschrank', locationId: loc.id } })
  return prisma.storageItem.create({ data: { name: 'Eier', locationId: loc.id, categoryId: cat.id, quantity: qty, unit } })
}

beforeEach(async () => {
  resetEggStockState()
  resetEggWithdrawState()
  item = await makeItem()
  process.env.EGG_WITHDRAW_ENABLED = 'true'
  process.env.EGG_WITHDRAW_KEY_SHA256 = hashWithdrawKey(KEY)
  process.env.EGG_STOCK_ITEM_ID = item.id
  delete process.env.EGG_WITHDRAW_TEST_LIMIT
  delete process.env.EGG_STOCK_URL
  delete process.env.EGG_STOCK_KEY
  delete process.env.EGG_STOCK_LOCATION
  delete process.env.EGG_STOCK_RESERVE
})

afterEach(() => {
  resetEggStockState()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const key of ENV_KEYS) {
    if (ORIGINAL[key] === undefined) delete process.env[key]
    else process.env[key] = ORIGINAL[key]
  }
})

describe('Hauptschalter und Schlüssel', () => {
  it('antwortet ohne Hauptschalter mit 404, auch mit gültigem Schlüssel', async () => {
    delete process.env.EGG_WITHDRAW_ENABLED
    const res = await book(newId(), 1)
    expect(res.status).toBe(404)
    expect(res.body).toEqual({ fehler: 'nicht_gefunden' })
    expect(await quantity()).toBe(20)
  })

  it('bleibt aus, wenn der Schlüssel-Hash fehlt oder kein SHA-256 ist', async () => {
    for (const bad of [undefined, '', 'abc', KEY]) {
      resetEggWithdrawState()
      if (bad === undefined) delete process.env.EGG_WITHDRAW_KEY_SHA256
      else process.env.EGG_WITHDRAW_KEY_SHA256 = bad
      expect((await book(newId(), 1)).status).toBe(404)
    }
    expect(await quantity()).toBe(20)
  })

  it('bleibt aus bei fehlender Artikel-ID oder ungültiger Reserve', async () => {
    delete process.env.EGG_STOCK_ITEM_ID
    expect((await book(newId(), 1)).status).toBe(404)
    process.env.EGG_STOCK_ITEM_ID = item.id
    process.env.EGG_STOCK_RESERVE = 'zwei'
    resetEggWithdrawState()
    expect((await book(newId(), 1)).status).toBe(404)
    expect(await quantity()).toBe(20)
  })

  it('weist ohne, mit falschem und mit fremdem Schlüssel mit 401 ab und bucht nichts', async () => {
    const user = await prisma.user.create({
      data: { email: 'eier-admin@test.com', passwordHash: await bcrypt.hash('Test1234!x', 4), name: 'Admin', role: 'admin', approved: true },
    })
    const userJwt = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '15m' })
    const attempts = [
      {},
      { Authorization: `Bearer he_${'x'.repeat(43)}` },
      { Authorization: `Bearer ${userJwt}` },
      { Authorization: `Bearer ${KEY.slice(3)}` },
      { Authorization: KEY },
      { Authorization: `Bearer ${KEY}${'x'.repeat(300)}` },
    ]
    for (const headers of attempts) {
      const res = await book(newId(), 1, headers)
      expect(res.status).toBe(401)
      expect(res.body).toEqual({ fehler: 'nicht_autorisiert' })
    }
    expect((await storno(newId(), {})).status).toBe(401)
    expect(await quantity()).toBe(20)
    expect(await prisma.eggWithdrawal.count()).toBe(0)
  })

  it('der Schlüssel gilt nirgendwo sonst in der App', async () => {
    const res = await request(app).get('/api/storage/locations').set(auth)
    expect(res.status).toBe(401)
  })

  it('jede Antwort trägt eine X-Request-ID und wird nicht zwischengespeichert', async () => {
    const ok = await book(newId(), 1)
    const denied = await book(newId(), 1, {})
    for (const res of [ok, denied]) {
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
      expect(res.headers['cache-control']).toBe('no-store')
    }
    expect(ok.headers['x-request-id']).not.toBe(denied.headers['x-request-id'])
  })
})

describe('Entnahme buchen', () => {
  it('bucht, zieht ab und nennt den verfügbaren Bestand mit stand', async () => {
    const vorgang = newId()
    const res = await book(vorgang, 6)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      vorgang, status: 'gebucht', menge: 6, bestand: 14,
      stand: expect.stringMatching(ISO), gebucht: expect.stringMatching(ISO),
    })
    expect(await quantity()).toBe(14)
    expect(await stored(vorgang)).toMatchObject({ status: 'gebucht', menge: 6, bestandNach: 14, cancelledAt: null })
  })

  it('eine Wiederholung bucht nicht erneut und nennt den ursprünglichen Zeitpunkt', async () => {
    const vorgang = newId()
    const first = await book(vorgang, 6)
    const again = await book(vorgang, 6)
    expect(again.status).toBe(200)
    expect(again.body).toEqual(first.body)
    expect(await quantity()).toBe(14)
    expect(await prisma.eggWithdrawal.count()).toBe(1)
  })

  it('eine Wiederholung nennt den aktuellen Bestand, wenn sich inzwischen etwas geändert hat', async () => {
    const vorgang = newId()
    const first = await book(vorgang, 6)
    await prisma.storageItem.update({ where: { id: item.id }, data: { quantity: 9 } })
    const again = await book(vorgang, 6)
    expect(again.status).toBe(200)
    expect(again.body.bestand).toBe(9)
    expect(again.body.gebucht).toBe(first.body.gebucht)
    expect(new Date(again.body.stand).getTime()).toBeGreaterThan(new Date(first.body.stand).getTime())
    expect(await quantity()).toBe(9)
  })

  it('dieselbe Vorgangs-ID mit anderer Menge wird abgelehnt', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    const res = await book(vorgang, 5)
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ fehler: 'vorgang_abweichend', vorgang })
    expect(await quantity()).toBe(14)
  })

  it('bucht nichts, auch nicht teilweise, wenn der Bestand nicht reicht', async () => {
    const vorgang = newId()
    const res = await book(vorgang, 21)
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ fehler: 'bestand_reicht_nicht', vorgang, bestand: 20, stand: expect.stringMatching(ISO) })
    expect(await quantity()).toBe(20)
    expect(await stored(vorgang)).toMatchObject({ status: 'abgelehnt', menge: 21, bestandNach: null })
  })

  it('die Ablehnung bleibt für diese Vorgangs-ID endgültig, auch nach dem Auffüllen', async () => {
    const vorgang = newId()
    await book(vorgang, 21)
    await prisma.storageItem.update({ where: { id: item.id }, data: { quantity: 40 } })
    const res = await book(vorgang, 21)
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ fehler: 'bestand_reicht_nicht', bestand: 40 })
    expect(await quantity()).toBe(40)
    // Mit neuer Vorgangs-ID geht es.
    expect((await book(newId(), 21)).status).toBe(200)
    expect(await quantity()).toBe(19)
  })

  it('bucht bis auf 0 herunter, aber nie darunter', async () => {
    expect((await book(newId(), 20)).body.bestand).toBe(0)
    const res = await book(newId(), 1)
    expect(res.status).toBe(409)
    expect(res.body.bestand).toBe(0)
    expect(await quantity()).toBe(0)
  })

  it('bucht nur aus dem verfügbaren Bestand oberhalb der Reserve', async () => {
    process.env.EGG_STOCK_RESERVE = '15'
    const tooMuch = await book(newId(), 6)
    expect(tooMuch.status).toBe(409)
    expect(tooMuch.body.bestand).toBe(5)
    const ok = await book(newId(), 5)
    expect(ok.status).toBe(200)
    expect(ok.body.bestand).toBe(0)
    expect(await quantity()).toBe(15)
  })

  it('rechnet bei Kommazahlen mit dem abgerundeten Bestand', async () => {
    await prisma.storageItem.update({ where: { id: item.id }, data: { quantity: 7.9 } })
    expect((await book(newId(), 8)).status).toBe(409)
    const res = await book(newId(), 7)
    expect(res.status).toBe(200)
    expect(res.body.bestand).toBe(0)
  })

  it('zwei gleichzeitige Entnahmen der letzten Eier: nur eine wird gebucht', async () => {
    const results = await Promise.all([book(newId(), 15), book(newId(), 15)])
    expect(results.map(r => r.status).sort()).toEqual([200, 409])
    expect(await quantity()).toBe(5)
    expect(results.find(r => r.status === 409).body.bestand).toBe(5)
  })

  it('gleichzeitige Änderungen aus der Haushalts-App gehen nicht verloren', async () => {
    const family = n => prisma.storageItem.updateMany({ where: { id: item.id }, data: { quantity: { increment: n } } })
    const results = await Promise.all([book(newId(), 3), family(5), book(newId(), 2), family(-1), book(newId(), 4)])
    expect([results[0], results[2], results[4]].map(r => r.status)).toEqual([200, 200, 200])
    expect(await quantity()).toBe(20 - 9 + 4)
  })

  it('zwei gleichzeitige Anfragen mit derselben Vorgangs-ID buchen einmal', async () => {
    const vorgang = newId()
    const results = await Promise.all([book(vorgang, 4), book(vorgang, 4)])
    expect(results.map(r => r.status)).toEqual([200, 200])
    expect(await quantity()).toBe(16)
  })

  it('jede Buchung bekommt einen späteren stand', async () => {
    const a = await book(newId(), 1)
    const b = await book(newId(), 1)
    expect(new Date(b.body.stand).getTime()).toBeGreaterThan(new Date(a.body.stand).getTime())
  })
})

describe('Ungültige Anfragen', () => {
  it('lehnt ungültige Mengen und Vorgangs-IDs mit 400 ab', async () => {
    const bad = [
      { vorgang: newId(), menge: 0 },
      { vorgang: newId(), menge: -1 },
      { vorgang: newId(), menge: MAX_MENGE + 1 },
      { vorgang: newId(), menge: 1.5 },
      { vorgang: newId(), menge: '6' },
      { vorgang: newId() },
      { menge: 3 },
      { vorgang: 'zu-kurz', menge: 3 },
      { vorgang: 'x'.repeat(65), menge: 3 },
      { vorgang: 'mit leerzeichen 12345', menge: 3 },
      { vorgang: 12345678901234567, menge: 3 },
      { vorgang: newId(), menge: 3, name: 'Familie Beispiel' },
    ]
    for (const body of bad) {
      const res = await request(app).post(BASE).set(auth).send(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(res.body.fehler).toBe('ungueltig')
    }
    const array = await request(app).post(BASE).set(auth).send([{ vorgang: newId(), menge: 1 }])
    expect(array.status).toBe(400)
    expect(await quantity()).toBe(20)
    expect(await prisma.eggWithdrawal.count()).toBe(0)
  })

  it('die Höchstmenge selbst ist erlaubt', async () => {
    await prisma.storageItem.update({ where: { id: item.id }, data: { quantity: 50 } })
    expect((await book(newId(), MAX_MENGE)).status).toBe(200)
  })

  it('antwortet mit 400 auf kaputtes JSON, ohne interne Meldung', async () => {
    const res = await request(app).post(BASE).set(auth).set('Content-Type', 'application/json').send('{"vorgang": ')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ fehler: 'ungueltig', hinweis: 'JSON nicht lesbar' })
    expect(res.headers['x-request-id']).toBeTruthy()
  })

  it('antwortet mit 415 auf einen anderen Inhaltstyp', async () => {
    const res = await request(app).post(BASE).set(auth).set('Content-Type', 'text/plain').send('vorgang=abc')
    expect(res.status).toBe(415)
    const form = await request(app).post(BASE).set(auth).type('form').send({ vorgang: newId(), menge: 1 })
    expect(form.status).toBe(415)
    expect(await quantity()).toBe(20)
  })

  it('antwortet mit 413 auf mehr als 1 KB', async () => {
    const res = await request(app).post(BASE).set(auth).send({ vorgang: newId(), menge: 1, fuellung: 'x'.repeat(2000) })
    expect(res.status).toBe(413)
    expect(res.body).toEqual({ fehler: 'zu_gross' })
    expect(await quantity()).toBe(20)
  })

  it('antwortet mit 405 auf andere Methoden und mit 404 auf unbekannte Pfade', async () => {
    for (const method of ['get', 'put', 'delete']) {
      const res = await request(app)[method](BASE).set(auth)
      expect(res.status).toBe(405)
      expect(res.headers.allow).toBe('POST')
    }
    expect((await request(app).get(`${BASE}/${newId()}/storno`).set(auth)).status).toBe(405)
    expect((await request(app).get('/api/partner/eier/bestand').set(auth)).status).toBe(404)
    expect((await request(app).get(`${BASE}/${newId()}`).set(auth)).status).toBe(404)
  })

  it('liest ohne gültigen Schlüssel keinen Inhalt (401 vor 400, 413 und 415)', async () => {
    const res = await request(app).post(BASE).set('Content-Type', 'text/plain').send('x'.repeat(5000))
    expect(res.status).toBe(401)
  })
})

describe('Bestand nicht bestimmbar', () => {
  it('antwortet mit 503 und Retry-After und speichert nichts', async () => {
    const cases = [
      async () => { process.env.EGG_STOCK_ITEM_ID = '00000000-0000-4000-8000-000000000000' },
      async () => { process.env.EGG_STOCK_LOCATION = 'Keller' },
      async () => { await prisma.storageItem.update({ where: { id: item.id }, data: { unit: 'Packung' } }) },
    ]
    for (const arrange of cases) {
      process.env.EGG_STOCK_ITEM_ID = item.id
      delete process.env.EGG_STOCK_LOCATION
      await prisma.storageItem.update({ where: { id: item.id }, data: { unit: 'Stück' } })
      await arrange()
      const res = await book(newId(), 1)
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ fehler: 'bestand_unbekannt' })
      expect(res.headers['retry-after']).toBe(String(UNKNOWN_RETRY_S))
    }
    expect(await quantity()).toBe(20)
    expect(await prisma.eggWithdrawal.count()).toBe(0)
  })

  it('nach Behebung bucht dieselbe Vorgangs-ID normal', async () => {
    const vorgang = newId()
    process.env.EGG_STOCK_LOCATION = 'Keller'
    expect((await book(vorgang, 2)).status).toBe(503)
    delete process.env.EGG_STOCK_LOCATION
    const res = await book(vorgang, 2)
    expect(res.status).toBe(200)
    expect(await quantity()).toBe(18)
  })
})

describe('Storno', () => {
  it('nimmt eine Entnahme vollständig zurück', async () => {
    const vorgang = newId()
    const booked = await book(vorgang, 6)
    const res = await storno(vorgang)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      vorgang, status: 'storniert', menge: 6, bestand: 20,
      stand: expect.stringMatching(ISO), gebucht: booked.body.gebucht, storniert: expect.stringMatching(ISO),
    })
    expect(new Date(res.body.stand).getTime()).toBeGreaterThan(new Date(booked.body.stand).getTime())
    expect(await quantity()).toBe(20)
  })

  it('ein wiederholtes Storno ist folgenlos', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    const first = await storno(vorgang)
    const again = await storno(vorgang)
    expect(again.status).toBe(200)
    expect(again.body).toEqual(first.body)
    expect(await quantity()).toBe(20)
  })

  it('ein stornierter Vorgang bucht nie erneut', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    await storno(vorgang)
    const res = await book(vorgang, 6)
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('storniert')
    expect(await quantity()).toBe(20)
  })

  it('lehnt ein erstmaliges Storno nach 24 Stunden ab', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    await prisma.eggWithdrawal.update({ where: { vorgang }, data: { createdAt: new Date(Date.now() - CANCEL_WINDOW_MS - 60000) } })
    const res = await storno(vorgang)
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ fehler: 'frist_abgelaufen', vorgang })
    expect(await quantity()).toBe(14)
  })

  it('kurz vor Ablauf der Frist ist das Storno noch möglich', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    await prisma.eggWithdrawal.update({ where: { vorgang }, data: { createdAt: new Date(Date.now() - CANCEL_WINDOW_MS + 60000) } })
    expect((await storno(vorgang)).status).toBe(200)
    expect(await quantity()).toBe(20)
  })

  it('ein wiederholtes Storno bleibt auch nach Fristablauf 200', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    await storno(vorgang)
    await prisma.eggWithdrawal.update({ where: { vorgang }, data: { createdAt: new Date(Date.now() - 3 * CANCEL_WINDOW_MS) } })
    const res = await storno(vorgang)
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('storniert')
    expect(await quantity()).toBe(20)
  })

  it('kennt nur hier gebuchte Vorgänge', async () => {
    const unknown = newId()
    const res = await storno(unknown)
    expect(res.status).toBe(404)
    expect(res.body).toEqual({ fehler: 'vorgang_unbekannt', vorgang: unknown })
    expect(await quantity()).toBe(20)
  })

  it('eine abgelehnte Entnahme lässt sich nicht stornieren', async () => {
    const vorgang = newId()
    await book(vorgang, 21)
    const res = await storno(vorgang)
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ fehler: 'nicht_gebucht', vorgang })
    expect(await quantity()).toBe(20)
  })

  it('lehnt eine ungültige Vorgangs-ID im Pfad ab', async () => {
    expect((await storno('zu-kurz')).status).toBe(400)
  })

  it('storniert nicht, wenn der Bestand nicht bestimmbar ist', async () => {
    const vorgang = newId()
    await book(vorgang, 6)
    process.env.EGG_STOCK_LOCATION = 'Keller'
    expect((await storno(vorgang)).status).toBe(503)
    expect(await stored(vorgang)).toMatchObject({ status: 'gebucht' })
    expect(await quantity()).toBe(14)
  })
})

describe('Aufbewahrung', () => {
  it('reduziert Vorgänge nach 90 Tagen auf die Sperre und löscht sie nach einem Jahr', async () => {
    const fresh = newId(); const old = newId(); const ancient = newId()
    for (const vorgang of [fresh, old, ancient]) await book(vorgang, 1)
    const now = Date.now()
    await prisma.eggWithdrawal.update({ where: { vorgang: old }, data: { createdAt: new Date(now - DETAIL_RETENTION_MS - 60000) } })
    await prisma.eggWithdrawal.update({ where: { vorgang: ancient }, data: { createdAt: new Date(now - LOCK_RETENTION_MS - 60000) } })

    expect(await purgeEggWithdrawals(new Date(now))).toEqual({ locked: 1, deleted: 1 })
    expect(await stored(fresh)).toMatchObject({ status: 'gebucht', menge: 1 })
    expect(await stored(old)).toMatchObject({ status: 'gesperrt', menge: null, bestandNach: null, cancelledAt: null })
    expect(await stored(ancient)).toBeNull()
    // Zweiter Lauf ändert nichts mehr.
    expect(await purgeEggWithdrawals(new Date(now))).toEqual({ locked: 0, deleted: 0 })
  })

  it('eine gesperrte Vorgangs-ID bucht und storniert nicht mehr', async () => {
    const vorgang = newId()
    await book(vorgang, 3)
    await prisma.eggWithdrawal.update({ where: { vorgang }, data: { createdAt: new Date(Date.now() - DETAIL_RETENTION_MS - 60000) } })
    await purgeEggWithdrawals()
    const again = await book(vorgang, 3)
    expect(again.status).toBe(409)
    expect(again.body).toEqual({ fehler: 'vorgang_abgelaufen', vorgang })
    expect((await storno(vorgang)).body).toEqual({ fehler: 'vorgang_abgelaufen', vorgang })
    expect(await quantity()).toBe(17)
  })
})

describe('Zusammenspiel mit der Bestandsmeldung', () => {
  it('die nächste Bestandsmeldung trägt denselben bestand und stand wie die Antwort', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, ok: true, headers: { get: () => null } })
    vi.stubGlobal('fetch', fetchMock)
    process.env.EGG_STOCK_URL = 'https://example.com/huhn/api/eierbestand'
    process.env.EGG_STOCK_KEY = 'eier-schluessel'

    const res = await book(newId(), 6)
    expect(res.status).toBe(200)
    expect(await syncEggStock({ immediate: true })).toBe('ok')
    const sent = JSON.parse(fetchMock.mock.calls.at(-1)[1].body)
    expect(sent).toMatchObject({ bestand: res.body.bestand, stand: res.body.stand, einheit: 'Stück' })
  })

  it('funktioniert auch ohne eingeschaltete Bestandsmeldung', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await book(newId(), 2)).status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Limit', () => {
  it(`weist nach ${RATE_LIMIT} Anfragen im Zeitfenster mit 429 und Retry-After ab`, async () => {
    process.env.EGG_WITHDRAW_TEST_LIMIT = 'true'
    let last
    for (let i = 0; i <= RATE_LIMIT; i++) last = await book(newId(), 1, {})
    expect(last.status).toBe(429)
    expect(last.body).toEqual({ fehler: 'zu_viele_anfragen' })
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0)
    // Das Limit greift vor der Schlüsselprüfung: auch der richtige Schlüssel hilft nicht.
    expect((await book(newId(), 1)).status).toBe(429)
    expect(await quantity()).toBe(20)
  })
})
