import prisma from '../lib/prisma.js'
import { retryAfterMs } from './duty-feed.js'
import { finalStatusText } from './duty-done.js'
import { sendPushToAdmins } from './push.js'

// Eierbestand an die Hühner-App melden (huhn-support #7): Die Haushalts-App
// schickt den Bestand genau eines Vorrats-Artikels von sich aus dorthin - bei
// jeder Änderung und einmal täglich als Lebenszeichen. Es entsteht keine neue
// Schnittstelle auf unserer Seite.
//
//   EGG_STOCK_URL       Adresse der Schnittstelle (https). Ohne sie bleibt alles aus.
//   EGG_STOCK_KEY       eigener Schlüssel nur für Bestandsmeldungen. Pflicht -
//                       bewusst KEIN Rückfall auf den Kalender-/Dienstschlüssel.
//   EGG_STOCK_ITEM_ID   ID des Vorrats-Artikels (nicht der Name: Umbenennen
//                       oder ein zweiter Artikel "Eier" ändern nichts).
//   EGG_STOCK_LOCATION  Lagerort, in dem der Artikel liegen muss (Default "Garage").
//   EGG_STOCK_RESERVE   Eigenbedarf (ganze Zahl ab 0, Default 0), der vom Bestand
//                       abgezogen wird, bevor gemeldet wird.
//
// Vertrag: POST { key, bestand, einheit: "Stück", stand } - idempotent.
// bestand: die VERFÜGBAREN Eier, also Bestand des Artikels (Kommazahlen
// abgerundet) minus Reserve, nie unter 0 - ganze Zahl ab 0. Die Reserve selbst
// und der Gesamtbestand verlassen die App nicht. stand: Zeitpunkt
// der letzten Änderung, UTC mit Millisekunden, bei jeder Änderung später als
// der zuletzt gesendete (auch bei zwei Änderungen in derselben Millisekunde
// oder wenn die Serveruhr zurückspringt). Das Lebenszeichen schickt denselben
// stand noch einmal.
//
// "Unbekannt ist nicht 0": Ist der Artikel gelöscht, liegt er nicht im
// eingestellten Lagerort oder hat er eine andere Einheit als Stück, wird
// nichts gesendet - auch kein Lebenszeichen. Die Hühner-App zeigt den Bestand
// dann nach 48 Stunden als nicht aktuell.
//
// Antworten wie bei "Dienst erledigt" (duty-done.js): 200 bestätigt;
// 400/404/405/413/415 und 3xx endgültig abgelehnt (kein automatischer neuer
// Versuch, Hinweis an die Admins; nach Korrektur der .env genügt ein
// Neustart, eine neue Bestandsänderung versucht es ebenfalls einmal);
// 429/Retry-After = Pause; alles andere mit wachsendem Abstand wiederholen.
// Log ohne Adresse und Schlüssel.

const TIMEOUT_MS = 8000
const EINHEIT = 'Stück'
// Lebenszeichen: 24 Stunden nach der letzten bestätigten Meldung. Der
// 15-Minuten-Takt des Schedulers verschiebt das höchstens um eine
// Viertelstunde - weit unter der 48-Stunden-Grenze der Hühner-App.
export const HEARTBEAT_MS = 24 * 60 * 60 * 1000
// Hinweis an die Admins, wenn eine Meldung (Änderung oder Lebenszeichen) so
// lange aussteht. Beim Lebenszeichen liegt die letzte Bestätigung dann 30
// Stunden zurück - genug Zeit, um vor der 48-Stunden-Grenze einzugreifen.
export const STUCK_ALERT_MS = 6 * 60 * 60 * 1000
// Rasche Änderungen hintereinander (mehrmals "Minus" am Display) zu einer
// Meldung zusammenfassen.
export const DEBOUNCE_MS = 60 * 1000
const RETRY_BASE_MS = 15 * 60 * 1000
const RETRY_MAX_MS = 4 * 60 * 60 * 1000
const RETRY_SLACK_MS = 60 * 1000
const DEFAULT_PAUSE_MS = 60 * 60 * 1000
const ID = 'singleton'

// Erlaubte Einheiten des Artikels (leer = Stück).
const UNIT_OK = /^(stück|stueck|stk\.?)$/i

let warned = new Set()
let failures = 0
let nextAt = 0
let pausedUntil = 0
let debounceTimer = null
let chain = Promise.resolve()

export function resetEggStockState() {
  warned = new Set()
  failures = 0
  nextAt = 0
  pausedUntil = 0
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = null
  chain = Promise.resolve()
}

function warnOnce(text) {
  if (warned.has(text)) return
  warned.add(text)
  console.warn(`Eierbestand: ${text}`)
}

// Schlüssel aus dem Kalenderlink bzw. DUTY_DONE_KEY - nur, um eine
// Verwechslung zu erkennen, nie als Ersatz.
function dutyKeys() {
  const keys = [(process.env.DUTY_DONE_KEY || '').trim()]
  try {
    const params = new URL(process.env.DUTY_ICAL_URL || '').searchParams
    keys.push(params.get('key') || '', params.get('token') || '')
  } catch { /* kein gültiger Kalender-Link */ }
  return keys.filter(Boolean)
}

export function eggStockConfig() {
  const url = (process.env.EGG_STOCK_URL || '').trim()
  if (!url) return null
  const key = (process.env.EGG_STOCK_KEY || '').trim()
  const itemId = (process.env.EGG_STOCK_ITEM_ID || '').trim()
  const location = (process.env.EGG_STOCK_LOCATION || '').trim() || 'Garage'
  let problem = null
  if (!url.startsWith('https://')) problem = 'EGG_STOCK_URL muss mit https:// beginnen'
  else if (!key) problem = 'EGG_STOCK_URL ist gesetzt, aber EGG_STOCK_KEY fehlt (eigener Schlüssel, der Kalenderschlüssel wird bewusst nicht verwendet)'
  else if (dutyKeys().includes(key)) problem = 'EGG_STOCK_KEY ist derselbe wie der Kalender-/Dienstschlüssel - bitte den eigenen Schlüssel für Bestandsmeldungen eintragen'
  else if (!itemId) problem = 'EGG_STOCK_ITEM_ID fehlt (ID des Vorrats-Artikels)'
  // Reserve: leer = 0. Ein ungültiger Wert schaltet die Meldung ab, statt
  // stillschweigend ohne Reserve (und damit mehr als gewollt) zu melden.
  const reserveText = (process.env.EGG_STOCK_RESERVE || '').trim()
  const reserve = reserveText === '' ? 0 : Number(reserveText)
  if (!problem && !(/^\d{1,6}$/.test(reserveText || '0'))) problem = 'EGG_STOCK_RESERVE muss eine ganze Zahl ab 0 sein'
  if (problem) {
    warnOnce(`${problem} - Meldungen bleiben aus`)
    return null
  }
  return { url, key, itemId, location, reserve }
}

// Verfügbarer Bestand (Bestand des Artikels minus Reserve, nie unter 0) als
// ganze Zahl, oder { unknown: Grund }. db: Prisma-Client oder eine laufende
// Transaktion (Entnahmen, egg-withdraw.js).
export async function readEggStock(config, db = prisma) {
  const item = await db.storageItem.findUnique({ where: { id: config.itemId }, include: { location: true } })
  if (!item) return { unknown: 'Artikel aus EGG_STOCK_ITEM_ID nicht gefunden' }
  if (item.location.name.trim().toLowerCase() !== config.location.toLowerCase()) {
    return { unknown: `Artikel liegt nicht im Lagerort „${config.location}“` }
  }
  const unit = (item.unit || '').trim()
  if (unit && !UNIT_OK.test(unit)) return { unknown: `Einheit „${unit}“ ist nicht Stück` }
  if (typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity < 0) {
    return { unknown: 'Bestand ist keine gültige Zahl' }
  }
  return { bestand: Math.max(0, Math.floor(item.quantity) - (config.reserve ?? 0)) }
}

async function alertAdmins(body) {
  // Erst merken, dann senden (wie duty-done.js).
  await prisma.eggStockSync.update({ where: { id: ID }, data: { alertedAt: new Date() } })
  try {
    await sendPushToAdmins({ title: 'Haushalt', body })
  } catch (err) {
    console.error('Eierbestand: Hinweis an die Admins nicht gesendet:', err.message)
  }
}

function scheduleRetry() {
  failures += 1
  const delay = Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS)
  nextAt = Date.now() + delay - RETRY_SLACK_MS
  return delay
}

const minutesText = ms => `${Math.ceil(ms / 60000)} min`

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
  if (body.length > 500) body = `${body.slice(0, 500)}… (gekürzt)`
  const parts = []
  for (const [name, label] of [['content-type', 'Content-Type'], ['retry-after', 'Retry-After'], ['x-request-id', 'X-Request-ID'], ['server', 'Server']]) {
    const value = res.headers?.get?.(name)
    if (value) parts.push(`${label}: ${String(value).replaceAll(config.key, '<SCHLÜSSEL>').slice(0, 120)}`)
  }
  parts.push(`Antwort: ${body || '(leer)'}`)
  return ` | ${parts.join(' | ')}`
}

// Merkt einen geänderten Bestand als ausstehende Meldung vor und vergibt den
// zugehörigen stand.
async function recordChange(state, bestand, now) {
  // stand immer später als der zuletzt gesendete, auch wenn die Uhr
  // zurückspringt oder zwei Änderungen in dieselbe Millisekunde fallen.
  const previous = state.stand ? state.stand.getTime() : 0
  const stand = new Date(Math.max(now.getTime(), previous + 1))
  const fresh = state.status !== 'pending' || !state.pendingSince
  failures = 0
  nextAt = 0
  return prisma.eggStockSync.update({
    where: { id: ID },
    data: {
      bestand,
      stand,
      status: 'pending',
      ...(fresh ? { pendingSince: now, error: null, requestId: null } : {}),
      // Nach einer Ablehnung nicht bei jeder Änderung erneut benachrichtigen.
      ...(fresh && state.status !== 'rejected' ? { alertedAt: null } : {}),
    },
  })
}

// Aktueller verfügbarer Bestand samt zugehörigem stand - dieselben Werte, die
// die nächste Bestandsmeldung trägt. Für die Antworten der Entnahme-
// Schnittstelle (egg-withdraw.js): Eine dort gebuchte Änderung bekommt ihren
// stand hier sofort, die Meldung selbst folgt über triggerEggStockSync().
// config braucht nur itemId, location und reserve; ob Meldungen eingeschaltet
// sind, spielt keine Rolle. Läuft in derselben Reihe wie syncEggStock().
// Ergebnis: { bestand, stand } oder { unknown: Grund }.
export function currentEggStock(config) {
  const run = chain.then(async () => {
    const current = await readEggStock(config)
    if (current.unknown) return current
    let state = await prisma.eggStockSync.upsert({ where: { id: ID }, update: {}, create: { id: ID } })
    if (state.bestand !== current.bestand) state = await recordChange(state, current.bestand, new Date())
    return { bestand: state.bestand, stand: state.stand }
  })
  chain = run.catch(() => {})
  return run
}

// Stellt den aktuellen Bestand fest, merkt eine Änderung oder ein fälliges
// Lebenszeichen vor und sendet, wenn etwas aussteht. Aufrufe laufen
// nacheinander, nie gleichzeitig. Ergebnis: off | unknown | idle | waiting |
// paused | rejected | ok | retry
export function syncEggStock({ immediate = false } = {}) {
  const run = chain.then(() => syncOnce({ immediate }))
  chain = run.catch(() => {})
  return run
}

async function syncOnce({ immediate }) {
  const config = eggStockConfig()
  if (!config) return 'off'
  const current = await readEggStock(config)
  if (current.unknown) {
    warnOnce(`${current.unknown} - es wird nichts gemeldet`)
    return 'unknown'
  }
  // Ein Grund von früher soll nach Behebung wieder gemeldet werden dürfen.
  warned = new Set([...warned].filter(text => !text.endsWith('es wird nichts gemeldet')))

  const now = new Date()
  let state = await prisma.eggStockSync.upsert({ where: { id: ID }, update: {}, create: { id: ID } })

  if (state.bestand !== current.bestand) {
    state = await recordChange(state, current.bestand, now)
    immediate = true
  } else if (state.status === 'synced' && (!state.lastSuccessAt || now - state.lastSuccessAt >= HEARTBEAT_MS)) {
    state = await prisma.eggStockSync.update({ where: { id: ID }, data: { status: 'pending', pendingSince: now, alertedAt: null } })
    immediate = true
  }

  if (state.status !== 'pending') return state.status === 'rejected' ? 'rejected' : 'idle'

  if (!state.alertedAt && state.pendingSince && now - state.pendingSince >= STUCK_ALERT_MS) {
    await alertAdmins('Der Eierbestand konnte seit über 6 Stunden nicht an die Hühner-App gemeldet werden. 48 Stunden nach der letzten bestätigten Meldung zeigt sie ihn als nicht aktuell. Details im Log (Eierbestand).')
  }

  if (Date.now() < pausedUntil) return 'paused'
  if (!immediate && nextAt > Date.now()) return 'waiting'
  return send(config, state)
}

async function send(config, state) {
  const stand = state.stand.toISOString()
  const what = `Meldung (bestand=${state.bestand}, stand=${stand})`
  const started = Date.now()
  let res
  try {
    res = await fetch(config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: config.key, bestand: state.bestand, einheit: EINHEIT, stand }),
      // Weiterleitungen nie verfolgen: der Schlüssel steht im Body.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    const delay = scheduleRetry()
    const timeout = err?.name === 'TimeoutError'
    await prisma.eggStockSync.update({ where: { id: ID }, data: { attemptAt: new Date(), error: timeout ? 'timeout' : 'network', requestId: null } })
    console.warn(`Eierbestand: ${what} nicht zugestellt (${timeout ? 'Timeout' : 'Verbindung fehlgeschlagen'}) - neuer Versuch frühestens in ${minutesText(delay)}`)
    return 'retry'
  }
  const status = res.status
  const ms = Date.now() - started
  const detail = status === 200 ? '' : await failureDetail(res, config)
  const attemptAt = new Date()

  if (status === 200) {
    failures = 0
    nextAt = 0
    // Nur als bestätigt markieren, wenn sich der Stand inzwischen nicht
    // geändert hat - sonst bleibt die neuere Meldung ausstehend.
    const { count } = await prisma.eggStockSync.updateMany({
      where: { id: ID, stand: state.stand, bestand: state.bestand },
      data: { status: 'synced', lastSuccessAt: attemptAt, attemptAt, pendingSince: null, error: null, requestId: null, alertedAt: null },
    })
    if (count === 0) await prisma.eggStockSync.update({ where: { id: ID }, data: { attemptAt, lastSuccessAt: attemptAt } })
    console.log(`Eierbestand: ${what} bestätigt (HTTP 200, ${ms} ms)`)
    return 'ok'
  }

  const finalText = finalStatusText(status)
  if (finalText) {
    failures = 0
    nextAt = 0
    console.error(`Eierbestand: ${what} abgelehnt (HTTP ${status}: ${finalText}) - wird nicht automatisch wiederholt, Konfiguration prüfen${detail}`)
    const current = await prisma.eggStockSync.update({ where: { id: ID }, data: { status: 'rejected', attemptAt, error: String(status), requestId: requestIdOf(res) } })
    if (!current.alertedAt) {
      await alertAdmins(`Die Meldung des Eierbestands wurde von der Hühner-App abgelehnt (HTTP ${status}). Details im Log (Eierbestand).`)
    }
    return 'rejected'
  }

  const delay = scheduleRetry()
  await prisma.eggStockSync.update({ where: { id: ID }, data: { attemptAt, error: String(status), requestId: requestIdOf(res) } })
  const wait = retryAfterMs(res)
  if (status === 429 || wait != null) {
    const pause = wait ?? DEFAULT_PAUSE_MS
    pausedUntil = Date.now() + pause
    console.warn(`Eierbestand: ${what} fehlgeschlagen (HTTP ${status}) - Quelle bittet um Pause, Meldungen ruhen ${minutesText(pause)}${detail}`)
    return 'paused'
  }
  console.warn(`Eierbestand: ${what} fehlgeschlagen (HTTP ${status}) - neuer Versuch frühestens in ${minutesText(delay)}${detail}`)
  return 'retry'
}

// Nach einer Mengenänderung im Vorrat aufrufen (Routen). Fasst rasche
// Änderungen zusammen und meldet spätestens nach DEBOUNCE_MS.
export function triggerEggStockSync() {
  if (!(process.env.EGG_STOCK_URL || '').trim() || debounceTimer) return
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    syncEggStock().catch(err => console.error('Eierbestand: Fehler beim Melden:', err.message))
  }, DEBOUNCE_MS)
  debounceTimer.unref?.()
}

// Beim Start: Eine abgelehnte Meldung nach Korrektur der .env einmal erneut
// versuchen, dann normal abgleichen.
// Fehlt nur die Artikel-ID, nennt das Log die Artikel im Lagerort zum
// Abschreiben (ID und Name, keine Mengen).
export async function initEggStockSync() {
  if (!eggStockConfig()) {
    if ((process.env.EGG_STOCK_URL || '').trim() && !(process.env.EGG_STOCK_ITEM_ID || '').trim()) {
      const location = (process.env.EGG_STOCK_LOCATION || '').trim() || 'Garage'
      const items = await prisma.storageItem.findMany({ include: { location: true }, orderBy: { name: 'asc' } })
      const here = items.filter(i => i.location.name.trim().toLowerCase() === location.toLowerCase())
      console.log(here.length
        ? `Eierbestand: Artikel im Lagerort „${location}“ für EGG_STOCK_ITEM_ID: ${here.map(i => `${i.name} = ${i.id}`).join(', ')}`
        : `Eierbestand: Im Lagerort „${location}“ gibt es keine Artikel`)
    }
    return 'off'
  }
  await prisma.eggStockSync.updateMany({ where: { id: ID, status: 'rejected' }, data: { status: 'pending', pendingSince: new Date() } })
  return syncEggStock({ immediate: true })
}
