import Card from '../ui/Card.jsx'
import Disclosure from '../ui/Disclosure.jsx'
import UsersSection from './UsersSection.jsx'
import { accessState } from './UsersTab.jsx'
import ReminderTimesSection from './ReminderTimesSection.jsx'
import FairnessAdminSection from '../fairness/FairnessAdminSection.jsx' // Fairness-Statistik
import { useFairnessConfig } from '../fairness/useFairnessConfig.js' // Fairness-Statistik
import { describeReminderTimes } from '../../lib/reminderTimes.js'
import { statusText } from './constants.js'

// Reiter "Haushalt" der Verwaltung: alles, was für alle Personen gilt und
// früher in den persönlichen Einstellungen stand (DESIGN.md, Bedienmuster 1).
export default function HouseholdTab({
  users, usersStatus, currentUserId, onUsersChanged,
  registrationEnabled, onRegistrationChanged,
  reminderTimes, reminderTimesStatus, onReminderTimesSaved,
  openSection, onToggleSection,
}) {
  const fairness = useFairnessConfig()
  const people = users.filter(u => u.kind !== 'profile')
  const waiting = people.filter(u => accessState(u) === 'waiting').length
  const locked = people.filter(u => accessState(u) === 'locked').length

  const usersSummary = usersStatus !== 'ok' ? statusText(usersStatus) : [
    people.length === 1 ? '1 Person' : `${people.length} Personen`,
    waiting > 0 && (waiting === 1 ? '1 wartet' : `${waiting} warten`),
    locked > 0 && `${locked} gesperrt`,
    registrationEnabled === null ? null : `Registrierung ${registrationEnabled ? 'an' : 'aus'}`,
  ].filter(Boolean).join(' · ')

  const section = id => ({ id, open: openSection === id, onToggle: () => onToggleSection(id) })

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">Alles hier gilt für den ganzen Haushalt.</p>
      <Card className="overflow-hidden">
        <Disclosure {...section('personen')} title="Personen" summary={usersSummary}>
          {usersStatus === 'error' && <p role="alert" className="text-sm text-danger">Die Personen konnten nicht geladen werden. Bitte die Seite neu laden.</p>}
          <UsersSection
            users={users}
            currentUserId={currentUserId}
            registrationEnabled={registrationEnabled}
            onRegistrationChanged={onRegistrationChanged}
            onChanged={onUsersChanged}
          />
        </Disclosure>
        <Disclosure
          {...section('erinnerungszeiten')}
          title="Erinnerungszeiten"
          summary={reminderTimes ? `Erinnert wird ${describeReminderTimes(reminderTimes)}` : statusText(reminderTimesStatus)}
        >
          {reminderTimes
            ? <ReminderTimesSection value={reminderTimes} onSaved={onReminderTimesSaved} />
            : <p role={reminderTimesStatus === 'error' ? 'alert' : undefined} className="text-sm text-ink-muted">{reminderTimesStatus === 'error' ? 'Die Erinnerungszeiten konnten nicht geladen werden. Bitte die Seite neu laden.' : 'Lädt …'}</p>}
        </Disclosure>
        {fairness?.enabled && (
          <Disclosure {...section('fairness')} title="Fairness-Statistik" summary="Zählweise, Freigaben und Urlaubszeiten nachtragen">
            <FairnessAdminSection currentUserId={currentUserId} hideHeading />
          </Disclosure>
        )}
      </Card>
    </div>
  )
}
