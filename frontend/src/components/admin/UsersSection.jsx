import { useState } from 'react'
import { api } from '../../api/client.js'
import { useDialog } from '../../context/DialogContext.jsx'
import Card from '../ui/Card.jsx'
import Switch from '../ui/Switch.jsx'
import UsersTab from './UsersTab.jsx'
import PersonDialog from './PersonDialog.jsx'

// Personen des Haushalts: Registrierung ein/aus und die Liste; freischalten,
// sperren, löschen und Rolle ändern liegen im Dialog je Person. Daten und Neuladen liegen beim Elternteil (Admin.jsx),
// weil auch das Familien-Display die Personenliste braucht.
export default function UsersSection({ users, currentUserId, registrationEnabled, onRegistrationChanged, onChanged }) {
  const dialog = useDialog()
  // Der Dialog zeigt immer den aktuellen Stand aus der Liste: Nach einer
  // Änderung lädt das Elternteil neu, nach dem Löschen gibt es die Person
  // nicht mehr und der Dialog schließt sich von selbst.
  const [openId, setOpenId] = useState(null)
  const openPerson = openId ? users.find(u => u.id === openId) : null

  // Einschalten öffnet einen öffentlich erreichbaren Weg, Konten anzulegen -
  // deshalb mit Rückfrage. Ausschalten geht ohne.
  async function toggleRegistration() {
    const next = !registrationEnabled
    if (next && !(await dialog.confirm({
      title: 'Registrierung einschalten?',
      message: 'Solange der Schalter an ist, kann sich jeder mit der Adresse der App ein Konto anlegen. Neue Konten bleiben gesperrt, bis du sie freischaltest. Schalte die Registrierung danach wieder aus.',
      confirmLabel: 'Einschalten',
    }))) return
    try {
      const result = await api.put('/users/registration', { enabled: next })
      onRegistrationChanged(result.registrationEnabled === true)
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  async function toggleUser(id) {
    const userRecord = users.find(u => u.id === id)
    if (userRecord?.approved) {
      if (!(await dialog.confirm({ title: 'Nutzer sperren?', message: `"${userRecord.name}" verliert sofort den Zugriff.`, confirmLabel: 'Sperren', tone: 'danger' }))) return
    }
    try {
      await api.post(`/users/${id}/approve`)
      onChanged()
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  async function deleteUser(id) {
    const userRecord = users.find(u => u.id === id)
    if (!(await dialog.confirm({ title: 'Nutzer löschen?', message: `"${userRecord.name}"${userRecord.kind === 'profile' ? '' : ` (${userRecord.email})`} wird dauerhaft gelöscht. Das kann nicht rückgängig gemacht werden.`, confirmLabel: 'Löschen', tone: 'danger' }))) return
    try {
      await api.delete(`/users/${id}`)
      onChanged()
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  async function toggleRole(id) {
    const userRecord = users.find(u => u.id === id)
    const action = userRecord?.role === 'admin' ? 'zum normalen Nutzer machen' : 'zum Admin machen'
    if (!(await dialog.confirm({ title: 'Rolle ändern?', message: `"${userRecord.name}" wirklich ${action}?`, confirmLabel: 'Ändern' }))) return
    try {
      await api.post(`/users/${id}/role`)
      onChanged()
    } catch (err) {
      dialog.alert(err.message)
    }
  }

  return (
    <>
      {registrationEnabled !== null && (
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <div className="pr-3">
              <span className="text-sm text-ink-muted">Registrierung erlauben</span>
              <p className="text-xs text-ink-faint mt-0.5">
                {registrationEnabled
                  ? 'An: Auf der Anmeldeseite kann sich jeder ein Konto anlegen. Neue Konten musst du freischalten. Danach wieder ausschalten.'
                  : 'Aus: Es können keine neuen Konten angelegt werden. Nur einschalten, um ein neues Mitglied aufzunehmen.'}
              </p>
            </div>
            <Switch
              checked={registrationEnabled}
              onChange={toggleRegistration}
              aria-label="Registrierung erlauben"
              data-testid="registration-toggle"
              data-registration-enabled={registrationEnabled}
            />
          </div>
        </Card>
      )}
      <UsersTab users={users} currentUserId={currentUserId} onOpen={setOpenId} />
      {openPerson && (
        <PersonDialog
          person={openPerson}
          onClose={() => setOpenId(null)}
          onToggleRole={toggleRole}
          onToggleApprove={toggleUser}
          onDelete={deleteUser}
        />
      )}
    </>
  )
}
