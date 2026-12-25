import Card from '../ui/Card.jsx'
import Disclosure from '../ui/Disclosure.jsx'
import UsersSection from './UsersSection.jsx'
import ReminderTimesSection from './ReminderTimesSection.jsx'
import FairnessAdminSection from '../fairness/FairnessAdminSection.jsx' // Fairness-Statistik
import { useFairnessConfig } from '../fairness/useFairnessConfig.js'
import { describeReminderTimes } from '../../lib/reminderTimes.js'

// Reiter "Haushalt" der Verwaltung: alles, was für alle Personen gilt und
// früher in den persönlichen Einstellungen stand (DESIGN.md, Bedienmuster 1).
export default function HouseholdTab({
  users, currentUserId, onUsersChanged,
  registrationEnabled, onRegistrationChanged,
  reminderTimes, onReminderTimesSaved,
  openSection, onToggleSection,
}) {
  const fairness = useFairnessConfig()
  const people = users.filter(u => u.kind !== 'profile')
  const waiting = people.filter(u => !u.approved).length

  const usersSummary = [
    people.length === 1 ? '1 Person' : `${people.length} Personen`,
    waiting > 0 && `${waiting} ohne Zugriff`,
    registrationEnabled === null ? null : `Registrierung ${registrationEnabled ? 'an' : 'aus'}`,
  ].filter(Boolean).join(' · ')

  const section = id => ({ id, open: openSection === id, onToggle: () => onToggleSection(id) })

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">Alles hier gilt für den ganzen Haushalt.</p>
      <Card className="overflow-hidden">
        <Disclosure {...section('personen')} title="Personen" summary={usersSummary}>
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
          summary={reminderTimes ? `Erinnert wird ${describeReminderTimes(reminderTimes)}` : ''}
        >
          {reminderTimes && <ReminderTimesSection value={reminderTimes} onSaved={onReminderTimesSaved} />}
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
