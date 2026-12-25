// Basis-Toggle (Redesign, Phase 0) mit ARIA-Semantik (role="switch" +
// aria-checked). Die sichtbare Bahn ist 44 x 24 px; antippbar sind 44 x 44 px
// (DESIGN.md, Bedienbarkeit). Der negative Rand hält die Zeilenhöhe so, wie
// sie mit der Bahn allein wäre.
export default function Switch({ checked, onChange, className = '', ...props }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className={`group shrink-0 w-11 h-11 -my-2.5 flex items-center rounded-full ${className}`}
      {...props}
    >
      <span className={`block w-11 h-6 rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-outline-strong'}`}>
        <span
          className={`block w-5 h-5 mt-0.5 bg-white rounded-full shadow-sm transition-transform mx-0.5 ${checked ? 'translate-x-5' : 'translate-x-0'}`}
        />
      </span>
    </button>
  )
}
