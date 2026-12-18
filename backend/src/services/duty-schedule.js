// Abrufzeiten des Dienstplan-Kalenders (Europe/Berlin), an einer Stelle für
// scheduler.js (Cron) und duty-status.js (Anzeige "Nächster Abruf").
//
// Tagsüber im festen Raster, nachts nur 0 und 6 Uhr: Die Quelle zeigt eine
// Änderung ohnehin erst nach bis zu 15 Minuten im Kalender, ein dichteres
// Raster als 15 Minuten brächte also nichts und kostet sie nur Abrufe. Das
// Raster ist mit dem Betreiber der Quelle abgesprochen - nicht ohne Rücksprache
// verdichten.

const DAY_START_HOUR = 7
const DAY_END_HOUR = 22 // letzter Abruf des Tages um 22:00
const NIGHT_HOURS = [0, 6]
const ALLOWED_MINUTES = [15, 30, 60]
const DEFAULT_MINUTES = 15

// DUTY_FETCH_MINUTES: Abstand der Abrufe tagsüber (15, 30 oder 60). Alles
// andere fällt auf den Standard zurück, damit ein Tippfehler die Quelle nicht
// im Minutentakt abfragt.
export function dutyFetchMinutes() {
  const raw = (process.env.DUTY_FETCH_MINUTES ?? '').trim()
  if (!raw) return DEFAULT_MINUTES
  const n = Number(raw)
  if (ALLOWED_MINUTES.includes(n)) return n
  console.error(`Dienstplan: DUTY_FETCH_MINUTES muss 15, 30 oder 60 sein - verwende ${DEFAULT_MINUTES}`)
  return DEFAULT_MINUTES
}

// Alle Abrufzeiten eines Tages als Minuten seit Mitternacht, aufsteigend.
export function dutyFetchSlots(step = dutyFetchMinutes()) {
  const slots = NIGHT_HOURS.map(h => h * 60)
  for (let m = DAY_START_HOUR * 60; m <= DAY_END_HOUR * 60; m += step) slots.push(m)
  return slots
}

// Der Abruf um 6 Uhr: scheduler.js wiederholt dabei den Vortagsabgleich.
export const DUTY_MORNING_CRON = '0 6 * * *'

// Cron-Ausdrücke für die Abrufe außer Mitternacht - der läuft im Nacht-Batch
// von scheduler.js (dort mit Vortagsabgleich). Enthält DUTY_MORNING_CRON.
export function dutyFetchCrons(step = dutyFetchMinutes()) {
  const night = NIGHT_HOURS.filter(h => h !== 0)
  const minutes = step === 60 ? '0' : `*/${step}`
  return [
    ...night.map(h => `0 ${h} * * *`),
    `${minutes} ${DAY_START_HOUR}-${DAY_END_HOUR - 1} * * *`,
    `0 ${DAY_END_HOUR} * * *`,
  ]
}

// Minuten bis zum nächsten Abruf, gerechnet ab einer Uhrzeit in Berlin.
export function minutesUntilNextDutyFetch(hour, minute, step = dutyFetchMinutes()) {
  const now = hour * 60 + minute
  const slots = dutyFetchSlots(step)
  const next = slots.find(s => s > now) ?? slots[0] + 24 * 60
  return next - now
}

// Läuft zu dieser Minute (Berliner Zeit) ein Kalenderabruf? Der holt danach
// auch liegengebliebene Rückmeldungen nach (duty-calendar.js) - der
// Viertelstunden-Lauf in scheduler.js lässt sie dann aus, damit keine
// Meldung wiederholt wird, bevor der Kalender abgeglichen ist.
export function isDutyFetchMinute(date = new Date(), step = dutyFetchMinutes()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(p => [p.type, p.value]))
  return dutyFetchSlots(step).includes(Number(parts.hour) * 60 + Number(parts.minute))
}
