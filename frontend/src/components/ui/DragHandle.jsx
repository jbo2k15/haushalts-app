import { GripVertical } from 'lucide-react'

// Griff zum Sortieren, 44 x 44 px (DESIGN.md, Bedienbarkeit). Er erscheint nur,
// solange das Sortieren eingeschaltet ist (Bedienmuster 8); im Alltag stehen in
// den Listen keine Griffe. `handleProps` sind attributes und listeners von
// useSortable: Damit ist der Griff auch per Tastatur bedienbar (Leertaste
// aufnehmen, Pfeiltasten bewegen, Leertaste ablegen).
export default function DragHandle({ label, handleProps, testId = 'drag-handle' }) {
  return (
    <span
      {...handleProps}
      aria-label={label}
      style={{ touchAction: 'none' }}
      data-testid={testId}
      className="shrink-0 w-11 h-11 flex items-center justify-center rounded-control border border-outline-strong bg-surface-container text-ink-muted cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <GripVertical size={18} aria-hidden="true" />
    </span>
  )
}
