import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Hourglass, WifiOff } from 'lucide-react'
import Button from './ui/Button.jsx'

// Unter einer Minute lohnt keine Uhrzeit; sie wäre beim Lesen schon vorbei.
function resumeText(until) {
  if (until - Date.now() < 60 * 1000) return 'Gleich geht es von selbst weiter.'
  const time = new Date(until).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return `Um ${time} Uhr geht es von selbst weiter.`
}

// Ganzseitiger Hinweis, solange offen ist, ob eine Sitzung besteht. Steht an
// der Stelle der eigentlichen Ansicht. Zwei Anlässe (`reason`):
// - 'limit': Der Server nimmt die Sitzungserneuerung wegen der Anfragegrenze
//   gerade nicht an (siehe api/client.js). Wer nicht warten will oder gar
//   nicht angemeldet war, kommt über den Knopf zur Anmeldung; die hat eine
//   eigene Grenze und bringt ein frisches Token mit.
// - 'unreachable': Der Server war beim Öffnen der App nicht zu erreichen
//   (Funkloch, Deploy). Eine Anmeldung ginge dann auch nicht; der Knopf
//   versucht es deshalb sofort noch einmal.
// Ob eine Sitzung besteht, weiß die App in beiden Fällen nicht; der Text
// verspricht deshalb nur, dass eine bestehende Anmeldung bleibt. Den
// Seitentitel setzt usePageTitle.
export default function SessionPaused({ until, reason = 'limit', midSession = false, onRetry }) {
  const navigate = useNavigate()
  const heading = useRef(null)
  const trying = useRef(false)
  const [stillOffline, setStillOffline] = useState(false)
  const unreachable = reason === 'unreachable'
  const Icon = unreachable ? WifiOff : Hourglass

  // Tritt die Pause mitten in der Nutzung ein, verschwindet das Element, das
  // den Fokus hatte. Ohne neuen Fokus stünden Tastatur und Screenreader im
  // Leeren; die Überschrift sagt, was los ist.
  useEffect(() => { heading.current?.focus() }, [])

  // Der Knopf bleibt bedienbar (ein gesperrter Knopf verlöre den Fokus);
  // doppelte Tipps laufen ins Leere. Gelingt der Versuch, verschwindet der
  // Hinweis. Steht er danach noch da, sagt er das auch, sonst wirkte der
  // Knopf wie tot.
  async function tryNow() {
    if (trying.current) return
    trying.current = true
    setStillOffline(false)
    await onRetry()
    trying.current = false
    if (heading.current) setStillOffline(true)
  }

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4">
      <main className="w-full max-w-sm">
        <div className="bg-surface-container rounded-card border border-outline p-6 text-center space-y-4">
          <Icon aria-hidden="true" className="mx-auto h-8 w-8 text-ink-muted" />
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-ink focus:outline-hidden">
            {unreachable ? 'Server nicht erreichbar' : 'Einen Moment bitte'}
          </h1>
          {unreachable ? (
            <div role="status" className="space-y-2 text-sm text-ink">
              <p>Bitte überprüfe deine Internetverbindung. Warst du angemeldet, bleibst du es.</p>
              <p>{stillOffline ? 'Noch keine Verbindung. ' : ''}Die App versucht es von selbst wieder.</p>
            </div>
          ) : (
            <div role="status" className="space-y-2 text-sm text-ink">
              <p>Die App hat gerade sehr viele Anfragen aus eurem Netz bekommen und macht deshalb eine kurze Pause. Warst du angemeldet, bleibst du es.</p>
              {/* Was im Moment der Pause unterwegs war, holt die App nicht nach. */}
              {midSession && <p>Hast du gerade etwas geändert, sieh danach kurz nach, ob es gespeichert ist.</p>}
              <p>{resumeText(until)}</p>
            </div>
          )}
          {unreachable ? (
            <Button variant="primary" className="w-full min-h-11" onClick={tryNow}>
              Erneut versuchen
            </Button>
          ) : (
            <Button variant="secondary" className="w-full min-h-11" onClick={() => navigate('/login')}>
              Stattdessen neu anmelden
            </Button>
          )}
        </div>
      </main>
    </div>
  )
}
