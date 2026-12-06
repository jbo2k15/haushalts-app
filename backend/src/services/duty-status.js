import prisma from '../lib/prisma.js'
import { addDaysToDateString } from '../lib/dates.js'
import { getDutyFeedStatus } from './duty-feed.js'
import { dutyDoneConfig, dutyPushTiming } from './duty-done.js'

// Meldestatus des Dienstplan-Kalenders für den Admin-Bereich: Ergebnis des
// letzten Kalenderabrufs und je Dienst, ob sein Haken bei der Quelle
// angekommen ist. Enthält weder den Kalender-Link noch den Schlüssel.

const TZ = 'Europe/Berlin'
const FETCH_HOURS = [0, 6, 12, 18, 21] // wie in scheduler.js

function berlinNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date()).map(p => [p.type, p.value]),
  )
  return { hour: Number(parts.hour) % 24, minute: Number(parts.minute) }
}

function nextFetchAt() {
  const { hour, minute } = berlinNow()
  const next = FETCH_HOURS.find(h => h > hour) ?? FETCH_HOURS[0] + 24
  const ms = ((next - hour) * 60 - minute) * 60000
  const at = new Date(Date.now() + ms)
  at.setSeconds(0, 0)
  return at.toISOString()
}

// open     noch nicht abgehakt, nichts zu melden
// local    abgehakt, aber nie gemeldet (Rückmeldung war aus)
// reported  abgehakt und von der Quelle auf unsere Meldung hin bestätigt
// confirmed abgehakt, und der Kalender der Quelle zeigt denselben Stand
//           (ohne bestätigte eigene Meldung)
// remote   Haken kam aus der Quelle
// pending  Meldung (Haken gesetzt oder zurückgenommen) steht aus
// rejected Quelle hat die Meldung abgelehnt
function stateOf(task, completion) {
  if (task.externalSync === 'pending') return 'pending'
  if (task.externalSync === 'rejected') return 'rejected'
  if (!completion) return 'open'
  if (task.externalSync !== 'synced') return 'local'
  if (!completion.completedBy) return 'remote'
  return task.externalPushedAt ? 'reported' : 'confirmed'
}

export async function getDutyStatus() {
  const configured = !!process.env.DUTY_ICAL_URL
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date())
  const tasks = configured
    ? await prisma.task.findMany({
        where: { autoSource: 'duty', dueDate: { gte: addDaysToDateString(today, -7) } },
        orderBy: [{ dueDate: 'asc' }, { sortOrder: 'asc' }],
      })
    : []
  const completions = tasks.length > 0
    ? await prisma.taskCompletion.findMany({
        where: { taskId: { in: tasks.map(t => t.id) } },
        include: { user: { select: { name: true } } },
      })
    : []
  const byTask = new Map(completions.filter(c => tasks.find(t => t.id === c.taskId)?.dueDate === c.forDate).map(c => [c.taskId, c]))

  return {
    configured,
    reportingEnabled: !!dutyDoneConfig(),
    feed: { ...getDutyFeedStatus(), nextFetchAt: configured ? nextFetchAt() : null },
    tasks: tasks.map(task => {
      const completion = byTask.get(task.id) ?? null
      const state = stateOf(task, completion)
      const timing = state === 'pending' ? dutyPushTiming(task.id) : { nextAttemptAt: null, pausedUntil: null }
      return {
        id: task.id,
        state,
        completed: !!completion,
        completedAt: completion?.completedAt ?? null,
        completedBy: completion?.user?.name ?? null,
        reportedAt: task.externalPushedAt,
        attemptAt: task.externalAttemptAt,
        error: state === 'pending' || state === 'rejected' ? task.externalError : null,
        requestId: state === 'pending' || state === 'rejected' ? task.externalRequestId : null,
        pendingSince: state === 'pending' ? task.externalPendingSince : null,
        ...timing,
      }
    }),
  }
}
