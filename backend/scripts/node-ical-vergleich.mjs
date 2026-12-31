// Vergleicht die echten Kalender der App (Abfallkalender und Dienstplan) in
// der installierten und einer neuen Version von node-ical. Läuft im
// Backend-Container und ändert nichts an App oder Datenbank. Gestartet wird es
// über scripts/kalender-vergleich.sh, dort steht auch der Aufruf.
//
// Ausgewertet wird mit denselben Funktionen, die auch der echte Abgleich nutzt:
// Zählt am Ende dieselbe Aufgabe am selben Tag, ist das Update unbedenklich.
//
// Die Ausgabe darf weitergegeben werden: keine Adressen, keine Schlüssel, beim
// Dienstplan nur Anzahl, Tag, Uhrzeit und Haken, keine Titel.
import { readFileSync } from 'node:fs'

const appDir = process.env.APP_DIR || '/app'
const newDir = process.env.NEW_DIR || '/tmp/ical-new'

const load = async root => {
  const dir = `${root}/node_modules/node-ical`
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
  const mod = await import(`${dir}/${pkg.exports['.'].import.default}`)
  return { version: pkg.version, ical: mod.default || mod }
}

const { toDateString, matchWasteType } = await import(`${appDir}/src/services/waste-calendar.js`)
const { dutyFromEvent } = await import(`${appDir}/src/services/duty-calendar.js`)

const isEvent = e => e?.type === 'VEVENT'
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())
const clock = minutes => (minutes == null ? 'ganztägig' : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`)
const DONE = { true: 'erledigt', false: 'offen', null: 'ohne Angabe' }

// Je Kalender: `row` ist, was verglichen wird, `shown`, was ausgegeben wird.
const calendars = [
  {
    name: 'Abfallkalender',
    url: process.env.WASTE_ICAL_URL,
    read(event) {
      const summary = (typeof event.summary === 'object' ? event.summary?.val : event.summary) || ''
      const day = toDateString(event.start)
      const row = `${day} ${matchWasteType(summary)?.title ?? '(keiner Tonne zugeordnet)'}`
      return { day, row, shown: row }
    },
  },
  {
    name: 'Dienstplan',
    url: process.env.DUTY_ICAL_URL,
    read(event) {
      const duty = dutyFromEvent(event, { filter: (process.env.DUTY_ICAL_FILTER || '').trim(), label: (process.env.DUTY_ICAL_LABEL || '').trim() })
      if (!duty) return null
      return { day: duty.dueDate, row: JSON.stringify(duty), shown: `${duty.dueDate} ${clock(duty.minutes)} ${DONE[duty.done]}` }
    },
  },
]

function extract(ical, text, read) {
  const events = Object.values(ical.sync.parseICS(text)).filter(isEvent)
  const rows = events.map(read).filter(Boolean).sort((a, b) => a.row.localeCompare(b.row))
  return { events: events.length, recurring: events.filter(e => e.rrule).length, rows }
}

// Mehrfach gleiche Zeilen zählen einzeln, sonst fiele ein doppelter Termin nicht auf.
function missingIn(rows, others) {
  const left = new Map()
  for (const { row } of others) left.set(row, (left.get(row) ?? 0) + 1)
  return rows.filter(({ row }) => {
    const n = left.get(row) ?? 0
    if (n > 0) left.set(row, n - 1)
    return n === 0
  })
}

const oldOne = await load(appDir)
const newOne = await load(newDir)
console.log(`node-ical alt: ${oldOne.version}  |  neu: ${newOne.version}`)

let failed = false
for (const { name, url, read } of calendars) {
  console.log(`\n== ${name}`)
  if (!url) { console.log('nicht eingerichtet, übersprungen'); continue }
  let text
  try {
    const res = await fetch(url, { headers: { Accept: 'text/calendar' }, signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    text = await res.text()
  } catch (err) {
    // Die Fehlermeldung könnte die Adresse enthalten, und die ist geheim.
    console.log(`FEHLER: Abruf gescheitert (${/^HTTP \d+$/.test(err.message) ? err.message : err.name})`)
    failed = true
    continue
  }
  const a = extract(oldOne.ical, text, read)
  const b = extract(newOne.ical, text, read)
  console.log(`Termine: alt ${a.events}, neu ${b.events}  |  für die App: alt ${a.rows.length}, neu ${b.rows.length}  |  Serientermine: alt ${a.recurring}, neu ${b.recurring}`)
  const onlyOld = missingIn(a.rows, b.rows)
  const onlyNew = missingIn(b.rows, a.rows)
  if (a.events === 0) { console.log('FEHLER: kein Termin im Kalender, der Vergleich sagt nichts aus'); failed = true; continue }
  if (a.events === b.events && !onlyOld.length && !onlyNew.length) {
    console.log('ERGEBNIS: identisch')
  } else {
    failed = true
    console.log('ERGEBNIS: UNTERSCHIEDE')
    for (const r of onlyOld) console.log(`  nur alt: ${r.shown}`)
    for (const r of onlyNew) console.log(`  nur neu: ${r.shown}`)
  }
  console.log('Nächste Termine (neu):')
  const upcoming = b.rows.filter(r => r.day >= today).map(r => r.shown).sort()
  for (const line of upcoming.slice(0, 5)) console.log(`  ${line}`)
}

console.log(failed ? '\nGESAMT: bitte ansehen, noch nicht einspielen.' : '\nGESAMT: alles identisch, das Update ist für diese Kalender unbedenklich.')
process.exit(failed ? 1 : 0)
