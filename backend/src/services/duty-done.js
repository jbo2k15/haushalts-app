import prisma from '../lib/prisma.js'
import { addDaysToDateString } from '../lib/dates.js'
import { retryAfterMs } from './duty-feed.js'
import { sendPushToAdmins } from './push.js'

// Rückmeldung an die Quelle des Dienstplan-Kalenders: Wird ein Dienst in der
// Haushalts-App abgehakt (oder der Haken zurückgenommen), meldet die App das
// an die Hühnerstall-App, damit er dort nicht noch einmal abgehakt werden muss.
//
//   DUTY_DONE_URL  Adresse der Schnittstelle (https). Ohne sie bleibt alles aus.
//   DUTY_DONE_KEY  optional: geheimer Schlüssel. Fehlt er, wird der Schlüssel
//                  aus dem Kalender-Link (DUTY_ICAL_URL, Parameter "key" oder
//                  "token") verwendet - es ist derselbe.
//
// Vertrag: POST { key, uid, erledigt } - idempotent. 200 = Zustand bestätigt
// (auch wenn er schon bestand), 404 = unbekannter Termin oder keine
// Berechtigung (endgültig), 400/405/413/415 = Anfrage passt nicht zur
// Schnittstelle (endgültig - eine unveränderte Wiederholung hilft nicht,
// Konfiguration oder Format prüfen), 3xx = Weiterleitung (endgültig, wird nicht
// verfolgt: der Schlüssel steht im Body und soll nur an die eingetragene
// Adresse gehen), alles andere (503, Netzwerk) = später
// erneut versuchen. Ein 503 sagt nichts darüber, ob der Haken angekommen ist:
// Vor jeder Wiederholung gleicht der Kalenderabruf den Stand ab
// (duty-calendar.js); gesendet wird immer der aktuelle eigene Stand.
//
// Der Haken in der Haushalts-App hängt nie an dieser Meldung: Sie läuft
// nebenher, und was nicht ankommt, bleibt als "pending" vorgemerkt und wird
// vom Scheduler mit wachsendem Abstand nachgeholt (siehe unten). Jede
// Meldung steht mit Ergebnis und Dauer im Log - nie mit Adresse oder Schlüssel.

const TZ = 'Europe/Berlin'
const TIMEOUT_MS = 8000
// Nach einer bestätigten Meldung kann das Kalender-Abo noch kurz den alten
// Stand liefern. So lange gewinnt der eigene Stand (siehe duty-calendar.js).
export const PUSH_SETTLE_MS = 10 * 60 * 1000

let warnedConfig = false

export function dutyDoneConfig() {
  const url = (process.env.DUTY_DONE_URL || '').trim()
  if (!url) return null
  let key = (process.env.DUTY_DONE_KEY || '').trim()
  if (!key) {
    try {
      const params = new URL(process.env.DUTY_ICAL_URL || '').searchParams
      key = params.get('key') || params.get('token') || ''
    } catch { /* kein gültiger Kalender-Link */ }
  }
  if (!url.startsWith('https://') || !key) {
    if (!warnedConfig) {
      warnedConfig = true
      console.error(!key
        ? 'Dienstplan: DUTY_DONE_URL ist gesetzt, aber kein Schlüssel gefunden - DUTY_DONE_KEY eintragen'
        : 'Dienstplan: DUTY_DONE_URL muss mit https:// beginnen')
    }
    return null
  }
  return { url, key }
}

// Nach dem Abhaken/Zurücknehmen aufrufen: merkt die Meldung vor. Gibt true
// zurück, wenn etwas zu melden ist.
export async function markDutyPending(task) {
  if (task.autoSource !== 'duty' || !task.externalUid || !dutyDoneConfig()) return false
  // "Seit wann" zählt ab der ersten unbestätigten Änderung; eine weitere
  // Änderung, solange die Meldung noch aussteht, setzt die Uhr nicht zurück.
  const fresh = task.externalSync !== 'pending' || !task.externalPendingSince
  await prisma.task.update({
    where: { id: task.id },
    data: {
      externalSync: 'pending',
      ...(fresh ? { externalPendingSince: new Date(), externalAlertedAt: null, externalError: null, externalRequestId: null } : {}),
    },
  })
  return true
}

// Wiederholungen mit wachsendem Abstand: nach dem 1. Fehlschlag frühestens
// nach 15 Minuten, dann 30, 60, 120, höchstens alle 4 Stunden. Verlangt die
// Quelle eine Pause (429 oder Retry-After), ruht die Schnittstelle so lange
// für alle Dienste - auch für frisch abgehakte, die bleiben vorgemerkt.
// Der Stand liegt nur im Arbeitsspeicher; nach einem Neustart wird einmal
// sofort neu versucht.
const RETRY_BASE_MS = 15 * 60 * 1000
const RETRY_MAX_MS = 4 * 60 * 60 * 1000
// Der Scheduler tickt genau alle 15 Minuten; ohne etwas Luft würde der
// nächste Lauf den Zeitpunkt um Millisekunden verfehlen.
const RETRY_SLACK_MS = 60 * 1000
const DEFAULT_PAUSE_MS = 60 * 60 * 1000

// Antworten, bei denen die Quelle die Meldung endgültig ablehnt. Text fürs Log.
const FINAL_STATUS = new Map([
  [400, 'ungültige Anfrage'],
  [404, 'Termin unbekannt oder Schlüssel ohne Berechtigung'],
  [405, 'Methode nicht erlaubt'],
  [413, 'Anfrage zu groß'],
  [415, 'Medientyp nicht unterstützt'],
])

// Weiterleitungen werden nie verfolgt (fetch mit redirect: 'manual'): Bei 307
// und 308 würde fetch den Body samt Schlüssel an das neue Ziel schicken. Eine
// 3xx-Antwort gilt deshalb wie 404 als endgültige Ablehnung; nach Prüfung der
// Adresse von Hand erneut senden. Auch von egg-stock.js genutzt.
export function finalStatusText(status) {
  if (status >= 300 && status < 400) return 'Weiterleitung, nicht verfolgt - Adresse prüfen'
  return FINAL_STATUS.get(status) ?? null
}

const backoff = new Map() // taskId -> { failures, nextAt }
let pausedUntil = 0

export function resetDutyDoneState() {
  backoff.clear()
  pausedUntil = 0
  warnedConfig = false
}

function scheduleRetry(taskId) {
  const failures = (backoff.get(taskId)?.failures ?? 0) + 1
  const delay = Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS)
  backoff.set(taskId, { failures, nextAt: Date.now() + delay - RETRY_SLACK_MS })
  return delay
}

const minutesText = ms => `${Math.ceil(ms / 60000)} min`

// Antworttext einer fehlgeschlagenen Meldung fürs Log: Inhaltstyp,
// Retry-After, X-Request-ID, Server und die ersten Zeichen des Textes, einzeilig. Schlüssel und
// Adresse werden unkenntlich gemacht, falls die Gegenseite sie zurückschickt.
const BODY_LOG_CHARS = 500

// X-Request-ID der Quelle für die Anzeige im Admin-Bereich: nur
// unverfängliche Zeichen und begrenzte Länge, sonst lieber gar nichts.
function requestIdOf(res) {
  const value = String(res.headers?.get?.('x-request-id') ?? '').trim()
  return /^[A-Za-z0-9._:-]{1,80}$/.test(value) ? value : null
}

async function failureDetail(res, config) {
  let body = ''
  try {
    body = typeof res.text === 'function' ? String(await res.text()) : ''
  } catch {
    body = '(Antworttext nicht lesbar)'
  }
  body = body.replaceAll(config.key, '<SCHLÜSSEL>').replaceAll(config.url, '<URL>').replace(/\s+/g, ' ').trim()
  if (body.length > BODY_LOG_CHARS) body = `${body.slice(0, BODY_LOG_CHARS)}… (gekürzt)`
  const parts = []
  // Server und X-Request-ID zeigen der Gegenseite, ob die Antwort aus ihrer
  // Anwendung kam oder von einer Schicht davor (Webserver, Proxy).
  for (const [name, label] of [['content-type', 'Content-Type'], ['retry-after', 'Retry-After'], ['x-request-id', 'X-Request-ID'], ['server', 'Server']]) {
    const value = res.headers?.get?.(name)
    if (value) parts.push(`${label}: ${String(value).replaceAll(config.key, '<SCHLÜSSEL>').slice(0, 120)}`)
  }
  parts.push(`Antwort: ${body || '(leer)'}`)
  return ` | ${parts.join(' | ')}`
}

// Hängt eine Meldung länger als das, oder lehnt die Quelle sie ab, bekommen
// die Admins einmal eine Push-Nachricht (Details stehen im Admin-Bereich).
export const STUCK_ALERT_MS = 3 * 60 * 60 * 1000

const dateText = dueDate => dueDate.split('-').reverse().slice(0, 2).join('.') + '.'

async function alertAdmins(task, body) {
  // Erst merken, dann senden: ein Fehler beim Versand soll nicht alle
  // 15 Minuten eine neue Nachricht auslösen.
  await prisma.task.update({ where: { id: task.id }, data: { externalAlertedAt: new Date() } })
  try {
    await sendPushToAdmins({ title: 'Haushalt', body })
  } catch (err) {
    console.error('Dienstplan: Hinweis an die Admins nicht gesendet:', err.message)
  }
}

async function alertStuckDuties(today) {
  const stuck = await prisma.task.findMany({
    where: {
      autoSource: 'duty',
      externalSync: 'pending',
      externalAlertedAt: null,
      externalPendingSince: { lte: new Date(Date.now() - STUCK_ALERT_MS) },
      dueDate: { gte: addDaysToDateString(today, -1) },
    },
  })
  for (const task of stuck) {
    await alertAdmins(task, `Der Dienst „${task.title}“ (${dateText(task.dueDate)}) konnte seit über 3 Stunden nicht an den Dienstplan gemeldet werden. Details im Admin-Bereich unter Aufgaben.`)
  }
}

// Für den Admin-Bereich: wann der nächste Versuch frühestens läuft und ob die
// Quelle gerade eine Pause verlangt. null = unbekannt (z. B. nach Neustart).
export function dutyPushTiming(taskId) {
  const nextAt = backoff.get(taskId)?.nextAt
  return {
    nextAttemptAt: nextAt && nextAt > Date.now() ? new Date(nextAt + RETRY_SLACK_MS).toISOString() : null,
    pausedUntil: pausedUntil > Date.now() ? new Date(pausedUntil).toISOString() : null,
  }
}

// "Jetzt erneut senden" aus dem Admin-Bereich: übergeht den
// Wiederholungsabstand und nimmt auch eine abgelehnte Meldung wieder auf.
// Eine von der Quelle verlangte Pause gilt trotzdem.
export async function resendDutyState(taskId) {
  if (!dutyDoneConfig()) return 'off'
  const task = await prisma.task.findUnique({ where: { id: taskId } })
  if (!task || task.autoSource !== 'duty' || !task.externalUid) return 'skipped'
  if (task.externalSync !== 'pending' && task.externalSync !== 'rejected') return 'skipped'
  if (task.externalSync === 'rejected') {
    await prisma.task.update({ where: { id: taskId }, data: { externalSync: 'pending', externalPendingSince: new Date(), externalAlertedAt: null } })
  }
  backoff.delete(taskId)
  return pushDutyState(taskId, { immediate: true })
}

// Meldet den aktuellen Stand eines Dienstes (abgehakt oder nicht) an die
// Quelle. Liest den Stand frisch aus der Datenbank, deshalb ist es egal, wie
// oft und in welcher Reihenfolge das aufgerufen wird.
// immediate: direkt nach einer Änderung durch eine Person - übergeht den
// Wiederholungsabstand dieses Dienstes, nicht aber eine verlangte Pause.
export async function pushDutyState(taskId, { immediate = false } = {}) {
  const config = dutyDoneConfig()
  if (!config) return 'off'
  if (Date.now() < pausedUntil) return 'paused'
  if (!immediate && (backoff.get(taskId)?.nextAt ?? 0) > Date.now()) return 'waiting'
  const task = await prisma.task.findUnique({ where: { id: taskId } })
  if (!task || task.autoSource !== 'duty' || !task.externalUid || task.externalSync !== 'pending') {
    backoff.delete(taskId)
    return 'skipped'
  }
  const erledigt = !!(await prisma.taskCompletion.findFirst({ where: { taskId, forDate: task.dueDate }, select: { id: true } }))
  const what = `Rückmeldung "${task.title}" (${task.dueDate}, erledigt=${erledigt})`

  const started = Date.now()
  let res
  try {
    res = await fetch(config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: config.key, uid: task.externalUid, erledigt }),
      redirect: 'manual',
      // Bricht die Anfrage nach Ablauf wirklich ab.
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    // Fehlertext kann die Adresse enthalten, der Schlüssel steht nur im Body.
    const delay = scheduleRetry(taskId)
    const timeout = err?.name === 'TimeoutError'
    await prisma.task.update({ where: { id: taskId }, data: { externalAttemptAt: new Date(), externalError: timeout ? 'timeout' : 'network', externalRequestId: null } })
    console.warn(`Dienstplan: ${what} nicht zugestellt (${timeout ? 'Timeout' : 'Verbindung fehlgeschlagen'}) - neuer Versuch frühestens in ${minutesText(delay)}`)
    return 'retry'
  }
  const status = res.status
  const ms = Date.now() - started
  // Bei einem Fehlschlag den Antworttext fürs Log holen - er sagt der
  // Gegenseite, warum sie abgelehnt hat.
  const detail = status === 200 ? '' : await failureDetail(res, config)

  if (status === 200) {
    backoff.delete(taskId)
    // Nur als erledigt markieren, wenn sich der Stand inzwischen nicht wieder
    // geändert hat (Haken direkt danach zurückgenommen): dann bleibt "pending".
    const still = !!(await prisma.taskCompletion.findFirst({ where: { taskId, forDate: task.dueDate }, select: { id: true } }))
    const now = new Date()
    await prisma.task.update({
      where: { id: taskId },
      data: still === erledigt
        ? { externalSync: 'synced', externalPushedAt: now, externalAttemptAt: now, externalError: null, externalRequestId: null, externalPendingSince: null, externalAlertedAt: null }
        : { externalAttemptAt: now, externalError: null, externalRequestId: null },
    })
    console.log(`Dienstplan: ${what} bestätigt (HTTP 200, ${ms} ms)`)
    return 'ok'
  }
  const finalText = finalStatusText(status)
  if (finalText) {
    backoff.delete(taskId)
    const hint = status === 404 ? '' : ' - wird nicht automatisch wiederholt, Konfiguration oder Format prüfen'
    console.error(`Dienstplan: ${what} abgelehnt (HTTP ${status}: ${finalText})${hint}${detail}`)
    await prisma.task.update({ where: { id: taskId }, data: { externalSync: 'rejected', externalAttemptAt: new Date(), externalError: String(status), externalRequestId: requestIdOf(res) } })
    if (!task.externalAlertedAt) {
      await alertAdmins(task, `Die Meldung für den Dienst „${task.title}“ (${dateText(task.dueDate)}) wurde vom Dienstplan abgelehnt. Details im Admin-Bereich unter Aufgaben.`)
    }
    return 'rejected'
  }

  const delay = scheduleRetry(taskId)
  await prisma.task.update({ where: { id: taskId }, data: { externalAttemptAt: new Date(), externalError: String(status), externalRequestId: requestIdOf(res) } })
  const wait = retryAfterMs(res)
  if (status === 429 || wait != null) {
    const pause = wait ?? DEFAULT_PAUSE_MS
    pausedUntil = Date.now() + pause
    console.warn(`Dienstplan: ${what} fehlgeschlagen (HTTP ${status}) - Quelle bittet um Pause, Rückmeldungen ruhen ${minutesText(pause)}${detail}`)
    return 'paused'
  }
  console.warn(`Dienstplan: ${what} fehlgeschlagen (HTTP ${status}) - neuer Versuch frühestens in ${minutesText(delay)}${detail}`)
  return 'retry'
}

// Holt liegengebliebene Meldungen nach. Dienste von gestern zählen noch mit
// (kurz vor Mitternacht abgehakt, Quelle gerade nicht erreichbar), ältere
// nicht mehr.
export async function retryPendingDutyPushes() {
  if (!dutyDoneConfig()) return
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date())
  await alertStuckDuties(today)
  if (Date.now() < pausedUntil) return
  const pending = await prisma.task.findMany({
    where: { autoSource: 'duty', externalSync: 'pending', dueDate: { gte: addDaysToDateString(today, -1) } },
    select: { id: true },
  })
  for (const { id } of pending) {
    if (await pushDutyState(id) === 'paused') break
  }
}
