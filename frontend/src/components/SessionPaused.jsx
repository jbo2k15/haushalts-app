import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { Hourglass } from 'lucide-react'
import Button from './ui/Button.jsx'

// Unter einer Minute lohnt keine Uhrzeit; sie wäre beim Lesen schon vorbei.
function resumeText(until) {
  if (until - Date.now() < 60 * 1000) return 'Gleich geht es von selbst weiter.'
  const time = new Date(until).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return `Um ${time} Uhr geht es von selbst weiter.`
}

// Ganzseitiger Hinweis, solange der Server die Sitzungserneuerung nicht
// annimmt (Anfragegrenze, siehe api/client.js). Steht an der Stelle der
// eigentlichen Ansicht. Ob eine Sitzung besteht, weiß die App in diesem Moment
// nicht (der Server zählt, bevor er die Sitzung prüft); der Text verspricht
// deshalb nur, dass eine bestehende Anmeldung bleibt. Wer nicht warten will
// oder gar nicht angemeldet war, kommt über den Knopf zur Anmeldung; die hat
// eine eigene Grenze und bringt ein frisches Token mit. Den Seitentitel setzt
// usePageTitle.
export default function SessionPaused({ until }) {
  const navigate = useNavigate()
  const heading = useRef(null)

  // Tritt die Pause mitten in der Nutzung ein, verschwindet das Element, das
  // den Fokus hatte. Ohne neuen Fokus stünden Tastatur und Screenreader im
  // Leeren; die Überschrift sagt, was los ist.
  useEffect(() => { heading.current?.focus() }, [])

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4">
      <main className="w-full max-w-sm">
        <div className="bg-surface-container rounded-card border border-outline p-6 text-center space-y-4">
          <Hourglass aria-hidden="true" className="mx-auto h-8 w-8 text-ink-muted" />
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-ink focus:outline-hidden">Einen Moment bitte</h1>
          <div role="status" className="space-y-2 text-sm text-ink">
            <p>Die App hat gerade sehr viele Anfragen aus eurem Netz bekommen und macht deshalb eine kurze Pause. Warst du angemeldet, bleibst du es.</p>
            <p>{resumeText(until)}</p>
          </div>
          <Button variant="secondary" className="w-full min-h-11" onClick={() => navigate('/login')}>
            Stattdessen neu anmelden
          </Button>
        </div>
      </main>
    </div>
  )
}
