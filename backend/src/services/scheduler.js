import cron from 'node-cron'
import prisma from '../lib/prisma.js'
import { sendPushToUser } from './push.js'
import { syncWasteCalendar } from './waste-calendar.js'
import { syncDutyCalendar } from './duty-calendar.js'
import { dutyFetchCrons, DUTY_MORNING_CRON, isDutyFetchMinute } from './duty-schedule.js'
import { retryPendingDutyPushes } from './duty-done.js'
import { syncEggStock, initEggStockSync } from './egg-stock.js'
import { purgeEggWithdrawals } from './egg-withdraw.js'
import { sendDutyReminders } from './duty-reminder.js'
import { checkWeatherDependentTasks } from './weather.js'
import { todayString, twoDaysAgoString, currentWeekStart, currentMonthStart, dateToISO, dateStringInBerlin, addDaysToDateString, mondayOnOrBefore, addMonthsToMonthString, compareMonthStrings } from '../lib/dates.js'
import { calculateTrophies } from '../lib/trophies.js'
import { getUTCRangeForBerlinDay, EXCLUDE_ONCE, effectiveDueMonth, getTaskOverview, fixedDayInMonth } from '../domain/tasks.js'
import {
  isPausedOnDay,
  isPeriodFullyPaused,
  weekEndFromStart,
  monthEndFromStart,
  getGlobalPause,
  getIndividualPausesForTasks,
} from '../domain/pauses.js'
// Fairness-Statistik: Pokale optional nach Aufwands-Punkten statt Anzahl.
import { getCountMode, withPoints } from '../domain/fairness.js'

async function cleanupExpiredTokens() {
  const now = new Date()
  const [rt, prt] = await Promise.all([
    prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } }),
  ])
  if (rt.count > 0 || prt.count > 0) {
    console.log(`[Cleanup] ${rt.count} abgelaufene RefreshTokens, ${prt.count} PasswordResetTokens gelöscht`)
  }
}

// Registrierungen, die nie freigeschaltet wurden, nach 10 Tagen entfernen -
// sonst sammeln sich (bei eingeschalteter Registrierung) beliebig viele
// Karteileichen bzw. Spam-Konten an. Eng gefasst, damit ein vom Admin
// GESPERRTES Konto (approved wieder false) nie darunter fällt: nur Konten, die
// sich nie angemeldet haben (lastActiveAt null - ohne Freischaltung ist kein
// Login möglich) und an denen keinerlei Verlauf hängt.
const UNAPPROVED_RETENTION_DAYS = 10

export async function cleanupUnapprovedUsers(now = new Date()) {
  const cutoff = new Date(now.getTime() - UNAPPROVED_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  const { count } = await prisma.user.deleteMany({
    where: {
      approved: false,
      role: 'user',
      lastActiveAt: null,
      createdAt: { lt: cutoff },
      taskCompletions: { none: {} },
      taskLogs: { none: {} },
    },
  })
  if (count > 0) console.log(`[Cleanup] ${count} nie freigeschaltete Registrierung(en) älter als ${UNAPPROVED_RETENTION_DAYS} Tage gelöscht`)
  return count
}

// Pausenzeiträume sind reine Anzeige-Filterung, kein gespeicherter Zustand -
// eine abgelaufene Zeile hat also keine Auswirkung mehr, soll aber nicht
// unbegrenzt in der Verwaltung als "Pausiert"/"Pause geplant" aufgeführt
// bleiben. pauseTo < heute heißt "der Zeitraum ist vorbei" (ein bis heute
// laufender Zeitraum gilt noch als aktiv, siehe SortableTask.jsx).
export async function cleanupExpiredPauses() {
  const today = todayString()
  const [taskPauses, globalPauses] = await Promise.all([
    prisma.taskPause.deleteMany({ where: { pauseTo: { lt: today } } }),
    prisma.globalPause.deleteMany({ where: { pauseTo: { lt: today } } }),
  ])
  if (taskPauses.count > 0 || globalPauses.count > 0) {
    console.log(`[Cleanup] ${taskPauses.count} abgelaufene TaskPause(n), ${globalPauses.count} abgelaufene GlobalPause(n) gelöscht`)
  }
}

export async function expireDailyTasks() {
  const twoDaysAgo = twoDaysAgoString()
  const twoDaysAgoDate = new Date()
  twoDaysAgoDate.setDate(twoDaysAgoDate.getDate() - 2)
  const twoDaysAgoWeekday = twoDaysAgoDate.getDay()

  const tasks = await prisma.task.findMany({ where: { type: 'daily', isActive: true } })
  // Nur wochentagsbeschraenkte Aufgaben kennen ein "Verfallen" - eine
  // unbeschraenkte taegliche Aufgabe ist ohnehin jeden Tag neu faellig, ein
  // an einem Tag verpasstes Abhaken loest sich am naechsten Tag einfach von
  // selbst auf (kein Ueberfaellig/Verfallen-Konzept, siehe getTaskOverview:
  // isOverdue ist fuer sie immer false). Vorher wurden solche Aufgaben trotzdem
  // faelschlich nach 2 Tagen als "verfallen" geloggt.
  const dueTasks = tasks.filter(task => {
    if (task.createdAt > twoDaysAgoDate) return false
    const weekdays = task.weekdays ? JSON.parse(task.weekdays) : null
    if (!weekdays || weekdays.length === 0) return false
    return weekdays.includes(twoDaysAgoWeekday)
  })
  if (dueTasks.length === 0) return

  const taskIds = dueTasks.map(t => t.id)
  // Erledigt, wetterbedingt entfallen oder uebersprungen zaehlt nicht nur am
  // faelligen Tag selbst, sondern auch an den Folgetagen (forDate >= twoDaysAgo):
  // eine am Mittwoch nachgeholte Dienstags-Aufgabe ist in der Liste erledigt
  // (siehe getTaskOverview, resolvedSince) und darf hier nicht trotzdem als
  // "verfallen" geloggt werden.
  const [completions, systemCompletedLogs, existingLogs, skippedLogs, globalPause, individualPauseMap] = await Promise.all([
    prisma.taskCompletion.findMany({ where: { taskId: { in: taskIds }, forDate: { gte: twoDaysAgo } }, select: { taskId: true } }),
    // Wetterabhaengige Aufgaben, die der Wetter-Check bereits automatisch
    // erledigt hat (status 'system-completed', bewusst kein TaskCompletion -
    // siehe getTaskOverview) - sonst wuerden sie trotz Erledigung faelschlich
    // als verfallen geloggt.
    prisma.taskLog.findMany({ where: { taskId: { in: taskIds }, forDate: { gte: twoDaysAgo }, status: 'system-completed' }, select: { taskId: true } }),
    prisma.taskLog.findMany({ where: { taskId: { in: taskIds }, forDate: twoDaysAgo, status: 'expired' }, select: { taskId: true } }),
    prisma.taskLog.findMany({ where: { taskId: { in: taskIds }, forDate: { gte: twoDaysAgo }, status: 'skipped' }, select: { taskId: true } }),
    getGlobalPause(),
    getIndividualPausesForTasks(taskIds),
  ])
  const completedIds = new Set([...completions.map(c => c.taskId), ...systemCompletedLogs.map(l => l.taskId)])
  const loggedIds = new Set(existingLogs.map(l => l.taskId))
  const skippedIds = new Set(skippedLogs.map(l => l.taskId))

  await Promise.all(
    dueTasks
      .filter(t => !completedIds.has(t.id) && !loggedIds.has(t.id) && !skippedIds.has(t.id))
      .filter(t => !isPausedOnDay(individualPauseMap.get(t.id), globalPause, twoDaysAgo))
      .map(t => prisma.taskLog.create({ data: { taskId: t.id, taskTitle: t.title, status: 'expired', forDate: twoDaysAgo } }))
  )
}

async function expireWeeklyTasks() {
  const now = new Date()
  if (now.getDay() !== 1) return

  const lastMonday = new Date(now)
  lastMonday.setDate(now.getDate() - 7)
  const weekStart = dateToISO(lastMonday)

  const tasks = await prisma.task.findMany({ where: { type: 'weekly', isActive: true } })
  if (tasks.length === 0) return

  const completions = await prisma.taskCompletion.findMany({
    where: { taskId: { in: tasks.map(t => t.id) }, forDate: { gte: weekStart } },
    select: { taskId: true },
  })
  const completedIds = new Set(completions.map(c => c.taskId))
  const expiredCandidates = tasks.filter(t => !completedIds.has(t.id))
  if (expiredCandidates.length === 0) return

  const weekEnd = weekEndFromStart(weekStart)
  const [globalPause, individualPauseMap] = await Promise.all([
    getGlobalPause(),
    getIndividualPausesForTasks(expiredCandidates.map(t => t.id)),
  ])
  const expired = expiredCandidates.filter(t => !isPeriodFullyPaused(weekStart, weekEnd, [individualPauseMap.get(t.id), globalPause]))
  if (expired.length > 0) {
    await prisma.taskLog.createMany({
      data: expired.map(t => ({ taskId: t.id, taskTitle: t.title, status: 'expired', forDate: weekStart })),
    })
  }
}

export async function expireMonthlyTasks() {
  const now = new Date()
  if (now.getDate() !== 1) return

  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const monthStr = dateToISO(lastMonth)
  const currentMonth = currentMonthStart().slice(0, 7) // YYYY-MM
  const previousMonth = addMonthsToMonthString(currentMonth, -1)

  const tasks = await prisma.task.findMany({ where: { type: 'monthly', isActive: true } })
  if (tasks.length === 0) return

  const completions = await prisma.taskCompletion.findMany({
    where: { taskId: { in: tasks.map(t => t.id) }, forDate: { gte: monthStr } },
    select: { taskId: true },
  })
  const completedIds = new Set(completions.map(c => c.taskId))

  // Alte Logik: Tasks ohne Interval
  const legacyTasks = tasks.filter(t => !t.monthlyInterval)
  const legacyExpiredCandidates = legacyTasks.filter(t => !completedIds.has(t.id))
  if (legacyExpiredCandidates.length > 0) {
    const monthEnd = monthEndFromStart(monthStr)
    const [globalPause, individualPauseMap] = await Promise.all([
      getGlobalPause(),
      getIndividualPausesForTasks(legacyExpiredCandidates.map(t => t.id)),
    ])
    const expired = legacyExpiredCandidates.filter(t => !isPeriodFullyPaused(monthStr, monthEnd, [individualPauseMap.get(t.id), globalPause]))
    if (expired.length > 0) {
      await prisma.taskLog.createMany({
        data: expired.map(t => ({ taskId: t.id, taskTitle: t.title, status: 'expired', forDate: monthStr })),
      })
    }
  }

  // Tasks mit Turnus (Variante B, kein Ueberfaellig-Monat): War die Aufgabe im
  // abgelaufenen Monat faellig und wurde nicht erledigt, wird sie als verfallen
  // geloggt - ausser sie war den ganzen Monat pausiert. In jedem Fall wird
  // nextDueMonth auf den naechsten Turnus-Termin >= aktueller Monat gezogen
  // (effectiveDueMonth), auch wenn der Wert schon laenger veraltet war.
  const intervalTasks = tasks.filter(t => t.monthlyInterval && t.nextDueMonth)
  const staleTasks = intervalTasks.filter(t => compareMonthStrings(t.nextDueMonth, currentMonth) < 0)
  if (staleTasks.length > 0) {
    const monthEnd = monthEndFromStart(monthStr)
    const dueLastMonth = staleTasks.filter(t => effectiveDueMonth(t, previousMonth) === previousMonth && !completedIds.has(t.id))
    const [globalPause, individualPauseMap] = await Promise.all([
      getGlobalPause(),
      getIndividualPausesForTasks(dueLastMonth.map(t => t.id)),
    ])
    const expired = dueLastMonth.filter(t => !isPeriodFullyPaused(monthStr, monthEnd, [individualPauseMap.get(t.id), globalPause]))
    if (expired.length > 0) {
      await prisma.taskLog.createMany({
        data: expired.map(t => ({ taskId: t.id, taskTitle: t.title, status: 'expired', forDate: monthStr })),
      })
    }
    await prisma.$transaction(
      staleTasks.map(t => prisma.task.update({
        where: { id: t.id },
        data: { nextDueMonth: effectiveDueMonth(t, currentMonth) },
      }))
    )
  }
}

export async function expireOnce() {
  const today = todayString()
  const tasks = await prisma.task.findMany({ where: { type: 'once', isActive: true } })
  const tasksWithDue = tasks.filter(t => t.dueDate)
  if (tasksWithDue.length === 0) return

  const completions = await prisma.taskCompletion.findMany({
    where: { taskId: { in: tasksWithDue.map(t => t.id) } },
    select: { taskId: true, forDate: true },
  })
  const completedIds = new Set(completions.map(c => c.taskId))

  const toDeactivate = []
  const toLog = []

  // Bereits geloggte Verfallen-Eintraege nicht doppelt schreiben (SQLite kennt
  // kein createMany({ skipDuplicates }) - der Aufruf warf frueher jedes Mal einen
  // Fehler, sodass verfallene Abfall-Termine nie im Log ankamen).
  const alreadyExpired = new Set((await prisma.taskLog.findMany({
    where: { taskId: { in: tasksWithDue.map(t => t.id) }, status: 'expired' },
    select: { taskId: true },
  })).map(l => l.taskId))

  for (const t of tasksWithDue) {
    // Eigene einmalige Aufgabe schon vor dem Faelligkeitstag erledigt: beim
    // naechsten Nachtlauf ausblenden, statt sie bis zum Faelligkeitstag
    // durchgestrichen in der Liste stehen zu lassen.
    if (!t.isAutoGenerated && completedIds.has(t.id)) {
      toDeactivate.push(t.id)
      continue
    }
    const isPastOrToday = t.dueDate <= today
    if (!isPastOrToday) continue

    if (t.autoSource === 'duty') {
      // Dienstplan-Aufgaben gelten nur an ihrem Diensttag: in der Nacht danach
      // ausblenden und, falls nicht erledigt, als verfallen loggen.
      if (t.dueDate >= today) continue
      toDeactivate.push(t.id)
      if (!completedIds.has(t.id) && !alreadyExpired.has(t.id)) {
        toLog.push({ taskId: t.id, taskTitle: t.title, status: 'expired', forDate: t.dueDate })
      }
      continue
    }

    if (t.isAutoGenerated) {
      // Abfall-Termine: dueDate ist der Tag VOR der Abholung. Abhakbar bleiben
      // sie am Faelligkeitstag UND am Abholtag selbst (Tonne erst spaetabends
      // oder am Morgen der Abholung rausgestellt bzw. erst dann abgehakt).
      // Erst in der Nacht nach dem Abholtag deaktivieren und, falls nicht
      // erledigt, als verfallen loggen.
      const collectionDate = addDaysToDateString(t.dueDate, 1)
      const done = completedIds.has(t.id)
      // Schon erledigt: nach dem Faelligkeitstag ausblenden wie bisher, nicht
      // noch den ganzen Abholtag durchgestrichen stehen lassen.
      if (collectionDate >= today && !(done && t.dueDate < today)) continue
      toDeactivate.push(t.id)
      if (!completedIds.has(t.id) && !alreadyExpired.has(t.id)) {
        toLog.push({ taskId: t.id, taskTitle: t.title, status: 'expired', forDate: t.dueDate })
      }
    }
    // Eigene einmalige Aufgaben, die nicht erledigt sind, bleiben als
    // ueberfaellig sichtbar (erledigte wurden oben schon ausgeblendet).
  }

  await Promise.all([
    ...toDeactivate.map(id => prisma.task.update({ where: { id }, data: { isActive: false } })),
    toLog.length > 0 ? prisma.taskLog.createMany({ data: toLog }) : null,
  ].filter(Boolean))
}

const WASTE_TASK_RETENTION_DAYS = 7

export async function cleanupOldWasteTasks() {
  const cutoff = dateStringInBerlin(-WASTE_TASK_RETENTION_DAYS)
  const result = await prisma.task.deleteMany({
    where: { isAutoGenerated: true, isActive: false, dueDate: { lt: cutoff } },
  })
  if (result.count > 0) {
    console.log(`[Cleanup] ${result.count} abgelaufene Abfallkalender-Aufgabe(n) älter als ${WASTE_TASK_RETENTION_DAYS} Tage gelöscht`)
  }
}

function berlinTime(now) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Berlin',
    hour: 'numeric', minute: 'numeric', weekday: 'short', day: 'numeric', hour12: false,
  })
  const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]))
  const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return { hour: Number(parts.hour), minute: Number(parts.minute), day: days[parts.weekday], dayOfMonth: Number(parts.day) }
}

// Bei wenigen offenen Aufgaben (<=3) die Titel nennen statt nur zu zählen -
// macht die Erinnerung handlungsleitender, ohne bei vielen offenen Aufgaben
// unhandlich zu werden (dann bleibt es beim reinen Zähler).
const NAMED_REMINDER_THRESHOLD = 3

function reminderBody(openTitles, periodSuffix) {
  const openCount = openTitles.length
  if (openCount <= NAMED_REMINDER_THRESHOLD) return `Noch offen ${periodSuffix}: ${openTitles.join(', ')}.`
  return `Du hast noch ${openCount} offene Aufgabe${openCount === 1 ? '' : 'n'} ${periodSuffix}.`
}

export async function sendDailyReminders() {
  const globalSettings = await prisma.notificationSettings.findFirst({ where: { userId: null } })
  const [hours, minutes] = (globalSettings?.dailyTime || '21:00').split(':')
  const now = new Date()
  const berlin = berlinTime(now)
  if (berlin.hour !== Number(hours) || berlin.minute !== Number(minutes)) return

  const today = todayString()
  if (globalSettings?.lastDailyNotifiedDate === today) return

  // Erinnerung = das, was die Aufgabenliste gerade als offen zeigt (eine
  // Quelle der Wahrheit, siehe getTaskOverview): heutige Tagesaufgaben, noch
  // offene ueberfaellige Wochentags-Aufgaben, plus Wochen-/Monatsaufgaben,
  // deren fester Tag heute ist (sonst kaemen z.B. Monatsaufgaben "am 15." nie
  // in eine Erinnerung, weil die Monats-Erinnerung frueher im Monat laeuft).
  // Uebersprungene, pausierte und wetterbedingt entfallene Aufgaben sind dort
  // schon beruecksichtigt.
  const [overview, users] = await Promise.all([
    getTaskOverview(),
    prisma.user.findMany({ where: { approved: true, vacationMode: false } }),
  ])
  const todayWeekday = new Date(today).getDay()
  const currentMonth = today.slice(0, 7)
  const openTasks = [
    ...overview.daily.filter(t => !t.completed && !t.skipped),
    ...overview.weekly.filter(t => !t.completed && t.fixedWeekday === todayWeekday),
    ...overview.monthly.filter(t => !t.completed && t.fixedDayOfMonth && fixedDayInMonth(currentMonth, t.fixedDayOfMonth) === today),
    // Einmalige Aufgaben: Abfall-Termine am Abend vor der Abholung (dueDate =
    // heute; am Abholtag selbst waere die Erinnerung abends zu spaet), eigene
    // einmalige Aufgaben ab ihrem Faelligkeitstag, solange sie offen sind.
    // Fehlten hier, seit Abfall-Termine einmalige statt taegliche Aufgaben
    // sind - die Tonne tauchte in keiner Erinnerung mehr auf.
    ...overview.once.filter(t => !t.completed && !t.infoOnly && (t.isAutoGenerated ? t.dueDate === today : t.dueDate <= today)),
  ]
  const openCount = openTasks.length
  console.log(`[Push] Täglich: ${openCount} offene Aufgaben, ${users.length} Nutzer, Zeit: ${berlin.hour}:${String(berlin.minute).padStart(2,'0')}`)

  if (openCount > 0) {
    const body = reminderBody(openTasks.map(t => t.title), 'heute')
    await Promise.all(users.map(user => sendPushToUser(user.id, { title: 'Haushalt', body })))
  }

  if (globalSettings) {
    await prisma.notificationSettings.update({ where: { id: globalSettings.id }, data: { lastDailyNotifiedDate: today } })
  } else {
    await prisma.notificationSettings.create({ data: { lastDailyNotifiedDate: today } })
  }
}

export async function sendWeeklyReminders() {
  const globalSettings = await prisma.notificationSettings.findFirst({ where: { userId: null } })
  const weeklyDay = globalSettings?.weeklyDay ?? 6
  const [hours, minutes] = (globalSettings?.weeklyTime || '09:00').split(':')
  const now = new Date()
  const berlin = berlinTime(now)
  if (berlin.day !== weeklyDay || berlin.hour !== Number(hours) || berlin.minute !== Number(minutes)) return

  const weekStart = currentWeekStart()
  if (globalSettings?.lastWeeklyNotifiedDate === weekStart) return

  // Gleiche Quelle wie die Aufgabenliste (pausierte und Aufgaben mit noch
  // nicht erreichtem festem Wochentag sind dort bereits ausgeblendet).
  const [overview, users] = await Promise.all([
    getTaskOverview(),
    prisma.user.findMany({ where: { approved: true, vacationMode: false } }),
  ])
  const openTasks = overview.weekly.filter(t => !t.completed)
  const openCount = openTasks.length

  if (openCount > 0) {
    const body = reminderBody(openTasks.map(t => t.title), 'in dieser Woche')
    await Promise.all(users.map(user => sendPushToUser(user.id, { title: 'Haushalt', body })))
  }

  if (globalSettings) {
    await prisma.notificationSettings.update({ where: { id: globalSettings.id }, data: { lastWeeklyNotifiedDate: weekStart } })
  } else {
    await prisma.notificationSettings.create({ data: { lastWeeklyNotifiedDate: weekStart } })
  }
}

export async function sendMonthlyReminders() {
  const globalSettings = await prisma.notificationSettings.findFirst({ where: { userId: null } })
  const monthlyDay = globalSettings?.monthlyDay ?? 1
  const [hours, minutes] = (globalSettings?.monthlyTime || '09:00').split(':')
  const now = new Date()
  const berlin = berlinTime(now)
  if (berlin.dayOfMonth !== monthlyDay || berlin.hour !== Number(hours) || berlin.minute !== Number(minutes)) return

  const monthStart = currentMonthStart()
  if (globalSettings?.lastMonthlyNotifiedDate === monthStart) return

  // Gleiche Quelle wie die Aufgabenliste (Turnus, fester Tag, Pausen).
  const [overview, users] = await Promise.all([
    getTaskOverview(),
    prisma.user.findMany({ where: { approved: true, vacationMode: false } }),
  ])
  const openTasks = overview.monthly.filter(t => !t.completed)
  const openCount = openTasks.length

  if (openCount > 0) {
    const body = reminderBody(openTasks.map(t => t.title), 'in diesem Monat')
    await Promise.all(users.map(user => sendPushToUser(user.id, { title: 'Haushalt', body })))
  }

  if (globalSettings) {
    await prisma.notificationSettings.update({ where: { id: globalSettings.id }, data: { lastMonthlyNotifiedDate: monthStart } })
  } else {
    await prisma.notificationSettings.create({ data: { lastMonthlyNotifiedDate: monthStart } })
  }
}

// dayTrophies/weekTrophies/monthTrophies = die (eingefrorene) *Baseline* aus
// bereits geprunten Zeitraeumen PLUS das, was aus den noch vorhandenen
// (retained) taskLog-Zeilen frisch berechnet wird. So bleibt die Anzeige
// taeglich aktuell (unveraendertes Verhalten), waehrend pruneOldTaskLogs()
// weiter unten wachsende Historie regelmaessig kappen kann, ohne bereits
// gewonnene Pokale rueckwirkend zu verlieren.
export async function updateTrophyCache() {
  const users = await prisma.user.findMany({ where: { approved: true } })
  const allLogs = withPoints(await prisma.taskLog.findMany({
    where: { status: 'completed', completedBy: { not: null }, ...EXCLUDE_ONCE },
    select: { completedBy: true, loggedAt: true, weight: true },
  }), await getCountMode())

  const today = todayString()
  const curWeekStart = currentWeekStart()
  const curMonthStart = currentMonthStart()

  const { dayTrophies, weekTrophies, monthTrophies } = calculateTrophies(allLogs, users, { today, curWeekStart, curMonthStart })

  await Promise.all(users.map(user => prisma.user.update({
    where: { id: user.id },
    data: {
      dayTrophies: user.dayTrophiesBaseline + (dayTrophies[user.id] || 0),
      weekTrophies: user.weekTrophiesBaseline + (weekTrophies[user.id] || 0),
      monthTrophies: user.monthTrophiesBaseline + (monthTrophies[user.id] || 0),
    },
  })))
}

// Wie weit taskLog-Eintraege aufbewahrt werden, bevor pruneOldTaskLogs sie
// loescht (Nutzer-Entscheidung: 2 Jahre). Der Verlauf zeigt ohnehin nur die
// letzten LOG_LIMIT Eintraege; Trophaeen/Statistik-Fenster brauchen nie mehr
// als das aktuelle Jahr - 2 Jahre sind grosszuegiger Puffer.
const TASKLOG_RETENTION_DAYS = 730

// Loescht taskLog-Zeilen aelter als TASKLOG_RETENTION_DAYS, nachdem ihr
// Trophaeen-Beitrag (falls vorhanden) in die Baseline-Spalten des jeweiligen
// Nutzers eingerechnet wurde - genau der "einmal pro Woche voll nachrechnen"-
// Schritt, der die Selbstkorrektur (z.B. nach nachtraeglich geloeschten
// Aufgaben/Undo) fuer den gesamten retained-Zeitraum erhaelt, bevor die
// aeltesten Daten den Cutoff verlassen. Laeuft woechentlich (siehe
// startScheduler), nicht taeglich - Loeschen aelterer Daten ist unkritisch,
// wenn es ein paar Tage spaeter passiert.
export async function pruneOldTaskLogs() {
  const cutoffDateStr = addDaysToDateString(todayString(), -TASKLOG_RETENTION_DAYS)
  const cutoffInstant = getUTCRangeForBerlinDay(cutoffDateStr).gte

  const users = await prisma.user.findMany({ where: { approved: true } })
  // Eingefroren wird nach der beim Prunen aktiven Zaehlweise.
  const oldTrophyLogs = withPoints(await prisma.taskLog.findMany({
    where: { status: 'completed', completedBy: { not: null }, ...EXCLUDE_ONCE, loggedAt: { lt: cutoffInstant } },
    select: { completedBy: true, loggedAt: true, weight: true },
  }), await getCountMode())

  if (oldTrophyLogs.length > 0) {
    const cutoffWeekStart = mondayOnOrBefore(cutoffDateStr)
    const cutoffMonthStart = cutoffDateStr.slice(0, 7) + '-01'
    // today=cutoffDateStr: calculateTrophies zaehlt nur Zeitraeume, die
    // VOLLSTAENDIG vor dem Cutoff liegen (dieselbe "< today"-Grenze wie sonst
    // fuer "heute") - deckt sich exakt mit der oldTrophyLogs-Abfrage oben
    // (loggedAt < cutoffInstant), ein den Cutoff ueberlappender Zeitraum wird
    // also weder hier gezaehlt noch gleich mitgeloescht.
    const { dayTrophies, weekTrophies, monthTrophies } = calculateTrophies(oldTrophyLogs, users, {
      today: cutoffDateStr,
      curWeekStart: cutoffWeekStart,
      curMonthStart: cutoffMonthStart,
    })

    await Promise.all(users.map(user => {
      const dInc = dayTrophies[user.id] || 0
      const wInc = weekTrophies[user.id] || 0
      const mInc = monthTrophies[user.id] || 0
      if (!dInc && !wInc && !mInc) return null
      return prisma.user.update({
        where: { id: user.id },
        data: {
          dayTrophiesBaseline: { increment: dInc },
          weekTrophiesBaseline: { increment: wInc },
          monthTrophiesBaseline: { increment: mInc },
        },
      })
    }))
  }

  const { count } = await prisma.taskLog.deleteMany({ where: { loggedAt: { lt: cutoffInstant } } })
  if (count > 0) {
    console.log(`[Cleanup] ${count} taskLog-Eintraege aelter als ${TASKLOG_RETENTION_DAYS} Tage geloescht (Trophaeen-Beitrag zuvor in Baseline gesichert)`)
  }
}

export function startScheduler() {
  initEggStockSync().catch(err => console.error('[Scheduler] Fehler bei initEggStockSync:', err.message))

  cron.schedule('* * * * *', async () => {
    try {
      await sendDailyReminders()
      await sendWeeklyReminders()
      await sendMonthlyReminders()
    } catch (err) {
      console.error('[Scheduler] Fehler in Minuten-Job:', err)
    }
    // Eigener Block: ein Fehler oben soll die Dienst-Erinnerung nicht verhindern.
    try {
      await sendDutyReminders()
    } catch (err) {
      console.error('[Scheduler] Fehler bei sendDutyReminders:', err.message)
    }
  }, { timezone: 'Europe/Berlin' })

  cron.schedule('0 0 * * *', async () => {
    for (const [name, job] of [
      ['cleanupExpiredTokens', cleanupExpiredTokens],
      ['cleanupUnapprovedUsers', cleanupUnapprovedUsers],
      ['purgeEggWithdrawals', () => purgeEggWithdrawals()],
      ['expireDailyTasks', expireDailyTasks],
      ['expireWeeklyTasks', expireWeeklyTasks],
      ['expireMonthlyTasks', expireMonthlyTasks],
      ['expireOnce', expireOnce],
      ['cleanupOldWasteTasks', cleanupOldWasteTasks],
      ['updateTrophyCache', updateTrophyCache],
      ['syncWasteCalendar', syncWasteCalendar],
      // Dieser Abruf gleicht auch die Dienste von gestern ab (spät in der
      // Quelle gesetzte Haken, siehe duty-calendar.js). Muss nach expireOnce
      // laufen: der Abgleich räumt dessen Verfallen-Eintrag wieder weg. Der
      // Abruf um 6 Uhr wiederholt den Abgleich (siehe unten).
      ['syncDutyCalendar', () => syncDutyCalendar({ reconcileYesterday: true })],
      // Zuletzt: expireWeeklyTasks/expireMonthlyTasks oben brauchen die
      // Pausendaten noch für die Verfallen-Prüfung des gerade abgelaufenen
      // Zeitraums (z.B. eine Pause mit pauseTo = gestern kann genau die
      // letzte Woche/den letzten Monat vollständig abdecken) - erst danach
      // aufräumen, sonst würde dieselbe Pause im selben Lauf zu früh
      // gelöscht, bevor die Prüfung sie gesehen hat.
      ['cleanupExpiredPauses', cleanupExpiredPauses],
    ]) {
      try {
        await job()
      } catch (err) {
        console.error(`[Scheduler] Fehler in ${name}:`, err.message)
      }
    }
  }, { timezone: 'Europe/Berlin' })

  cron.schedule('*/15 * * * *', async () => {
    try {
      await checkWeatherDependentTasks()
    } catch (err) {
      console.error('[Scheduler] Fehler bei checkWeatherDependentTasks:', err.message)
    }
    // Dienstplan: nicht zugestellte Erledigt-Meldungen nachholen (duty-done.js).
    // Läuft zur selben Minute ein Kalenderabruf, holt der sie nach dem
    // Abgleich nach (duty-calendar.js) - hier dann nicht.
    try {
      if (!(String(process.env.DUTY_ICAL_URL || '').startsWith('https://') && isDutyFetchMinute())) {
        await retryPendingDutyPushes()
      }
    } catch (err) {
      console.error('[Scheduler] Fehler bei retryPendingDutyPushes:', err.message)
    }
    // Eierbestand an die Hühner-App: Lebenszeichen, Wiederholungen und
    // Änderungen, die an keiner Route vorbeikamen (egg-stock.js).
    try {
      await syncEggStock()
    } catch (err) {
      console.error('[Scheduler] Fehler bei syncEggStock:', err.message)
    }
  }, { timezone: 'Europe/Berlin' })

  // Woechentlich statt taeglich: Loeschen alter taskLog-Zeilen ist unkritisch,
  // wenn es ein paar Tage spaeter passiert (siehe pruneOldTaskLogs). Sonntag
  // 02:00, versetzt zum naechtlichen 00:00-Batch oben.
  cron.schedule('0 2 * * 0', async () => {
    try {
      await pruneOldTaskLogs()
    } catch (err) {
      console.error('[Scheduler] Fehler bei pruneOldTaskLogs:', err.message)
    }
  }, { timezone: 'Europe/Berlin' })

  // Abfallkalender zusaetzlich tagsueber (06/12/18/21 Uhr) synchronisieren,
  // nicht nur um Mitternacht im Nacht-Batch: der iCal-Feed des Entsorgers liefert
  // gelegentlich 503/404, und ein einzelner Fehlschlag um 00:00 wuerde sonst
  // den am Vortag faelligen Tonnen-Reminder fuer den ganzen Tag verschlucken.
  // Der 21-Uhr-Slot faengt auch abendliche Ausfaelle noch am selben Tag ab. So
  // wird ein transienter Ausfall aufgeholt, sobald der Feed wieder antwortet
  // (syncWasteCalendar ist idempotent).
  cron.schedule('0 6,12,18,21 * * *', async () => {
    try {
      await syncWasteCalendar()
    } catch (err) {
      console.error('[Scheduler] Fehler bei syncWasteCalendar (tagsueber):', err.message)
    }
  }, { timezone: 'Europe/Berlin' })

  // Dienstplan-Kalender: 6 Uhr und tagsueber im Raster aus duty-schedule.js
  // (Standard alle 15 Minuten von 7 bis 22 Uhr). Der Abruf um Mitternacht
  // laeuft oben im Nacht-Batch und gleicht den Vortag ab.
  //
  // Der Abruf um 6 Uhr gleicht die Dienste von gestern ein zweites Mal ab. Der
  // Kalender der Quelle kann bis zu 15 Minuten alt sein; ein kurz vor
  // Mitternacht dort gesetzter Haken fehlt dann im Abruf um 0 Uhr noch. Kein
  // zusaetzlicher Abruf, der Abgleich ueberspringt schon gesetzte Haken.
  for (const expression of dutyFetchCrons()) {
    const reconcileYesterday = expression === DUTY_MORNING_CRON
    cron.schedule(expression, async () => {
      try {
        await syncDutyCalendar({ reconcileYesterday })
      } catch (err) {
        console.error('[Scheduler] Fehler bei syncDutyCalendar (tagsueber):', err.message)
      }
    }, { timezone: 'Europe/Berlin' })
  }

  syncWasteCalendar().catch(err => console.error('[Scheduler] Fehler bei initialem Kalender-Sync:', err))
  syncDutyCalendar().catch(err => console.error('[Scheduler] Fehler bei initialem Dienstplan-Sync:', err.message))
  updateTrophyCache().catch(err => console.error('[Scheduler] Fehler bei initialem Trophy-Cache:', err))
  checkWeatherDependentTasks().catch(err => console.error('[Scheduler] Fehler beim initialen Wetter-Check:', err.message))
}
