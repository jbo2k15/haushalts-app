import { ChevronRight } from 'lucide-react'
import Card from '../ui/Card.jsx'
import Badge from '../ui/Badge.jsx'

// Ohne Zugriff ist, wer nicht freigeschaltet ist. War die Person schon einmal
// aktiv, wurde sie sicher gesperrt ('locked'). War sie es nie ('pending'), ist
// es meist eine neue Registrierung, kann aber auch ein Konto sein, das vor der
// ersten Anmeldung gesperrt wurde - ein eigenes Feld dafür gibt es nicht.
// Deshalb behauptet die Oberfläche dort nicht "neu", sondern beschreibt nur,
// was sicher ist.
export function accessState(userRecord) {
  if (userRecord.kind === 'profile') return 'profile'
  if (userRecord.approved) return 'active'
  return userRecord.lastActiveAt ? 'locked' : 'pending'
}

function Avatar({ name }) {
  return (
    <span className="w-9 h-9 rounded-full bg-primary-container flex items-center justify-center text-on-primary-container font-medium text-sm shrink-0" aria-hidden="true">
      {name[0].toUpperCase()}
    </span>
  )
}

// Personenliste: je Person eine ruhige Zeile. Ein Tipp öffnet den Dialog mit
// Rolle, Zugriff und Löschen (PersonDialog.jsx; DESIGN.md, Bedienmuster 4).
// Reines Präsentations-Component; Daten und Aufrufe liegen in UsersSection.jsx.
export default function UsersTab({ users, currentUserId, onOpen }) {
  return (
    <Card className="overflow-hidden">
      {users.map(userRecord => {
        const isSelf = userRecord.id === currentUserId
        const state = accessState(userRecord)
        const sub = state === 'profile' ? 'Profil ohne Anmeldung'
          : state === 'pending' ? 'Noch nie angemeldet'
          : state === 'locked' ? 'Gesperrt'
          : userRecord.email
        const content = (
          <>
            <Avatar name={userRecord.name} />
            {/* Die Kennzeichen stehen in der Zeile des Namens und brechen mit
                um: Rechts daneben blieb auf schmalen Geräten für Name und
                Adresse zu wenig Platz. */}
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-1.5 flex-wrap">
                <span className="text-sm font-medium text-ink break-words">{userRecord.name}</span>
                {userRecord.role === 'admin' && <Badge tone="primary">Admin</Badge>}
                {isSelf && <Badge tone="neutral">Du</Badge>}
                {state === 'profile' && <Badge tone="neutral">Profil</Badge>}
                {(state === 'pending' || state === 'locked') && <Badge tone="warning">Ohne Zugriff</Badge>}
              </span>
              <span className="block text-xs text-ink-muted break-all">{sub}</span>
            </span>
          </>
        )
        const attrs = {
          'data-testid': 'user-row',
          'data-user-email': userRecord.email,
          'data-user-role': userRecord.role,
          'data-user-approved': userRecord.approved,
        }
        // Eigenes Konto: weder Rolle ändern noch sperren noch löschen - der
        // Server lehnt das ab. Deshalb ist die eigene Zeile kein Knopf.
        return isSelf ? (
          <div key={userRecord.id} {...attrs} className="flex items-center gap-3 min-h-16 px-4 py-2.5 border-b border-outline last:border-b-0">
            {content}
            <span className="w-5 shrink-0" aria-hidden="true" />
          </div>
        ) : (
          <button
            key={userRecord.id} type="button" {...attrs} onClick={() => onOpen(userRecord.id)}
            className="w-full flex items-center gap-3 min-h-16 px-4 py-2.5 text-left border-b border-outline last:border-b-0 touch-manipulation hover:bg-surface-container-high"
          >
            {content}
            <ChevronRight aria-hidden="true" size={20} className="shrink-0 text-ink-muted" />
          </button>
        )
      })}
    </Card>
  )
}
