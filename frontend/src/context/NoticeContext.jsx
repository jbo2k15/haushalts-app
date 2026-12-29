import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { AppError } from '../api/client.js'

// Rückmeldung, wenn eine Alltagsaktion scheitert (Abhaken, Menge ändern, ein
// Schalter). Solche Aktionen wirken sofort und fragen nicht nach (DESIGN.md,
// Bedienmuster 7); scheitern sie, springt die Anzeige zurück. Ohne Meldung
// sähe das aus, als hätte man nicht richtig getippt. Ein Dialog wäre dafür zu
// viel, deshalb eine kurze Meldung über der Navigation (ui/NoticeBar.jsx).
//
// Jede Meldung gehört über ihren Schlüssel zu einer Sache (`task:<id>`,
// `item:<id>`, …). Weggeräumt wird nur sie: Wer zügig drei Aufgaben abhakt,
// soll erfahren, dass die erste gescheitert ist, auch wenn die zweite klappt.
//
// Zwei Kontexte, damit eine Meldung nur die Anzeige neu zeichnet und nicht
// jede Zeile, die eine auslösen könnte.
const NoticeActions = createContext({ attempt: async () => false, show: () => {}, clear: () => {}, clearAll: () => {} })
const NoticeState = createContext([])

export function NoticeProvider({ children }) {
  const [notices, setNotices] = useState([]) // [{ key, text, reason, trigger }], neueste zuletzt

  const clear = useCallback(key => {
    setNotices(current => (current.some(n => n.key === key) ? current.filter(n => n.key !== key) : current))
  }, [])

  const clearAll = useCallback(() => setNotices(current => (current.length ? [] : current)), [])

  // `text` sagt, was nicht geklappt hat. Den Grund nennt die Meldung nur, wenn
  // er aus der App stammt (AppError); andere Fehler tragen englische Texte.
  // `yieldTo: true`: nur zeigen, wenn sonst nichts dasteht. Scheitert erst die
  // Aktion und dann auch das Nachladen, ist die Aktion wichtiger.
  const show = useCallback((key, text, err, { yieldTo = false, trigger = document.activeElement } = {}) => {
    const next = { key, text, reason: err instanceof AppError ? err.message : null, trigger }
    setNotices(current => {
      const others = current.filter(n => n.key !== key)
      return yieldTo && others.length ? current : [...others, next]
    })
  }, [])

  // Führt eine Aktion aus und meldet, wenn sie scheitert. Gibt true zurück,
  // wenn sie geklappt hat. Räumt vorher die eigene Meldung weg: Wer es noch
  // einmal versucht, soll die alte nicht für das neue Ergebnis halten.
  const attempt = useCallback(async (key, text, action) => {
    clear(key)
    // Vor der Aktion merken: Die Ansicht wechselt sofort und kann das
    // Bedienelement währenddessen kurz austauschen.
    const trigger = document.activeElement
    try {
      await action()
      return true
    } catch (err) {
      show(key, text, err, { trigger })
      return false
    }
  }, [clear, show])

  const actions = useMemo(() => ({ attempt, show, clear, clearAll }), [attempt, show, clear, clearAll])

  return (
    <NoticeActions.Provider value={actions}>
      <NoticeState.Provider value={notices}>{children}</NoticeState.Provider>
    </NoticeActions.Provider>
  )
}

export const useNotice = () => useContext(NoticeActions)
export const useCurrentNotices = () => useContext(NoticeState)
