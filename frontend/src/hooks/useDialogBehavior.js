import { useEffect, useRef } from 'react'
import { useBodyScrollLock } from './useBodyScrollLock.js'
import { useRestoreFocus } from './useRestoreFocus.js'

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'

// Gemeinsames Verhalten fuer einfache Dialoge: Escape schliesst, die Seite
// darunter scrollt nicht mit (wie im Bearbeiten-Dialog der Verwaltung und im
// ConfirmDialog), und nach dem Schliessen liegt der Fokus wieder auf dem
// Element, das den Dialog geoeffnet hat.
//
// Mit `dialogRef` (Element des Dialogs, mit tabIndex={-1}) übernimmt der
// Dialog außerdem den Fokus beim Öffnen und hält ihn: Tab läuft im Dialog im
// Kreis, statt in die verdeckte Seite dahinter zu wandern. Der Listener hängt
// am Dialog selbst, damit eine darüber liegende Rückfrage (ConfirmDialog)
// ihren eigenen Fokus behält.
export function useDialogBehavior(active, onClose, dialogRef) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useBodyScrollLock(active)
  useRestoreFocus(active)
  useEffect(() => {
    if (!active) return
    function handleKeyDown(event) {
      if (event.key === 'Escape') onCloseRef.current?.()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [active])

  useEffect(() => {
    const el = dialogRef?.current
    if (!active || !el) return
    // Ein Feld mit autoFocus hat den Fokus schon; sonst nimmt ihn der Dialog.
    if (!el.contains(document.activeElement)) el.focus()
    function trapTab(event) {
      if (event.key !== 'Tab') return
      const items = [...el.querySelectorAll(FOCUSABLE)].filter(node => !node.disabled && node.getClientRects().length > 0)
      if (items.length === 0) { event.preventDefault(); return }
      const first = items[0]
      const last = items[items.length - 1]
      const current = document.activeElement
      if (event.shiftKey && (current === first || current === el)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && current === last) { event.preventDefault(); first.focus() }
    }
    el.addEventListener('keydown', trapTab)
    return () => el.removeEventListener('keydown', trapTab)
  }, [active, dialogRef])
}
