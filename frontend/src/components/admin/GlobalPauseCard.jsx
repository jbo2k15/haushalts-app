import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.js'
import { inputCls } from './constants.js'
import Card from '../ui/Card.jsx'
import Button from '../ui/Button.jsx'
import { useDialog } from '../../context/DialogContext.jsx'

function formatDate(str) {
  return str.split('-').reverse().join('.')
}

// Haushaltsweite Pause ("Alle pausieren") - separat von den individuellen
// Pausenzeiträumen pro Aufgabe (siehe TaskFormFields.jsx). Wirkt additiv
// (ODER-verknüpft), überschreibt individuelle Zeiträume nicht.
//
// embedded: in der Verwaltung steht der Titel schon in der aufklappbaren Zeile
// darüber. onChanged meldet den geladenen Stand nach oben, damit diese Zeile
// ihn anzeigen kann.
export default function GlobalPauseCard({ embedded = false, onChanged }) {
  const dialog = useDialog()
  const [pause, setPause] = useState(null)
  const [loading, setLoading] = useState(true)
  const [pauseFrom, setPauseFrom] = useState('')
  const [pauseTo, setPauseTo] = useState('')

  // Über eine Ref, damit load() nicht von der Prop abhängt und der Effekt
  // unten weiterhin nur einmal läuft.
  const onChangedRef = useRef(onChanged)
  useEffect(() => { onChangedRef.current = onChanged })

  function load() {
    setLoading(true)
    api.get('/pauses/global')
      .then(data => { setPause(data); onChangedRef.current?.(data) })
      .catch(() => { setPause(null); onChangedRef.current?.(null, { failed: true }) })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  async function startPause(e) {
    e.preventDefault()
    try {
      await api.put('/pauses/global', { pauseFrom, pauseTo })
      setPauseFrom('')
      setPauseTo('')
      load()
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  async function endPause() {
    if (!(await dialog.confirm({ title: 'Globale Pause beenden?', message: 'Globale Pause wirklich beenden?', confirmLabel: 'Beenden', tone: 'danger' }))) return
    try {
      await api.delete('/pauses/global')
      load()
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  return (
    <Card className={`overflow-hidden ${embedded ? '' : 'mb-3'}`}>
      {!embedded && (
        <div className="px-4 py-3 bg-surface-container-high border-b border-outline flex items-center justify-between">
          <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide"><span aria-hidden="true">⏸ </span>Alle Aufgaben pausieren</h2>
          <button onClick={load} className="min-h-11 -my-3 -mr-2 px-2 text-xs text-primary hover:underline">Aktualisieren</button>
        </div>
      )}
      <div className="p-4 space-y-3">
        {loading && <p className="text-sm text-ink-faint">Lädt…</p>}
        {!loading && !pause && (
          <form onSubmit={startPause} className="space-y-3">
            {embedded && <p className="text-xs text-ink-faint">In dieser Zeit erscheinen tägliche, wöchentliche und monatliche Aufgaben nicht und es wird nicht an sie erinnert, zum Beispiel im Urlaub. Einmalige Aufgaben, Abfalltermine und Dienste laufen weiter.</p>}
            <div className="grid grid-cols-2 gap-3">
              <input type="date" required aria-label="Globale Pause von" className={inputCls} value={pauseFrom} onChange={e => setPauseFrom(e.target.value)} />
              <input type="date" required aria-label="Globale Pause bis" className={inputCls} value={pauseTo} onChange={e => setPauseTo(e.target.value)} />
            </div>
            <Button type="submit" variant="primary" className="w-full min-h-11">Pause starten</Button>
          </form>
        )}
        {!loading && pause && (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-muted">Von</span>
              <span className="font-medium text-ink">{formatDate(pause.pauseFrom)}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-muted">Bis</span>
              <span className="font-medium text-ink">{formatDate(pause.pauseTo)}</span>
            </div>
            <Button onClick={endPause} variant="secondary" className="w-full min-h-11">
              Beenden
            </Button>
          </>
        )}
      </div>
    </Card>
  )
}
