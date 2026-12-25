import { forwardRef } from 'react'

// Basis-Button (Redesign, Phase 0). Vereinheitlicht die bisher pro Stelle
// kopierten Button-Klassen. Varianten mappen auf die semantischen Tokens
// aus index.css. forwardRef, damit z. B. ConfirmDialog den Button fokussieren
// kann. active:opacity-70 gibt auf dem Touchscreen eine sichtbare Rueckmeldung
// beim Antippen (Hover gibt es dort nicht).
const VARIANTS = {
  primary: 'bg-primary text-on-primary',
  secondary: 'bg-transparent text-ink border border-outline-strong hover:bg-surface-container-high',
  ghost: 'bg-transparent text-ink hover:bg-surface-container-high',
  danger: 'bg-danger text-on-danger',
  // Ruhiger Löschen-Knopf im Bearbeiten-Dialog (DESIGN.md, Bedienmuster 4):
  // rot beschriftet, aber nicht gefüllt. `ghost` mit `text-danger` genügt
  // nicht, weil die Textfarbe der Variante gewinnt.
  dangerGhost: 'bg-transparent text-danger hover:bg-danger-container',
}

const SIZES = {
  md: 'px-4 py-2 text-sm',
  lg: 'px-4 py-2.5 text-sm',
}

const Button = forwardRef(function Button({ variant = 'secondary', size = 'md', className = '', type = 'button', ...props }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={`rounded-control font-medium transition active:opacity-70 disabled:opacity-40 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...props}
    />
  )
})

export default Button
