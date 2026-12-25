import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { WEEKDAY_LABELS, PRIORITY_LABELS, TYPE_LABELS } from './constants.js'
import { ChevronRight } from 'lucide-react'
import Badge from '../ui/Badge.jsx'
import DragHandle from '../ui/DragHandle.jsx'
import DifficultyBadge from '../fairness/DifficultyBadge.jsx' // Fairness-Statistik

export default function SortableTask({ task, onEdit, sorting = false }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: task.id })
  const style = { transform: CSS.Transform.toString(transform), transition }

  // Gleiche Tagesermittlung wie das Backend (dateStringInBerlin) - lokale
  // Date-Methoden würden je nach Browser-Zeitzone des Admins abweichen.
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' })
  const hasPauseRange = task.pauseFrom && task.pauseTo
  const isPausedNow = hasPauseRange && task.pauseFrom <= today && today <= task.pauseTo
  const isPausePlanned = hasPauseRange && task.pauseFrom > today

  // Im Alltag: Ein Tipp auf die Zeile öffnet das Bearbeiten; dort liegt auch
  // das Löschen (DESIGN.md, Bedienmuster 4). Griffe gibt es nur, solange das
  // Sortieren eingeschaltet ist (Bedienmuster 8) - dann ist die Zeile sonst leer.
  if (sorting) {
    return (
      <div ref={setNodeRef} style={style} className="flex items-center gap-3 min-h-16 px-3 py-2 border-b border-outline last:border-b-0 bg-surface-container" data-testid="sortable-task" data-task-title={task.title}>
        <DragHandle label={`${task.title} verschieben`} handleProps={{ ...attributes, ...listeners }} />
        <span className="flex-1 min-w-0 text-sm font-medium text-ink break-words">{task.title}</span>
      </div>
    )
  }

  return (
    <div ref={setNodeRef} style={style} className="border-b border-outline last:border-b-0 bg-surface-container" data-testid="sortable-task" data-task-title={task.title}>
      <button type="button" onClick={() => onEdit(task)} className="w-full min-h-16 flex items-center gap-3 px-4 py-2.5 text-left touch-manipulation hover:bg-surface-container-high" data-testid="task-edit">
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-ink break-words">{task.title}</span>
            <DifficultyBadge task={task} />
            {!task.isActive && <Badge tone="warning" className="shrink-0">Inaktiv</Badge>}
          </span>
          <span className="block text-xs text-ink-faint mt-0.5">
            {TYPE_LABELS[task.type]} · {PRIORITY_LABELS[task.priority]}
            {task.fixedWeekday != null && ` · ${WEEKDAY_LABELS[task.fixedWeekday]}`}
            {task.fixedDayOfMonth != null && ` · ${task.fixedDayOfMonth}.`}
            {task.weekdays?.length > 0 && ` · ${task.weekdays.map(d => WEEKDAY_LABELS[d]).join(', ')}`}
            {task.allowMultiple && (task.type === 'daily' ? ' · Mehrfach am Tag' : ' · Mehrfach pro Woche')}
            {task.weatherDependent && ' · ☔ Entfällt bei Regen'}
            {isPausedNow && ' · ⏸ Pausiert'}
            {isPausePlanned && ' · ⏳ Pause geplant'}
          </span>
        </span>
        <ChevronRight aria-hidden="true" size={20} className="shrink-0 text-ink-muted" />
      </button>
    </div>
  )
}
