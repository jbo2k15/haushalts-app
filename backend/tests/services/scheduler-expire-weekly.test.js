import { describe, it, expect, vi, afterEach } from 'vitest'
import prisma from '../../src/lib/prisma.js'
import { expireWeeklyTasks } from '../../src/services/scheduler.js'

afterEach(() => vi.useRealTimers())

// Nachtlauf am Montag, 2026-07-13: abgelaufene Woche = Mo 2026-07-06 bis So 2026-07-12.
const LAST_WEEK_START = '2026-07-06'
function mockMondayNight() {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-07-13T00:30:00Z'))
}

async function createTask(overrides = {}) {
  return prisma.task.create({
    data: { title: 'Bad putzen', type: 'weekly', priority: 'normal', createdAt: new Date('2026-06-01T00:00:00Z'), ...overrides },
  })
}

async function createUser() {
  return prisma.user.create({ data: { email: `${Math.random()}@test.com`, passwordHash: 'x', name: 'Test', role: 'user', approved: true } })
}

const expiredLogs = taskId => prisma.taskLog.findMany({ where: { taskId, status: 'expired' } })

describe('expireWeeklyTasks', () => {
  it('loggt eine in der abgelaufenen Woche nicht erledigte Aufgabe als verfallen, datiert auf den Montag dieser Woche', async () => {
    mockMondayNight()
    const task = await createTask()

    await expireWeeklyTasks()

    const logs = await expiredLogs(task.id)
    expect(logs).toHaveLength(1)
    expect(logs[0].forDate).toBe(LAST_WEEK_START)
    expect(logs[0].taskTitle).toBe('Bad putzen')
  })

  it('loggt nichts für eine in der abgelaufenen Woche erledigte Aufgabe', async () => {
    mockMondayNight()
    const user = await createUser()
    const task = await createTask()
    await prisma.taskCompletion.create({ data: { taskId: task.id, completedBy: user.id, forDate: LAST_WEEK_START } })

    await expireWeeklyTasks()

    expect(await expiredLogs(task.id)).toHaveLength(0)
  })

  it('lässt eine Erledigung aus der Woche davor nicht gelten', async () => {
    mockMondayNight()
    const user = await createUser()
    const task = await createTask()
    await prisma.taskCompletion.create({ data: { taskId: task.id, completedBy: user.id, forDate: '2026-06-29' } })

    await expireWeeklyTasks()

    expect(await expiredLogs(task.id)).toHaveLength(1)
  })

  it('läuft nur montags: an jedem anderen Wochentag wird nichts geloggt', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-14T00:30:00Z')) // Dienstag
    const task = await createTask()

    await expireWeeklyTasks()

    expect(await expiredLogs(task.id)).toHaveLength(0)
  })

  it('ignoriert deaktivierte Aufgaben und andere Aufgabentypen', async () => {
    mockMondayNight()
    const inactive = await createTask({ isActive: false })
    const daily = await createTask({ type: 'daily' })

    await expireWeeklyTasks()

    expect(await expiredLogs(inactive.id)).toHaveLength(0)
    expect(await expiredLogs(daily.id)).toHaveLength(0)
  })

  describe('Pausen', () => {
    it('loggt nichts, wenn die Aufgabe die ganze Woche einzeln pausiert war', async () => {
      mockMondayNight()
      const task = await createTask()
      await prisma.taskPause.create({ data: { taskId: task.id, pauseFrom: '2026-07-01', pauseTo: '2026-07-12' } })

      await expireWeeklyTasks()

      expect(await expiredLogs(task.id)).toHaveLength(0)
    })

    it('loggt nichts, wenn die ganze Woche in einer Pause für alle Aufgaben lag', async () => {
      mockMondayNight()
      const task = await createTask()
      await prisma.globalPause.create({ data: { pauseFrom: '2026-07-06', pauseTo: '2026-07-20' } })

      await expireWeeklyTasks()

      expect(await expiredLogs(task.id)).toHaveLength(0)
    })

    it('loggt nichts, wenn Einzelpause und Pause für alle die Woche nur gemeinsam lückenlos abdecken', async () => {
      mockMondayNight()
      const task = await createTask()
      await prisma.taskPause.create({ data: { taskId: task.id, pauseFrom: '2026-07-06', pauseTo: '2026-07-08' } })
      await prisma.globalPause.create({ data: { pauseFrom: '2026-07-09', pauseTo: '2026-07-12' } })

      await expireWeeklyTasks()

      expect(await expiredLogs(task.id)).toHaveLength(0)
    })

    it('loggt als verfallen, wenn die Pause die Woche nur teilweise abdeckt', async () => {
      mockMondayNight()
      const task = await createTask()
      await prisma.taskPause.create({ data: { taskId: task.id, pauseFrom: '2026-07-06', pauseTo: '2026-07-11' } }) // Sonntag frei

      await expireWeeklyTasks()

      expect(await expiredLogs(task.id)).toHaveLength(1)
    })

    it('pausiert nur die betroffene Aufgabe, nicht die anderen', async () => {
      mockMondayNight()
      const paused = await createTask({ title: 'Pausiert' })
      const other = await createTask({ title: 'Läuft' })
      await prisma.taskPause.create({ data: { taskId: paused.id, pauseFrom: '2026-07-06', pauseTo: '2026-07-12' } })

      await expireWeeklyTasks()

      expect(await expiredLogs(paused.id)).toHaveLength(0)
      expect(await expiredLogs(other.id)).toHaveLength(1)
    })
  })
})
