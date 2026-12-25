import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { WEEKDAY_LABELS, WEEKDAY_ORDER, TIME_OF_DAY_LABELS, TYPE_LABELS, inputCls } from './constants.js'
import DifficultyField from '../fairness/DifficultyField.jsx' // Fairness-Statistik

const TYPES = ['daily', 'weekly', 'monthly', 'once']

// Was hinter "Mehr Optionen" vom Üblichen abweicht, in Worten. Zugeklappt
// steht das in der Zeile, damit kein gesetzter Wert unsichtbar mitgeschickt
// wird. Nur Angaben, die beim gewählten Typ auch gelten (siehe handleSubmit
// in Admin.jsx).
function describeOptions(form) {
  const parts = []
  if (form.priority === 'high') parts.push('Priorität hoch')
  if (form.priority === 'low') parts.push('Priorität niedrig')
  if (form.type === 'daily' && form.weekdays.length > 0) parts.push(`nur ${WEEKDAY_ORDER.filter(d => form.weekdays.includes(d)).map(d => WEEKDAY_LABELS[d]).join(', ')}`)
  if (form.type === 'weekly' && form.fixedWeekday !== '') parts.push(`immer ${WEEKDAY_LABELS[form.fixedWeekday]}`)
  if (form.type === 'monthly' && form.fixedDayOfMonth !== '') parts.push(`am ${form.fixedDayOfMonth}.`)
  if (form.type === 'monthly' && Number(form.monthlyInterval) > 1) parts.push(`alle ${form.monthlyInterval} Monate`)
  if (form.type === 'daily' && form.timeOfDay) parts.push(TIME_OF_DAY_LABELS[form.timeOfDay].toLowerCase())
  if ((form.type === 'daily' || form.type === 'weekly') && form.allowMultiple) parts.push('mehrfach erledigbar')
  if (form.type === 'daily' && form.weatherDependent) parts.push('entfällt bei Regen')
  if (form.type !== 'once' && (form.pauseFrom || form.pauseTo)) parts.push('Pause')
  if (!form.isActive) parts.push('nicht aktiv')
  return parts.join(' · ')
}

// Die Formularfelder für eine Aufgabe (geteilt zwischen "Neue Aufgabe" und dem
// Bearbeiten-Dialog). Kontrolliert über form/setForm des Elternteils.
//
// Aufbau nach DESIGN.md, Bedienmuster 3: Oben steht, was fast immer reicht
// (Titel, wie oft, Aufwand). Alles Weitere liegt hinter "Mehr Optionen" und
// ist so vorbelegt, dass man es meist stehen lassen kann. Beim Bearbeiten
// (optionsOpen) sind die Optionen von Anfang an sichtbar.
export default function TaskFormFields({ form, setForm, optionsOpen = false }) {
  const [showOptions, setShowOptions] = useState(optionsOpen)

  function toggleWeekday(day) {
    setForm(f => ({
      ...f,
      weekdays: f.weekdays.includes(day) ? f.weekdays.filter(d => d !== day) : [...f.weekdays, day],
    }))
  }

  function setType(type) {
    const today = new Date().toISOString().slice(0, 10)
    setForm(f => ({ ...f, type, dueDate: type === 'once' && !f.dueDate ? today : f.dueDate }))
  }

  return (
    <>
      <div>
        <label htmlFor="task-title" className="block text-sm text-ink-muted mb-1">Titel</label>
        <input id="task-title" required className={inputCls} placeholder="z. B. Bad putzen"
          value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
      </div>

      {/* Echte Radio-Knöpfe: Pfeiltasten und Screenreader funktionieren von
          selbst, sichtbar ist nur die Beschriftung. */}
      <fieldset>
        <legend className="block text-sm text-ink-muted mb-1">Wie oft?</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {TYPES.map(type => (
            <label key={type} className="relative">
              <input
                type="radio" name="task-type" value={type} checked={form.type === type}
                onChange={() => setType(type)} className="peer sr-only" data-testid={`task-type-${type}`}
              />
              <span className="flex items-center justify-center min-h-11 px-2 rounded-control border border-outline bg-surface-container-high text-sm font-medium text-ink cursor-pointer peer-checked:bg-primary peer-checked:border-primary peer-checked:text-on-primary peer-checked:font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface-container">
                {TYPE_LABELS[type]}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {form.type === 'once' && (
        <div>
          <label htmlFor="task-due-date" className="block text-sm text-ink-muted mb-1">Fälligkeitsdatum</label>
          <input id="task-due-date" type="date" required
            className={inputCls}
            value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} />
        </div>
      )}

      <DifficultyField form={form} setForm={setForm} />

      <div className="rounded-control border border-outline overflow-hidden">
        <button
          type="button"
          aria-expanded={showOptions}
          aria-controls="task-more-options"
          onClick={() => setShowOptions(s => !s)}
          data-testid="task-more-options-toggle"
          className={`w-full min-h-14 flex items-center gap-3 px-3 py-2 text-left touch-manipulation ${showOptions ? 'bg-surface-container-high' : ''}`}
        >
          <span className="flex-1">
            <span className={`block text-sm text-ink ${showOptions ? 'font-semibold' : 'font-medium'}`}>Mehr Optionen</span>
            <span className="block text-xs text-ink-muted mt-0.5" data-testid="task-more-options-summary">
              {showOptions ? 'Alles hier ist freiwillig' : (describeOptions(form) || 'Priorität, feste Tage, Tageszeit, Wetter, Pause')}
            </span>
          </span>
          <ChevronDown aria-hidden="true" size={20} className={`shrink-0 text-ink-muted transition-transform motion-reduce:transition-none ${showOptions ? 'rotate-180' : ''}`} />
        </button>
        {showOptions && (
          <div id="task-more-options" className="border-t border-outline p-3 space-y-3">
            {form.type === 'daily' && (
              <fieldset>
                <legend className="block text-sm text-ink-muted mb-1">Nur an diesen Wochentagen</legend>
                <div className="grid grid-cols-4 gap-1.5">
                  {WEEKDAY_ORDER.map(i => (
                    <button type="button" key={i} onClick={() => toggleWeekday(i)}
                      aria-pressed={form.weekdays.includes(i)}
                      className={`min-h-11 rounded-lg text-xs font-medium ${form.weekdays.includes(i) ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-ink-muted'}`}
                    >{WEEKDAY_LABELS[i]}</button>
                  ))}
                </div>
                <p className="text-xs text-ink-faint mt-1">Nichts gewählt heißt: jeden Tag.</p>
              </fieldset>
            )}
            {form.type === 'weekly' && (
              <div>
                <label htmlFor="task-fixed-weekday" className="block text-sm text-ink-muted mb-1">Fester Wochentag</label>
                <select id="task-fixed-weekday" className={inputCls}
                  value={form.fixedWeekday} onChange={e => setForm(f => ({ ...f, fixedWeekday: e.target.value }))}>
                  <option value="">Keiner</option>
                  {WEEKDAY_LABELS.map((d, i) => <option key={i} value={i}>{d}</option>)}
                </select>
              </div>
            )}
            {form.type === 'monthly' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="task-fixed-day" className="block text-sm text-ink-muted mb-1">Fester Tag im Monat</label>
                  <input id="task-fixed-day" type="number" min="1" max="31"
                    className={inputCls}
                    value={form.fixedDayOfMonth} onChange={e => setForm(f => ({ ...f, fixedDayOfMonth: e.target.value }))} />
                </div>
                <div>
                  <label htmlFor="task-monthly-interval" className="block text-sm text-ink-muted mb-1">Alle wie viele Monate</label>
                  <input id="task-monthly-interval" type="number" min="1" max="12"
                    className={inputCls}
                    value={form.monthlyInterval} onChange={e => setForm(f => ({ ...f, monthlyInterval: e.target.value }))} />
                </div>
              </div>
            )}
            <div className={form.type === 'daily' ? 'grid grid-cols-2 gap-3' : ''}>
              {form.type === 'daily' && (
                <div>
                  <label htmlFor="task-time-of-day" className="block text-sm text-ink-muted mb-1">Tageszeit</label>
                  <select id="task-time-of-day" className={inputCls}
                    value={form.timeOfDay ?? ''} onChange={e => setForm(f => ({ ...f, timeOfDay: e.target.value }))}>
                    <option value="">Keine feste</option>
                    {Object.entries(TIME_OF_DAY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="task-priority" className="block text-sm text-ink-muted mb-1">Priorität</label>
                <select id="task-priority" className={inputCls}
                  value={form.priority} onChange={e => setForm(f => ({ ...f, priority: e.target.value }))}>
                  <option value="high">Hoch</option>
                  <option value="normal">Normal</option>
                  <option value="low">Niedrig</option>
                </select>
              </div>
            </div>
            {(form.type === 'daily' || form.type === 'weekly') && (
              <label htmlFor="allowMultiple" className="flex items-center gap-3 min-h-11 text-sm text-ink">
                <input type="checkbox" id="allowMultiple" checked={form.allowMultiple}
                  onChange={e => setForm(f => ({ ...f, allowMultiple: e.target.checked }))} className="w-5 h-5 accent-primary" />
                {form.type === 'daily' ? 'Mehrfach am Tag erledigbar' : 'Mehrfach in der Woche erledigbar'}
              </label>
            )}
            {form.type === 'daily' && (
              <label htmlFor="weatherDependent" className="flex items-center gap-3 min-h-11 text-sm text-ink">
                <input type="checkbox" id="weatherDependent" checked={form.weatherDependent}
                  onChange={e => setForm(f => ({ ...f, weatherDependent: e.target.checked }))} className="w-5 h-5 accent-primary" />
                Entfällt bei Regen
              </label>
            )}
            {form.type !== 'once' && (
              <fieldset>
                <legend className="block text-sm text-ink-muted mb-1">Pause von … bis</legend>
                <div className="grid grid-cols-2 gap-3">
                  <input type="date" aria-label="Pausenzeitraum von" className={inputCls} value={form.pauseFrom}
                    onChange={e => setForm(f => ({ ...f, pauseFrom: e.target.value }))} />
                  <input type="date" aria-label="Pausenzeitraum bis" className={inputCls} value={form.pauseTo}
                    onChange={e => setForm(f => ({ ...f, pauseTo: e.target.value }))} />
                </div>
              </fieldset>
            )}
            <label htmlFor="isActive" className="flex items-center gap-3 min-h-11 text-sm text-ink">
              <input type="checkbox" id="isActive" checked={form.isActive}
                onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))} className="w-5 h-5 accent-primary" />
              Aufgabe ist aktiv
            </label>
          </div>
        )}
      </div>
    </>
  )
}
