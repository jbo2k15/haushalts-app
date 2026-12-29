import { useState } from 'react'
import { parseQuantity, quantityInputValue } from '../../lib/quantity.js'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { DndContext, closestCenter } from '@dnd-kit/core'
import { MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { api } from '../../api/client.js'
import { useDialog } from '../../context/DialogContext.jsx'
import { useNotice } from '../../context/NoticeContext.jsx'
import { useOrderSaver } from '../../hooks/useOrderSaver.js'
import { shorten } from '../../lib/shorten.js'
import SortableStorageItem from './SortableStorageItem.jsx'
import StorageItemRow from './StorageItemRow.jsx'
import DragHandle from '../ui/DragHandle.jsx'

// Sortiert nach Bestand (aufsteigend), niedrigster zuerst - reine
// Anzeige-Umsortierung im "Was ist aufzufüllen"-Modus, ändert nie den
// gespeicherten sortOrder (siehe Storage.jsx-Kommentar zum Sortiermodus).
function forDisplay(items, sortMode) {
  if (sortMode !== 'restock') return items
  return [...items].sort((a, b) => a.quantity - b.quantity)
}

export default function CategoryGroup({ category, sortMode, arranging = false, onChanged, onAddItem, onEditItem }) {
  const dialog = useDialog()
  const { attempt } = useNotice()
  const saveOrder = useOrderSaver()
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: category.id })
  const style = { transform: CSS.Transform.toString(transform), transition }
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(category.name)
  const [defaultMinQuantity, setDefaultMinQuantity] = useState(quantityInputValue(category.defaultMinQuantity))

  // Neue Reihenfolge sofort zeigen, nicht erst nach dem Speichern und
  // Nachladen. Gilt nur für den Stand, auf dem verschoben wurde: Kommt ein
  // neuer vom Server, zählt der.
  const [moved, setMoved] = useState(null) // { base, items }
  const items = moved?.base === category.items ? moved.items : category.items
  const displayItems = forDisplay(items, sortMode)
  // Griffe gibt es nur, solange "Reihenfolge ändern" eingeschaltet ist
  // (DESIGN.md, Bedienmuster 8), und das geht nur in "Meine Sortierung" - im
  // Auffüll-Modus ist die Reihenfolge ohnehin nur eine temporäre Anzeige.
  const dragEnabled = sortMode === 'manual' && arranging

  const sensors = useSensors(
    useSensor(MouseSensor),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  async function handleItemDragEnd(event) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = items.findIndex(i => i.id === active.id)
    const newIndex = items.findIndex(i => i.id === over.id)
    const reordered = arrayMove(items, oldIndex, newIndex)
    setMoved({ base: category.items, items: reordered })
    let latest = true // false: ein neuerer Zug hat diesen überholt
    const ok = await attempt(
      `item-order:${category.id}`,
      'Die neue Reihenfolge ließ sich nicht speichern.',
      async () => { latest = await saveOrder(() => api.post(`/storage/categories/${category.id}/items/reorder`, { orderedIds: reordered.map(i => i.id) })) },
    )
    if (ok && !latest) return
    if (!ok) setMoved(null)
    await onChanged({ afterFailure: !ok })
  }

  async function handleSave(e) {
    e.preventDefault()
    if (!name.trim()) return
    const parsedMin = parseQuantity(defaultMinQuantity)
    // Ungueltige Eingabe: bisherigen Wert behalten (Server ignoriert sie ohnehin).
    const ok = await attempt(
      `category:${category.id}`,
      `Die Kategorie „${shorten(category.name)}“ ließ sich nicht speichern.`,
      () => api.put(`/storage/categories/${category.id}`, { name: name.trim(), defaultMinQuantity: Number.isNaN(parsedMin) || parsedMin == null ? category.defaultMinQuantity : parsedMin }),
    )
    // Offen lassen, damit die Eingabe nicht verloren geht.
    if (!ok) return
    setEditing(false)
    await onChanged()
  }

  function cancelEdit() {
    setName(category.name)
    setDefaultMinQuantity(quantityInputValue(category.defaultMinQuantity))
    setEditing(false)
  }

  async function handleDelete() {
    const ok = await dialog.confirm({
      title: 'Kategorie löschen?',
      message: `"${category.name}" samt aller Artikel wird unwiderruflich gelöscht.`,
      confirmLabel: 'Löschen',
      tone: 'danger',
    })
    if (!ok) return
    const deleted = await attempt(
      `category:${category.id}`,
      `Die Kategorie „${shorten(category.name)}“ ließ sich nicht löschen.`,
      () => api.delete(`/storage/categories/${category.id}`),
    )
    if (deleted) await onChanged()
  }

  return (
    <div ref={setNodeRef} style={style}>
      <div className={`sticky top-0 z-10 px-3 py-2 bg-surface-container-high border-t border-b border-outline flex items-center ${dragEnabled ? 'gap-3' : 'gap-2'}`}>
        {dragEnabled && <DragHandle label={`Kategorie ${category.name} verschieben`} handleProps={{ ...attributes, ...listeners }} testId="category-drag-handle" />}
        {editing && !dragEnabled ? (
          <form onSubmit={handleSave} className="flex-1 min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <input autoFocus aria-label="Name der Kategorie" value={name} onChange={e => setName(e.target.value)} className="flex-1 min-w-0 rounded-control border border-outline-strong px-2 py-1 text-xs bg-surface-container" />
              <input
                type="text" inputMode="decimal" value={defaultMinQuantity} onChange={e => setDefaultMinQuantity(e.target.value)}
                aria-label="Standard-Mindestmenge für Artikel dieser Kategorie"
                title="Standard-Mindestmenge für Artikel dieser Kategorie"
                className="w-14 rounded-control border border-outline-strong px-1 py-1 text-xs bg-surface-container"
              />
            </div>
            {/* Löschen liegt nur im Bearbeiten und steht abgesetzt links, weit
                weg von "OK" (DESIGN.md, Bedienmuster 4). */}
            <div className="flex items-center gap-1">
              <button type="button" onClick={handleDelete} className="min-h-11 px-2 -ml-2 text-xs text-danger hover:underline" aria-label={`${category.name} löschen`}>Löschen</button>
              <span className="flex-1" />
              <button type="button" onClick={cancelEdit} className="min-h-11 px-2 text-xs text-ink-muted hover:underline">Abbrechen</button>
              <button type="submit" className="min-h-11 px-3 -mr-2 text-xs font-semibold text-primary hover:underline">OK</button>
            </div>
          </form>
        ) : (
          <>
            <h3 className="flex-1 text-xs font-medium text-ink-muted uppercase tracking-wide">{category.name}</h3>
            {!dragEnabled && <button onClick={() => setEditing(true)} className="min-h-11 -my-2 px-2 -mr-2 text-xs text-primary hover:underline shrink-0" aria-label={`${category.name} bearbeiten`}>Bearbeiten</button>}
          </>
        )}
      </div>

      {items.length === 0 && <p className="text-xs text-ink-faint px-4 py-3">Keine Artikel</p>}

      {dragEnabled ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleItemDragEnd}>
          <SortableContext items={items.map(i => i.id)} strategy={verticalListSortingStrategy}>
            {items.map(item => (
              <SortableStorageItem
                key={item.id}
                item={item}
                defaultMinQuantity={category.defaultMinQuantity}
                onChanged={onChanged}
                onEdit={override => onEditItem(override ? { ...item, ...override } : item)}
              />
            ))}
          </SortableContext>
        </DndContext>
      ) : (
        // Alltag und Auffüll-Modus: rein präsentational, kein dnd-kit-Hook -
        // dieser Zweig wird bewusst außerhalb jedes DndContext gerendert
        // (useSortable würde sonst crashen, siehe SortableStorageItem-Kommentar).
        displayItems.map(item => (
          <StorageItemRow
            key={item.id}
            item={item}
            defaultMinQuantity={category.defaultMinQuantity}
            onChanged={onChanged}
            onEdit={override => onEditItem(override ? { ...item, ...override } : item)}
          />
        ))
      )}

      {!dragEnabled && <button onClick={onAddItem} className="min-h-11 text-xs text-primary hover:underline px-4 block">+ Artikel</button>}
    </div>
  )
}
