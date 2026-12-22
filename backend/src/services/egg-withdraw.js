import { createHash, timingSafeEqual } from 'crypto'
import prisma from '../lib/prisma.js'
import { readEggStock, currentEggStock, triggerEggStockSync } from './egg-stock.js'
import { checkLowStockAlerts } from './storage-alerts.js'

// Entnahmen aus dem Eierbestand über die Hühner-App (huhn-support #8): Die
// Hühner-App bucht eine Entnahme in die Haushalts-App. Das ist die einzige
// Stelle, an der etwas von außen in die App schreibt - deshalb eng begrenzt:
//
//   - Hauptschalter EGG_WITHDRAW_ENABLED=true, sonst antwortet die
//     Schnittstelle mit 404, als gäbe es sie nicht.
//   - Eigener Schlüssel nur für Entnahmen. In der .env steht nur sein
//     SHA-256 (EGG_WITHDRAW_KEY_SHA256), nie der Schlüssel selbst. Widerruf:
//     Wert entfernen oder ersetzen und das Backend neu starten.
//     Erzeugen: node src/scripts/egg-withdraw-key.js
//   - Nur der Artikel aus EGG_STOCK_ITEM_ID (derselbe wie bei der
//     Bestandsmeldung, egg-stock.js), nur abziehen, nur aus dem verfügbaren
//     Bestand (Bestand minus EGG_STOCK_RESERVE), höchstens MAX_MENGE je Vorgang.
//   - Jede Vorgangs-ID zählt genau einmal. Eine Wiederholung bucht nie erneut.
//   - Korrektur nur als vollständiges Storno einer hier gebuchten Entnahme,
//     einmalig, innerhalb von 24 Stunden. Auffüllen und alles andere bleibt
//     der Haushalts-App vorbehalten.
//   - Keine Personendaten: gespeichert werden Vorgangs-ID, Menge, Zeitpunkte
//     und der verfügbare Bestand danach.
//
// "Unbekannt ist nicht 0" gilt auch hier: Ist der Artikel gelöscht, liegt er
// nicht im eingestellten Lagerort oder hat er eine andere Einheit, wird nichts
// gebucht (503).
//
// Aufbewahrung: Buchungsdetails 90 Tage, die reine Vorgangs-ID als Sperre
// gegen verspätete Doppelbuchungen ein Jahr (purgeEggWithdrawals, Nachtlauf).

export const WITHDRAW_KEY_PREFIX = 'he_'
export const MAX_MENGE = 30
export const VORGANG_RE = /^[A-Za-z0-9._:-]{16,64}$/
export const CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000
export const DETAIL_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const LOCK_RETENTION_MS = 365 * 24 * 60 * 60 * 1000
// Retry-After (Sekunden), wenn der Bestand gerade nicht bestimmbar ist.
export const UNKNOWN_RETRY_S = 300

let warned = new Set()
let chain = Promise.resolve()

export function resetEggWithdrawState() {
  warned = new Set()
  chain = Promise.resolve()
}

function warnOnce(text) {
  if (warned.has(text)) return
  warned.add(text)
  console.warn(`Eier-Entnahme: ${text}`)
}

export function hashWithdrawKey(key) {
  return createHash('sha256').update(key).digest('hex')
}

// null = Schnittstelle aus (Hauptschalter fehlt oder Konfiguration unvollständig).
export function eggWithdrawConfig() {
  if (process.env.EGG_WITHDRAW_ENABLED !== 'true') return null
  const keyHash = (process.env.EGG_WITHDRAW_KEY_SHA256 || '').trim().toLowerCase()
  const itemId = (process.env.EGG_STOCK_ITEM_ID || '').trim()
  const location = (process.env.EGG_STOCK_LOCATION || '').trim() || 'Garage'
  const reserveText = (process.env.EGG_STOCK_RESERVE || '').trim()
  let problem = null
  if (!/^[0-9a-f]{64}$/.test(keyHash)) problem = 'EGG_WITHDRAW_KEY_SHA256 fehlt oder ist kein SHA-256 (64 Hex-Zeichen)'
  else if (!itemId) problem = 'EGG_STOCK_ITEM_ID fehlt (ID des Vorrats-Artikels)'
  else if (!/^\d{1,6}$/.test(reserveText || '0')) problem = 'EGG_STOCK_RESERVE muss eine ganze Zahl ab 0 sein'
  if (problem) {
    warnOnce(`${problem} - die Schnittstelle bleibt aus`)
    return null
  }
  return { keyHash, itemId, location, reserve: Number(reserveText || '0') }
}

// Vergleich in konstanter Zeit, über die Hashes (gleiche Länge).
export function withdrawKeyMatches(config, token) {
  if (typeof token !== 'string' || !token.startsWith(WITHDRAW_KEY_PREFIX) || token.length > 200) return false
  return timingSafeEqual(Buffer.from(hashWithdrawKey(token), 'hex'), Buffer.from(config.keyHash, 'hex'))
}

// Buchungen laufen nacheinander, nie gleichzeitig.
function serial(fn) {
  const run = chain.then(fn)
  chain = run.catch(() => {})
  return run
}

function unknownResult(reason) {
  warnOnce(`${reason} - es wird nichts gebucht`)
  return { http: 503, retryAfter: UNKNOWN_RETRY_S, body: { fehler: 'bestand_unbekannt' } }
}

function afterChange() {
  // Fire-and-forget wie in routes/storage.js: Knapp-Hinweis und Bestandsmeldung.
  checkLowStockAlerts().catch(err => console.error('Vorrat: Fehler beim Knapp-Check:', err.message))
  triggerEggStockSync()
}

// Antwort aus dem gespeicherten Vorgang und dem aktuellen Bestand samt stand.
async function respond(config, row) {
  const stock = await currentEggStock(config)
  if (stock.unknown) return unknownResult(stock.unknown)
  const current = { bestand: stock.bestand, stand: stock.stand.toISOString() }
  if (row.status === 'abgelehnt') {
    return { http: 409, body: { fehler: 'bestand_reicht_nicht', vorgang: row.vorgang, ...current } }
  }
  return {
    http: 200,
    body: {
      vorgang: row.vorgang,
      status: row.status,
      menge: row.menge,
      ...current,
      gebucht: row.createdAt.toISOString(),
      ...(row.status === 'storniert' ? { storniert: row.cancelledAt.toISOString() } : {}),
    },
  }
}

// Ergebnis: { http, body, retryAfter? }
export function withdrawEggs(config, { vorgang, menge }, now = new Date()) {
  return serial(async () => {
    let row = await prisma.eggWithdrawal.findUnique({ where: { vorgang } })
    if (row) {
      if (row.status === 'gesperrt') return { http: 409, body: { fehler: 'vorgang_abgelaufen', vorgang } }
      if (row.menge !== menge) return { http: 409, body: { fehler: 'vorgang_abweichend', vorgang } }
      // Wiederholung: nie erneut buchen, nur den Stand zurückgeben.
      return respond(config, row)
    }
    // Bestand prüfen, abziehen und Vorgang speichern in einer Transaktion.
    const outcome = await prisma.$transaction(async tx => {
      const before = await readEggStock(config, tx)
      if (before.unknown) return { unknown: before.unknown }
      // Bedingt abziehen statt erst prüfen, dann schreiben: Alle Anfragen teilen
      // sich eine Datenbankverbindung, eine Mengenänderung aus der
      // Haushalts-App kann also zwischen Lesen und Schreiben liegen. So fällt
      // der Bestand auch dann nie unter die Reserve.
      const { count } = await tx.storageItem.updateMany({
        where: { id: config.itemId, quantity: { gte: menge + config.reserve } },
        data: { quantity: { decrement: menge } },
      })
      if (count === 0) {
        // Die Ablehnung ist für diese Vorgangs-ID endgültig, auch wenn später
        // aufgefüllt wird - deshalb wird sie gespeichert.
        return { row: await tx.eggWithdrawal.create({ data: { vorgang, status: 'abgelehnt', menge, createdAt: now } }) }
      }
      const after = await readEggStock(config, tx)
      return {
        booked: true,
        row: await tx.eggWithdrawal.create({
          data: { vorgang, status: 'gebucht', menge, bestandNach: after.bestand ?? null, createdAt: now },
        }),
      }
    })
    if (outcome.unknown) return unknownResult(outcome.unknown)
    row = outcome.row
    if (outcome.booked) {
      console.log(`Eier-Entnahme: Vorgang ${vorgang} gebucht (menge=${menge}, verfügbar danach ${row.bestandNach})`)
      afterChange()
    } else {
      console.log(`Eier-Entnahme: Vorgang ${vorgang} abgelehnt (menge=${menge}, Bestand reicht nicht)`)
    }
    return respond(config, row)
  })
}

export function cancelEggWithdrawal(config, vorgang, now = new Date()) {
  return serial(async () => {
    let row = await prisma.eggWithdrawal.findUnique({ where: { vorgang } })
    if (!row) return { http: 404, body: { fehler: 'vorgang_unbekannt', vorgang } }
    if (row.status === 'gesperrt') return { http: 409, body: { fehler: 'vorgang_abgelaufen', vorgang } }
    if (row.status === 'abgelehnt') return { http: 409, body: { fehler: 'nicht_gebucht', vorgang } }
    if (row.status === 'gebucht') {
      if (now.getTime() - row.createdAt.getTime() > CANCEL_WINDOW_MS) {
        return { http: 409, body: { fehler: 'frist_abgelaufen', vorgang } }
      }
      const menge = row.menge
      const outcome = await prisma.$transaction(async tx => {
        const before = await readEggStock(config, tx)
        if (before.unknown) return { unknown: before.unknown }
        await tx.storageItem.update({ where: { id: config.itemId }, data: { quantity: { increment: menge } } })
        return { row: await tx.eggWithdrawal.update({ where: { vorgang }, data: { status: 'storniert', cancelledAt: now } }) }
      })
      if (outcome.unknown) return unknownResult(outcome.unknown)
      row = outcome.row
      console.log(`Eier-Entnahme: Vorgang ${vorgang} storniert (menge=${menge})`)
      afterChange()
    }
    // Bereits storniert: folgenlos, auch nach Ablauf der Frist.
    return respond(config, row)
  })
}

// Nachtlauf: Buchungsdetails nach 90 Tagen entfernen (die Vorgangs-ID bleibt
// als Sperre), die Sperre nach einem Jahr löschen.
export async function purgeEggWithdrawals(now = new Date()) {
  const deleted = await prisma.eggWithdrawal.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - LOCK_RETENTION_MS) } },
  })
  const locked = await prisma.eggWithdrawal.updateMany({
    where: { createdAt: { lt: new Date(now.getTime() - DETAIL_RETENTION_MS) }, purgedAt: null },
    data: { status: 'gesperrt', menge: null, bestandNach: null, cancelledAt: null, purgedAt: now },
  })
  if (locked.count || deleted.count) {
    console.log(`Eier-Entnahme: ${locked.count} Vorgänge auf die Sperre reduziert, ${deleted.count} Sperren gelöscht`)
  }
  return { locked: locked.count, deleted: deleted.count }
}
