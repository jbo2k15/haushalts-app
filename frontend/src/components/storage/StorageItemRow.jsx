import { useEffect, useRef, useState } from 'react'
import { formatQuantity } from '../../lib/quantity.js'
import { api } from '../../api/client.js'
import { useDialog } from '../../context/DialogContext.jsx'

// Ampel-Logik (TODO.md "Vorratsschrank-Verwaltung"): neutral (gut) ->
// warning-Token (niedrig, > 0 aber <= Mindestmenge) -> danger-Token (leer).
// Bewusst anders als bei der Fairness-Karte (dort wurde Grün/Rot als Wertung
// vermieden) - hier ist die Ampel-Metapher inhaltlich korrekt.
function quantityClass(quantity, minQuantity) {
  if (quantity === 0) return 'text-danger'
  if (quantity <= minQuantity) return 'text-on-warning-container bg-warning-container rounded px-1.5'
  return 'text-ink'
}

// Reine Darstellungs-Komponente (Menge, Ampel-Farbe, Löschen) - ohne eigenes
// Drag&Drop. Wird sowohl direkt (Auffüll-Sortiermodus, keine Sortable-
// Umgebung vorhanden) als auch von SortableStorageItem (manueller Modus,
// innerhalb eines dnd-kit SortableContext) verwendet.
export default function StorageItemRow({ item, defaultMinQuantity, onChanged, onEdit, dragHandleProps, setNodeRef, style }) {
  const dialog = useDialog()
  // Optimistische Anzeige, solange Aenderungen noch nicht gespeichert sind -
  // kein dauerhafter lokaler Mengen-State. item.quantity bleibt sonst die
  // alleinige Wahrheitsquelle, auch wenn sich derselbe Artikel anderswo
  // aendert (z.B. Abhaken in der Einkaufsliste).
  //
  // Gespeichert wird die AENDERUNG (delta), nicht die angezeigte Menge: Zeigt
  // dieses Geraet noch 20, obwohl inzwischen 6 entnommen wurden, macht ein Tipp
  // auf Minus daraus 13 und nicht 19. Der Server rechnet und antwortet mit dem
  // echten Bestand, den die Zeile danach zeigt.
  //
  // Schnelles Tippen auf +/-: jeder Tipp zaehlt sofort in der Anzeige weiter
  // (shownRef), gesendet wird gebuendelt erst nach einer kurzen Pause und immer
  // nur eine Anfrage gleichzeitig.
  const [shownQuantity, setShownQuantity] = useState(null)
  const quantity = shownQuantity ?? item.quantity
  const minQuantity = item.minQuantity ?? defaultMinQuantity
  const shownRef = useRef(null)
  const unsentRef = useRef(0)
  const timerRef = useRef(null)
  const inFlightRef = useRef(false)
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  // Rundung verhindert Float-Reste (0,3 - 0,1).
  const round = value => Math.round(value * 100) / 100

  function show(value) {
    shownRef.current = value
    setShownQuantity(value)
  }

  async function flush() {
    clearTimeout(timerRef.current)
    timerRef.current = null
    if (inFlightRef.current) return
    const delta = unsentRef.current
    // Plus und Minus haben sich aufgehoben: nichts zu speichern.
    if (delta === 0) { show(null); return }
    unsentRef.current = 0
    inFlightRef.current = true
    try {
      const saved = await api.post(`/storage/items/${item.id}/adjust`, { delta })
      show(Math.max(0, round(saved.quantity + unsentRef.current)))
    } catch {
      unsentRef.current = 0
      show(null)
    } finally {
      inFlightRef.current = false
    }
    // Waehrend der Anfrage weiter getippt: den Rest nachschicken.
    if (unsentRef.current !== 0) return flush()
    await onChangedRef.current()
    if (unsentRef.current === 0 && !inFlightRef.current && !timerRef.current) show(null)
  }

  function changeQuantity(step) {
    const base = shownRef.current ?? item.quantity
    const next = Math.max(0, round(base + step))
    // Bei 0 ist Minus wirkungslos; bei 0,5 zaehlt es nur 0,5.
    unsentRef.current = round(unsentRef.current + next - base)
    show(next)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, 350)
  }

  // Beim Verlassen der Seite nichts verlieren: offene Aenderung sofort senden.
  // Bewusst ohne `flush` in der Liste: Der Aufräumer soll genau einmal beim
  // Entfernen der Zeile laufen. `flush` liest nur Refs und die feste Artikel-ID.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timerRef.current) flush() }, [])

  function handleEdit() {
    // Dialog mit der angezeigten (ggf. noch nicht gespeicherten) Menge oeffnen
    // und die offene Aenderung sofort senden.
    const shown = shownRef.current
    if (timerRef.current) flush()
    onEdit(shown != null ? { quantity: shown } : undefined)
  }

  async function handleDelete(e) {
    e.stopPropagation()
    // Offene +/- Aenderung zuerst speichern - sonst liefe sie nach dem
    // Loeschen gegen einen nicht mehr vorhandenen Artikel (404).
    if (timerRef.current) await flush()
    const ok = await dialog.confirm({
      title: 'Artikel löschen?',
      message: `"${item.name}" wird komplett aus der Liste entfernt (nicht nur Menge auf 0).`,
      confirmLabel: 'Löschen',
      tone: 'danger',
    })
    if (!ok) return
    await api.delete(`/storage/items/${item.id}`)
    await onChanged()
  }

  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-2 px-3 py-2 border-t border-outline" data-testid="storage-item-row" data-item-name={item.name}>
      {dragHandleProps && (
        <span {...dragHandleProps} style={{ touchAction: 'none' }} className="text-ink-faint cursor-grab active:cursor-grabbing text-sm" data-testid="item-drag-handle">⠿</span>
      )}
      <button onClick={handleEdit} className="flex-1 text-left text-sm text-ink truncate">
        {item.name}
        {item.unit && <span className="text-ink-faint text-xs ml-1">({item.unit})</span>}
      </button>
      <div className="flex items-center gap-1 shrink-0">
        <button onClick={() => changeQuantity(-1)} aria-label="Menge verringern" className="w-8 h-8 rounded-control border border-outline-strong text-base leading-none touch-manipulation">−</button>
        <span className={`text-sm font-medium min-w-[1.5rem] text-center ${quantityClass(quantity, minQuantity)}`} data-testid="item-quantity">{formatQuantity(quantity)}</span>
        <button onClick={() => changeQuantity(1)} aria-label="Menge erhöhen" className="w-8 h-8 rounded-control border border-outline-strong text-base leading-none touch-manipulation">+</button>
      </div>
      <button onClick={handleDelete} aria-label={`${item.name} löschen`} className="text-danger text-xs shrink-0 px-2 py-2 -my-2 touch-manipulation">Löschen</button>
    </div>
  )
}
