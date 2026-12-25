// Reiter nach dem WAI-ARIA-Muster: Pfeiltasten wechseln den Reiter, Tab
// springt in den Inhalt. Nur der aktive Reiter ist in der Tab-Reihenfolge.
export default function Tabs({ label, tabs, active, onChange, idPrefix = 'tab' }) {
  function onKeyDown(event) {
    const index = tabs.findIndex(t => t.id === active)
    let next = null
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    if (next === null) return
    event.preventDefault()
    onChange(tabs[next].id)
    // Fokus mitnehmen, sobald der neue Reiter aktiv gerendert ist.
    requestAnimationFrame(() => document.getElementById(`${idPrefix}-${tabs[next].id}`)?.focus())
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="grid gap-1 p-1 bg-surface-container-high border border-outline rounded-card"
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
    >
      {tabs.map(tab => {
        const selected = tab.id === active
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${idPrefix}-${tab.id}`}
            aria-selected={selected}
            aria-controls={selected ? `${idPrefix}panel-${tab.id}` : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            data-testid={`${idPrefix}-${tab.id}`}
            className={`min-h-11 px-1 rounded-control text-sm touch-manipulation ${selected ? 'bg-primary text-on-primary font-semibold' : 'text-ink font-medium hover:bg-surface-container'}`}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}
