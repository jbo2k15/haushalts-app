// Kürzt frei vergebene Namen für Meldungen. Titel dürfen 200 Zeichen lang
// sein; ungekürzt füllte eine Meldung am Handy den halben Bildschirm.
export function shorten(name, max = 50) {
  return name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name
}
