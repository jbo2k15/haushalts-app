import { useEffect, useRef, useState, useCallback } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import { api } from '../api/client.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useDialog } from '../context/DialogContext.jsx'
import { useNotice } from '../context/NoticeContext.jsx'
import { useOrderSaver } from '../hooks/useOrderSaver.js'
import LocationSection from '../components/storage/LocationSection.jsx'
import ShoppingListSection from '../components/storage/ShoppingListSection.jsx'
import StorageLocationChips from '../components/storage/StorageLocationChips.jsx'
import ManageLocationsModal from '../components/storage/ManageLocationsModal.jsx'
import ItemFormModal from '../components/storage/ItemFormModal.jsx'
import Card from '../components/ui/Card.jsx'
import Button from '../components/ui/Button.jsx'
import SortBanner from '../components/ui/SortBanner.jsx'

// Persönlicher, geräteweiser Anzeigemodus (wie Zoom-Stufe/Design) - keine
// geteilte Haushalts-Einstellung. Ändert nie den gespeicherten sortOrder,
// sortiert nur die Anzeige der Artikel je Kategorie um.
const SORT_MODE_KEY = 'storage-sort-mode'
// Welcher Ort zuletzt aktiv war (TODO.md "Vorrat: Orts-Chips + sticky
// Kategorie-Header") - ebenfalls persönlich/geräteweise, kein Haushalts-Sync.
const ACTIVE_LOCATION_KEY = 'storage-active-location'

export default function Storage() {
  const { user } = useAuth()
  const dialog = useDialog()
  const isAdmin = user?.role === 'admin'

  const [locations, setLocations] = useState(null)
  const [autocomplete, setAutocomplete] = useState({ itemNames: [], categoryNames: [] })
  const [sortMode, setSortMode] = useState(() => localStorage.getItem(SORT_MODE_KEY) || 'manual')
  const [activeLocationId, setActiveLocationId] = useState(() => localStorage.getItem(ACTIVE_LOCATION_KEY) || null)
  const [manageLocationsOpen, setManageLocationsOpen] = useState(false)
  // "Reihenfolge ändern": Nur dann zeigen Kategorien und Artikel Griffe
  // (DESIGN.md, Bedienmuster 8). Bewusst nicht gespeichert - nach dem
  // Neuladen ist wieder Alltag.
  const [arranging, setArranging] = useState(false)
  const [modalTarget, setModalTarget] = useState(null) // { categoryId, item? }
  const [refreshKey, setRefreshKey] = useState(0)
  // Schlägt schon das erste Laden fehl, stünde sonst für immer der Ladekreis da.
  const [loadFailed, setLoadFailed] = useState(false)

  function selectLocation(id) {
    setActiveLocationId(id)
    if (id) localStorage.setItem(ACTIVE_LOCATION_KEY, id)
    else localStorage.removeItem(ACTIVE_LOCATION_KEY)
  }

  const load = useCallback(async () => {
    const [locs, ac] = await Promise.all([api.get('/storage/locations'), api.get('/storage/autocomplete')])
    setLocations(locs)
    setAutocomplete(ac)
    // ShoppingListSection lädt unabhängig (eigener Endpunkt /storage/low-stock)
    // und bekommt sonst nicht mit, dass sich der Bestand geändert hat.
    setRefreshKey(k => k + 1)
    // Aktiven Ort validieren - falls er gelöscht wurde (oder beim ersten
    // Aufruf noch keiner gesetzt ist), auf den ersten verfügbaren Ort
    // zurückfallen statt eine leere/verwaiste Auswahl zu zeigen.
    setActiveLocationId(current => {
      if (current && locs.some(l => l.id === current)) return current
      const fallback = locs[0]?.id ?? null
      if (fallback) localStorage.setItem(ACTIVE_LOCATION_KEY, fallback)
      else localStorage.removeItem(ACTIVE_LOCATION_KEY)
      return fallback
    })
  }, [])

  const firstLoad = useCallback(() => {
    setLoadFailed(false)
    load().catch(() => setLoadFailed(true))
  }, [load])

  useEffect(() => { firstLoad() }, [firstLoad])

  // Nachladen nach einer Änderung. Wirft nicht: Die Änderung selbst ist dann
  // schon gespeichert, und die Aufrufer sollen sie nicht als gescheitert melden.
  // Ist die Ansicht schon verlassen, geht das Nachladen niemanden mehr an.
  const { show, clear } = useNotice()
  const saveOrder = useOrderSaver()
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  // `afterFailure`: Die Änderung davor ist gescheitert und schon gemeldet. Dass
  // auch das Nachladen nicht klappt, hat denselben Grund und sagt nichts Neues.
  const reload = useCallback(async ({ afterFailure = false } = {}) => {
    if (!mounted.current) return
    try {
      await load()
      clear('storage')
    } catch (err) {
      if (mounted.current && !afterFailure) show('storage', 'Der Vorrat ließ sich nicht neu laden. Die Anzeige ist vielleicht nicht aktuell.', err)
    }
  }, [load, show, clear])

  function setMode(mode) {
    setSortMode(mode)
    // Im Auffüll-Modus gibt es nichts zu sortieren.
    if (mode !== 'manual') setArranging(false)
    localStorage.setItem(SORT_MODE_KEY, mode)
  }

  // Nach "Fertig" liegt der Fokus wieder auf "Reihenfolge ändern" (beim
  // Einschalten setzt SortBanner ihn auf "Fertig").
  const arrangeButtonRef = useRef(null)
  const manualButtonRef = useRef(null)
  const wasArranging = useRef(false)
  useEffect(() => {
    // Gibt es am gewählten Ort nichts mehr zu sortieren, fehlt der Knopf;
    // dann nimmt "Meine Sortierung" den Fokus.
    if (!arranging && wasArranging.current) (arrangeButtonRef.current ?? manualButtonRef.current)?.focus()
    wasArranging.current = arranging
  }, [arranging])

  // Erst ab zwei Kategorien oder zwei Artikeln in einer Kategorie gibt es
  // etwas zu sortieren.
  const activeCategories = locations?.find(l => l.id === activeLocationId)?.categories ?? []
  const canArrange = activeCategories.length > 1 || activeCategories.some(c => c.items.length > 1)

  async function handleLocationDragEnd(event) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = locations.findIndex(l => l.id === active.id)
    const newIndex = locations.findIndex(l => l.id === over.id)
    const reordered = arrayMove(locations, oldIndex, newIndex)
    setLocations(reordered)
    try {
      await saveOrder(() => api.post('/storage/locations/reorder', { orderedIds: reordered.map(l => l.id) }))
    } catch (err) {
      // Erst zurücknehmen, dann zeigen, was der Server wirklich hat.
      setLocations(current => (current === reordered ? locations : current))
      reload({ afterFailure: true })
      throw err // den Fehler zeigt der Dialog
    }
  }

  async function handleAddLocation(name) {
    const created = await api.post('/storage/locations', { name })
    // Neu angelegter Ort wird sofort aktiv - man legt ihn ja an, um direkt
    // Kategorien/Artikel darin zu erfassen, nicht um ihn erstmal zu suchen.
    selectLocation(created.id)
    await reload()
  }

  async function handleDeleteLocation(location) {
    const ok = await dialog.confirm({
      title: 'Lagerort löschen?',
      message: `"${location.name}" samt aller Kategorien und Artikel wird unwiderruflich gelöscht.`,
      confirmLabel: 'Löschen',
      tone: 'danger',
    })
    if (!ok) return
    await api.delete(`/storage/locations/${location.id}`)
    await reload()
  }

  if (!locations && loadFailed) {
    return (
      <div className="min-h-screen bg-surface">
        <main className="flex flex-col items-center justify-center py-24 gap-4 text-center px-4">
          <div className="text-4xl" aria-hidden="true">📡</div>
          <h1 className="text-ink font-medium">Server nicht erreichbar</h1>
          <p className="text-sm text-ink-faint">Bitte überprüfe deine Internetverbindung.</p>
          <Button onClick={firstLoad} variant="primary" className="mt-2 min-h-11">Erneut versuchen</Button>
        </main>
      </div>
    )
  }

  if (!locations) {
    return (
      <div className="min-h-screen bg-surface flex justify-center py-24">
        <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" role="status" aria-label="Lädt" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-surface">
      <div className="max-w-lg mx-auto px-4 pb-24">
        <header className="flex items-center justify-between py-4">
          <h1 className="text-xl font-semibold text-ink">Vorrat</h1>
        </header>

        <main>
        <ShoppingListSection refreshKey={refreshKey} onChanged={reload} />

        {locations.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-sm text-ink-faint mb-3">
              {isAdmin ? 'Noch kein Lagerort angelegt.' : 'Noch kein Lagerort vorhanden.'}
            </p>
            {isAdmin && (
              <button
                onClick={() => setManageLocationsOpen(true)}
                className="min-h-11 px-2 text-sm text-primary hover:underline"
              >
                + Lagerort anlegen
              </button>
            )}
          </div>
        ) : (
          <>
            <StorageLocationChips
              locations={locations}
              activeLocationId={activeLocationId}
              onSelect={selectLocation}
              isAdmin={isAdmin}
              onManageLocations={() => setManageLocationsOpen(true)}
            />

            <Card className="p-2 mb-3">
              <div className="flex gap-2">
                <button
                  ref={manualButtonRef}
                  onClick={() => setMode('manual')}
                  aria-pressed={sortMode === 'manual'}
                  className={`flex-1 min-h-11 rounded-control border text-xs font-medium transition-colors ${sortMode === 'manual' ? 'bg-primary border-primary text-on-primary' : 'bg-surface-container-high border-outline text-ink-muted hover:border-primary'}`}
                >
                  Meine Sortierung
                </button>
                <button
                  onClick={() => setMode('restock')}
                  aria-pressed={sortMode === 'restock'}
                  className={`flex-1 min-h-11 rounded-control border text-xs font-medium transition-colors ${sortMode === 'restock' ? 'bg-primary border-primary text-on-primary' : 'bg-surface-container-high border-outline text-ink-muted hover:border-primary'}`}
                >
                  Was ist aufzufüllen
                </button>
              </div>
            </Card>

            {sortMode === 'manual' && (arranging || canArrange) && (arranging ? (
              <div className="mb-3">
                <SortBanner hint="Zieh Kategorien und Artikel am Griff an ihren Platz." onDone={() => setArranging(false)} />
              </div>
            ) : (
              <div className="flex justify-end -mt-2 mb-1">
                <button ref={arrangeButtonRef} type="button" onClick={() => setArranging(true)} className="min-h-11 px-2 text-sm font-semibold text-primary hover:underline" data-testid="arrange-start">Reihenfolge ändern</button>
              </div>
            ))}

            {(() => {
              const activeLocation = locations.find(l => l.id === activeLocationId)
              if (!activeLocation) return null
              return (
                <LocationSection
                  key={activeLocation.id}
                  location={activeLocation}
                  sortMode={sortMode}
                  arranging={arranging}
                  autocomplete={autocomplete}
                  onChanged={reload}
                  onAddItem={categoryId => setModalTarget({ categoryId })}
                  onEditItem={(categoryId, item) => setModalTarget({ categoryId, item })}
                />
              )
            })()}
          </>
        )}
        </main>

        {isAdmin && manageLocationsOpen && (
          <ManageLocationsModal
            locations={locations}
            onClose={() => setManageLocationsOpen(false)}
            onChanged={reload}
            onDragEnd={handleLocationDragEnd}
            onAddLocation={handleAddLocation}
            onDeleteLocation={handleDeleteLocation}
          />
        )}
      </div>

      {modalTarget && (
        <ItemFormModal
          categoryId={modalTarget.categoryId}
          item={modalTarget.item}
          autocomplete={autocomplete}
          locations={locations}
          onClose={() => setModalTarget(null)}
          onSaved={async () => { setModalTarget(null); await reload() }}
        />
      )}
    </div>
  )
}
