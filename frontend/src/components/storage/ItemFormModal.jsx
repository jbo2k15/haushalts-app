import { useState, useRef } from 'react'
import { api } from '../../api/client.js'
import Button from '../ui/Button.jsx'
import { useDialogBehavior } from '../../hooks/useDialogBehavior.js'
import { useDialog } from '../../context/DialogContext.jsx'
import { useNotice } from '../../context/NoticeContext.jsx'
import { formatQuantity, parseQuantity, quantityInputValue } from '../../lib/quantity.js'

// Anlegen/Bearbeiten eines Artikels. Kategorie-Wechsel ist möglich (siehe
// TODO.md), aber nur innerhalb desselben Lagerorts - ein Wechsel des
// Lagerorts selbst geht bewusst nur über Löschen+Neuanlegen.
export default function ItemFormModal({ categoryId, item, autocomplete, locations, onClose, onSaved }) {
  const startCategoryId = item?.categoryId ?? categoryId
  const location = locations.find(l => l.categories.some(c => c.id === startCategoryId))

  const [name, setName] = useState(item?.name ?? '')
  const [selectedCategoryId, setSelectedCategoryId] = useState(startCategoryId)
  const [quantity, setQuantity] = useState(quantityInputValue(item?.quantity ?? 0))
  const [unit, setUnit] = useState(item?.unit ?? '')
  const [minQuantity, setMinQuantity] = useState(quantityInputValue(item?.minQuantity))
  const [error, setError] = useState('')
  const dialogRef = useRef(null)
  useDialogBehavior(true, onClose, dialogRef)
  const dialog = useDialog()
  const { clear } = useNotice()

  // Löschen liegt hier im Bearbeiten-Dialog statt in der Zeile neben "+"
  // (DESIGN.md, Bedienmuster 4) und fragt weiterhin nach.
  async function handleDelete() {
    const ok = await dialog.confirm({
      title: 'Artikel löschen?',
      message: `"${item.name}" wird komplett aus der Liste entfernt (nicht nur Menge auf 0).`,
      confirmLabel: 'Löschen',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await api.delete(`/storage/items/${item.id}`)
      clear(`item:${item.id}`)
      await onSaved()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!name.trim()) { setError('Name ist erforderlich'); return }
    const parsedQuantity = parseQuantity(quantity) ?? 0
    const parsedMin = parseQuantity(minQuantity)
    if (Number.isNaN(parsedQuantity)) { setError('Menge bitte als Zahl angeben, z. B. 2 oder 1,5'); return }
    if (Number.isNaN(parsedMin)) { setError('Mindestmenge bitte als Zahl angeben, z. B. 1 oder 0,5'); return }
    const payload = {
      name: name.trim(),
      unit: unit.trim() || null,
      minQuantity: parsedMin,
    }
    try {
      if (item) {
        // Menge nur mitschicken, wenn sie hier geaendert wurde. Sonst wuerde
        // z. B. ein Umbenennen den Bestand auf den Stand beim Oeffnen
        // zuruecksetzen und zwischenzeitliche Entnahmen verlieren.
        if (parsedQuantity !== item.quantity) payload.quantity = parsedQuantity
        await api.put(`/storage/items/${item.id}`, { ...payload, categoryId: selectedCategoryId })
        // Eine ältere Meldung zur Menge ist nur überholt, wenn hier wirklich
        // eine gespeichert wurde. Sonst ginge die gescheiterte still verloren.
        if (payload.quantity !== undefined) clear(`item:${item.id}`)
      } else {
        await api.post(`/storage/categories/${selectedCategoryId}/items`, { ...payload, quantity: parsedQuantity })
      }
      await onSaved()
    } catch (err) {
      setError(err.message)
    }
  }

  const category = location?.categories.find(c => c.id === selectedCategoryId)

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <form
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="bg-surface-container rounded-modal w-full max-w-sm p-4 space-y-3 focus:outline-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={item ? 'Artikel bearbeiten' : 'Neuer Artikel'}
      >
        <h2 className="text-sm font-semibold text-ink">{item ? 'Artikel bearbeiten' : 'Neuer Artikel'}</h2>

        {error && <p role="alert" className="text-xs text-danger">{error}</p>}

        <div>
          <label htmlFor="item-name" className="text-xs text-ink-muted">Name</label>
          <input
            id="item-name" autoFocus value={name} onChange={e => setName(e.target.value)}
            list="storage-item-names"
            className="w-full mt-0.5 rounded-control border border-outline-strong px-3 py-2 text-sm bg-surface-container"
          />
          <datalist id="storage-item-names">
            {autocomplete.itemNames.map(n => <option key={n} value={n} />)}
          </datalist>
        </div>

        {location && (
          <div>
            <label htmlFor="item-category" className="text-xs text-ink-muted">Kategorie</label>
            <select
              id="item-category" value={selectedCategoryId} onChange={e => setSelectedCategoryId(e.target.value)}
              className="w-full mt-0.5 rounded-control border border-outline-strong px-3 py-2 text-sm bg-surface-container"
            >
              {location.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}

        <div className="flex gap-3">
          <div className="flex-1">
            <label htmlFor="item-quantity" className="text-xs text-ink-muted">Menge</label>
            <input
              id="item-quantity" type="text" inputMode="decimal" value={quantity} onChange={e => setQuantity(e.target.value)}
              className="w-full mt-0.5 rounded-control border border-outline-strong px-3 py-2 text-sm bg-surface-container"
            />
          </div>
          <div className="flex-1">
            <label htmlFor="item-unit" className="text-xs text-ink-muted">Einheit</label>
            <input
              id="item-unit" value={unit} onChange={e => setUnit(e.target.value)} placeholder="z.B. Dosen"
              className="w-full mt-0.5 rounded-control border border-outline-strong px-3 py-2 text-sm bg-surface-container"
            />
          </div>
        </div>

        <div>
          <label htmlFor="item-min-quantity" className="text-xs text-ink-muted">Mindestmenge</label>
          <input
            id="item-min-quantity" type="text" inputMode="decimal" value={minQuantity} onChange={e => setMinQuantity(e.target.value)}
            aria-describedby="item-min-quantity-help"
            className="w-full mt-0.5 rounded-control border border-outline-strong px-3 py-2 text-sm bg-surface-container"
          />
          <p id="item-min-quantity-help" className="text-xs text-ink-faint mt-1">
            {category
              ? `Leer lassen, dann gilt der Wert der Kategorie (${formatQuantity(category.defaultMinQuantity)}). `
              : ''}
            Bei dieser Menge oder darunter kommt der Artikel auf die Einkaufsliste.
          </p>
        </div>

        <div className="flex gap-2 pt-2">
          <Button type="button" variant="secondary" className="flex-1 min-h-11" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" variant="primary" className="flex-1 min-h-11">Speichern</Button>
        </div>

        {item && (
          <div className="border-t border-outline pt-2">
            <Button type="button" variant="dangerGhost" className="w-full min-h-11" onClick={handleDelete} data-testid="item-delete">
              Artikel löschen
            </Button>
          </div>
        )}
      </form>
    </div>
  )
}
