import { useEffect, useRef, useState } from 'react'
import { formatQuantity } from '../../lib/quantity.js'
import { api } from '../../api/client.js'
import DragHandle from '../ui/DragHandle.jsx'
import { useNotice } from '../../context/NoticeContext.jsx'
import { shorten } from '../../lib/shorten.js'

// Ampel-Logik (TODO.md "Vorratsschrank-Verwaltung"): neutral (gut) ->
// warning-Token (niedrig, > 0 aber <= Mindestmenge) -> danger-Token (leer).
// Bewusst anders als bei der Fairness-Karte (dort wurde Grün/Rot als Wertung
// vermieden) - hier ist die Ampel-Metapher inhaltlich korrekt.
function quantityClass(quantity, minQuantity) {
  if (quantity === 0) return 'text-danger'
  if (quantity <= minQuantity) return 'text-on-warning-container bg-warning-container rounded px-1.5'
  return 'text-ink'
}

// Reine Darstellungs-Komponente (Menge, Ampel-Farbe) - ohne eigenes
// Drag&Drop. Wird sowohl direkt (Alltag, keine Sortable-Umgebung vorhanden)
// als auch von SortableStorageItem (Sortieren eingeschaltet, innerhalb eines
// dnd-kit SortableContext) verwendet; nur dort gibt es dragHandleProps.
export default function StorageItemRow({ item, defaultMinQuantity, onChanged, onEdit, dragHandleProps, setNodeRef, style }) {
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
  const { show: showNotice, clear: clearNotice } = useNotice()
  const noticeKey = `item:${item.id}`
  const itemRef = useRef(item)
  itemRef.current = item
  // Menge, die eine gescheiterte Änderung ergeben hätte. Zeigt der Bestand sie
  // nach dem Nachladen doch, ging nur die Antwort verloren.
  const wantedRef = useRef(null)
  // Zuletzt vom Server bestätigter Bestand, bis die Liste nachgeladen ist.
  // Ohne ihn rechnete der zweite von zwei schnellen Tipps mit dem alten, und
  // scheiterte das Nachladen, stünde wieder die Menge vor dem ersten da.
  const savedRef = useRef(null)
  useEffect(() => {
    savedRef.current = null
    if (isIdle()) show(null)
    if (wantedRef.current === null || item.quantity !== wantedRef.current) return
    wantedRef.current = null
    clearNotice(noticeKey)
  }, [item, noticeKey, clearNotice])
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  // Kein Tipp wartet, keine Anfrage läuft.
  function isIdle() {
    return unsentRef.current === 0 && !inFlightRef.current && !timerRef.current
  }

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
    clearNotice(noticeKey)
    wantedRef.current = null
    const wanted = Math.max(0, round((savedRef.current ?? itemRef.current.quantity) + delta))
    let failed = false
    try {
      const saved = await api.post(`/storage/items/${item.id}/adjust`, { delta })
      savedRef.current = saved.quantity
      show(Math.max(0, round(saved.quantity + unsentRef.current)))
    } catch (err) {
      failed = true
      unsentRef.current = 0
      show(savedRef.current)
      wantedRef.current = wanted
      showNotice(noticeKey, `Die Menge von „${shorten(item.name)}“ ließ sich nicht ändern.`, err)
    } finally {
      inFlightRef.current = false
    }
    // Waehrend der Anfrage weiter getippt: den Rest nachschicken.
    if (unsentRef.current !== 0) return flush()
    // Ist ein früherer Tipp gespeichert, soll ein gescheitertes Nachladen sich
    // melden: Dann ist die übrige Anzeige wirklich veraltet.
    await onChangedRef.current({ afterFailure: failed && savedRef.current === null })
    if (isIdle()) show(savedRef.current)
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

  // Sortieren eingeschaltet (DESIGN.md, Bedienmuster 8): nur Griff, Name und
  // Menge. Plus und Minus fehlen bewusst, damit beim Ziehen nichts verstellt wird.
  if (dragHandleProps) {
    return (
      <div ref={setNodeRef} style={style} className="flex items-center gap-3 px-3 py-2 border-t border-outline bg-surface-container" data-testid="storage-item-row" data-item-name={item.name}>
        <DragHandle label={`${item.name} verschieben`} handleProps={dragHandleProps} testId="item-drag-handle" />
        <span className="flex-1 min-w-0 text-sm text-ink break-words">{item.name}</span>
        <span className={`shrink-0 text-sm font-medium min-w-[2rem] text-center ${quantityClass(quantity, minQuantity)}`} data-testid="item-quantity">{formatQuantity(quantity)}</span>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 px-3 py-2 border-t border-outline" data-testid="storage-item-row" data-item-name={item.name}>
      {/* Ein Tipp auf den Namen öffnet das Bearbeiten; dort liegt auch das
          Löschen (DESIGN.md, Bedienmuster 4). Der Name bricht um, statt
          abgeschnitten zu werden; die Einheit steht darunter. */}
      <button onClick={handleEdit} className="flex-1 min-w-0 min-h-11 text-left text-sm text-ink touch-manipulation" data-testid="item-edit">
        <span className="block break-words">{item.name}</span>
        {item.unit && <span className="block text-ink-faint text-xs">{item.unit}</span>}
      </button>
      <div className="flex items-center gap-1 shrink-0">
        <button onClick={() => changeQuantity(-1)} aria-label={`${item.name}: Menge verringern`} className="w-11 h-11 rounded-control border border-outline-strong text-lg leading-none touch-manipulation">−</button>
        <span className={`text-sm font-medium min-w-[2rem] text-center ${quantityClass(quantity, minQuantity)}`} data-testid="item-quantity">{formatQuantity(quantity)}</span>
        <button onClick={() => changeQuantity(1)} aria-label={`${item.name}: Menge erhöhen`} className="w-11 h-11 rounded-control border border-outline-strong text-lg leading-none touch-manipulation">+</button>
      </div>
    </div>
  )
}
