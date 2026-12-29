import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { CircleAlert, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useCurrentNotice, useNotice } from '../../context/NoticeContext.jsx'

// Zeigt die Meldung aus NoticeContext über der Navigation. Sie verschwindet
// nicht von selbst nach einer Zeit: Wer langsam liest oder gerade wegschaut,
// verpasste sie sonst. Sie geht beim nächsten Versuch, beim Wechsel der
// Ansicht oder über das Kreuz.
export default function NoticeBar() {
  const notice = useCurrentNotice()
  const { clear } = useNotice()
  const { pathname } = useLocation()
  const { pausedUntil } = useAuth()
  const paused = pausedUntil !== null

  useEffect(() => { clear() }, [pathname, clear])
  // Der ganzseitige Hinweis zur Pause (SessionPaused) sagt schon, was los ist.
  // Auch was während der Pause noch eintrifft, soll danach nicht auftauchen.
  useEffect(() => { if (paused && notice) clear() }, [paused, notice, clear])

  function close() {
    const { trigger } = notice
    clear()
    if (trigger?.isConnected) trigger.focus()
  }

  const visible = notice !== null && !paused

  // Die Meldung schwebt über dem Seitenende. Solange sie dasteht, ist die
  // Seite um ihre Höhe länger, damit sich auch der unterste Knopf darüber
  // hinausschieben lässt.
  const barRef = useRef(null)
  const noticeId = notice?.id
  useLayoutEffect(() => {
    if (!visible) return
    const { style } = document.body
    const before = style.paddingBottom
    style.paddingBottom = `${barRef.current.offsetHeight + 8}px`
    return () => { style.paddingBottom = before }
  }, [visible, noticeId])

  return (
    <div ref={barRef} className={visible ? 'pointer-events-auto flex w-full max-w-md items-start gap-2 bg-danger-container text-on-danger-container border border-danger rounded-card pl-4 pr-1 py-1 shadow-e2' : undefined} data-testid="notice">
      {visible && <CircleAlert aria-hidden="true" className="mt-3 h-5 w-5 shrink-0" />}
      {/* Der Bereich steht immer im Dokument, auch leer: Screenreader lesen
          eine Meldung nur zuverlässig vor, wenn sie in einen schon bekannten
          Bereich kommt. Das Kreuz liegt außerhalb, sonst läse er es mit vor.
          `aria-live` statt role="alert": Es wirkt gleich, aber ein leerer
          Bereich mit dieser Rolle stünde auf jeder Seite als Warnung da. */}
      <div aria-live="assertive" aria-atomic="true" className={visible ? 'flex-1 min-w-0 py-2 text-sm break-words' : undefined}>
        {visible && (
          <div key={notice.id}>
            <p className="font-medium">{notice.text}</p>
            {notice.reason && <p>{notice.reason}</p>}
          </div>
        )}
      </div>
      {visible && (
        <button type="button" onClick={close} aria-label="Meldung schließen" title="Meldung schließen" className="shrink-0 w-11 h-11 flex items-center justify-center rounded-control">
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      )}
    </div>
  )
}
