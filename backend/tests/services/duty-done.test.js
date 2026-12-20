import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import prisma from '../../src/lib/prisma.js'

vi.mock('node-ical', () => ({
  default: { async: { fromURL: vi.fn() } },
}))
vi.mock('../../src/services/duty-feed.js', async (original) => ({
  ...(await original()),
  fetchDutyFeed: vi.fn(),
}))
vi.mock('../../src/services/push.js', () => ({
  sendPushToUser: vi.fn(),
  sendPushToAdmins: vi.fn(),
}))

const ical = (await import('node-ical')).default
const feedMock = (await import('../../src/services/duty-feed.js')).fetchDutyFeed
const { syncDutyCalendar } = await import('../../src/services/duty-calendar.js')
const { pushDutyState, retryPendingDutyPushes, resetDutyDoneState, resendDutyState, dutyPushTiming } = await import('../../src/services/duty-done.js')
const { sendPushToAdmins } = await import('../../src/services/push.js')
const { completeTask } = await import('../../src/domain/tasks.js')

const ENV_KEYS = ['DUTY_ICAL_URL', 'DUTY_ICAL_LABEL', 'DUTY_ICAL_FILTER', 'DUTY_DONE_URL', 'DUTY_DONE_KEY']
const ORIGINAL = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
const DONE_URL = 'https://example.com/huhn/api/dienst-erledigt'
const DAY = '2026-12-01'

const event = (uid, hourUtc, extra = {}) => ({
  type: 'VEVENT', uid, summary: hourUtc < 12 ? 'Futter runterlassen' : 'Futter hochziehen',
  start: new Date(`${DAY}T${String(hourUtc).padStart(2, '0')}:00:00Z`), ...extra,
})
const feed = (extraMorning = {}) => ({ a: event('uid-morgens', 8, extraMorning), b: event('uid-abends', 16) })

let fetchMock
let user
const respond = (status, headers = {}, body) => fetchMock.mockResolvedValue({
  status, ok: status === 200, headers: { get: name => headers[name.toLowerCase()] ?? null },
  ...(body === undefined ? {} : { text: async () => body }),
})
const later = minutes => vi.setSystemTime(new Date(Date.now() + minutes * 60000))
const morningTask = () => prisma.task.findFirst({ where: { externalUid: 'uid-morgens' } })
const isTicked = async () => !!(await prisma.taskCompletion.findFirst({ where: { taskId: (await morningTask()).id } }))
const tick = async (desired = true) => completeTask((await morningTask()).id, { userId: user.id, userName: user.name, desired })
const lastBody = () => JSON.parse(fetchMock.mock.calls.at(-1)[1].body)
const waitForSync = state => vi.waitFor(async () => expect((await morningTask()).externalSync).toBe(state))

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${DAY}T06:30:00Z`))
  process.env.DUTY_ICAL_URL = 'https://example.com/huhn/kalender.ics?key=geheim123'
  process.env.DUTY_ICAL_LABEL = 'Hühner'
  process.env.DUTY_DONE_URL = DONE_URL
  delete process.env.DUTY_ICAL_FILTER
  delete process.env.DUTY_DONE_KEY
  resetDutyDoneState()
  vi.mocked(sendPushToAdmins).mockReset()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  respond(200)
  user = await prisma.user.create({ data: { email: `stall-${Math.random()}@test.com`, passwordHash: 'x', name: 'Tobias', approved: true } })
  feedMock.mockResolvedValue(feed())
  await syncDutyCalendar()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const key of ENV_KEYS) {
    if (ORIGINAL[key] === undefined) delete process.env[key]
    else process.env[key] = ORIGINAL[key]
  }
  vi.mocked(ical.async.fromURL).mockReset()
  vi.mocked(feedMock).mockReset()
})

describe('Dienstplan: Rückmeldung an die Quelle', () => {
  it('merkt sich die Termin-UID und meldet Abhaken und Zurücknehmen mit dem Kalender-Schlüssel', async () => {
    expect(fetchMock).not.toHaveBeenCalled()
    await tick()
    await waitForSync('synced')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(DONE_URL)
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
    expect(lastBody()).toEqual({ key: 'geheim123', uid: 'uid-morgens', erledigt: true })

    await tick(false)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(lastBody()).toEqual({ key: 'geheim123', uid: 'uid-morgens', erledigt: false })
    await waitForSync('synced')
  })

  it('nimmt DUTY_DONE_KEY, wenn gesetzt', async () => {
    process.env.DUTY_DONE_KEY = 'anderer-schluessel'
    await tick()
    await waitForSync('synced')
    expect(lastBody().key).toBe('anderer-schluessel')
  })

  it('bleibt ohne DUTY_DONE_URL still', async () => {
    delete process.env.DUTY_DONE_URL
    await tick()
    expect(await isTicked()).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await morningTask()).externalSync).toBeNull()
  })

  it('lässt den Haken bei 503 stehen und holt die Meldung mit wachsendem Abstand nach', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(await isTicked()).toBe(true)
    expect((await morningTask()).externalSync).toBe('pending')

    // Sofort danach: noch kein neuer Versuch
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Nach 15 Minuten der zweite Versuch (Netzfehler), der dritte erst nach 30
    fetchMock.mockRejectedValue(new Error('Netz weg'))
    later(15)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    later(15)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    respond(200)
    later(15)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect((await morningTask()).externalSync).toBe('synced')
    expect(lastBody()).toMatchObject({ uid: 'uid-morgens', erledigt: true })
  })

  it('hält bei 429 die verlangte Pause ein, auch für frisch geänderte Dienste', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(429, { 'retry-after': '1800' })
    await tick()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    respond(200)
    later(20)
    await retryPendingDutyPushes()
    await tick(false) // Änderung während der Pause: bleibt vorgemerkt
    await tick()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await morningTask()).externalSync).toBe('pending')

    later(11) // Pause vorbei
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((await morningTask()).externalSync).toBe('synced')
  })

  it('schreibt erfolgreiche Meldungen ins Log, ohne Schlüssel oder Adresse', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await tick()
    await waitForSync('synced')
    await vi.waitFor(() => expect(JSON.stringify(log.mock.calls)).toContain('bestätigt (HTTP 200'))
    const text = JSON.stringify(log.mock.calls)
    expect(text).toContain('erledigt=true')
    expect(text).not.toContain('geheim123')
    expect(text).not.toContain('example.com')
  })

  it('gibt bei 404 auf, ohne den Haken anzufassen oder den Schlüssel zu loggen', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(404)
    await tick()
    await waitForSync('rejected')
    expect(await isTicked()).toBe(true)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(error.mock.calls)).not.toContain('geheim123')
  })

  it.each([400, 405, 413, 415])('gibt bei %i auf, statt die unveränderte Anfrage zu wiederholen', async (status) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(status)
    await tick()
    await waitForSync('rejected')
    expect(await isTicked()).toBe(true)
    expect((await morningTask()).externalError).toBe(String(status))
    later(300)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const text = JSON.stringify(error.mock.calls)
    expect(text).toContain(`HTTP ${status}`)
    expect(text).toContain('nicht automatisch wiederholt')
    expect(text).not.toContain('geheim123')
  })

  it.each([301, 302, 307, 308])('folgt bei %i keiner Weiterleitung und gibt auf', async (status) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(status, { location: 'https://anderswo.example/x' })
    await tick()
    await waitForSync('rejected')
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
    expect((await morningTask()).externalError).toBe(String(status))
    later(300)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const text = JSON.stringify(error.mock.calls)
    expect(text).toContain('Weiterleitung, nicht verfolgt')
    expect(text).not.toContain('geheim123')
  })

  it('meldet nichts für Aufgaben ohne ausstehende Meldung', async () => {
    expect(await pushDutyState((await morningTask()).id)).toBe('skipped')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Dienstplan: Meldestatus, Hinweis an die Admins, erneut senden', () => {
  it('merkt sich Zeitpunkt und Grund des letzten Fehlschlags und räumt nach Erfolg auf', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))
    let task = await morningTask()
    expect(task.externalAttemptAt).toBeInstanceOf(Date)
    expect(task.externalPendingSince).toBeInstanceOf(Date)
    expect(dutyPushTiming(task.id).nextAttemptAt).not.toBeNull()

    respond(200)
    later(15)
    await retryPendingDutyPushes()
    task = await morningTask()
    expect(task).toMatchObject({ externalSync: 'synced', externalError: null, externalPendingSince: null })
    expect(dutyPushTiming(task.id).nextAttemptAt).toBeNull()
    expect(sendPushToAdmins).not.toHaveBeenCalled()
  })

  it('schreibt bei einem Fehlschlag den Antworttext ins Log, ohne Schlüssel und Adresse', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(503, { 'content-type': 'application/json', 'retry-after': '120', 'x-request-id': 'req-4711', server: 'nginx' },
      `{"error":"quota",\n "key":"geheim123","url":"${DONE_URL}","text":"${'x'.repeat(600)}"}`)
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))
    await vi.waitFor(() => expect(JSON.stringify(warn.mock.calls)).toContain('Antwort:'))
    const line = warn.mock.calls.map(c => c.join(' ')).find(l => l.includes('Antwort:'))
    expect(line).toContain('HTTP 503')
    expect(line).toContain('Content-Type: application/json')
    expect(line).toContain('Retry-After: 120')
    expect(line).toContain('X-Request-ID: req-4711')
    expect(line).toContain('Server: nginx')
    expect(line).toContain('"error":"quota"')
    expect(line).toContain('(gekürzt)')
    expect(line).not.toContain('geheim123')
    expect(line).not.toContain('example.com')
    expect(line).not.toContain('\n')
  })

  it('merkt sich die Request-ID des letzten Fehlversuchs und verwirft unpassende Werte', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(503, { 'x-request-id': '809935135952eb7ba737fe7fc4ca97b0' })
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalRequestId).toBe('809935135952eb7ba737fe7fc4ca97b0'))
    const id = (await morningTask()).id

    respond(503, { 'x-request-id': 'geheim123 <script>' })
    expect(await resendDutyState(id)).toBe('retry')
    expect((await morningTask()).externalRequestId).toBeNull()

    respond(503, { 'x-request-id': 'abc-123' })
    await resendDutyState(id)
    expect((await morningTask()).externalRequestId).toBe('abc-123')

    respond(200)
    expect(await resendDutyState(id)).toBe('ok')
    expect((await morningTask()).externalRequestId).toBeNull()
  })

  it('informiert die Admins einmal, wenn eine Meldung länger als 3 Stunden hängt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    later(170)
    await retryPendingDutyPushes()
    expect(sendPushToAdmins).not.toHaveBeenCalled()

    later(15)
    await retryPendingDutyPushes()
    expect(sendPushToAdmins).toHaveBeenCalledTimes(1)
    const body = vi.mocked(sendPushToAdmins).mock.calls[0][0].body
    expect(body).toContain('Hühner: Futter runterlassen')
    expect(body).toContain('01.12.')
    expect(body).not.toContain('geheim123')

    later(240)
    await retryPendingDutyPushes()
    expect(sendPushToAdmins).toHaveBeenCalledTimes(1)
  })

  it('informiert die Admins sofort, wenn die Quelle ablehnt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(404)
    await tick()
    await waitForSync('rejected')
    await vi.waitFor(() => expect(sendPushToAdmins).toHaveBeenCalledTimes(1))
    expect(vi.mocked(sendPushToAdmins).mock.calls[0][0].body).toContain('abgelehnt')
    expect((await morningTask()).externalError).toBe('404')
  })

  it('sendet auf Wunsch sofort erneut, auch nach einer Ablehnung', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))
    const id = (await morningTask()).id

    respond(404)
    expect(await resendDutyState(id)).toBe('rejected') // ohne Wartezeit
    expect(fetchMock).toHaveBeenCalledTimes(2)

    respond(200)
    expect(await resendDutyState(id)).toBe('ok')
    expect((await morningTask()).externalSync).toBe('synced')

    expect(await resendDutyState(id)).toBe('skipped') // nichts mehr offen
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('hält beim erneuten Senden eine verlangte Pause ein', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond(429, { 'retry-after': '1800' })
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('429'))
    const id = (await morningTask()).id
    expect(await resendDutyState(id)).toBe('paused')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(dutyPushTiming(id).pausedUntil).not.toBeNull()
  })
})

describe('Dienstplan: Erledigt-Status aus dem Abo', () => {
  it('übernimmt einen in der Quelle gesetzten Haken, ohne ihn zurückzumelden', async () => {
    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'TRUE' }))
    await syncDutyCalendar()
    expect(await isTicked()).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    // Im Verlauf steht der Haken mit seiner Herkunft, ohne Person
    const logs = () => prisma.taskLog.findMany({ where: { taskTitle: 'Hühner: Futter runterlassen' } })
    expect(await logs()).toMatchObject([{ status: 'completed', userName: 'Dienstplan', completedBy: null, taskType: 'once', forDate: DAY }])

    // In der Quelle wieder entfernt: hier auch
    feedMock.mockResolvedValue(feed({ 'X-HUHN-ERLEDIGT': 'false' }))
    await syncDutyCalendar()
    expect(await isTicked()).toBe(false)
    expect(await logs()).toEqual([]) // Eintrag verschwindet mit dem Haken
  })

  it('entfernt keinen Haken, der die Quelle nie erreicht hat', async () => {
    delete process.env.DUTY_DONE_URL
    await tick()
    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'FALSE' }))
    await syncDutyCalendar()
    expect(await isTicked()).toBe(true)
  })

  it('lässt den eigenen Stand gewinnen, solange das Abo hinterherhinken kann', async () => {
    await tick()
    await waitForSync('synced')
    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'FALSE' }))
    await syncDutyCalendar() // direkt nach der Meldung: Abo noch alt
    expect(await isTicked()).toBe(true)

    vi.setSystemTime(new Date(`${DAY}T07:00:00Z`)) // halbe Stunde später
    await syncDutyCalendar()
    expect(await isTicked()).toBe(false)
  })

  it('wertet eine hängende Meldung als angekommen, wenn der Kalender denselben Stand zeigt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))

    // Kalender zeigt noch "offen": Meldung bleibt vorgemerkt
    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'FALSE' }))
    await syncDutyCalendar()
    expect((await morningTask()).externalSync).toBe('pending')
    expect(await isTicked()).toBe(true)

    // Kalender zeigt "erledigt": nichts mehr zu melden
    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'TRUE' }))
    await syncDutyCalendar()
    expect(await morningTask()).toMatchObject({ externalSync: 'synced', externalError: null, externalPendingSince: null })
    expect(await isTicked()).toBe(true)
    expect(JSON.stringify(log.mock.calls)).toContain('nicht mehr nötig')

    later(300)
    await retryPendingDutyPushes()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sendPushToAdmins).not.toHaveBeenCalled()
  })

  it('gleicht beim Kalenderabruf erst den Kalender ab und wiederholt danach nur, was noch fehlt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))

    // Wiederholung fällig, die Quelle hat den Haken trotz 503 gesetzt: keine zweite Meldung
    later(15)
    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'TRUE' }))
    await syncDutyCalendar()
    expect((await morningTask()).externalSync).toBe('synced')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('wiederholt beim Kalenderabruf, wenn der Kalender den Stand noch nicht zeigt, auch nach einem fehlgeschlagenen Abruf', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    respond(503)
    await tick()
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))

    respond(200)
    later(15)
    feedMock.mockRejectedValue(new Error('Abruf fehlgeschlagen'))
    await syncDutyCalendar()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((await morningTask()).externalSync).toBe('synced')
    expect(lastBody()).toMatchObject({ uid: 'uid-morgens', erledigt: true })
  })

  it('wertet auch ein zurückgenommenes Abhaken als angekommen, wenn der Kalender "offen" zeigt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await tick()
    await waitForSync('synced')
    respond(503)
    await tick(false)
    await vi.waitFor(async () => expect((await morningTask()).externalError).toBe('503'))

    feedMock.mockResolvedValue(feed({ 'HUHN-ERLEDIGT': 'FALSE' }))
    await syncDutyCalendar()
    expect((await morningTask()).externalSync).toBe('synced')
    expect(await isTicked()).toBe(false)
  })

  it('ändert nichts, wenn das Feld fehlt', async () => {
    await tick()
    await waitForSync('synced')
    vi.setSystemTime(new Date(`${DAY}T07:00:00Z`))
    await syncDutyCalendar()
    expect(await isTicked()).toBe(true)
  })
})
