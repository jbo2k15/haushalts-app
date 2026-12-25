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
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  // "Aktualisieren" holt den Messwert neu und darf eine angefangene Eingabe
  // nicht überschreiben.
  const dirty = useRef(false)

  function load() {
    setLoading(true)
    api.get('/weather/status')
      .then(next => {
        setStatus(next)
        if (!dirty.current && next?.thresholdMM != null) setInput(formatMM(next.thresholdMM))
      })
      .catch(() => setStatus(null))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const min = status?.minThresholdMM ?? 0.5
  const max = status?.maxThresholdMM ?? 50

  async function save(e) {
    e.preventDefault()
    setError('')
    setSaved(false)
    const value = parseMM(input)
    if (value == null) return setError('Bitte eine Zahl eingeben, zum Beispiel 5 oder 7,5.')
    if (value < min || value > max) return setError(`Die Regenmenge muss zwischen ${formatMM(min)} und ${formatMM(max)} mm liegen.`)
    setSaving(true)
    try {
      const result = await api.put('/weather/threshold', { thresholdMM: value })
      dirty.current = false
      setStatus(s => ({ ...s, thresholdMM: result.thresholdMM }))
      setInput(formatMM(result.thresholdMM))
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className={`overflow-hidden ${embedded ? '' : 'mb-3'}`}>
      <div className={`px-4 py-3 bg-surface-container-high border-b border-outline flex items-center ${embedded ? 'justify-end' : 'justify-between'}`}>
        {!embedded && <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide"><span aria-hidden="true">☔ </span>Wetter-Status</h2>}
        <button onClick={load} className="min-h-11 -my-3 -mr-2 px-2 text-xs text-primary hover:underline">Aktualisieren</button>
      </div>
      <div className="p-4 space-y-2">
        {loading && !status && <p className="text-sm text-ink-faint">Lädt…</p>}
        {!loading && !status?.configured && (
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
                  onChange={e => { dirty.current = true; setSaved(false); setInput(e.target.value) }}
                  aria-invalid={error ? 'true' : undefined}
                  aria-describedby={`weather-threshold-unit weather-threshold-hint${error ? ' weather-threshold-error' : ''}`}
                />
                <span id="weather-threshold-unit" className="text-sm text-ink">mm Regen seit Mitternacht</span>
              </div>
              <p id="weather-threshold-hint" className="text-xs text-ink-muted">
                Zwischen {formatMM(min)} und {formatMM(max)} mm. Gilt ab der nächsten Prüfung, die alle 15 Minuten läuft. Was heute schon entfallen ist, bleibt entfallen.
              </p>
              {error && <p id="weather-threshold-error" role="alert" className="text-sm text-danger" data-testid="weather-threshold-error">{error}</p>}
              <Button type="submit" variant="primary" className="min-h-11" disabled={saving} data-testid="weather-threshold-save">
                {saved ? 'Gespeichert ✓' : 'Speichern'}
              </Button>
              {/* Der Wechsel der Knopfbeschriftung wird nicht von jedem Screenreader vorgelesen. */}
              <p role="status" className="sr-only">{saved ? `Gespeichert: Aufgaben entfallen ab ${input} mm Regen.` : ''}</p>
            </form>
          </>
        )}
      </div>
    </Card>
  )
}
