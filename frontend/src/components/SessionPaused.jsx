import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { Hourglass } from 'lucide-react'
import Button from './ui/Button.jsx'

const TITLE = 'Einen Moment bitte – Haushalt'

// Unter einer Minute lohnt keine Uhrzeit; sie wäre beim Lesen schon vorbei.
function resumeText(until) {
  if (until - Date.now() < 60 * 1000) return 'Gleich geht es von selbst weiter.'
  const time = new Date(until).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return `Um ${time} Uhr geht es von selbst weiter.`
}

// Ganzseitiger Hinweis, solange der Server die Sitzungserneuerung nicht
// annimmt (Anfragegrenze, siehe api/client.js). Steht an der Stelle der
// eigentlichen Ansicht: Niemand ist abgemeldet, also auch keine Anmeldeseite.
// Wer nicht warten will, kann sich trotzdem neu anmelden; die Anmeldung hat
// eine eigene Grenze und bringt ein frisches Token mit.
export default function SessionPaused({ until }) {
  const navigate = useNavigate()

  // Eigener Seitentitel, solange der Hinweis steht (WCAG 2.4.2). usePageTitle
  // setzt den Titel nur beim Wechsel der Adresse, die hier gleich bleibt;
  // deshalb danach den vorherigen zurückgeben.
  useEffect(() => {
    const previous = document.title
    document.title = TITLE
    return () => { document.title = previous }
  }, [])

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4">
      <main className="w-full max-w-sm">
        <div className="bg-surface-container rounded-card border border-outline p-6 text-center space-y-4">
          <Hourglass aria-hidden="true" className="mx-auto h-8 w-8 text-ink-muted" />
          <h1 className="text-xl font-semibold text-ink">Einen Moment bitte</h1>
          <div role="status" className="space-y-2 text-sm text-ink">
            <p>Die App hat gerade sehr viele Anfragen aus eurem Netz bekommen und macht deshalb eine kurze Pause. Du bleibst angemeldet.</p>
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
