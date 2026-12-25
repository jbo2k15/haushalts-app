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
const { syncDutyCalendar, dutyFromEvent, resetDutyTodayReport } = await import('../../src/services/duty-calendar.js')
const { syncWasteCalendar } = await import('../../src/services/waste-calendar.js')
const { expireOnce } = await import('../../src/services/scheduler.js')
const { getTaskOverview, completeTask } = await import('../../src/domain/tasks.js')

const ORIGINAL = { url: process.env.DUTY_ICAL_URL, filter: process.env.DUTY_ICAL_FILTER, label: process.env.DUTY_ICAL_LABEL, waste: process.env.WASTE_ICAL_URL }
const SECRET_URL = 'https://example.com/huhn/kalender.ics?key=geheim123'

// 09:00 bzw. 17:00 Berliner Winterzeit = 08:00Z / 16:00Z
const morning = day => ({ type: 'VEVENT', summary: 'Futter runterlassen', start: new Date(`${day}T08:00:00Z`) })
const evening = day => ({ type: 'VEVENT', summary: 'Futter hochziehen', start: new Date(`${day}T16:00:00Z`) })

function mockToday(day) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${day}T06:30:00Z`))
}

const dutyTasks = () => prisma.task.findMany({ where: { autoSource: 'duty' }, orderBy: [{ dueDate: 'asc' }, { sortOrder: 'asc' }] })

beforeEach(() => {
  resetDutyTodayReport()
  process.env.DUTY_ICAL_URL = SECRET_URL
  process.env.DUTY_ICAL_LABEL = 'Hühner'
  delete process.env.DUTY_ICAL_FILTER
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const [key, env] of [['url', 'DUTY_ICAL_URL'], ['filter', 'DUTY_ICAL_FILTER'], ['label', 'DUTY_ICAL_LABEL'], ['waste', 'WASTE_ICAL_URL']]) {
    if (ORIGINAL[key] === undefined) delete process.env[env]
    else process.env[env] = ORIGINAL[key]
  }
  vi.mocked(ical.async.fromURL).mockReset()
  vi.mocked(feedMock).mockReset()
})

describe('dutyFromEvent', () => {
  it('bildet Titel mit Vorsatz, Berliner Datum und Tageszeit', () => {
    expect(dutyFromEvent(morning('2026-12-01'), { label: 'Hühner' })).toEqual({
      title: 'Hühner: Futter runterlassen', dueDate: '2026-12-01', minutes: 540, timeOfDay: 'morning', uid: null, done: null,
    })
    expect(dutyFromEvent(evening('2026-12-01'))).toMatchObject({ title: 'Futter hochziehen', timeOfDay: 'evening' })
  })

  it('rechnet einen späten UTC-Termin auf den Berliner Tag um', () => {
    const late = { type: 'VEVENT', summary: 'Stall zu', start: new Date('2026-12-01T23:30:00Z') }
    expect(dutyFromEvent(late)).toMatchObject({ dueDate: '2026-12-02', title: 'Stall zu' })
  })

  it('filtert nach Text in Titel, Beschreibung oder Teilnehmern', () => {
    const other = { ...morning('2026-12-02'), description: 'Beispiel · Robin, Sam' }
    const ours = { ...morning('2026-12-01'), description: 'Muster · Alex, Kim' }
    expect(dutyFromEvent(other, { filter: 'muster' })).toBeNull()
    expect(dutyFromEvent(ours, { filter: 'muster' })).not.toBeNull()
  })

  it('ganztägige Termine bekommen keine Uhrzeit', () => {
    const allDay = { type: 'VEVENT', summary: 'Stall ausmisten', start: new Date(2026, 11, 5), datetype: 'date' }
    expect(dutyFromEvent(allDay)).toEqual({ title: 'Stall ausmisten', dueDate: '2026-12-05', minutes: null, timeOfDay: null, uid: null, done: null })
  })

  it('ignoriert Einträge ohne Titel oder mit kaputtem Datum', () => {
    expect(dutyFromEvent({ type: 'VEVENT', summary: '  ', start: new Date() })).toBeNull()
    expect(dutyFromEvent({ type: 'VEVENT', summary: 'X', start: 'kaputt' })).toBeNull()
    expect(dutyFromEvent({ type: 'VTIMEZONE' })).toBeNull()
  })
})

describe('syncDutyCalendar', () => {
  it('tut nichts ohne DUTY_ICAL_URL und lehnt http-Links ab', async () => {
    delete process.env.DUTY_ICAL_URL
    await syncDutyCalendar()
    process.env.DUTY_ICAL_URL = 'http://example.com/unsicher.ics'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await syncDutyCalendar()
    expect(feedMock).not.toHaveBeenCalled()
    expect(await dutyTasks()).toHaveLength(0)
  })

  it('legt Dienste von heute bis 7 Tage im Voraus an, nicht darüber hinaus und keine vergangenen', async () => {
    mockToday('2026-12-01')
    feedMock.mockResolvedValue({
      a: morning('2026-11-28'), b: evening('2026-11-28'),
      c: morning('2026-12-01'), d: evening('2026-12-01'),
      e: morning('2026-12-04'), f: evening('2026-12-04'),
      g: morning('2026-12-10'),
    })

    await syncDutyCalendar()
    await syncDutyCalendar() // idempotent

    const tasks = await dutyTasks()
    expect(tasks.map(t => `${t.dueDate} ${t.title}`)).toEqual([
      '2026-12-01 Hühner: Futter runterlassen',
      '2026-12-01 Hühner: Futter hochziehen',
      '2026-12-04 Hühner: Futter runterlassen',
      '2026-12-04 Hühner: Futter hochziehen',
    ])
    expect(tasks[0]).toMatchObject({ type: 'once', isAutoGenerated: true, isActive: true, timeOfDay: 'morning' })
  })

  it('zeigt nur die Dienste von heute an, und sie lassen sich abhaken', async () => {
    mockToday('2026-12-01')
    const user = await prisma.user.create({ data: { email: 'huhn@test.com', passwordHash: 'x', name: 'Tobias', approved: true } })
    feedMock.mockResolvedValue({ c: morning('2026-12-01'), d: evening('2026-12-01'), e: morning('2026-12-04') })
    await syncDutyCalendar()

    const once = (await getTaskOverview()).once
    expect(once.map(t => t.title)).toEqual(['Hühner: Futter runterlassen', 'Hühner: Futter hochziehen'])
    expect(once[0]).toMatchObject({ infoOnly: false, completed: false, isOverdue: false })

    expect(await completeTask(once[0].id, { userId: user.id, userName: user.name, desired: true })).toEqual({ completed: true })
    expect((await getTaskOverview()).once[0].completed).toBe(true)
  })

  it('zeigt den Dienst am Vortag als Vorschau, die sich nicht abhaken lässt, und früher gar nicht', async () => {
    const user = await prisma.user.create({ data: { email: 'huhn2@test.com', passwordHash: 'x', name: 'Tobias', approved: true } })
    mockToday('2026-12-02')
    feedMock.mockResolvedValue({ e: morning('2026-12-04'), f: evening('2026-12-04') })
    await syncDutyCalendar()
    expect((await getTaskOverview()).once).toHaveLength(0) // zwei Tage vorher

    vi.setSystemTime(new Date('2026-12-03T06:30:00Z')) // Vortag
    const preview = (await getTaskOverview()).once
    expect(preview.map(t => t.title)).toEqual(['Hühner: Futter runterlassen', 'Hühner: Futter hochziehen'])
    expect(preview.every(t => t.infoOnly && !t.completed && !t.isOverdue)).toBe(true)
    await expect(completeTask(preview[0].id, { userId: user.id, userName: user.name, desired: true })).rejects.toThrow()

    vi.setSystemTime(new Date('2026-12-04T06:30:00Z')) // Diensttag
    expect((await getTaskOverview()).once.every(t => !t.infoOnly)).toBe(true)
  })

  it('benennt vorgemerkte Dienste mit Uhrzeit im Titel um, statt sie doppelt anzulegen', async () => {
    mockToday('2026-12-01')
    const old = await prisma.task.create({
      data: {
        title: 'Hühner: Futter runterlassen (09:00)', type: 'once', priority: 'normal', dueDate: '2026-12-01',
        isAutoGenerated: true, autoSource: 'duty', isActive: true, sortOrder: 540, timeOfDay: 'morning',
      },
    })
    await prisma.taskCompletion.create({ data: { taskId: old.id, forDate: '2026-12-01' } })
    feedMock.mockResolvedValue({ c: morning('2026-12-01'), d: evening('2026-12-01') })
    await syncDutyCalendar()

    const tasks = await dutyTasks()
    expect(tasks.map(t => t.title)).toEqual(['Hühner: Futter runterlassen', 'Hühner: Futter hochziehen'])
    expect(tasks[0].id).toBe(old.id) // Haken bleibt an derselben Aufgabe
  })

  it('entfernt einen getauschten Dienst, behält aber einen schon abgehakten', async () => {
    mockToday('2026-12-01')
    feedMock.mockResolvedValue({ c: morning('2026-12-01'), d: evening('2026-12-01'), e: morning('2026-12-04') })
    await syncDutyCalendar()
    const [done] = await dutyTasks()
    await prisma.taskCompletion.create({ data: { taskId: done.id, forDate: '2026-12-01' } })

    // Familie hat getauscht: alle bisherigen Dienste fehlen, neuer am 03.12.
    feedMock.mockResolvedValue({ x: morning('2026-12-03') })
    await syncDutyCalendar()

    expect((await dutyTasks()).map(t => `${t.dueDate} ${t.title}`)).toEqual([
      '2026-12-01 Hühner: Futter runterlassen',
      '2026-12-03 Hühner: Futter runterlassen',
    ])
  })

  it('räumt bei leerem Abo oder fehlgeschlagenem Abruf nichts weg und loggt den Link nicht', async () => {
    mockToday('2026-12-01')
    feedMock.mockResolvedValue({ c: morning('2026-12-01'), e: morning('2026-12-04') })
    await syncDutyCalendar()

    feedMock.mockResolvedValue({})
    await syncDutyCalendar()
    expect(await dutyTasks()).toHaveLength(2)

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    feedMock.mockRejectedValue(new Error(`Request to ${SECRET_URL} failed: 503`))
    vi.useRealTimers()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T06:30:00Z'))
    const run = syncDutyCalendar()
    await vi.advanceTimersByTimeAsync(60000)
    await run
    expect(await dutyTasks()).toHaveLength(2)
    expect(JSON.stringify(errors.mock.calls)).not.toContain('geheim123')
  })

  it('berücksichtigt DUTY_ICAL_FILTER für ein Abo mit allen Familien', async () => {
    mockToday('2026-12-01')
    process.env.DUTY_ICAL_FILTER = 'Muster'
    feedMock.mockResolvedValue({
      a: { ...morning('2026-12-01'), description: 'Muster · Alex, Kim' },
      b: { ...morning('2026-12-02'), description: 'Beispiel · Robin, Sam' },
    })
    await syncDutyCalendar()
    expect((await dutyTasks()).map(t => t.dueDate)).toEqual(['2026-12-01'])
  })
})

// Kommt ein Haken aus der Quelle nicht an, muss sich am Log ablesen lassen,
// was der Kalender tagsüber über die Dienste von heute gesagt hat - und seit
// wann.
describe('Dienstplan-Kalender: Stand für heute im Log', () => {
  const DAY = '2026-12-01'
  const withDone = (event, done) => ({ ...event, 'X-HUHN-ERLEDIGT': done ? 'TRUE' : 'FALSE' })
  const todayLines = () => vi.mocked(console.log).mock.calls.map(c => String(c[0])).filter(l => l.includes('Kalender für heute'))

  beforeEach(() => {
    mockToday(DAY)
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('hält beim ersten Abruf fest, wie viele Dienste von heute erledigt, offen oder ohne Angabe sind', async () => {
    feedMock.mockResolvedValue({ a: withDone(morning(DAY), true), b: withDone(evening(DAY), false), c: withDone(morning('2026-12-02'), true) })
    await syncDutyCalendar()
    expect(todayLines()).toEqual(['Dienstplan: Kalender für heute: 1 erledigt, 1 offen, 0 ohne Angabe'])
  })

  it('zählt einen Termin ohne das Feld als "ohne Angabe", nicht als offen', async () => {
    feedMock.mockResolvedValue({ a: morning(DAY), b: withDone(evening(DAY), false) })
    await syncDutyCalendar()
    expect(todayLines()).toEqual(['Dienstplan: Kalender für heute: 0 erledigt, 1 offen, 1 ohne Angabe'])
  })

  it('wiederholt die Zeile nicht, solange der Kalender dasselbe sagt', async () => {
    feedMock.mockResolvedValue({ a: withDone(morning(DAY), true), b: withDone(evening(DAY), false) })
    await syncDutyCalendar()
    await syncDutyCalendar()
    await syncDutyCalendar()
    expect(todayLines()).toHaveLength(1)
  })

  it('schreibt eine neue Zeile, sobald der Kalender einen Haken meldet oder zurücknimmt', async () => {
    feedMock.mockResolvedValue({ a: withDone(morning(DAY), true), b: withDone(evening(DAY), false) })
    await syncDutyCalendar()
    feedMock.mockResolvedValue({ a: withDone(morning(DAY), true), b: withDone(evening(DAY), true) })
    await syncDutyCalendar()
    feedMock.mockResolvedValue({ a: withDone(morning(DAY), false), b: withDone(evening(DAY), true) })
    await syncDutyCalendar()
    expect(todayLines()).toEqual([
      'Dienstplan: Kalender für heute: 1 erledigt, 1 offen, 0 ohne Angabe',
      'Dienstplan: Kalender für heute: 2 erledigt, 0 offen, 0 ohne Angabe',
      'Dienstplan: Kalender für heute: 1 erledigt, 1 offen, 0 ohne Angabe',
    ])
  })

  it('schreibt am nächsten Tag wieder eine Zeile, auch bei gleichen Zahlen', async () => {
    feedMock.mockResolvedValue({ a: withDone(morning(DAY), false), b: withDone(morning('2026-12-02'), false) })
    await syncDutyCalendar()
    vi.setSystemTime(new Date('2026-12-02T06:30:00Z'))
    await syncDutyCalendar()
    expect(todayLines()).toEqual([
      'Dienstplan: Kalender für heute: 0 erledigt, 1 offen, 0 ohne Angabe',
      'Dienstplan: Kalender für heute: 0 erledigt, 1 offen, 0 ohne Angabe',
    ])
  })

  it('schreibt nichts an einem Tag ohne Dienst, aber eine Zeile, wenn ein gemeldeter Dienst von heute verschwindet', async () => {
    feedMock.mockResolvedValue({ a: withDone(morning('2026-12-03'), false) })
    await syncDutyCalendar()
    expect(todayLines()).toEqual([])

    feedMock.mockResolvedValue({ a: withDone(morning(DAY), false), b: withDone(morning('2026-12-03'), false) })
    await syncDutyCalendar()
    feedMock.mockResolvedValue({ b: withDone(morning('2026-12-03'), false) })
    await syncDutyCalendar()
    expect(todayLines()).toEqual([
      'Dienstplan: Kalender für heute: 0 erledigt, 1 offen, 0 ohne Angabe',
      'Dienstplan: Kalender für heute: 0 erledigt, 0 offen, 0 ohne Angabe',
    ])
  })

  it('nennt weder Titel noch UID noch den Kalender-Link', async () => {
    feedMock.mockResolvedValue({ a: { ...withDone(morning(DAY), true), uid: 'geheime-uid@example.com' } })
    await syncDutyCalendar()
    const line = todayLines().join(' ')
    expect(line).not.toMatch(/Futter|geheime-uid|geheim123|example\.com/)
  })

  it('schreibt nichts, wenn der Abruf scheitert oder die Quelle um eine Pause bat', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    feedMock.mockResolvedValue(null)
    await syncDutyCalendar()
    feedMock.mockRejectedValue(new Error('HTTP 500'))
    await syncDutyCalendar()
    expect(todayLines()).toEqual([])
  })
})

describe('Dienste und die übrige Aufgabenlogik', () => {
  it('nicht erledigte Dienste verfallen in der Nacht danach, erledigte ohne Log-Eintrag', async () => {
    mockToday('2026-12-01')
    feedMock.mockResolvedValue({ c: morning('2026-12-01'), d: evening('2026-12-01') })
    await syncDutyCalendar()
    const [early, late] = await dutyTasks()
    await prisma.taskCompletion.create({ data: { taskId: early.id, forDate: '2026-12-01' } })

    await expireOnce() // noch am Diensttag: nichts passiert
    expect((await dutyTasks()).every(t => t.isActive)).toBe(true)

    vi.setSystemTime(new Date('2026-12-01T23:30:00Z')) // 00:30 am 02.12.
    await expireOnce()

    expect((await dutyTasks()).every(t => !t.isActive)).toBe(true)
    const expired = await prisma.taskLog.findMany({ where: { status: 'expired' } })
    expect(expired.map(l => l.taskId)).toEqual([late.id])
  })

  it('der Abfallkalender-Sync lässt Dienste unangetastet', async () => {
    mockToday('2026-12-01')
    feedMock.mockResolvedValue({ e: morning('2026-12-04') })
    await syncDutyCalendar()

    process.env.WASTE_ICAL_URL = 'https://example.com/waste.ics'
    ical.async.fromURL.mockResolvedValue({ w: { type: 'VEVENT', summary: 'Gelbe Tonne', start: new Date('2026-12-03T00:00:00Z') } })
    await syncWasteCalendar()

    expect(await dutyTasks()).toHaveLength(1)
    expect(await prisma.task.count({ where: { isAutoGenerated: true, autoSource: null } })).toBe(1)
  })
})
