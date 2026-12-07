import prisma from '../lib/prisma.js'
import { sendPushToUser } from './push.js'

// Push-Erinnerung vor einem Dienst aus dem Dienstplan-Kalender: 30 Minuten vor
// der Uhrzeit des Termins, einmal je Dienst, an alle freigegebenen Nutzer, die
// nicht im Urlaubsmodus sind - und nur, wenn der Dienst noch offen ist.
//
// Die Uhrzeit steht als Minuten seit Mitternacht (Berlin) in Task.sortOrder
// (siehe duty-calendar.js); ganztägige Dienste haben keine Tageszeit und
// bekommen keine Erinnerung. Die tägliche Sammel-Erinnerung (scheduler.js)
// nennt offene Dienste zusätzlich - als doppelter Boden.
//
// Ob ein Dienst schon in der Quelle abgehakt wurde, erfährt die App erst beim
// nächsten Kalenderabruf; bis dahin gilt er hier als offen.

const TZ = 'Europe/Berlin'
export const DUTY_REMINDER_LEAD_MINUTES = 30

function berlinNow() {
  const now = new Date()
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(now).map(p => [p.type, p.value]),
  )
  return {
    today: new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(now),
    minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
  }
}

const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

// Läuft jede Minute. Verschickt wird im Fenster von 30 Minuten vor dem Dienst
// bis zu seinem Beginn: Fällt der Server genau zur Erinnerungsminute aus,
// kommt sie beim nächsten Lauf nach statt gar nicht.
export async function sendDutyReminders() {
  if (!process.env.DUTY_ICAL_URL) return
  const { today, minutes } = berlinNow()
  const due = await prisma.task.findMany({
    where: {
      autoSource: 'duty',
      isActive: true,
      dueDate: today,
      timeOfDay: { not: null },
      dutyRemindedAt: null,
      sortOrder: { gt: minutes, lte: minutes + DUTY_REMINDER_LEAD_MINUTES },
    },
    orderBy: { sortOrder: 'asc' },
  })
  if (due.length === 0) return

  const done = new Set((await prisma.taskCompletion.findMany({
    where: { taskId: { in: due.map(t => t.id) } },
    select: { taskId: true, forDate: true },
  })).filter(c => c.forDate === today).map(c => c.taskId))
  const open = due.filter(t => !done.has(t.id))
  if (open.length === 0) return

  // Erst merken, dann senden: ein Fehler beim Versand soll nicht jede Minute
  // eine neue Erinnerung auslösen.
  await prisma.task.updateMany({ where: { id: { in: open.map(t => t.id) } }, data: { dutyRemindedAt: new Date() } })

  const users = await prisma.user.findMany({ where: { approved: true, vacationMode: false }, select: { id: true } })
  for (const task of open) {
    const body = `Dienst um ${clock(task.sortOrder)} Uhr: ${task.title}`
    console.log(`[Push] Dienst-Erinnerung: ${task.title} (${clock(task.sortOrder)} Uhr), ${users.length} Nutzer`)
    await Promise.all(users.map(user => sendPushToUser(user.id, { title: 'Haushalt', body })))
  }
}
