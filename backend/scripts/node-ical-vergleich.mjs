// Vergleicht die echten Kalender der App (Abfallkalender und Dienstplan) in
// der installierten und einer neuen Version von node-ical. Läuft im
// Backend-Container und ändert nichts an App oder Datenbank. Gestartet wird es
// über scripts/kalender-vergleich.sh, dort steht auch der Aufruf.
//
// Ausgewertet wird mit denselben Funktionen, die auch der echte Abgleich nutzt:
// Zählt am Ende dieselbe Aufgabe am selben Tag, ist das Update unbedenklich.
//
// Jede Version läuft in einem eigenen Prozess (dieselbe Datei mit --auslesen).
// In einem gemeinsamen teilten sie sich den Ersatz für `Temporal`, und die
// neue rechnete mit dem der alten.
//
// Die Ausgabe darf weitergegeben werden: keine Adressen, keine Schlüssel, beim
// Dienstplan nur Anzahl, Tag, Uhrzeit und Haken, keine Titel. Warnungen von
// node-ical können Text aus dem Kalender enthalten und werden nur gezählt.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const appDir = process.env.APP_DIR || '/app'
const newDir = process.env.NEW_DIR || '/tmp/ical-new'

const versionOf = (root, name) => JSON.parse(readFileSync(`${root}/node_modules/${name}/package.json`, 'utf8')).version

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
      const row = `${day} ${matchWasteType(summary)?.title ?? `(keiner Tonne zugeordnet: „${summary}“)`}`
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

// Teil im eigenen Prozess: Kalender von der Eingabe lesen, Ergebnis als JSON.
if (process.argv[2] === '--auslesen') {
  const [, , , root, name] = process.argv
  for (const method of ['log', 'info', 'warn', 'debug']) console[method] = console.error
  const pkg = JSON.parse(readFileSync(`${root}/node_modules/node-ical/package.json`, 'utf8'))
  const mod = await import(`${root}/node_modules/node-ical/${pkg.exports['.'].import.default}`)
  const events = Object.values((mod.default || mod).sync.parseICS(readFileSync(0, 'utf8'))).filter(isEvent)
  const { read } = calendars.find(c => c.name === name)
  const rows = events.map(read).filter(Boolean).sort((a, b) => a.row.localeCompare(b.row))
  process.stdout.write(JSON.stringify({ events: events.length, recurring: events.filter(e => e.rrule).length, rows }), () => process.exit(0))
  await new Promise(() => {}) // bis die Ausgabe geschrieben ist
}

function extract(root, name, text) {
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--auslesen', root, name], { input: text, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.status !== 0) throw new Error('Auslesen gescheitert')
  return { ...JSON.parse(run.stdout), warnings: run.stderr.split('\n').filter(line => line.trim()).length }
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

const oldVersion = versionOf(appDir, 'node-ical')
const newVersion = versionOf(newDir, 'node-ical')
console.log(`node-ical alt: ${oldVersion}  |  neu: ${newVersion}`)
console.log(`rrule-temporal alt: ${versionOf(appDir, 'rrule-temporal')}  |  neu: ${versionOf(newDir, 'rrule-temporal')}`)
if (oldVersion === newVersion) {
  console.log('\nGESAMT: kein Vergleich, in der App läuft diese Version schon.')
  process.exit(1)
}

// Gut ist nur, was wirklich verglichen wurde. Alles andere zählt als offen.
const identical = []
const open = []
for (const { name, url } of calendars) {
  console.log(`\n== ${name}`)
  if (!url) { console.log('nicht eingerichtet, nicht verglichen'); open.push(`${name} nicht eingerichtet`); continue }
  let text, a, b
  try {
    const res = await fetch(url, { headers: { Accept: 'text/calendar' }, signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    text = await res.text()
  } catch (err) {
    // Die Fehlermeldung könnte die Adresse enthalten, und die ist geheim.
    console.log(`FEHLER: Abruf gescheitert (${/^HTTP \d+$/.test(err.message) ? err.message : err.name})`)
    open.push(`${name} nicht abrufbar`)
    continue
  }
  try {
    a = extract(appDir, name, text)
    b = extract(newDir, name, text)
  } catch (err) {
    console.log(`FEHLER: ${err.message}`)
    open.push(`${name} nicht lesbar`)
    continue
  }
  console.log(`Termine: alt ${a.events}, neu ${b.events}  |  für die App: alt ${a.rows.length}, neu ${b.rows.length}  |  Serientermine: alt ${a.recurring}, neu ${b.recurring}  |  Warnungen: alt ${a.warnings}, neu ${b.warnings}`)
  const onlyOld = missingIn(a.rows, b.rows)
  const onlyNew = missingIn(b.rows, a.rows)
  if (a.events !== b.events || onlyOld.length || onlyNew.length) {
    console.log('ERGEBNIS: UNTERSCHIEDE')
    for (const r of onlyOld) console.log(`  nur alt: ${r.shown}`)
    for (const r of onlyNew) console.log(`  nur neu: ${r.shown}`)
    open.push(`${name} mit Unterschieden`)
  } else if (a.rows.length === 0) {
    console.log('ERGEBNIS: sagt nichts aus, kein Termin kommt in der App an')
    open.push(`${name} ohne auswertbare Termine`)
    continue
  } else {
    console.log(`ERGEBNIS: identisch (${a.rows.length} Termine)`)
    identical.push(name)
  }
  console.log('Nächste Termine (neu):')
  const upcoming = b.rows.filter(r => r.day >= today).map(r => r.shown).sort()
  for (const line of upcoming.slice(0, 5)) console.log(`  ${line}`)
}

if (open.length === 0) console.log(`\nGESAMT: identisch in beiden Kalendern (${identical.join(', ')}).`)
else console.log(`\nGESAMT: bitte ansehen, noch nicht einspielen: ${open.join('; ')}.`)
process.exit(open.length ? 1 : 0)
