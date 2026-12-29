import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { AppError } from '../api/client.js'

// Rückmeldung, wenn eine Alltagsaktion scheitert (Abhaken, Menge ändern, ein
// Schalter). Solche Aktionen wirken sofort und fragen nicht nach (DESIGN.md,
// Bedienmuster 7); scheitern sie, springt die Anzeige zurück. Ohne Meldung
// sähe das aus, als hätte man nicht richtig getippt. Ein Dialog wäre dafür zu
// viel, deshalb eine kurze Meldung über der Navigation (ui/NoticeBar.jsx).
//
// Zwei Kontexte, damit eine Meldung nur die Anzeige neu zeichnet und nicht
// jede Zeile, die eine auslösen könnte.
const NoticeActions = createContext({ attempt: async () => false, show: () => {}, clear: () => {} })
const NoticeState = createContext(null)

export function NoticeProvider({ children }) {
  const [notice, setNotice] = useState(null) // { id, text, reason, trigger }
  const nextId = useRef(1)

  const clear = useCallback(() => setNotice(null), [])

  // `text` sagt, was nicht geklappt hat. Den Grund nennt die Meldung nur, wenn
  // er aus der App stammt (AppError); andere Fehler tragen englische Texte.
  // `yieldTo: true`: Eine Meldung, die schon dasteht, bleibt. Scheitert erst
  // die Aktion und dann auch das Nachladen, ist die Aktion wichtiger.
  const show = useCallback((text, err, { yieldTo = false, trigger = document.activeElement } = {}) => {
    const next = {
      id: nextId.current++,
      text,
      reason: err instanceof AppError ? err.message : null,
      // Nach dem Schließen soll der Fokus dorthin zurück, wo er war.
      trigger,
    }
    setNotice(current => (yieldTo && current ? current : next))
  }, [])

  // Führt eine Aktion aus und meldet, wenn sie scheitert. Gibt true zurück,
  // wenn sie geklappt hat. Räumt vorher auf: Wer es noch einmal versucht, soll
  // nicht die alte Meldung für das neue Ergebnis halten.
  const attempt = useCallback(async (text, action) => {
    clear()
    // Vor der Aktion merken: Die Ansicht wechselt sofort und kann das
    // Bedienelement währenddessen kurz austauschen.
    const trigger = document.activeElement
    try {
      await action()
      return true
    } catch (err) {
      show(text, err, { trigger })
      return false
    }
  }, [clear, show])

  const actions = useMemo(() => ({ attempt, show, clear }), [attempt, show, clear])

  return (
    <NoticeActions.Provider value={actions}>
      <NoticeState.Provider value={notice}>{children}</NoticeState.Provider>
    </NoticeActions.Provider>
  )
}

export const useNotice = () => useContext(NoticeActions)
export const useCurrentNotice = () => useContext(NoticeState)
