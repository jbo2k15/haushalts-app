import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.js'
import Card from '../ui/Card.jsx'
import Badge from '../ui/Badge.jsx'
import { useNotice } from '../../context/NoticeContext.jsx'
import { shorten } from '../../lib/shorten.js'

// Einkaufsliste (TODO.md "Vorratsschrank-Verwaltung"): Artikel bei/unter der
// Mindestmenge, über alle Lagerorte hinweg - bewusst kein Task/Aufgabe,
// eigene Sektion oben auf der Vorrat-Seite. Abhaken hebt die Menge auf die
// Mindestmenge an (statt sie zu löschen) - der Artikel bleibt Teil des
// Bestands, ist nur nicht mehr knapp.
export default function ShoppingListSection({ refreshKey, onChanged }) {
  const [items, setItems] = useState(null)
  const { attempt, show, clear } = useNotice()
  const failedRef = useRef(new Set()) // Artikel, deren Abhaken gescheitert ist

  useEffect(() => {
    let stale = false
    api.get('/storage/low-stock').then(list => {
      if (stale) return
      setItems(list)
      clear('shopping-list')
      // Steht der Artikel nicht mehr da, ist er doch abgehakt; dann ging nur
      // die Antwort verloren.
      for (const id of failedRef.current) {
        if (list.some(item => item.id === id)) continue
        failedRef.current.delete(id)
        clear(`item:${id}`)
      }
    }, err => {
      // Ohne Liste fehlt der ganze Abschnitt. Das sähe aus, als wäre nichts knapp.
      if (!stale) show('shopping-list', 'Die Einkaufsliste ließ sich nicht laden.', err)
    })
    return () => { stale = true }
  }, [refreshKey, show, clear])

  async function handleCheck(item) {
    // +1, nicht genau minQuantity: die Ampel-Logik zählt "quantity <=
    // minQuantity" weiterhin als "niedrig" (Reorder-Point-Semantik, siehe
    // StorageItemRow) - exakt auf die Mindestmenge zu heben würde den
    // Artikel sonst nicht aus der Einkaufsliste entlassen.
    failedRef.current.delete(item.id)
    const ok = await attempt(
      `item:${item.id}`,
      `„${shorten(item.name)}“ ließ sich nicht als eingekauft markieren.`,
      () => api.patch(`/storage/items/${item.id}/quantity`, { quantity: item.minQuantity + 1 }),
    )
    if (!ok) failedRef.current.add(item.id)
    // Lädt die Seite neu und darüber (refreshKey) auch diese Liste.
    await onChanged({ afterFailure: !ok })
  }

  if (!items || items.length === 0) return null

  return (
    <Card className="overflow-hidden mb-3">
      <div className="px-4 py-3 bg-surface-container-high border-b border-outline flex items-center gap-2">
        <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide flex-1">Einkaufsliste</h2>
        <Badge tone="warning">{items.length} knapp</Badge>
      </div>
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => handleCheck(item)}
          data-testid="shopping-list-row"
          data-item-name={item.name}
          className="w-full flex items-center gap-3 px-4 py-2.5 border-b border-outline last:border-b-0 text-left cursor-pointer touch-manipulation hover:bg-surface-container-high"
        >
          <span aria-hidden="true" className="w-5 h-5 rounded shrink-0 border-2 border-outline-strong" />
          <span className="flex-1 text-sm text-ink truncate">{item.name}</span>
          <span className="text-xs text-ink-faint shrink-0">{item.locationName}</span>
          {/* Der Name des Knopfes entsteht aus dem sichtbaren Text (Artikel und
              Lagerort) plus diesem Zusatz. Ein eigenes aria-label würde den
              Lagerort verschlucken; Sprachsteuerung fände die Zeile dann nicht
              über das, was auf dem Bildschirm steht (WCAG 2.5.3). */}
          <span className="sr-only">als eingekauft markieren</span>
        </button>
      ))}
    </Card>
  )
}
