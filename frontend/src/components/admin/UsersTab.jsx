import Card from '../ui/Card.jsx'
import Badge from '../ui/Badge.jsx'

// Nutzerverwaltung: Liste mit Rollen-/Freischalt-/Lösch-Aktionen. Reines
// Präsentations-Component; Bestätigungen und API-Aufrufe liegen in den
// übergebenen Callbacks (UsersSection.jsx, Verwaltung → Haushalt → Personen).
export default function UsersTab({ users, currentUserId, onToggleRole, onToggleApprove, onDeleteUser }) {
  return (
    <Card className="overflow-hidden">
      {users.map(userRecord => {
        // Eigenes Konto: weder Rolle ändern noch sperren noch löschen - der
        // Server lehnt das ab, die Knöpfe wären nur irreführend. Profile
        // (Familien-Display) können weder Admin werden noch gesperrt werden,
        // nur gelöscht.
        const isSelf = userRecord.id === currentUserId
        const isProfile = userRecord.kind === 'profile'
        return (
          <div key={userRecord.id} className="px-4 py-3 border-b border-outline last:border-b-0"
            data-testid="user-row" data-user-email={userRecord.email} data-user-role={userRecord.role} data-user-approved={userRecord.approved}>
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-full bg-primary-container flex items-center justify-center text-on-primary-container font-medium text-sm shrink-0 mt-0.5">
                {userRecord.name[0].toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-ink break-words">{userRecord.name}</p>
                {/* Profile (Familien-Display) haben nur eine technische Platzhalter-Adresse. */}
                <p className="text-xs text-ink-faint break-all">{isProfile ? 'Profil ohne Anmeldung' : userRecord.email}</p>
                <p className="text-xs text-ink-faint mt-0.5">
                  {userRecord.lastActiveAt
                    ? `Zuletzt aktiv: ${new Date(userRecord.lastActiveAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} Uhr`
                    : 'Noch nie aktiv'}
                </p>
              </div>
              <div className="flex gap-2 shrink-0">
                {userRecord.role === 'admin' && <Badge tone="primary" className="px-2 py-1.5">Admin</Badge>}
                {isSelf && <Badge tone="neutral" className="px-2 py-1.5">Du</Badge>}
                {isProfile && <Badge tone="neutral" className="px-2 py-1.5">Profil</Badge>}
                {!isSelf && !isProfile && !userRecord.approved && <Badge tone="warning" className="px-2 py-1.5">Ohne Zugriff</Badge>}
              </div>
            </div>
            {/* Aktionen in einer eigenen Zeile: Neben Name und Adresse war auf
                dem Handy kein Platz, der Name schrumpfte auf einen Buchstaben. */}
            {!isSelf && (
              <div className="flex flex-wrap gap-2 mt-2">
                {!isProfile && (
                  <button
                    onClick={() => onToggleRole(userRecord.id)}
                    data-testid="toggle-role"
                    className="min-h-11 text-xs bg-surface-container-high text-ink-muted px-3 rounded-lg font-medium"
                  >
                    {userRecord.role === 'admin' ? '↓ Nutzer' : '↑ Admin'}
                  </button>
                )}
                {!isProfile && (
                  <button
                    onClick={() => onToggleApprove(userRecord.id)}
                    data-testid="toggle-approve"
                    className={`min-h-11 text-xs px-3 rounded-lg font-medium ${userRecord.approved ? 'bg-danger-container text-on-danger-container' : 'bg-success-container text-on-success-container'}`}
                  >
                    {userRecord.approved ? 'Sperren' : 'Freischalten'}
                  </button>
                )}
                <button
                  onClick={() => onDeleteUser(userRecord.id)}
                  data-testid="delete-user"
                  className="min-h-11 text-xs bg-danger-container text-on-danger-container px-3 rounded-lg font-medium ml-auto"
                >
                  Löschen
                </button>
              </div>
            )}
          </div>
        )
      })}
    </Card>
  )
}
