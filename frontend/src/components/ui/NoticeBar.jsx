import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { CircleAlert, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useCurrentNotices, useNotice } from '../../context/NoticeContext.jsx'

// Mehr passen am Handy nicht über die Navigation, ohne die Liste zu verdecken.
const MAX_SHOWN = 2

// Zeigt die Meldungen aus NoticeContext über der Navigation. Sie verschwinden
// nicht von selbst nach einer Zeit: Wer langsam liest oder gerade wegschaut,
// verpasste sie sonst. Sie gehen, wenn dieselbe Sache noch einmal versucht
// wird, beim Wechsel der Ansicht oder über das Kreuz.
export default function NoticeBar() {
  const notices = useCurrentNotices()
  const { clearAll } = useNotice()
  const { pathname, search } = useLocation()
  const { user, pausedUntil } = useAuth()
  // Ohne Anmeldung keine Namen aus dem Haushalt: Eine Anfrage kann noch nach
  // dem Abmelden scheitern. Und der ganzseitige Hinweis zur Pause
  // (SessionPaused) sagt schon, was los ist.
  const muted = !user || pausedUntil !== null
  const visible = notices.length > 0 && !muted

  useEffect(() => { clearAll() }, [pathname, search, clearAll])
  // Auch was währenddessen noch eintrifft, soll danach nicht auftauchen.
  useEffect(() => { if (muted && notices.length) clearAll() }, [muted, notices, clearAll])

  function close() {
    const { trigger } = notices.at(-1)
    clearAll()
    // Gibt es den Auslöser nicht mehr, nimmt die Navigation den Fokus, damit
    // er nicht verloren geht. Ohne preventScroll spränge die Seite dorthin
    // zurück, obwohl man inzwischen woanders liest.
    const usable = trigger?.isConnected && trigger !== document.body
    const target = usable ? trigger : document.querySelector('nav [aria-current="page"]')
    target?.focus({ preventScroll: true })
  }

  // Die Meldung schwebt über dem Seitenende. Solange sie dasteht, ist die
  // Seite um ihre Höhe länger, damit sich auch der unterste Knopf darüber
  // hinausschieben lässt.
  const barRef = useRef(null)
  const textRef = useRef(null)
  // Mit großer Schrift und langen Namen füllten die Meldungen den ganzen
  // Bildschirm, samt Kreuz außerhalb. Deshalb endet der Text bei knapp der
  // halben Höhe und scrollt; dann braucht er auch die Tastatur.
  const [scrolls, setScrolls] = useState(false)
  useLayoutEffect(() => {
    // Nicht erst zurücksetzen und dann messen: Am Seitenende spränge die Seite.
    document.body.style.paddingBottom = visible ? `${barRef.current.offsetHeight + 8}px` : ''
    const text = textRef.current
    setScrolls(visible && text.scrollHeight > text.clientHeight + 1)
    if (visible) text.scrollTop = text.scrollHeight // die neueste steht unten
  }, [visible, notices])
  useLayoutEffect(() => () => { document.body.style.paddingBottom = '' }, [])

  const shown = notices.slice(-MAX_SHOWN)
  const more = notices.length - shown.length
  // Meist ist es für alle derselbe Grund (kein Netz); dann genügt er einmal.
  const sameReason = shown.every(n => n.reason === shown[0].reason)

  return (
    <div ref={barRef} className={visible ? 'pointer-events-auto flex w-full max-w-md items-start gap-2 bg-danger-container text-on-danger-container border border-danger rounded-card pl-4 pr-1 py-1 shadow-e2' : undefined} data-testid="notice">
      {visible && <CircleAlert aria-hidden="true" className="mt-3 h-5 w-5 shrink-0" />}
      {/* Der Bereich steht immer im Dokument, auch leer: Screenreader lesen
          eine Meldung nur zuverlässig vor, wenn sie in einen schon bekannten
          Bereich kommt. Das Kreuz liegt außerhalb, sonst läse er es mit vor.
          `aria-live` statt role="alert": Es wirkt gleich, aber ein leerer
          Bereich mit dieser Rolle stünde auf jeder Seite als Warnung da. */}
      <div
        ref={textRef}
        className={visible ? 'flex-1 min-w-0 max-h-[45dvh] overflow-y-auto' : undefined}
        {...(scrolls ? { tabIndex: 0, role: 'group', 'aria-label': 'Text der Meldung' } : {})}
      >
        <div aria-live="assertive" aria-atomic="true" className={visible ? 'py-2 text-sm break-words' : undefined}>
          {visible && (
            <>
              {shown.map(n => (
                <div key={n.key}>
                  <p className="font-medium">{n.text}</p>
                  {!sameReason && n.reason && <p>{n.reason}</p>}
                </div>
              ))}
              {more > 0 && <p>{more === 1 ? 'Eine weitere Änderung hat auch nicht geklappt.' : `${more} weitere Änderungen haben auch nicht geklappt.`}</p>}
              {sameReason && shown[0].reason && <p>{shown[0].reason}</p>}
            </>
          )}
        </div>
      </div>
      {visible && (
        <button type="button" onClick={close} aria-label="Meldung schließen" title="Meldung schließen" className="shrink-0 w-11 h-11 flex items-center justify-center rounded-control">
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      )}
    </div>
  )
}
