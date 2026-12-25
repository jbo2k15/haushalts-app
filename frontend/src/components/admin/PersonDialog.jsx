import { useEffect, useRef } from 'react'
import { useDialogBehavior } from '../../hooks/useDialogBehavior.js'
import Button from '../ui/Button.jsx'
import Switch from '../ui/Switch.jsx'
import { accessState } from './UsersTab.jsx'

function formatLastActive(value) {
  if (!value) return 'Noch nie aktiv'
  return `Zuletzt aktiv: ${new Date(value).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} Uhr`
}

// Dialog für eine Person: Rolle, Zugriff und - abgesetzt - Löschen (DESIGN.md,
// Bedienmuster 4). Jede Änderung wirkt sofort; die Rückfragen (Admin machen,
// sperren, löschen) kommen wie bisher aus UsersSection.jsx. Profile ohne
// Anmeldung (Familien-Display) können weder Admin werden noch gesperrt
// werden, dort bleibt nur das Löschen.
export default function PersonDialog({ person, onClose, onToggleRole, onToggleApprove, onDelete }) {
  const dialogRef = useRef(null)
  useDialogBehavior(true, onClose, dialogRef)
  const state = accessState(person)
  // Nach einer Änderung kann der gerade benutzte Knopf verschwinden (aus
  // "Freischalten" wird der Schalter). Der Fokus fiele dann aus dem Dialog;
  // er bleibt stattdessen auf dem Dialog selbst.
  useEffect(() => {
    if (document.activeElement === document.body) dialogRef.current?.focus()
  }, [state, person.role])
  const isAdmin = person.role === 'admin'
  const roleButton = selected => `flex-1 min-h-11 rounded-control border text-sm transition-colors ${selected ? 'bg-primary border-primary text-on-primary font-semibold' : 'bg-surface-container-high border-outline text-ink font-medium'}`

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
        className="bg-surface-container rounded-modal w-full max-w-sm p-4 space-y-4 max-h-[90vh] overflow-y-auto focus:outline-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="person-dialog-heading"
        data-testid="person-dialog"
      >
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h2 id="person-dialog-heading" className="text-base font-semibold text-ink break-words">{person.name}</h2>
            <p className="text-xs text-ink-muted break-all">{state === 'profile' ? 'Profil ohne Anmeldung' : person.email}</p>
            {/* Auch bei Profilen: Abhaken am Display zählt als aktiv. */}
            <p className="text-xs text-ink-muted mt-1">{formatLastActive(person.lastActiveAt)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Schließen" className="shrink-0 w-11 h-11 -mt-2 -mr-2 flex items-center justify-center text-ink-faint hover:text-ink text-lg leading-none">✕</button>
        </div>

        {/* Bewusst ohne "neu" oder "wartet": Ob die Person sich gerade erst
            registriert hat oder vor der ersten Anmeldung gesperrt wurde, ist
            nicht zu unterscheiden (siehe accessState). */}
        {state === 'pending' && (
          <div className="space-y-2">
            <p className="text-sm text-ink-muted">{person.name} hat keinen Zugriff auf die App und war noch nie angemeldet. So sieht eine neue Registrierung aus, bis du sie freischaltest.</p>
            <Button variant="primary" className="w-full min-h-11" onClick={() => onToggleApprove(person.id)} data-testid="toggle-approve">Freischalten</Button>
          </div>
        )}

        {state !== 'profile' && (
          <fieldset>
            <legend className="text-sm font-semibold text-ink mb-2">Rolle</legend>
            <div className="flex gap-2">
              <button type="button" aria-pressed={!isAdmin} onClick={() => { if (isAdmin) onToggleRole(person.id) }} className={roleButton(!isAdmin)} data-testid="role-member">Mitglied</button>
              <button type="button" aria-pressed={isAdmin} onClick={() => { if (!isAdmin) onToggleRole(person.id) }} className={roleButton(isAdmin)} data-testid="role-admin">Admin</button>
            </div>
            <p className="text-xs text-ink-muted mt-2">Admins verwalten Aufgaben, Personen und Anbindungen.</p>
          </fieldset>
        )}

        {(state === 'active' || state === 'locked') && (
          <div className="flex items-center gap-3 border-t border-outline pt-4">
            <div className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-ink">Darf sich anmelden</span>
              <p className="text-xs text-ink-muted mt-0.5">
                {person.approved
                  ? `Aus: ${person.name} wird sofort abgemeldet und kommt nicht mehr in die App.`
                  : `${person.name} ist gesperrt. An: Die Anmeldung ist wieder möglich.`}
              </p>
            </div>
            <Switch checked={person.approved} onChange={() => onToggleApprove(person.id)} aria-label="Darf sich anmelden" data-testid="toggle-approve" />
          </div>
        )}

        <Button variant="secondary" className="w-full min-h-11" onClick={onClose}>Schließen</Button>

        {/* Löschen liegt abgesetzt ganz unten und fragt nach. */}
        <div className="border-t border-outline pt-2">
          <Button variant="dangerGhost" className="w-full min-h-11" onClick={() => onDelete(person.id)} data-testid="delete-user">Person löschen</Button>
        </div>
      </div>
    </div>
  )
}
