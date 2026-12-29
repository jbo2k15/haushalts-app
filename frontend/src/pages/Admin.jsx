import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { api } from '../api/client.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.js'
import { useRestoreFocus } from '../hooks/useRestoreFocus.js'
import { useDialog } from '../context/DialogContext.jsx'
import { useNotice } from '../context/NoticeContext.jsx'
import { useOrderSaver } from '../hooks/useOrderSaver.js'
import TaskFormFields from '../components/admin/TaskFormFields.jsx'
import TasksTab from '../components/admin/TasksTab.jsx'
import HouseholdTab from '../components/admin/HouseholdTab.jsx'
import IntegrationsTab from '../components/admin/IntegrationsTab.jsx'
import Button from '../components/ui/Button.jsx'
import Tabs from '../components/ui/Tabs.jsx'
import { EMPTY_FORM } from '../components/admin/constants.js'
import { DEFAULT_REMINDER_TIMES } from '../lib/reminderTimes.js'
import RatingHint from '../components/fairness/RatingHint.jsx' // Fairness-Statistik

const TABS = [
  { id: 'aufgaben', label: 'Aufgaben', hint: 'Aufgaben des Haushalts' },
  { id: 'haushalt', label: 'Haushalt', hint: 'Personen, Erinnerungen und Fairness' },
  { id: 'anbindungen', label: 'Anbindungen', hint: 'Wetter, Kalender, Display und Datei' },
]

// Als Funktion außerhalb der Komponente, damit die Lade-Funktionen nur vom
// (stabilen) setStatus abhängen.
const withStatus = (key, value) => current => ({ ...current, [key]: value })

// Verwaltung: alles, was für den ganzen Haushalt gilt, in drei Reitern
// (DESIGN.md, Bedienmuster 1). Der Reiter steht in der Adresse
// (/admin?tab=haushalt), damit Zurück, Neuladen und Verweise aus den
// Einstellungen an der richtigen Stelle landen.
export default function Admin() {
  const dialog = useDialog()
  const { attempt } = useNotice()
  const saveOrder = useOrderSaver()
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const tab = TABS.some(t => t.id === requestedTab) ? requestedTab : 'aufgaben'
  const [tasks, setTasks] = useState([])
  const [form, setForm] = useState(EMPTY_FORM)
  const [editId, setEditId] = useState(null)
  const [showForm, setShowForm] = useState(false)
  // Sortieren ist ein eigener Zustand: Nur dann zeigen die Listen Griffe.
  const [sorting, setSorting] = useState(false)
  // Je Reiter höchstens ein offener Abschnitt; so bleibt die Seite kurz.
  const [openSection, setOpenSection] = useState(null)
  const [users, setUsers] = useState([])
  // Selbst-Registrierung (Standard: aus). null = Zustand noch nicht geladen.
  const [registrationEnabled, setRegistrationEnabled] = useState(null)
  const [reminderTimes, setReminderTimes] = useState(null)
  const [globalPause, setGlobalPause] = useState(null)
  // Je Quelle 'loading' | 'ok' | 'error'. Die zugeklappten Zeilen zeigen ihren
  // Stand nur, wenn er wirklich geladen ist - ein fehlgeschlagener Abruf darf
  // nicht wie "0 Personen" oder "Keine Pause aktiv" aussehen.
  const [status, setStatus] = useState({ tasks: 'loading', users: 'loading', reminderTimes: 'loading', globalPause: 'loading' })
  const sensors = useSensors(
    useSensor(MouseSensor),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    // Tastatur-Zugänglichkeit fürs Sortieren (Leertaste aufnehmen, Pfeile
    // bewegen, Leertaste ablegen) — vorher nur Maus/Touch.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  // Eine angefangene neue Aufgabe bleibt beim Reiterwechsel erhalten (form und
  // showForm liegen hier), damit ein versehentlicher Wechsel nichts verwirft.
  function selectTab(id) {
    setOpenSection(null)
    setSorting(false)
    setSearchParams(id === 'aufgaben' ? {} : { tab: id }, { replace: true })
  }

  function toggleSection(id) {
    setOpenSection(current => (current === id ? null : id))
  }

  async function loadUsers() {
    try {
      setUsers(await api.get('/users'))
      setStatus(withStatus('users', 'ok'))
    } catch {
      setStatus(withStatus('users', 'error'))
    }
  }

  function handleGlobalPause(pause, info) {
    setGlobalPause(pause)
    setStatus(withStatus('globalPause', info?.failed ? 'error' : 'ok'))
  }

  useEffect(() => {
    loadUsers()
    api.get('/auth/config').then(cfg => setRegistrationEnabled(cfg?.registrationEnabled === true)).catch(() => {})
    api.get('/users/notifications')
      .then(data => { setReminderTimes(data.global ?? DEFAULT_REMINDER_TIMES); setStatus(withStatus('reminderTimes', 'ok')) })
      .catch(() => setStatus(withStatus('reminderTimes', 'error')))
    api.get('/pauses/global').then(handleGlobalPause).catch(() => handleGlobalPause(null, { failed: true }))
  }, [])

  function closeEditModal() {
    setEditId(null)
    setForm(EMPTY_FORM)
  }

  useBodyScrollLock(!!editId)

  useRestoreFocus(!!editId)

  useEffect(() => {
    if (!editId) return
    function handleKeyDown(event) {
      if (event.key === 'Escape') closeEditModal()
    }
    document.addEventListener('keydown', handleKeyDown)
    // TaskFormFields renders the title input with a fixed id - focusing it
    // by id avoids threading a ref through that shared component just for
    // this one caller.
    document.getElementById('task-title')?.focus()
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [editId])

  async function loadTasks() {
    try {
      const data = await api.get('/tasks/admin')
      setTasks(data)
      setStatus(withStatus('tasks', 'ok'))
    } catch {
      setStatus(withStatus('tasks', 'error'))
    }
  }

  useEffect(() => { loadTasks() }, [])

  async function handleExport() {
    let data
    try {
      data = await api.get('/tasks/admin/export')
    } catch (err) {
      dialog.alert(`Die Aufgaben ließen sich nicht exportieren. ${err.message}`)
      return
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'aufgaben.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function handleImport(e) {
    const input = e.target
    const file = input.files[0]
    if (!file) return
    const text = await file.text()
    // Gleich zurücksetzen: Sonst löst dieselbe Datei nach einem Fehler nichts
    // mehr aus, weil sich die Auswahl für den Browser nicht geändert hat.
    input.value = ''
    let data
    try { data = JSON.parse(text) } catch { dialog.alert('Ungültige JSON-Datei'); return }
    try {
      const result = await api.post('/tasks/admin/import', data)
      dialog.alert(result.message)
      loadTasks()
    } catch (err) {
      dialog.alert(`Die Aufgaben ließen sich nicht importieren. ${err.message}`)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const payload = {
      ...form,
      weekdays: form.type === 'daily' ? form.weekdays : [],
      fixedWeekday: form.type === 'weekly' && form.fixedWeekday !== '' ? Number(form.fixedWeekday) : null,
      fixedDayOfMonth: form.type === 'monthly' && form.fixedDayOfMonth !== '' ? Number(form.fixedDayOfMonth) : null,
      monthlyInterval: form.type === 'monthly' && form.monthlyInterval ? Number(form.monthlyInterval) : null,
      dueDate: form.type === 'once' ? form.dueDate : null,
      allowMultiple: (form.type === 'daily' || form.type === 'weekly') && form.allowMultiple,
      weatherDependent: form.type === 'daily' && form.weatherDependent,
      pauseFrom: form.type !== 'once' && form.pauseFrom ? form.pauseFrom : null,
      pauseTo: form.type !== 'once' && form.pauseTo ? form.pauseTo : null,
      timeOfDay: form.type === 'daily' && form.timeOfDay ? form.timeOfDay : null,
    }
    try {
      if (editId) {
        await api.put(`/tasks/admin/${editId}`, payload)
      } else {
        await api.post('/tasks/admin', payload)
      }
      setForm(EMPTY_FORM)
      setEditId(null)
      setShowForm(false)
      loadTasks()
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  function startEdit(task) {
    setForm({
      title: task.title,
      type: task.type,
      priority: task.priority,
      weekdays: task.weekdays || [],
      fixedWeekday: task.fixedWeekday ?? '',
      fixedDayOfMonth: task.fixedDayOfMonth ?? '',
      monthlyInterval: task.monthlyInterval ?? 1,
      dueDate: task.dueDate || '',
      isActive: task.isActive,
      allowMultiple: task.allowMultiple || false,
      weatherDependent: task.weatherDependent || false,
      pauseFrom: task.pauseFrom || '',
      pauseTo: task.pauseTo || '',
      difficulty: task.difficulty ?? 2,
      timeOfDay: task.timeOfDay || '',
    })
    setEditId(task.id)
    setShowForm(false)
  }

  // Gibt true zurück, wenn wirklich gelöscht wurde - der Bearbeiten-Dialog
  // schließt nur dann.
  async function deleteTask(id) {
    const task = tasks.find(t => t.id === id)
    if (!(await dialog.confirm({ title: 'Aufgabe löschen?', message: task ? `„${task.title}“ wird gelöscht. Das kann nicht rückgängig gemacht werden.` : 'Aufgabe wirklich löschen?', confirmLabel: 'Löschen', tone: 'danger' }))) return false
    try {
      await api.delete(`/tasks/admin/${id}`)
      loadTasks()
      return true
    } catch (err) {
      dialog.alert(err.message)
      return false
    }
  }

  async function deleteEditedTask() {
    if (await deleteTask(editId)) closeEditModal()
  }

  async function handleDragEnd(event) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = tasks.findIndex(t => t.id === active.id)
    const newIndex = tasks.findIndex(t => t.id === over.id)
    const reordered = arrayMove(tasks, oldIndex, newIndex)
    setTasks(reordered)
    const ok = await attempt(
      'task-order',
      'Die neue Reihenfolge ließ sich nicht speichern.',
      () => saveOrder(() => api.post('/tasks/admin/reorder', { orderedIds: reordered.map(t => t.id) })),
    )
    if (ok) return
    // Erst zurücknehmen, dann zeigen, was der Server wirklich hat.
    setTasks(current => (current === reordered ? tasks : current))
    loadTasks()
  }

  const byDueDate = (a, b) => (a.dueDate || '').localeCompare(b.dueDate || '') || a.sortOrder - b.sortOrder
  const wasteTasks = tasks.filter(t => t.isAutoGenerated && t.autoSource !== 'duty').sort(byDueDate)
  // Dienstplan-Kalender (z. B. Hühnerstall): eigene Karte, nur wenn vorhanden.
  const dutyTasks = tasks.filter(t => t.isAutoGenerated && t.autoSource === 'duty').sort(byDueDate)

  return (
    <div className="min-h-screen bg-surface">
      {editId && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={closeEditModal}>
          <form
            onSubmit={handleSubmit}
            className="bg-surface-container rounded-modal w-full max-w-md p-4 space-y-3 max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-task-heading"
          >
            <div className="flex items-center justify-between mb-1">
              <h2 id="edit-task-heading" className="text-sm font-semibold text-ink">Aufgabe bearbeiten</h2>
              <button type="button" onClick={closeEditModal} aria-label="Schließen" className="shrink-0 w-11 h-11 -my-2 -mr-2 flex items-center justify-center text-ink-faint hover:text-ink text-lg leading-none">✕</button>
            </div>
            <TaskFormFields form={form} setForm={setForm} optionsOpen />
            <div className="flex gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={closeEditModal} className="flex-1 min-h-11">Abbrechen</Button>
              <Button type="submit" variant="primary" className="flex-[2] min-h-11">Speichern</Button>
            </div>
            {/* Löschen liegt abgesetzt unter dem Speichern und fragt nach
                (DESIGN.md, Bedienmuster 4). */}
            <div className="border-t border-outline pt-3">
              <Button type="button" variant="dangerGhost" className="w-full min-h-11" onClick={deleteEditedTask} data-testid="task-delete">Aufgabe löschen</Button>
            </div>
          </form>
        </div>
      )}
      {/* inert while the edit modal is up - traps focus/pointer interaction
          inside the modal instead of letting Tab or a stray tap reach the
          page underneath. */}
      <div className="max-w-lg mx-auto px-4 pb-24" inert={!!editId}>
        <header className="py-4">
          <h1 className="text-xl font-semibold text-ink">Verwaltung</h1>
          <p className="text-xs text-ink-faint mt-0.5">{TABS.find(t => t.id === tab).hint}</p>
        </header>

        <main className="space-y-4">
          <Tabs label="Bereiche der Verwaltung" tabs={TABS} active={tab} onChange={selectTab} idPrefix="admin-tab" />

          <div role="tabpanel" id={`admin-tabpanel-${tab}`} aria-labelledby={`admin-tab-${tab}`} className="space-y-4">
            {tab === 'aufgaben' && (
              <>
                <RatingHint />
                <TasksTab
                  tasks={tasks}
                  sensors={sensors}
                  onDragEnd={handleDragEnd}
                  showForm={showForm}
                  onOpenForm={() => { setForm(EMPTY_FORM); setEditId(null); setShowForm(true) }}
                  onCloseForm={() => { setForm(EMPTY_FORM); setShowForm(false) }}
                  onSubmit={handleSubmit}
                  form={form}
                  setForm={setForm}
                  onEdit={startEdit}
                  tasksStatus={status.tasks}
                  globalPause={globalPause}
                  globalPauseStatus={status.globalPause}
                  onGlobalPauseChanged={handleGlobalPause}
                  pauseOpen={openSection === 'global-pause'}
                  onTogglePause={() => toggleSection('global-pause')}
                  sorting={sorting}
                  onSortingChange={setSorting}
                />
              </>
            )}
            {tab === 'haushalt' && (
              <HouseholdTab
                users={users}
                usersStatus={status.users}
                reminderTimesStatus={status.reminderTimes}
                currentUserId={user?.id}
                onUsersChanged={loadUsers}
                registrationEnabled={registrationEnabled}
                onRegistrationChanged={setRegistrationEnabled}
                reminderTimes={reminderTimes}
                onReminderTimesSaved={setReminderTimes}
                openSection={openSection}
                onToggleSection={toggleSection}
              />
            )}
            {tab === 'anbindungen' && (
              <IntegrationsTab
                wasteTasks={wasteTasks}
                dutyTasks={dutyTasks}
                tasksStatus={status.tasks}
                onDeleteTask={deleteTask}
                onExport={handleExport}
                onImport={handleImport}
                users={users}
                onUsersChanged={loadUsers}
                openSection={openSection}
                onToggleSection={toggleSection}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
