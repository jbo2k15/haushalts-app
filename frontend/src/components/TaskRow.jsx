import { memo, useEffect, useState, useRef } from 'react'
import { api } from '../api/client.js'
import { RotateCcw, SkipForward } from 'lucide-react'
import Badge from './ui/Badge.jsx'
import { useNotice } from '../context/NoticeContext.jsx'
import { shorten } from '../lib/shorten.js'

// Prioritäts-Indikator am linken Rand - eigene, feste Kennfarben (nicht Teil
// der semantischen Token-Palette): Violett = hoch, Grau = niedrig.
const PRIORITY_COLORS = {
  high: '#7F77DD',
  normal: 'transparent',
  low: '#B4B2A9',
}

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

const SKIP_BUTTON = 'shrink-0 w-11 h-11 flex items-center justify-center rounded-full border border-outline-strong bg-surface-container text-ink-muted hover:bg-surface-container-high transition-colors touch-manipulation'

const TaskRow = memo(function TaskRow({ task, onToggle }) {
  const isDaily = task.type === 'daily'
  // Only daily/weekly tasks explicitly configured for it (Admin -> "Mehrfach
  // erledigbar") get the increment/undo behavior. Everything else keeps the
  // original single toggle. Skip ("heute nicht nötig") stays daily-only —
  // there's no equivalent "skip this week" concept.
  const isMulti = (task.type === 'daily' || task.type === 'weekly') && task.allowMultiple

  const [optimistic, setOptimistic] = useState(null) // 'completed' | 'uncompleted' | 'skipped' | null
  // Multi-completion tasks can be completed several times per day, so a
  // boolean optimistic flag isn't enough — track a pending +1/-1 instead.
  const [optimisticDelta, setOptimisticDelta] = useState(0)
  const pendingRef = useRef(false)
  const { attempt, clear } = useNotice()

  const count = isMulti ? Math.max(0, (task.count ?? 0) + optimisticDelta) : null
  const completed = isMulti ? count > 0
    : optimistic === 'completed' ? true
    : optimistic === 'uncompleted' ? false
    : task.completed
  // Server-Zustand "heute uebersprungen", optimistisch ueberschreibbar
  // (Ueberspringen bzw. Zurueckholen, bis die Liste neu geladen ist).
  const skipped = optimistic === 'skipped' ? true
    : optimistic === 'unskipped' ? false
    : !!task.skipped

  const isOverdueVisible = task.isOverdue && !completed
  const borderColor = isOverdueVisible ? '#EF4444' : (PRIORITY_COLORS[task.priority] || 'transparent')
  const hasBorder = isOverdueVisible || task.priority !== 'normal'

  // Touch devices often fire a delayed synthetic 'click' ~300ms after
  // 'touchend' (double-tap-zoom detection). If that arrives after our
  // request already finished and released the lock, it reads as a brand
  // new click and immediately re-toggles the task. Keep the lock held for
  // a short grace period after the request completes to absorb it.
  const RELEASE_DELAY_MS = 400
  const MULTI_WAIT_MS = 5000

  function releaseAfterDelay() {
    setTimeout(() => { pendingRef.current = false }, RELEASE_DELAY_MS)
  }

  // Scheitert eine Anfrage, kann sie trotzdem angekommen sein (nur die Antwort
  // ging verloren). Deshalb danach auch neu laden und die Meldung wieder
  // wegräumen, sobald die Liste das Gewollte zeigt. Sonst verleitete sie bei
  // mehrfach erledigbaren Aufgaben dazu, doppelt zu zählen.
  const noticeKey = `task:${task.id}`
  const wantedRef = useRef(null) // (task) => true, wenn das Gewollte erreicht ist
  useEffect(() => {
    if (!wantedRef.current?.(task)) return
    wantedRef.current = null
    clear(noticeKey)
  }, [task, noticeKey, clear])

  // `showWanted` zeigt das Gewollte sofort und gibt eine Funktion zurück, die
  // das wieder aufhebt. Klappt es, steht es bis zum Nachladen da. Scheitert es,
  // springt die Zeile gleich zurück und nimmt den nächsten Tipp an: Bei
  // schlechtem Netz kann das Nachladen lange dauern, und ein Haken neben
  // „ließ sich nicht abhaken“ widerspräche sich.
  async function run(text, action, wanted, showWanted) {
    if (pendingRef.current) return
    pendingRef.current = true
    wantedRef.current = null
    const undoOptimistic = showWanted()
    const ok = await attempt(noticeKey, text, action)
    if (!ok) {
      wantedRef.current = wanted
      undoOptimistic()
      const reloaded = onToggle({ afterFailure: true })
      // Mehrfach erledigbare Aufgaben zählen jeden Tipp. Ging nur die Antwort
      // verloren, zählte der nächste doppelt; deshalb hier kurz abwarten, ob
      // das Nachladen es zeigt. Sonst geht der Zielzustand mit, das ist sicher.
      if (isMulti) await Promise.race([reloaded, new Promise(resolve => setTimeout(resolve, MULTI_WAIT_MS))])
      releaseAfterDelay()
      await reloaded
      return
    }
    try {
      await onToggle()
    } finally {
      undoOptimistic()
      releaseAfterDelay()
    }
  }

  const showState = state => () => { setOptimistic(state); return () => setOptimistic(null) }
  const showDelta = delta => () => { setOptimisticDelta(delta); return () => setOptimisticDelta(0) }

  function handleClick() {
    // Uebersprungene Aufgaben nur ueber den Zurueckholen-Knopf reaktivieren,
    // nicht versehentlich per Tipp auf die Zeile abhaken.
    if (skipped) return

    if (isMulti) {
      const before = task.count ?? 0
      return run(
        `„${shorten(task.title)}“ ließ sich nicht abhaken.`,
        () => api.post(`/tasks/${task.id}/complete`, {}),
        t => (t.count ?? 0) > before,
        showDelta(1),
      )
    }

    // Zielzustand mitschicken statt blind umzuschalten: ist die Ansicht
    // veraltet (jemand anderes hat schon abgehakt), bleibt die Aufgabe
    // erledigt, statt wieder geoeffnet zu werden.
    const target = !task.completed
    return run(
      target ? `„${shorten(task.title)}“ ließ sich nicht abhaken.` : `Der Haken bei „${shorten(task.title)}“ ließ sich nicht entfernen.`,
      () => api.post(`/tasks/${task.id}/complete`, { completed: target }),
      t => !!t.completed === target,
      showState(target ? 'completed' : 'uncompleted'),
    )
  }

  function handleUndo(e) {
    e.stopPropagation()
    const before = task.count ?? 0
    return run(
      `Der letzte Haken bei „${shorten(task.title)}“ ließ sich nicht entfernen.`,
      () => api.post(`/tasks/${task.id}/uncomplete-last`, {}),
      t => (t.count ?? 0) < before,
      showDelta(-1),
    )
  }

  function handleSkip(e) {
    e.stopPropagation()
    // Zielzustand mitschicken (ueberspringen bzw. zurueckholen) statt blind
    // umzuschalten - siehe handleClick.
    const target = !skipped
    return run(
      target ? `„${shorten(task.title)}“ ließ sich nicht überspringen.` : `„${shorten(task.title)}“ ließ sich nicht zurückholen.`,
      () => api.post(`/tasks/${task.id}/skip`, { skipped: target }),
      t => !!t.skipped === target,
      showState(target ? 'skipped' : 'unskipped'),
    )
  }

  // Vorab-Info fuer einen gebankten Abfall-Termin (>= 3 Tage vor der Abholung,
  // noch nicht faellig) oder einen Dienst am Vortag: nur Hinweis, nicht
  // abhakbar/klickbar, kein Checkbox.
  if (task.infoOnly) {
    return (
      <div
        className="flex items-center gap-3 px-3 py-3 border-b border-outline last:border-b-0 bg-surface-container select-none"
        data-testid="task-row-info"
        data-task-title={task.title}
      >
        <div className="w-5 h-5 shrink-0 flex items-center justify-center text-ink-faint" aria-hidden="true">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
        <span className="flex-1 text-sm text-ink-muted">
          {task.title}
          {task.dueDate && (
            <Badge tone="primary" className="ml-1.5">{task.dueDate.split('-').reverse().join('.')}</Badge>
          )}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {task.isAutoGenerated && <Badge tone="neutral">{task.autoSource === 'duty' ? 'Dienst' : 'Abfall'}</Badge>}
          <span className="text-xs text-ink-faint">Vorschau</span>
        </div>
      </div>
    )
  }

  let rowBg = 'bg-surface-container'
  // Kein opacity fuer "uebersprungen": haette den Text auf ~2,4:1 Kontrast
  // gedrueckt (WCAG AA verlangt 4,5:1). Die Kennzeichnung laeuft stattdessen
  // ueber Durchstreichen, gestrichelte Checkbox und den Hinweistext.
  if (task.isOverdue && !completed && !skipped) rowBg = 'bg-danger-container'
  else if (task.pinned) rowBg = 'bg-primary-container'

  return (
    <div
      className={`flex items-center gap-3 px-3 py-3 border-b border-outline last:border-b-0 ${rowBg} ${skipped ? 'cursor-default' : 'cursor-pointer'} select-none touch-manipulation`}
      style={{ borderLeft: hasBorder ? `3px solid ${borderColor}` : '3px solid transparent' }}
      onClick={handleClick}
      data-testid="task-row"
      data-task-title={task.title}
      data-completed={completed}
      data-skipped={skipped}
      data-count={isMulti ? count : undefined}
    >
      {/* Eigenes Bedienelement fuer Tastatur und Screenreader: Die Zeile selbst
          bleibt fuer Maus/Touch klickbar, ist aber ein <div> ohne Rolle (sonst
          waeren die Knoepfe rechts verschachtelte interaktive Elemente). Ohne
          diesen Knopf liess sich eine Aufgabe per Tastatur gar nicht abhaken. */}
      <button
        type="button"
        onClick={e => { e.stopPropagation(); handleClick() }}
        disabled={skipped}
        {...(isMulti
          ? { 'aria-label': `„${task.title}“ erledigen${count > 0 ? `, bisher ${count}-mal` : ''}` }
          : { role: 'checkbox', 'aria-checked': completed, 'aria-label': task.title })}
        data-testid="task-toggle"
        className={`w-5 h-5 rounded shrink-0 border-2 flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
          completed ? 'bg-green-500 border-green-500'
            : skipped ? 'border-dashed border-outline-strong'
            : task.isOverdue ? 'border-danger' : 'border-outline-strong'
        }`}
      >
        {completed && (
          <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        )}
      </button>
      <span className="flex-1 min-w-0 text-sm">
        <span className={completed ? 'line-through text-ink-faint' : skipped ? 'line-through text-ink-muted' : 'text-ink'}>{task.title}</span>
        {isMulti && count > 1 && (
          <Badge tone="success" className="ml-1.5">×{count}</Badge>
        )}
        {task.isOnce && task.dueDate && (
          <Badge tone="primary" className="ml-1.5">{task.dueDate.split('-').reverse().join('.')}</Badge>
        )}
        {/* Der Stand steht unter dem Titel statt daneben: So bleibt auch bei
            langen Titeln Platz für den Knopf zum Zurückholen. */}
        {skipped && <span className="block text-xs text-ink-muted">Heute nicht nötig</span>}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        {task.fixedWeekday != null && (
          <span className="text-xs text-primary font-medium">{WEEKDAYS[task.fixedWeekday]}</span>
        )}
        {task.fixedDayOfMonth != null && (
          <span className="text-xs text-primary font-medium">{task.fixedDayOfMonth}.</span>
        )}
        {task.isAutoGenerated && (
          <Badge tone="neutral">{task.autoSource === 'duty' ? 'Dienst' : 'Abfall'}</Badge>
        )}
        {task.systemCompleted && (
          <Badge tone="info">☔ Wegen Regen entfallen</Badge>
        )}
        {task.isOverdue && !completed && !skipped && (
          <span className="text-xs text-danger">{task.isAutoGenerated && task.autoSource !== 'duty' ? 'Abholung heute' : 'überfällig'}</span>
        )}
      </div>
      {isMulti && completed && (
        <button
          onClick={handleUndo}
          title="Letzte Erledigung zurücknehmen"
          aria-label="Letzte Erledigung zurücknehmen"
          data-testid="undo-completion"
          className="shrink-0 w-11 h-11 flex items-center justify-center rounded-full border border-outline-strong bg-surface-container-high text-ink-muted hover:bg-surface-container transition-colors text-lg font-semibold leading-none touch-manipulation"
        >
          −
        </button>
      )}
      {/* "Heute nicht nötig" ist ruhig und neutral gehalten: Rot bleibt für
          Überfälliges und fürs Löschen. Das frühere rote Kreuz sah aus wie
          Löschen, obwohl es nur den heutigen Tag betrifft. */}
      {isDaily && skipped && (
        <button
          onClick={handleSkip}
          title="Zurückholen"
          aria-label="Zurückholen"
          data-testid="unskip-task"
          className={SKIP_BUTTON}
        >
          <RotateCcw size={18} aria-hidden="true" />
        </button>
      )}
      {isDaily && !completed && !skipped && (
        <button
          onClick={handleSkip}
          title="Heute nicht nötig"
          aria-label="Heute nicht nötig"
          data-testid="skip-task"
          className={SKIP_BUTTON}
        >
          <SkipForward size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  )
})

export default TaskRow
