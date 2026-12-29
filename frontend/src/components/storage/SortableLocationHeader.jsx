import { useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { api } from '../../api/client.js'
import DragHandle from '../ui/DragHandle.jsx'
import { shorten } from '../../lib/shorten.js'

// Lagerort-Zeile: im Alltag Umbenennen/Löschen, mit eingeschaltetem
// Sortieren nur Griff und Name - nur für Admins
// gerendert, innerhalb von ManageLocationsModal.jsx (Orte umsortieren/
// umbenennen/löschen ist Admin-only, TODO.md "Vorratsschrank-Verwaltung").
// Zeigt nur den Ort selbst, keine Kategorien/Artikel mehr (die werden seit
// "Vorrat: Orts-Chips + sticky Kategorie-Header" getrennt für den jeweils
// aktiven Ort auf der Hauptseite gerendert, nicht mehr hier inline).
// `attempt(text, aktion)` kommt vom Dialog und zeigt einen Fehler dort an.
export default function SortableLocationHeader({ location, sorting = false, attempt, onRename, onDelete }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: location.id })
  const style = { transform: CSS.Transform.toString(transform), transition }
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(location.name)

  async function handleRename(e) {
    e.preventDefault()
    if (!name.trim()) return
    const ok = await attempt(
      `„${shorten(location.name)}“ ließ sich nicht umbenennen.`,
      () => api.put(`/storage/locations/${location.id}`, { name: name.trim() }),
    )
    // Offen lassen, damit die Eingabe nicht verloren geht.
    if (!ok) return
    setEditing(false)
    await onRename()
  }

  if (sorting) {
    return (
      <div ref={setNodeRef} style={style} className="flex items-center gap-3 py-2 border-b border-outline last:border-b-0 bg-surface-container">
        <DragHandle label={`${location.name} verschieben`} handleProps={{ ...attributes, ...listeners }} testId="location-drag-handle" />
        <p className="flex-1 min-w-0 text-sm text-ink break-words">{location.name}</p>
      </div>
    )
  }

  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-2 py-2 border-b border-outline last:border-b-0">
      {editing ? (
        <form onSubmit={handleRename} className="flex-1 min-w-0 space-y-1">
          <input autoFocus aria-label="Name des Lagerorts" value={name} onChange={e => setName(e.target.value)} className="w-full rounded-control border border-outline-strong px-2 py-1 text-xs bg-surface-container" />
          {/* Löschen liegt nur im Bearbeiten und steht abgesetzt links, weit
              weg von "OK" (DESIGN.md, Bedienmuster 4). */}
          <div className="flex items-center gap-1">
            <button type="button" onClick={onDelete} className="min-h-11 px-2 -ml-2 text-xs text-danger hover:underline" aria-label={`${location.name} löschen`}>Löschen</button>
            <span className="flex-1" />
            <button type="button" onClick={() => { setName(location.name); setEditing(false) }} className="min-h-11 px-2 text-xs text-ink-muted hover:underline">Abbrechen</button>
            <button type="submit" className="min-h-11 px-3 text-xs font-semibold text-primary hover:underline">OK</button>
          </div>
        </form>
      ) : (
        <>
          <p className="flex-1 min-w-0 text-sm text-ink break-words">{location.name}</p>
          <button onClick={() => setEditing(true)} className="min-h-11 -my-2 px-2 text-xs text-primary hover:underline" aria-label={`${location.name} bearbeiten`}>Bearbeiten</button>
        </>
      )}
    </div>
  )
}
