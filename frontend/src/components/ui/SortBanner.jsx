import { useEffect, useRef } from 'react'
import Button from './Button.jsx'

// Hinweis, solange das Sortieren eingeschaltet ist, mit "Fertig" zum
// Ausschalten. Beim Einschalten springt der Fokus auf "Fertig", weil der
// Knopf, der das Sortieren gestartet hat, in diesem Zustand nicht zu sehen ist.
export default function SortBanner({ hint, onDone }) {
  const doneRef = useRef(null)
  useEffect(() => { doneRef.current?.focus() }, [])
  return (
    <div className="flex items-center gap-3 rounded-card bg-primary-container text-on-primary-container px-4 py-3" role="status" data-testid="sort-banner">
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold">Reihenfolge ändern</span>
        <span className="block text-xs mt-0.5">{hint}</span>
      </span>
      <Button ref={doneRef} variant="primary" onClick={onDone} className="min-h-11 shrink-0" data-testid="sort-done">Fertig</Button>
    </div>
  )
}
