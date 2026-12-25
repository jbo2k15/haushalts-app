import { ChevronDown } from 'lucide-react'

// Aufklappbarer Abschnitt (DESIGN.md, Bedienmuster 2): eine Zeile mit Titel
// und kurzem Stand, die sich auf Tipp öffnet. Mehrere Disclosure-Elemente
// stehen untereinander in einer Card; welcher Abschnitt offen ist, hält das
// Elternteil (so bleibt immer höchstens einer offen und die Seite kurz).
export default function Disclosure({ id, title, summary, open, onToggle, children }) {
  const buttonId = `${id}-header`
  const panelId = `${id}-panel`
  return (
    <div className="border-b border-outline last:border-b-0" data-testid={`disclosure-${id}`}>
      <h2 className="m-0">
        <button
          type="button"
          id={buttonId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className={`w-full min-h-16 flex items-center gap-3 px-4 py-2.5 text-left touch-manipulation hover:bg-surface-container-high ${open ? 'bg-surface-container-high' : ''}`}
        >
          <span className="flex-1 min-w-0">
            <span className={`block text-sm text-ink ${open ? 'font-semibold' : 'font-medium'}`}>{title}</span>
            {summary && <span className="block text-xs text-ink-muted mt-0.5">{summary}</span>}
          </span>
          <ChevronDown aria-hidden="true" size={20} className={`shrink-0 text-ink-muted transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      </h2>
      {/* Inhalt erst beim Öffnen einhängen: Die Abschnitte laden ihre Daten
          selbst und sollen das nicht tun, solange niemand hinsieht. */}
      {open && (
        <div id={panelId} role="region" aria-labelledby={buttonId} className="border-t border-outline bg-surface p-3 space-y-3">
          {children}
        </div>
      )}
    </div>
  )
}
