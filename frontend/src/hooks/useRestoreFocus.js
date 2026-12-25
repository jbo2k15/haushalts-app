import { useEffect, useRef } from 'react'

// Gibt beim Schließen eines Dialogs den Fokus an das Element zurück, das ihn
// geöffnet hat (WCAG 2.4.3). Ohne das landet der Fokus am Seitenanfang, und
// wer mit Tastatur oder Screenreader arbeitet, muss sich von vorn zur Stelle
// zurückarbeiten, an der er gerade war.
export function useRestoreFocus(active) {
  const openerRef = useRef(null)

  // Schon beim Rendern merken, nicht erst im Effekt: Ein Feld mit autoFocus im
  // Dialog hat den Fokus beim ersten Effekt bereits an sich gezogen.
  if (!active) openerRef.current = null
  else if (openerRef.current === null) openerRef.current = document.activeElement

  useEffect(() => {
    if (!active) return
    const opener = openerRef.current
    return () => {
      // Der Auslöser kann inzwischen weg sein (gelöschte Zeile, neu geladene
      // Liste); dann bleibt es beim Verhalten des Browsers.
      if (opener && opener !== document.body && opener.isConnected) opener.focus()
    }
  }, [active])
}
