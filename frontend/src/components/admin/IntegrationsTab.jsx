import Card from '../ui/Card.jsx'
import Button from '../ui/Button.jsx'
import Disclosure from '../ui/Disclosure.jsx'
import WeatherStatusCard from './WeatherStatusCard.jsx'
import DutyTasksCard from './DutyTasksCard.jsx'
import UnmatchedWasteCard from './UnmatchedWasteCard.jsx'
import { statusText } from './constants.js'
import DisplayAdminSection from '../display/DisplayAdminSection.jsx' // Familien-Display

// Reiter "Anbindungen" der Verwaltung: alles, was von außen kommt oder nach
// außen geht (Wetter, Abfallkalender, Dienstplan, Familien-Display, Datei).
export default function IntegrationsTab({
  wasteTasks, dutyTasks, tasksStatus, onDeleteTask, onExport, onImport,
  users, onUsersChanged, openSection, onToggleSection,
}) {
  const upcoming = wasteTasks.filter(t => t.isActive).length
  const section = id => ({ id, open: openSection === id, onToggle: () => onToggleSection(id) })

  return (
    <div className="space-y-3">
      <UnmatchedWasteCard />
      <Card className="overflow-hidden">
        <Disclosure {...section('wetter')} title="Wetter" summary="Für Aufgaben, die bei Regen entfallen">
          <WeatherStatusCard embedded />
        </Disclosure>

        <Disclosure
          {...section('abfallkalender')}
          title="Abfallkalender"
          summary={tasksStatus !== 'ok' ? statusText(tasksStatus) : upcoming === 0 ? 'Kein Termin steht bevor' : upcoming === 1 ? '1 Termin steht bevor' : `${upcoming} Termine stehen bevor`}
        >
          <Card className="overflow-hidden" data-testid="waste-tasks-card">
            {wasteTasks.length === 0 && <p className="text-sm text-ink-faint p-4 text-center">{tasksStatus === 'ok' ? 'Keine Termine' : statusText(tasksStatus)}</p>}
            {wasteTasks.map(task => (
              <div key={task.id} className="flex items-center gap-3 px-4 py-3 border-b border-outline">
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-medium text-ink break-words">{task.title}</span>
                  <div className="text-xs text-ink-faint mt-0.5">
                    {task.dueDate?.split('-').reverse().join('.')}
                    {' · '}
                    {task.isActive
                      ? <span className="text-primary">Bevorstehend</span>
                      : <span className="text-ink-faint">Abgelaufen</span>}
                  </div>
                </div>
                {!task.isActive && (
                  <button onClick={() => onDeleteTask(task.id)} className="min-h-11 px-2 -mr-2 text-xs text-danger hover:underline shrink-0" aria-label={`${task.title} löschen`}>Löschen</button>
                )}
              </div>
            ))}
            <p className="text-xs text-ink-faint p-3">
              Diese Termine kommen automatisch aus dem Abfallkalender. Abgelaufene Einträge kannst du löschen; nach 7 Tagen verschwinden sie von selbst.
            </p>
          </Card>
        </Disclosure>

        <Disclosure
          {...section('dienstplan')}
          title="Dienstplan"
          summary={tasksStatus !== 'ok' ? statusText(tasksStatus) : dutyTasks.length === 0 ? 'Keine Dienste vorgemerkt' : dutyTasks.length === 1 ? '1 Dienst vorgemerkt' : `${dutyTasks.length} Dienste vorgemerkt`}
        >
          <DutyTasksCard dutyTasks={dutyTasks} onDelete={onDeleteTask} embedded />
        </Disclosure>

        <Disclosure {...section('display')} title="Familien-Display" summary="Zugänge und Profile für das Wanddisplay">
          <DisplayAdminSection users={users} onChanged={onUsersChanged} hideHeading />
        </Disclosure>

        <Disclosure {...section('export')} title="Export und Import" summary="Aufgaben als Datei sichern oder einlesen">
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onExport} className="flex-1 min-h-11">
              ↓ Exportieren
            </Button>
            <label className="flex-1 min-h-11 flex items-center justify-center border border-outline-strong text-ink rounded-control py-2 text-sm font-medium text-center cursor-pointer hover:bg-surface-container-high transition-colors focus-within:ring-2 focus-within:ring-primary">
              ↑ Importieren
              <input type="file" accept=".json" className="sr-only" onChange={onImport} />
            </label>
          </div>
        </Disclosure>
      </Card>
    </div>
  )
}
