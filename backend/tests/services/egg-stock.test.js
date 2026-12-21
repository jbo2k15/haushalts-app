import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import prisma from '../../src/lib/prisma.js'

vi.mock('../../src/services/push.js', () => ({
  sendPushToUser: vi.fn(),
  sendPushToAdmins: vi.fn(),
}))

const { syncEggStock, initEggStockSync, resetEggStockState, eggStockConfig, HEARTBEAT_MS, STUCK_ALERT_MS } = await import('../../src/services/egg-stock.js')
const { sendPushToAdmins } = await import('../../src/services/push.js')

const ENV_KEYS = ['EGG_STOCK_URL', 'EGG_STOCK_KEY', 'EGG_STOCK_ITEM_ID', 'EGG_STOCK_LOCATION', 'EGG_STOCK_RESERVE', 'DUTY_ICAL_URL', 'DUTY_DONE_KEY']
const ORIGINAL = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
const URL_ = 'https://example.com/huhn/api/eierbestand'
const START = new Date('2026-12-20T18:00:00.000Z')

let fetchMock
let item
const respond = (status, headers = {}, body) => fetchMock.mockResolvedValue({
  status, ok: status === 200, headers: { get: name => headers[name.toLowerCase()] ?? null },
  ...(body === undefined ? {} : { text: async () => body }),
})
const later = ms => vi.setSystemTime(new Date(Date.now() + ms))
const minutes = n => n * 60000
const bodies = () => fetchMock.mock.calls.map(c => JSON.parse(c[1].body))
const lastBody = () => bodies().at(-1)
const state = () => prisma.eggStockSync.findUnique({ where: { id: 'singleton' } })
const setQty = quantity => prisma.storageItem.update({ where: { id: item.id }, data: { quantity } })

async function makeItem({ location = 'Garage', unit = 'Stück', quantity = 12 } = {}) {
  const loc = await prisma.storageLocation.create({ data: { name: location } })
  const cat = await prisma.storageCategory.create({ data: { name: 'Frisch', locationId: loc.id } })
  return prisma.storageItem.create({ data: { name: 'Eier', locationId: loc.id, categoryId: cat.id, quantity, unit } })
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
  resetEggStockState()
  vi.mocked(sendPushToAdmins).mockReset()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  respond(200)
  item = await makeItem()
  process.env.EGG_STOCK_URL = URL_
  process.env.EGG_STOCK_KEY = 'eier-schluessel'
  process.env.EGG_STOCK_ITEM_ID = item.id
  delete process.env.EGG_STOCK_LOCATION
  delete process.env.EGG_STOCK_RESERVE
  process.env.DUTY_ICAL_URL = 'https://example.com/huhn/kalender.ics?key=kalender-schluessel'
  delete process.env.DUTY_DONE_KEY
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const key of ENV_KEYS) {
    if (ORIGINAL[key] === undefined) delete process.env[key]
    else process.env[key] = ORIGINAL[key]
  }
})

describe('Konfiguration', () => {
  it('bleibt aus ohne Adresse', async () => {
    delete process.env.EGG_STOCK_URL
    expect(await syncEggStock()).toBe('off')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('verwendet nie den Kalenderschlüssel als Ersatz', async () => {
    delete process.env.EGG_STOCK_KEY
    expect(eggStockConfig()).toBeNull()
    expect(await syncEggStock()).toBe('off')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('bleibt aus, wenn der Kalenderschlüssel eingetragen wurde', async () => {
    process.env.EGG_STOCK_KEY = 'kalender-schluessel'
    expect(await syncEggStock()).toBe('off')
    process.env.EGG_STOCK_KEY = 'dienst'
    process.env.DUTY_DONE_KEY = 'dienst'
    expect(await syncEggStock()).toBe('off')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('verlangt https und eine Artikel-ID', async () => {
    process.env.EGG_STOCK_URL = 'http://example.com/x'
    expect(eggStockConfig()).toBeNull()
    process.env.EGG_STOCK_URL = URL_
    delete process.env.EGG_STOCK_ITEM_ID
    expect(eggStockConfig()).toBeNull()
  })
})

describe('Meldung', () => {
  it('sendet key, bestand, einheit und stand mit Millisekunden, ohne Weiterleitungen zu folgen', async () => {
    vi.setSystemTime(new Date('2026-12-20T18:19:13.482Z'))
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody()).toEqual({ key: 'eier-schluessel', bestand: 12, einheit: 'Stück', stand: '2026-12-20T18:19:13.482Z' })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(URL_)
    expect(options.method).toBe('POST')
    expect(options.redirect).toBe('manual')
    expect((await state()).status).toBe('synced')
  })

  it('rundet Kommazahlen ab', async () => {
    await setQty(7.99)
    await syncEggStock()
    expect(lastBody().bestand).toBe(7)
  })

  it('meldet 0 als gültigen Bestand', async () => {
    await setQty(0)
    await syncEggStock()
    expect(lastBody().bestand).toBe(0)
  })

  it('sendet ohne Änderung und vor dem Lebenszeichen nichts erneut', async () => {
    await syncEggStock()
    later(minutes(15))
    expect(await syncEggStock()).toBe('idle')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stand wird bei jeder Änderung später, auch in derselben Millisekunde', async () => {
    await syncEggStock()
    await setQty(11)
    await syncEggStock()
    const [a, b] = bodies()
    expect(Date.parse(b.stand)).toBe(Date.parse(a.stand) + 1)
    expect(b.bestand).toBe(11)
  })

  it('stand wird später, auch wenn die Serveruhr zurückspringt', async () => {
    await syncEggStock()
    vi.setSystemTime(new Date(START.getTime() - minutes(5)))
    await setQty(10)
    await syncEggStock()
    const [a, b] = bodies()
    expect(Date.parse(b.stand)).toBeGreaterThan(Date.parse(a.stand))
  })

  it('stand darf steigen oder fallen, der Bestand ebenso', async () => {
    await syncEggStock()
    await setQty(30)
    later(1000)
    await syncEggStock()
    await setQty(2)
    later(1000)
    await syncEggStock()
    expect(bodies().map(b => b.bestand)).toEqual([12, 30, 2])
  })
})

describe('Reserve', () => {
  it('meldet ohne EGG_STOCK_RESERVE den ganzen Bestand', async () => {
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(12)
  })

  it('zieht die Reserve ab und sendet sie nicht mit', async () => {
    process.env.EGG_STOCK_RESERVE = '5'
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody()).toEqual({ key: 'eier-schluessel', bestand: 7, einheit: 'Stück', stand: expect.any(String) })
  })

  it('meldet nie weniger als 0, auch wenn der Bestand unter der Reserve liegt', async () => {
    process.env.EGG_STOCK_RESERVE = '20'
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(0)
  })

  it('zieht die Reserve vom abgerundeten Bestand ab', async () => {
    process.env.EGG_STOCK_RESERVE = '2'
    await setQty(7.9)
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(5)
  })

  it('eine Änderung innerhalb der Reserve löst keine neue Meldung aus', async () => {
    process.env.EGG_STOCK_RESERVE = '20'
    await syncEggStock()
    await setQty(15)
    expect(await syncEggStock()).toBe('idle')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('eine geänderte Reserve wird wie eine Bestandsänderung mit späterem stand gemeldet', async () => {
    await syncEggStock()
    const first = lastBody()
    process.env.EGG_STOCK_RESERVE = '4'
    later(minutes(5))
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(8)
    expect(new Date(lastBody().stand).getTime()).toBeGreaterThan(new Date(first.stand).getTime())
  })

  it('bleibt aus bei ungültiger Reserve, statt ohne Reserve zu melden', async () => {
    for (const bad of ['-1', '2.5', 'zwei', '1e3']) {
      resetEggStockState()
      process.env.EGG_STOCK_RESERVE = bad
      expect(eggStockConfig()).toBeNull()
      expect(await syncEggStock()).toBe('off')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Lebenszeichen', () => {
  it('schickt nach 24 Stunden denselben stand noch einmal', async () => {
    await syncEggStock()
    const first = lastBody()
    later(HEARTBEAT_MS - minutes(1))
    expect(await syncEggStock()).toBe('idle')
    later(minutes(1))
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody()).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('unbekannt ist nicht 0', () => {
  it('sendet nichts, wenn der Artikel nicht in der Garage liegt', async () => {
    const other = await makeItem({ location: 'Keller' })
    process.env.EGG_STOCK_ITEM_ID = other.id
    expect(await syncEggStock()).toBe('unknown')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('akzeptiert einen anderen Lagerort nur über EGG_STOCK_LOCATION', async () => {
    const other = await makeItem({ location: 'Keller' })
    process.env.EGG_STOCK_ITEM_ID = other.id
    process.env.EGG_STOCK_LOCATION = 'keller'
    expect(await syncEggStock()).toBe('ok')
  })

  it('sendet nichts bei anderer Einheit', async () => {
    await prisma.storageItem.update({ where: { id: item.id }, data: { unit: 'Packung' } })
    expect(await syncEggStock()).toBe('unknown')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('akzeptiert leere Einheit und Stk.', async () => {
    await prisma.storageItem.update({ where: { id: item.id }, data: { unit: null } })
    expect(await syncEggStock()).toBe('ok')
    await prisma.storageItem.update({ where: { id: item.id }, data: { unit: 'Stk.', quantity: 3 } })
    expect(await syncEggStock()).toBe('ok')
  })

  it('sendet nach dem Löschen des Artikels nichts mehr, auch kein Lebenszeichen', async () => {
    await syncEggStock()
    await prisma.storageItem.delete({ where: { id: item.id } })
    later(HEARTBEAT_MS + minutes(1))
    expect(await syncEggStock()).toBe('unknown')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('Antworten', () => {
  it('404 ist endgültig: kein neuer Versuch, Hinweis an die Admins', async () => {
    respond(404, { 'x-request-id': 'req-1' })
    expect(await syncEggStock()).toBe('rejected')
    later(HEARTBEAT_MS * 2)
    expect(await syncEggStock()).toBe('rejected')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sendPushToAdmins).toHaveBeenCalledTimes(1)
    expect((await state()).requestId).toBe('req-1')
  })

  it('3xx ist endgültig und wird nicht verfolgt', async () => {
    respond(307, { location: 'https://anderswo.example/x' })
    expect(await syncEggStock()).toBe('rejected')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await state()).error).toBe('307')
  })

  it('nach Ablehnung versucht eine Bestandsänderung es einmal, ohne erneuten Hinweis', async () => {
    respond(404)
    await syncEggStock()
    await setQty(5)
    expect(await syncEggStock()).toBe('rejected')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(sendPushToAdmins).toHaveBeenCalledTimes(1)
  })

  it('nach Ablehnung versucht der Neustart es einmal', async () => {
    respond(404)
    await syncEggStock()
    respond(200)
    expect(await initEggStockSync()).toBe('ok')
    expect((await state()).status).toBe('synced')
  })

  it('503 ohne Retry-After: Wiederholung mit wachsendem Abstand', async () => {
    respond(503)
    expect(await syncEggStock()).toBe('retry')
    later(minutes(10))
    expect(await syncEggStock()).toBe('waiting')
    later(minutes(5))
    respond(200)
    expect(await syncEggStock()).toBe('ok')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('Retry-After pausiert alle Meldungen, auch nach einer Änderung', async () => {
    respond(503, { 'retry-after': '900' })
    expect(await syncEggStock()).toBe('paused')
    await setQty(4)
    later(minutes(10))
    expect(await syncEggStock()).toBe('paused')
    later(minutes(6))
    respond(200)
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(4)
  })

  it('Verbindungsfehler: Wiederholung, Schlüssel nicht im Log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fetchMock.mockRejectedValue(new Error(`connect failed ${URL_}`))
    expect(await syncEggStock()).toBe('retry')
    expect(warn.mock.calls.flat().join(' ')).not.toContain('eier-schluessel')
    expect(warn.mock.calls.flat().join(' ')).not.toContain(URL_)
  })

  it('Antworttext wird im Log von Schlüssel und Adresse befreit', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(400, {}, `bad key eier-schluessel at ${URL_}`)
    await syncEggStock()
    const text = error.mock.calls.flat().join(' ')
    expect(text).toContain('<SCHLÜSSEL>')
    expect(text).not.toContain('eier-schluessel')
  })

  it('Hinweis an die Admins, wenn eine Meldung über 6 Stunden aussteht - einmal', async () => {
    respond(503)
    await syncEggStock()
    for (let i = 0; i < 30; i++) {
      later(minutes(15))
      await syncEggStock()
    }
    expect(STUCK_ALERT_MS).toBeLessThan(30 * minutes(15))
    expect(sendPushToAdmins).toHaveBeenCalledTimes(1)
  })

  it('eine Änderung während des Sendens geht mit dem nächsten Abgleich raus', async () => {
    fetchMock.mockImplementationOnce(async () => {
      await setQty(9)
      return { status: 200, ok: true, headers: { get: () => null } }
    })
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(12)
    expect(await syncEggStock()).toBe('ok')
    expect(lastBody().bestand).toBe(9)
  })
})

describe('Einrichtung', () => {
  it('nennt ohne Artikel-ID die Artikel im Lagerort Garage im Log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await makeItem({ location: 'Keller' })
    delete process.env.EGG_STOCK_ITEM_ID
    expect(await initEggStockSync()).toBe('off')
    const text = log.mock.calls.flat().join(' ')
    expect(text).toContain(`Eier = ${item.id}`)
    expect(text.match(/Eier = /g)).toHaveLength(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
