import { useEffect, useState } from 'react'
import { api } from '../../api/client.js'
import Card from '../ui/Card.jsx'
import Badge from '../ui/Badge.jsx'
import Button from '../ui/Button.jsx'
import { TIME_OF_DAY_LABELS } from './constants.js'

// Dienstplan-Kalender im Admin-Bereich: die vorgemerkten Dienste und - aus
// /duty/status - ob ihr Haken bei der Quelle (z. B. der Hühnerstall-App)
// angekommen ist, dazu das Ergebnis des letzten Kalenderabrufs. Die Liste
// selbst kommt aus Admin.jsx; der Status wird hier nachgeladen und fehlt
// einfach, wenn die Abfrage scheitert.

const BADGES = {
  open: ['neutral', 'Noch offen'],
  local: ['neutral', 'Nur hier abgehakt'],
  reported: ['success', 'Gemeldet'],
  confirmed: ['success', 'Im Kalender bestätigt'],
  remote: ['success', 'Von dort übernommen'],
  pending: ['warning', 'Steht aus'],
  rejected: ['danger', 'Abgelehnt'],
}

const ERRORS = {
  timeout: 'keine Antwort (Zeitüberschreitung)',
  network: 'nicht erreichbar',
  paused: 'bittet um eine Pause',
  429: 'bittet um eine Pause (429)',
  503: 'gerade nicht verfügbar (503)',
}

function errorText(code) {
  if (!code) return null
  return ERRORS[code] ?? `antwortet mit Fehler ${code}`
}

function time(str) {
  return new Date(str).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}

// "heute 18:00" bzw. "01.12. 18:00"
function when(str) {
  const d = new Date(str)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay ? `heute ${time(str)}` : `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${time(str)}`
}

function FeedRow({ status }) {
  const { lastFetch, pausedUntil, nextFetchAt } = status.feed
  let tone = 'neutral'
  let label = 'Noch kein Abruf'
  let line = 'Der Kalender wurde seit dem letzten Neustart noch nicht abgerufen.'
  if (lastFetch) {
    tone = lastFetch.ok ? 'success' : 'danger'
    label = lastFetch.ok ? 'In Ordnung' : 'Fehlgeschlagen'
    line = lastFetch.ok
      ? `Kalender zuletzt abgerufen: ${when(lastFetch.at)}${lastFetch.count != null ? ` · ${lastFetch.count} Termine` : ''}`
      : `Letzter Abruf ${when(lastFetch.at)}: Dienstplan ${errorText(lastFetch.error)}`
  }
  const next = pausedUntil
    ? `Abrufe ruhen auf Wunsch des Dienstplans bis ${when(pausedUntil)}.`
    : nextFetchAt ? `Nächster Abruf ${when(nextFetchAt)}.` : null
  return (
    <div className="flex items-start gap-3 px-4 py-3 border-b border-outline" data-testid="duty-feed-status">
      <div className="flex-1 min-w-0 text-xs">
        <p className="text-ink">{line}</p>
        {next && <p className="text-ink-faint mt-0.5">{next}</p>}
      </div>
      <Badge tone={tone} className="shrink-0">{label}</Badge>
    </div>
  )
}

// embedded: in der Verwaltung steht der Titel schon in der aufklappbaren Zeile
// darüber; dann ohne eigene Überschrift und auch ohne Dienste sichtbar.
export default function DutyTasksCard({ dutyTasks, onDelete, embedded = false }) {
  const [status, setStatus] = useState(null)
  const [sending, setSending] = useState(null)
  const [notice, setNotice] = useState(null)

  function load() {
    api.get('/duty/status').then(setStatus).catch(() => setStatus(null))
  }

  // Neu laden, sobald sich die Liste ändert (SSE-Aktualisierung in Admin.jsx).
  const signature = dutyTasks.map(t => `${t.id}:${t.isActive}:${t.externalSync}:${t.externalPushedAt}:${t.externalAttemptAt}`).join(',')
  useEffect(() => { load() }, [signature])

  async function resend(task) {
    setSending(task.id)
    setNotice(null)
    try {
      const { result, status: fresh } = await api.post(`/duty/${task.id}/resend`)
      setStatus(fresh)
      setNotice({
        id: task.id,
        text: {
          ok: 'Gemeldet.',
          retry: 'Der Dienstplan ist weiter nicht erreichbar. Die App versucht es von selbst erneut.',
          rejected: 'Der Dienstplan hat die Meldung abgelehnt.',
          paused: 'Der Dienstplan bittet gerade um eine Pause. Die Meldung geht danach von selbst raus.',
          off: 'Die Rückmeldung ist nicht eingerichtet.',
        }[result] ?? 'Unbekanntes Ergebnis.',
      })
    } catch (err) {
      setNotice({ id: task.id, text: err.message || 'Senden fehlgeschlagen.' })
      load()
    } finally {
      setSending(null)
    }
  }

  if (dutyTasks.length === 0 && !embedded) return null
  const byId = new Map((status?.tasks ?? []).map(t => [t.id, t]))

  return (
    <Card className={`overflow-hidden ${embedded ? '' : 'mb-3'}`} data-testid="duty-tasks-card">
      <div className={`px-4 py-3 bg-surface-container-high border-b border-outline flex items-center ${embedded ? 'justify-end' : 'justify-between'}`}>
        {!embedded && <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide">Dienstplan</h2>}
        <button onClick={load} className="min-h-11 -my-3 -mr-2 px-2 text-xs text-primary hover:underline">Aktualisieren</button>
      </div>
      {status?.configured && <FeedRow status={status} />}
      {dutyTasks.length === 0 && <p className="text-sm text-ink-faint p-4 text-center">Keine Dienste vorgemerkt</p>}
      {dutyTasks.map(task => {
        const info = byId.get(task.id)
        const [tone, label] = BADGES[info?.state] ?? []
        const showBadge = info && (status.reportingEnabled || info.state === 'remote')
        const problem = info && (info.state === 'pending' || info.state === 'rejected')
        return (
          <div key={task.id} className="px-4 py-3 border-b border-outline last:border-b-0" data-testid="duty-task-row">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <span className="text-sm font-medium text-ink truncate block">{task.title}</span>
                <div className="text-xs text-ink-faint mt-0.5">
                  {task.dueDate?.split('-').reverse().join('.')}
                  {TIME_OF_DAY_LABELS[task.timeOfDay] && ` · ${TIME_OF_DAY_LABELS[task.timeOfDay]}`}
                  {' · '}
                  {info?.completed
                    ? <span>abgehakt {time(info.completedAt)}{info.completedBy ? ` von ${info.completedBy}` : ''}</span>
                    : task.isActive
                      ? <span className="text-primary">Vorgemerkt</span>
                      : <span>Abgelaufen</span>}
                </div>
              </div>
              {showBadge && (
                <Badge tone={tone} className="shrink-0">
                  {label}{info.state === 'reported' && info.reportedAt ? ` ${time(info.reportedAt)}` : ''}
                </Badge>
              )}
              {!task.isActive && (
                <button onClick={() => onDelete(task.id)} className="min-h-11 px-2 -mr-2 text-xs text-danger hover:underline shrink-0" aria-label={`${task.title} löschen`}>Löschen</button>
              )}
            </div>
            {problem && (
              <div className="mt-2">
                <p className="text-xs text-ink-muted">
                  {info.state === 'rejected'
                    ? (!info.error || info.error === '404'
                      ? 'Der Dienstplan kennt den Termin oder den Schlüssel nicht (404).'
                      : `Der Dienstplan lehnt die Meldung ab (${info.error}). Sie wird nicht automatisch wiederholt; Adresse und Einrichtung der Rückmeldung prüfen.`)
                    : info.attemptAt
                      ? `Letzter Versuch ${when(info.attemptAt)}: Dienstplan ${errorText(info.error) ?? 'hat nicht bestätigt'}.`
                      : 'Die Meldung wurde noch nicht gesendet.'}
                  {info.pausedUntil
                    ? ` Meldungen ruhen bis ${when(info.pausedUntil)}.`
                    : info.nextAttemptAt ? ` Nächster Versuch ${when(info.nextAttemptAt)}.` : ''}
                </p>
                {info.requestId && (
                  <p className="text-xs text-ink-muted mt-1">
                    Request-ID des Dienstplans: <span className="font-mono break-all select-all">{info.requestId}</span>
                  </p>
                )}
                <Button className="mt-2 min-h-11" disabled={sending === task.id} onClick={() => resend(task)}>
                  {sending === task.id ? 'Sendet …' : 'Jetzt erneut senden'}
                </Button>
              </div>
            )}
            {notice?.id === task.id && <p className="text-xs text-ink-muted mt-2" role="status">{notice.text}</p>}
          </div>
        )
      })}
      <p className="text-xs text-ink-faint p-3">
        Diese Dienste kommen automatisch aus dem Dienstplan-Kalender und erscheinen nur an ihrem Diensttag in der Aufgabenliste. Abgelaufene Einträge werden nach 7 Tagen automatisch entfernt.
        {status?.reportingEnabled && ' Abgehakte Dienste werden an den Dienstplan gemeldet; hängt eine Meldung länger als 3 Stunden, bekommen Admins eine Push-Nachricht.'}
      </p>
    </Card>
  )
}
