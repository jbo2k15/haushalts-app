import { useEffect, useState } from 'react'
import { api } from '../../api/client.js'
import Button from '../ui/Button.jsx'
import { WEEKDAY_NAMES } from '../../lib/reminderTimes.js'

const inputCls = 'border border-outline rounded-control px-3 py-2 text-sm bg-surface-container-high text-ink focus:outline-hidden focus:ring-2 focus:ring-primary'

// Erinnerungszeiten des Haushalts. Verschickt wird ausschließlich nach diesen
// Zeiten, deshalb liegen sie in der Verwaltung (gilt für alle) und nicht mehr
// in den persönlichen Einstellungen.
export default function ReminderTimesSection({ value, onSaved }) {
  const [settings, setSettings] = useState(value)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  // Der Stand wird vom Elternteil geladen (er steht auch in der Zeile
  // darüber) und kann nach dem ersten Rendern eintreffen.
  useEffect(() => { setSettings(value) }, [value])

  async function save(e) {
    e.preventDefault()
    setError('')
    try {
      await api.put('/users/notifications/global', settings)
      onSaved?.(settings)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form onSubmit={save} className="bg-surface-container rounded-card border border-outline p-4 space-y-4">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div>
        <label htmlFor="settings-daily-time" className="block text-sm text-ink-muted mb-1">Tägliche Erinnerung um</label>
        <input
          id="settings-daily-time" type="time" data-testid="daily-time" className={inputCls}
          value={settings.dailyTime} onChange={e => setSettings(s => ({ ...s, dailyTime: e.target.value }))}
        />
      </div>
      <div>
        <span className="block text-sm text-ink-muted mb-1">Wöchentliche Erinnerung am</span>
        <div className="flex gap-2">
          <select
            data-testid="weekly-day" aria-label="Wöchentliche Erinnerung: Wochentag" className={inputCls}
            value={settings.weeklyDay} onChange={e => setSettings(s => ({ ...s, weeklyDay: Number(e.target.value) }))}
          >
            {WEEKDAY_NAMES.map((d, i) => <option key={i} value={i}>{d}</option>)}
          </select>
          <input
            type="time" data-testid="weekly-time" aria-label="Wöchentliche Erinnerung: Uhrzeit" className={inputCls}
            value={settings.weeklyTime} onChange={e => setSettings(s => ({ ...s, weeklyTime: e.target.value }))}
          />
        </div>
      </div>
      <div>
        <span className="block text-sm text-ink-muted mb-1">Monatliche Erinnerung am</span>
        <div className="flex gap-2">
          <select
            data-testid="monthly-day" aria-label="Monatliche Erinnerung: Tag im Monat" className={inputCls}
            value={settings.monthlyDay} onChange={e => setSettings(s => ({ ...s, monthlyDay: Number(e.target.value) }))}
          >
            {Array.from({ length: 28 }, (_, i) => i + 1).map(d => <option key={d} value={d}>{d}.</option>)}
          </select>
          <input
            type="time" data-testid="monthly-time" aria-label="Monatliche Erinnerung: Uhrzeit" className={inputCls}
            value={settings.monthlyTime} onChange={e => setSettings(s => ({ ...s, monthlyTime: e.target.value }))}
          />
        </div>
      </div>
      <Button type="submit" variant="primary" className="min-h-11" data-testid="save-notification-settings">
        {saved ? 'Gespeichert ✓' : 'Zeiten speichern'}
      </Button>
    </form>
  )
}
