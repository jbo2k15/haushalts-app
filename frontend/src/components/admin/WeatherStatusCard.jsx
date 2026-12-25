import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.js'
import Card from '../ui/Card.jsx'
import Button from '../ui/Button.jsx'

const inputCls = 'border border-outline rounded-control px-3 py-2 text-sm bg-surface-container-high text-ink focus:outline-hidden focus:ring-2 focus:ring-primary'

function formatCheckedAt(str) {
  return new Date(str).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// Millimeter mit Komma und höchstens einer Nachkommastelle ("7,5", "5").
function formatMM(value) {
  return value.toLocaleString('de-DE', { maximumFractionDigits: 1 })
}

// Liest eine Eingabe wie "7,5" oder "7.5". Alles andere (leer, Buchstaben,
// Vorzeichen) ergibt null, damit die Meldung dazu von hier kommt und nicht
// als Serverfehler.
function parseMM(text) {
  const normalized = text.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  return Number(normalized)
}

// Wetter in der Verwaltung (siehe backend/src/services/weather.js): letzter
// Stand der Prüfung (Regenmenge seit Mitternacht, Zeitpunkt) und die
// Regenmenge, ab der wetterabhängige Aufgaben entfallen. Die Schwelle stand
// früher nur in der Server-Konfiguration; dort bleibt sie als Startwert, bis
// hier zum ersten Mal gespeichert wird.
// embedded: in der Verwaltung steht der Titel schon in der aufklappbaren Zeile
// darüber; dann ohne eigene Überschrift.
export default function WeatherStatusCard({ embedded = false }) {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  // Zuletzt gespeicherter Wert, solange die Bestätigung zu sehen ist.
  const [savedMM, setSavedMM] = useState(null)
  // "Aktualisieren" holt den Messwert neu und darf eine angefangene Eingabe
  // nicht überschreiben.
  const dirty = useRef(false)
  // Was gerade im Feld steht, auch für Antworten, die später eintreffen.
  const inputRef = useRef('')
  const saving = useRef(false)
  // Zählt Speichervorgänge. Eine Statusantwort, die vor oder während eines
  // Speicherns angefragt wurde, kennt die neue Schwelle womöglich noch nicht.
  const saveCount = useRef(0)
  const savedTimer = useRef(null)

  function changeInput(text) {
    inputRef.current = text
    setInput(text)
  }

  // "Aktualisieren" zählt hoch und löst damit denselben Abruf aus wie das
  // erste Anzeigen.
  const [reloads, setReloads] = useState(0)

  // api.get legt gleichzeitige Abrufe derselben Adresse zusammen. Ein zweites
  // "Aktualisieren" bekäme sonst die Antwort des ersten, noch laufenden Abrufs
  // und hielte sie für frisch, obwohl dazwischen gespeichert wurde. Solange
  // ein Abruf läuft, startet deshalb kein weiterer.
  const loadInFlight = useRef(false)

  useEffect(() => {
    const requestedAt = saveCount.current
    loadInFlight.current = true
    setLoading(true)
    api.get('/weather/status')
      .then(next => {
        setLoadFailed(false)
        if (saveCount.current !== requestedAt) {
          // Überholt: Messwert übernehmen, Schwelle und Feld so lassen.
          setStatus(current => ({ ...next, thresholdMM: current?.thresholdMM ?? next.thresholdMM }))
          return
        }
        setStatus(next)
        if (!dirty.current && next?.thresholdMM != null) {
          const text = formatMM(next.thresholdMM)
          inputRef.current = text
          setInput(text)
        }
      })
      // Der letzte Stand bleibt stehen; ein Abruffehler ist nicht dasselbe
      // wie "kein Standort hinterlegt".
      .catch(() => setLoadFailed(true))
      .finally(() => {
        loadInFlight.current = false
        setLoading(false)
      })
  }, [reloads])

  useEffect(() => () => clearTimeout(savedTimer.current), [])

  const min = status?.minThresholdMM ?? 0.5
  const max = status?.maxThresholdMM ?? 50

  async function save(e) {
    e.preventDefault()
    // Doppeltes Absenden hier abfangen statt den Knopf zu sperren: Ein
    // gesperrter Knopf verliert den Tastaturfokus.
    if (saving.current) return
    setError('')
    setSavedMM(null)
    const submitted = inputRef.current
    const parsed = parseMM(submitted)
    if (parsed == null) return setError('Bitte eine Zahl eingeben, zum Beispiel 5 oder 7,5.')
    // Wie der Server: erst auf eine Nachkommastelle runden, dann prüfen.
    const value = Math.round(parsed * 10) / 10
    if (value < min || value > max) return setError(`Die Regenmenge muss zwischen ${formatMM(min)} und ${formatMM(max)} mm liegen.`)
    saving.current = true
    saveCount.current++
    try {
      const result = await api.put('/weather/threshold', { thresholdMM: value })
      saveCount.current++
      setStatus(s => ({ ...s, thresholdMM: result.thresholdMM }))
      // Wer während des Speicherns weitergetippt hat, behält seine Eingabe.
      if (inputRef.current === submitted) {
        dirty.current = false
        changeInput(formatMM(result.thresholdMM))
      }
      setSavedMM(result.thresholdMM)
      clearTimeout(savedTimer.current)
      savedTimer.current = setTimeout(() => setSavedMM(null), 2000)
    } catch (err) {
      setError(err.message)
    } finally {
      saving.current = false
    }
  }

  return (
    <Card className={`overflow-hidden ${embedded ? '' : 'mb-3'}`}>
      <div className={`px-4 py-3 bg-surface-container-high border-b border-outline flex items-center ${embedded ? 'justify-end' : 'justify-between'}`}>
        {!embedded && <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide"><span aria-hidden="true">☔ </span>Wetter-Status</h2>}
        <button onClick={() => { if (!loadInFlight.current) setReloads(n => n + 1) }} className="min-h-11 -my-3 -mr-2 px-2 text-xs text-primary hover:underline">Aktualisieren</button>
      </div>
      <div className="p-4 space-y-2">
        {loading && !status && <p className="text-sm text-ink-faint">Lädt…</p>}
        {loadFailed && (
          <p role="alert" className="text-sm text-danger" data-testid="weather-load-error">
            Der Wetter-Stand konnte nicht geladen werden. {status ? 'Du siehst den letzten bekannten Stand.' : 'Bitte versuch es noch einmal.'}
          </p>
        )}
        {!loading && status && !status.configured && (
          <p className="text-sm text-ink-faint">
            Nicht konfiguriert — <code className="text-xs">WEATHER_LAT</code>/<code className="text-xs">WEATHER_LON</code> in der Server-Konfiguration setzen, damit wetterabhängige Aufgaben automatisch erledigt werden.
          </p>
        )}
        {status?.configured && (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-muted">Regen seit Mitternacht</span>
              <span className="font-medium text-ink" data-testid="weather-rain-mm">
                {status.rainMM != null ? `${status.rainMM.toFixed(1).replace('.', ',')} mm` : 'noch keine Messung'}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-muted">Zuletzt geprüft</span>
              <span className="text-ink-muted">{status.checkedAt ? formatCheckedAt(status.checkedAt) : '—'}</span>
            </div>

            <form onSubmit={save} noValidate className="pt-3 mt-3 border-t border-outline space-y-2" data-testid="weather-threshold-form">
              <label htmlFor="weather-threshold" className="block text-sm text-ink-muted">Aufgaben entfallen ab</label>
              <div className="flex items-center gap-2">
                <input
                  id="weather-threshold" type="text" inputMode="decimal" autoComplete="off"
                  data-testid="weather-threshold-input"
                  className={`${inputCls} w-20 min-h-11 text-right`}
                  value={input}
                  onChange={e => { dirty.current = true; setSavedMM(null); setError(''); changeInput(e.target.value) }}
                  aria-invalid={error ? 'true' : undefined}
                  aria-describedby={`weather-threshold-unit weather-threshold-hint${error ? ' weather-threshold-error' : ''}`}
                />
                <span id="weather-threshold-unit" className="text-sm text-ink">mm Regen seit Mitternacht</span>
              </div>
              <p id="weather-threshold-hint" className="text-xs text-ink-muted">
                Zwischen {formatMM(min)} und {formatMM(max)} mm. Gilt ab der nächsten Prüfung, die alle 15 Minuten läuft. Was heute schon entfallen ist, bleibt entfallen.
              </p>
              {error && <p id="weather-threshold-error" role="alert" className="text-sm text-danger" data-testid="weather-threshold-error">{error}</p>}
              <Button type="submit" variant="primary" className="min-h-11" data-testid="weather-threshold-save">
                {savedMM != null ? 'Gespeichert ✓' : 'Speichern'}
              </Button>
              {/* Der Wechsel der Knopfbeschriftung wird nicht von jedem Screenreader vorgelesen. */}
              <p role="status" className="sr-only">{savedMM != null ? `Gespeichert: Aufgaben entfallen ab ${formatMM(savedMM)} mm Regen.` : ''}</p>
            </form>
          </>
        )}
      </div>
    </Card>
  )
}
