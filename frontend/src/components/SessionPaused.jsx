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
export default function SessionPaused({ until, reason = 'limit', midSession = false, checking = false, onRetry }) {
  const navigate = useNavigate()
  const heading = useRef(null)
  const trying = useRef(false)
  const [stillUnreachable, setStillUnreachable] = useState(false)
  const [slowCheck, setSlowCheck] = useState(false)
  const unreachable = reason === 'unreachable'
  const latestReason = useRef(reason)
  latestReason.current = reason
  const Icon = unreachable ? WifiOff : Hourglass

  // Tritt die Pause mitten in der Nutzung ein, verschwindet das Element, das
  // den Fokus hatte. Ohne neuen Fokus stünden Tastatur und Screenreader im
  // Leeren; die Überschrift sagt, was los ist. Dasselbe gilt, wenn der Anlass
  // wechselt: Dann steht an der Stelle des Knopfes ein anderer, und ein
  // zweiter Tipp träfe sonst den falschen.
  useEffect(() => {
    heading.current?.focus()
    setStillUnreachable(false)
  }, [reason])

  // Ein Versuch dauert meist nur einen Augenblick. Erst wenn er sich zieht
  // (hängende Verbindung), steht das da; sonst flackerte der Text.
  useEffect(() => {
    if (!checking) { setSlowCheck(false); return }
    const timer = setTimeout(() => setSlowCheck(true), 500)
    return () => clearTimeout(timer)
  }, [checking])

  // Der Knopf bleibt bedienbar (ein gesperrter Knopf verlöre den Fokus);
  // doppelte Tipps laufen ins Leere. Gelingt der Versuch, verschwindet der
  // Hinweis. Steht er danach noch da, sagt er das auch, sonst wirkte der
  // Knopf wie tot.
  async function tryNow() {
    if (trying.current) return
    trying.current = true
    setStillUnreachable(false)
    await onRetry()
    trying.current = false
    // Nur wenn der Hinweis noch dasteht und sein Anlass derselbe geblieben ist.
    if (heading.current && latestReason.current === 'unreachable') setStillUnreachable(true)
  }

  function unreachableStatus() {
    if (slowCheck) return 'Verbindung wird geprüft …'
    if (stillUnreachable) return 'Der Server ist noch nicht erreichbar. Die App versucht es von selbst wieder.'
    return 'Die App versucht es von selbst wieder.'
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
              <p>{unreachableStatus()}</p>
            </div>
          ) : (
            <div role="status" className="space-y-2 text-sm text-ink">
              <p>Die App hat gerade sehr viele Anfragen aus eurem Netz bekommen und macht deshalb eine kurze Pause. Warst du angemeldet, bleibst du es.</p>
              {/* Was im Moment der Pause unterwegs war, holt die App nicht nach. */}
              {midSession && <p>Hast du gerade etwas geändert, sieh danach kurz nach, ob es gespeichert ist.</p>}
              <p>{resumeText(until)}</p>
            </div>
          )}
          {/* Eigene Schlüssel: Beim Wechsel des Anlasses entsteht ein neuer Knopf,
              statt dass der alte unter dem Finger seine Bedeutung ändert. */}
          {unreachable ? (
            <div className="space-y-2">
              <Button key="retry" variant="primary" className="w-full min-h-11" onClick={tryNow}>
                Erneut versuchen
              </Button>
              {/* Erst nach einem eigenen Fehlversuch: Antwortet nur die
                  Sitzungserneuerung nicht, käme sonst niemand zur Anmeldung. */}
              {stillUnreachable && (
                <Button variant="ghost" className="w-full min-h-11" onClick={() => navigate('/login')}>
                  Zur Anmeldung
                </Button>
              )}
            </div>
          ) : (
            <Button key="login" variant="secondary" className="w-full min-h-11" onClick={() => navigate('/login')}>
              Stattdessen neu anmelden
            </Button>
          )}
        </div>
      </main>
    </div>
  )
}
