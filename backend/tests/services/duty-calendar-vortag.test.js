import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import ical from 'node-ical'
import prisma from '../../src/lib/prisma.js'

// Vortagsabgleich des Dienstplan-Kalenders: Der Abruf um Mitternacht trägt
// Haken nach, die in der Quelle erst nach dem letzten Abruf des Diensttags
// gesetzt wurden. Die Kalenderdaten sind die synthetischen Beispiele der
// Hühnerstall-App (keine echten Termine) und laufen durch den echten
// node-ical-Parser - samt der bei 75 Byte umgebrochenen UID-Zeile, so wie
// das Abo sie ausliefert.

vi.mock('../../src/services/duty-feed.js', async (original) => ({
  ...(await original()),
  fetchDutyFeed: vi.fn(),
}))
vi.mock('../../src/services/push.js', () => ({
  sendPushToUser: vi.fn(),
  sendPushToAdmins: vi.fn(),
}))

const feedMock = (await import('../../src/services/duty-feed.js')).fetchDutyFeed
const { syncDutyCalendar, dutyFromEvent } = await import('../../src/services/duty-calendar.js')
const { resetDutyDoneState } = await import('../../src/services/duty-done.js')
const { expireOnce } = await import('../../src/services/scheduler.js')

const ENV_KEYS = ['DUTY_ICAL_URL', 'DUTY_ICAL_LABEL', 'DUTY_ICAL_FILTER', 'DUTY_DONE_URL', 'DUTY_DONE_KEY']
const ORIGINAL = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))

const DAY = '2026-12-10'
const UID = `${'0123456789abcdef'.repeat(4)}@ab.test`
const OTHER_UID = `${'fedcba9876543210'.repeat(4)}@ab.test`

// Ein Kalender mit genau einem Termin (17:00 Uhr Berliner Zeit am 10.12.).
// Die UID-Zeile ist 76 Byte lang und wird wie im echten Abo nach 75 Byte
// umgebrochen: Zeilenende CRLF, Fortsetzung mit einem führenden Leerzeichen.
function calendar({ uid = UID, sequence, done }) {
  const uidLine = `UID:${uid}`
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//example.org//Huehnerstall-Beispiel//DE',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    uidLine.slice(0, 75),
    ` ${uidLine.slice(75)}`,
    'DTSTAMP:20261210T190000Z',
    `SEQUENCE:${sequence}`,
    'DTSTART:20261210T160000Z',
    'SUMMARY:Testdienst',
    `X-HUHN-ERLEDIGT:${done ? 'TRUE' : 'FALSE'}`,
    'DESCRIPTION:Zuständig: Testperson',
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}
const OPEN = { sequence: 0, done: false }
const DONE = { sequence: 1, done: true }
const REOPENED = { sequence: 2, done: false }

const serve = variant => feedMock.mockResolvedValue(ical.sync.parseICS(calendar(variant)))

let fetchMock
const dutyTask = () => prisma.task.findFirst({ where: { autoSource: 'duty' } })
const completions = () => prisma.taskCompletion.findMany()
const expiredLogs = () => prisma.taskLog.count({ where: { status: 'expired' } })

// 00:00 Uhr am 11.12.: erst der Nachtlauf (Dienst von gestern ausblenden und
// als verfallen loggen), dann der Kalenderabruf - in dieser Reihenfolge
// laufen sie auch im Scheduler.
async function midnight(options = { reconcileYesterday: true }) {
  vi.setSystemTime(new Date(`${DAY}T23:00:30Z`))
  await expireOnce()
  await syncDutyCalendar(options)
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${DAY}T20:00:00Z`)) // 21:00 Uhr, letzter Abruf des Tages
  process.env.DUTY_ICAL_URL = 'https://example.com/huhn/kalender.ics?key=geheim123'
  process.env.DUTY_ICAL_LABEL = 'Hühner'
  process.env.DUTY_DONE_URL = 'https://example.com/huhn/api/dienst-erledigt'
  delete process.env.DUTY_ICAL_FILTER
  delete process.env.DUTY_DONE_KEY
  resetDutyDoneState()
  fetchMock = vi.fn().mockResolvedValue({ status: 503, ok: false, headers: { get: () => null }, text: async () => '' })
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  serve(OPEN)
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
  vi.mocked(feedMock).mockReset()
})

describe('Dienstplan-Kalender: umgebrochene UID-Zeile', () => {
  it('setzt die bei 75 Byte gefaltete UID wieder vollständig zusammen', () => {
    const text = calendar(DONE)
    expect(text).toContain('@ab.tes\r\n t\r\n')

    const events = Object.values(ical.sync.parseICS(text)).filter(e => e.type === 'VEVENT')
    expect(events).toHaveLength(1)
    expect(dutyFromEvent(events[0], { label: 'Hühner' })).toEqual({
      title: 'Hühner: Testdienst', dueDate: DAY, minutes: 1020, timeOfDay: 'evening', uid: UID, done: true,
    })
  })

  it('speichert die vollständige UID am Dienst', async () => {
    expect(await dutyTask()).toMatchObject({ title: 'Hühner: Testdienst', dueDate: DAY, externalUid: UID, isActive: true })
  })
})

describe('Dienstplan-Kalender: Vortagsabgleich um 0 und 6 Uhr', () => {
  const reportLines = () => vi.mocked(console.log).mock.calls.map(c => String(c[0])).filter(l => l.includes('Vortagsabgleich'))

  it('hält im Log fest, was der Kalender für gestern geliefert hat', async () => {
    serve(DONE)
    await midnight()
    expect(reportLines()).toEqual(['Dienstplan: Vortagsabgleich - Kalender für gestern: 1 erledigt, 0 offen, 0 ohne Angabe; 1 nachgetragen'])
  })

  it('loggt auch dann, wenn der Kalender den Dienst von gestern als offen führt', async () => {
    serve(OPEN)
    await midnight()
    expect(reportLines()).toEqual(['Dienstplan: Vortagsabgleich - Kalender für gestern: 0 erledigt, 1 offen, 0 ohne Angabe; 0 nachgetragen'])
    expect(await completions()).toHaveLength(0)
  })

  it('loggt nichts bei einem Abruf ohne Vortagsabgleich', async () => {
    serve(DONE)
    await midnight({})
    expect(reportLines()).toEqual([])
  })

  it('trägt einen spät in der Quelle gesetzten Haken beim bekannten Dienst von gestern nach', async () => {
    serve(DONE)
    await midnight()

    const task = await dutyTask()
    expect(task).toMatchObject({ dueDate: DAY, externalUid: UID, isActive: false, externalSync: 'synced' })
    expect(await completions()).toMatchObject([{ taskId: task.id, forDate: DAY, completedBy: null }])
    // Der Nachtlauf hatte den Dienst schon als verfallen geloggt
    expect(await expiredLogs()).toBe(0)
    expect(await prisma.task.count()).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()

    // Ein weiterer Lauf ändert nichts mehr
    await syncDutyCalendar({ reconcileYesterday: true })
    expect(await completions()).toHaveLength(1)
    expect(await prisma.task.count()).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('übernimmt eine späte Rücknahme (FALSE, SEQUENCE:2) nicht', async () => {
    const task = await dutyTask()
    await prisma.taskCompletion.create({ data: { taskId: task.id, forDate: DAY } })
    await prisma.task.update({ where: { id: task.id }, data: { externalSync: 'synced' } })

    serve(REOPENED)
    await midnight()

    expect(await completions()).toHaveLength(1)
    expect(await prisma.task.count()).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lässt einen offenen Dienst von gestern bei FALSE offen und verfallen', async () => {
    await midnight()

    expect(await completions()).toHaveLength(0)
    expect(await expiredLogs()).toBe(1)
    expect(await prisma.task.count()).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ignoriert eine unbekannte UID trotz gleichem Titel, Datum und Uhrzeit', async () => {
    serve({ ...DONE, uid: OTHER_UID })
    await midnight()

    expect(await completions()).toHaveLength(0)
    expect(await expiredLogs()).toBe(1)
    expect(await prisma.task.count()).toBe(1)
    expect((await dutyTask()).externalUid).toBe(UID)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('trägt um 6 Uhr nach, was der Kalender um Mitternacht noch als offen geliefert hat', async () => {
    // Haken kurz vor Mitternacht gesetzt, der Kalender der Quelle war um 0 Uhr noch alt
    serve(OPEN)
    await midnight()
    expect(await completions()).toHaveLength(0)
    expect(await expiredLogs()).toBe(1)

    serve(DONE)
    vi.setSystemTime(new Date('2026-12-11T05:00:00Z')) // 06:00 Uhr
    await syncDutyCalendar({ reconcileYesterday: true })

    const task = await dutyTask()
    expect(task).toMatchObject({ dueDate: DAY, isActive: false, externalSync: 'synced' })
    expect(await completions()).toMatchObject([{ taskId: task.id, forDate: DAY, completedBy: null }])
    expect(await expiredLogs()).toBe(0)
    expect(await prisma.task.count()).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(reportLines()).toEqual([
      'Dienstplan: Vortagsabgleich - Kalender für gestern: 0 erledigt, 1 offen, 0 ohne Angabe; 0 nachgetragen',
      'Dienstplan: Vortagsabgleich - Kalender für gestern: 1 erledigt, 0 offen, 0 ohne Angabe; 1 nachgetragen',
    ])
  })

  it('gleicht den Vortag nur bei den Abrufen um 0 und 6 Uhr ab, nicht bei späteren Abrufen oder nach einem Neustart', async () => {
    serve(DONE)
    await midnight({}) // Abruf ohne Vortagsabgleich
    vi.setSystemTime(new Date('2026-12-11T11:00:00Z')) // 12:00 Uhr
    await syncDutyCalendar()

    expect(await completions()).toHaveLength(0)
    expect(await expiredLogs()).toBe(1)
    expect(await prisma.task.count()).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fasst einen Dienst nicht an, dessen eigene Meldung noch aussteht', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Hier zurückgenommen, Meldung "offen" hat die Quelle noch nicht erreicht
    const task = await dutyTask()
    await prisma.task.update({ where: { id: task.id }, data: { externalSync: 'pending', externalPendingSince: new Date(`${DAY}T22:50:00Z`) } })

    serve(DONE)
    await midnight()

    expect(await completions()).toHaveLength(0)
    expect((await dutyTask()).externalSync).toBe('pending')
    // Die eine Anfrage ist die Wiederholung der eigenen Meldung, kein Echo des Abgleichs
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ uid: UID, erledigt: false })
  })

  it('wertet eine hängende Meldung von gestern als angekommen, wenn der Kalender denselben Stand zeigt', async () => {
    // Kurz vor Mitternacht hier abgehakt, Meldung wegen 503 noch nicht bestätigt
    const task = await dutyTask()
    await prisma.taskCompletion.create({ data: { taskId: task.id, forDate: DAY } })
    await prisma.task.update({ where: { id: task.id }, data: { externalSync: 'pending', externalPendingSince: new Date(`${DAY}T22:55:00Z`), externalError: '503' } })

    // Kalender zeigt "offen": Meldung bleibt vorgemerkt und wird wiederholt
    vi.setSystemTime(new Date('2026-12-11T07:00:00Z'))
    serve(OPEN)
    await syncDutyCalendar()
    expect((await dutyTask()).externalSync).toBe('pending')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Kalender zeigt "erledigt": nichts mehr zu melden, der Haken bleibt
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'))
    serve(DONE)
    await syncDutyCalendar()
    expect(await dutyTask()).toMatchObject({ externalSync: 'synced', externalError: null, externalPendingSince: null })
    expect(await completions()).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fasst einen Dienst nicht an, dessen Meldung abgelehnt oder eben erst bestätigt wurde', async () => {
    const task = await dutyTask()
    await prisma.task.update({ where: { id: task.id }, data: { externalSync: 'rejected' } })
    serve(DONE)
    await midnight()
    expect(await completions()).toHaveLength(0)

    // Rücknahme 5 Minuten vor Mitternacht bestätigt: das Abo kann noch den alten Stand zeigen
    await prisma.task.update({ where: { id: task.id }, data: { externalSync: 'synced', externalPushedAt: new Date(`${DAY}T22:55:30Z`) } })
    await syncDutyCalendar({ reconcileYesterday: true })
    expect(await completions()).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('legt für Termine von gestern nichts neu an', async () => {
    await prisma.task.deleteMany()
    serve(DONE)
    await midnight()

    expect(await prisma.task.count()).toBe(0)
    expect(await completions()).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
