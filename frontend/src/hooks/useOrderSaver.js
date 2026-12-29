import { useCallback, useRef } from 'react'

// Speichert Reihenfolgen nacheinander, nie zwei zugleich. Jeder Zug schickt die
// ganze Reihenfolge, deshalb zählt nur der jüngste: Was beim Warten überholt
// wurde, geht gar nicht erst hinaus, und der Fehler eines überholten Zuges ist
// keiner, solange der neuere ankommt. Liefen die Anfragen nebeneinander,
// entschiede ihre Laufzeit, welche Reihenfolge am Ende gespeichert ist.
//
// Gibt true zurück, wenn dieser Zug gespeichert und noch der jüngste ist, und
// false, wenn ihn ein neuerer überholt hat; dann kümmert sich der um alles
// Weitere. Wirft nur, wenn der jüngste Zug scheitert.
export function useOrderSaver() {
  const latest = useRef(0)
  const queue = useRef(Promise.resolve())
  return useCallback(send => {
    const mine = ++latest.current
    const isLatest = () => latest.current === mine
    const result = queue.current.then(async () => {
      if (!isLatest()) return false
      try {
        await send()
      } catch (err) {
        if (isLatest()) throw err
      }
      return isLatest()
    })
    queue.current = result.catch(() => {})
    return result
  }, [])
}
