# Design-Leitlinie

Wie die Oberfläche der Haushalts-App aussieht und sich verhält. Stand 25.12.2026. Die Herleitung des heutigen Aussehens steht in `REDESIGN.md` (abgeschlossener Plan); hier stehen die Regeln, die daraus gelten, und die Bedienmuster, die seither entschieden wurden. Warum die App so ist, wie sie ist: `PRODUKT.md`.

## Grundhaltung

Ruhig, warm, eindeutig. Die App wird am Handy bedient, oft mit einer Hand und nebenbei. Jede Ansicht hat eine Hauptaktion, und die ist sofort zu erkennen.

Vorbild ist Material Design 3 als Anregung, nicht als Vorschrift.

## Farben

Farben kommen ausschließlich aus den Tokens in `frontend/src/index.css` (`--sys-*`, als Tailwind-Klassen wie `bg-primary`, `text-ink`). Kein fester Farbwert in einer Komponente, keine Tailwind-Standardfarbe wie `bg-orange-600`.

| Rolle | Klasse | Wofür |
|---|---|---|
| Fläche | `surface`, `surface-container`, `surface-container-high` | Seitengrund, Karten, Kartenköpfe und Eingabefelder |
| Hauptfarbe (Terrakotta) | `primary` / `on-primary`, `primary-container` | die eine Hauptaktion, aktiver Zustand, Links |
| Zweitfarbe (Oliv) | `secondary-container` | Kategorie-Kennzeichen |
| Gefahr | `danger`, `danger-container` | Löschen, Sperren, Fehler |
| Hinweis | `warning-container`, `success-container`, `info-container` | Kennzeichen wie „knapp“, „erledigt“, „Mittel“ |
| Schrift | `ink`, `ink-muted`, `ink-faint` | Text, Nebentext, Zusatzangaben |
| Linien | `outline`, `outline-strong` | Trenner, Ränder von Feldern und Knöpfen |

- Jedes Token hat einen hellen und einen dunklen Wert. Beide Designs sind gleichwertig; eine Änderung ist erst fertig, wenn sie in beiden geprüft ist.
- Text braucht mindestens 4,5:1 Kontrast zum Grund, auch Nebentext.
- Farbe trägt nie allein die Bedeutung: Ein Link im Fließtext ist unterstrichen, ein Zustand hat zusätzlich Text oder Symbol.

## Form

- Ecken: `rounded-control` (12 px) für Knöpfe und Felder, `rounded-card` (16 px) für Karten, `rounded-modal` (24 px) für Dialoge.
- Tiefe: Karten heben sich über den Flächenton und eine feine Linie ab. Schatten (`shadow-e1`, `shadow-e2`) nur für Schwebendes wie Dialoge.
- Abstand zum Seitenrand: 16 px. Zwischen Karten: 12 bis 16 px.

## Schrift

- Grundgröße 16 px am `html`-Element; der Zoom aus den Einstellungen skaliert alles mit. Deshalb Größen in `rem`-basierten Klassen, nie in festen Pixeln.
- Bedientext und Listen: `text-sm` (14 px) oder größer. Nebentext: `text-xs`, hier auf 13 px gesetzt (`--text-xs` in `index.css`). Beschriftung der Navigation: 12 px. Kleiner wird nichts gesetzt; `e2e/a11y.spec.js` misst das auf den Hauptseiten.
- Kartenüberschriften: klein, halbfett, Großbuchstaben, in `ink-muted`.

## Bausteine

Vorhandene Bausteine verwenden, bevor ein neuer entsteht (`frontend/src/components/ui/`):

- **`Button`**: `primary` höchstens einmal je Ansicht oder Dialog. `secondary` für die ruhige Alternative, auch für „Abbrechen“. `ghost` für Nebenwege. `danger` nur für das endgültige Bestätigen einer Löschung, `dangerGhost` für den abgesetzten Löschen-Knopf im Bearbeiten-Dialog.
- **`Card`**, **`Badge`** (Töne statt eigener Farben), **`Switch`** (für Ein/Aus, das sofort gilt).
- **Dialoge**: `useDialog()` für Rückfragen und Hinweise, nie `confirm()` oder `alert()` des Browsers. Eigene Dialoge nutzen `useDialogBehavior` mit `dialogRef` (Escape, kein Mitscrollen, Fokus in den Dialog, Tab bleibt im Dialog, Fokus zurück zum Auslöser).
- **`Tabs`**: Reiter innerhalb einer Seite (Pfeiltasten wechseln, der Reiter steht in der Adresse). **`Disclosure`**: aufklappbare Zeile mit Titel und aktuellem Stand; mehrere stehen untereinander in einer `Card`, höchstens eine ist offen.
- **`NoticeBar`** mit `useNotice()` (`context/NoticeContext.jsx`): kurze Meldung über der Navigation, wenn eine Alltagsaktion scheitert, siehe Bedienmuster 7. Jede Meldung hat einen Schlüssel für ihre Sache (etwa `item:<id>`); Namen darin mit `shorten()` kürzen. Höchstens zwei stehen ausgeschrieben da, weitere werden gezählt; bei großer Schrift scrollt der Text, das Kreuz bleibt sichtbar. Reihenfolgen speichert `useOrderSaver()` nacheinander, damit nur der jüngste Zug zählt und meldet. In einem Dialog steht der Fehler im Dialog selbst (`role="alert"`), weil dieser den Fokus hält.
- **`DragHandle`** und **`SortBanner`**: Griff (44 px) und Hinweis mit „Fertig“ für das Sortieren, siehe Bedienmuster 8.
- **Symbole**: `lucide-react`. Emojis nur als Schmuck und dann mit `aria-hidden`.

## Bedienmuster

Entschieden am 25.12.2026, gültig für alle Ansichten:

1. **Persönliches und Haushalt sind getrennt.** „Einstellungen“ enthält nur, was für die angemeldete Person und ihr Gerät gilt. Alles, was für den ganzen Haushalt gilt, steht in der „Verwaltung“, dort in Reitern (Aufgaben, Haushalt, Anbindungen). Das löst die frühere Aufteilung aus `REDESIGN.md` ab.
2. **Lange Seiten klappen auf.** Abschnitte, die selten gebraucht werden, zeigen eine Zeile mit ihrem aktuellen Stand und öffnen sich auf Tipp. Niemand scrollt an fünf Abschnitten vorbei, um den sechsten zu finden.
3. **Formulare fragen zuerst das Nötige.** Was fast immer reicht, steht oben; alles Weitere hinter „Mehr Optionen“. Vorbelegungen sind so gewählt, dass man sie meist stehen lassen kann.
4. **Löschen steht nie neben einer häufigen Aktion.** Es liegt im Bearbeiten-Dialog, abgesetzt vom Speichern, und fragt nach. Ein Tipp auf eine Zeile öffnet das Bearbeiten.
5. **Die Hauptaktion steht rechts oder unten und ist als einzige gefüllt.** „Abbrechen“ ist ruhig und steht daneben, nie an ihrer Stelle.
6. **Worte statt Kürzel.** „Bearbeiten“ statt „Bearb.“. Kein Fachwort, wenn ein Satz es erklärt („Leer lassen, dann gilt der Wert der Kategorie“ statt „Kategorie-Default“). Ansprache in der Du-Form.
7. **Rückmeldung ohne Dialog.** Eine Alltagsaktion wirkt sofort sichtbar und lässt sich zurücknehmen; sie fragt nicht nach. Scheitert sie, springt die Anzeige zurück, und eine Meldung sagt, was nicht geklappt hat und warum. Die Meldung verschwindet nicht nach Zeit, sondern wenn dieselbe Sache noch einmal versucht wird, beim Wechsel der Ansicht oder über das Kreuz. Klappt inzwischen etwas anderes, bleibt sie stehen; mehrere stehen untereinander (seit 29.12.2026).
8. **Sortieren ist ein eigener Zustand.** Im Alltag haben Listen keine Griffe. „Sortieren“ (im Vorrat „Reihenfolge ändern“) blendet große Griffe ein und alles andere in der Zeile aus; „Fertig“ schaltet zurück. Entschieden am 25.12.2026.

Zu Muster 6: Ein Symbol ohne Wort ist für eine tägliche Aktion erlaubt, wenn es ruhig gehalten ist und einen Namen hat (`aria-label` und `title`). So entschieden am 25.12.2026 für „Heute nicht nötig“ an Tagesaufgaben (vorher ein rotes Kreuz, das wie Löschen aussah). Rot bleibt Überfälligem, Fehlern und dem Löschen vorbehalten.

## Bedienbarkeit für alle

- Antippbare Flächen sind mindestens 44 × 44 px groß. Ist das Symbol kleiner, wächst die Fläche darum.
- Alles ist mit der Tastatur erreichbar, der Fokus ist sichtbar, und was in sich scrollt, lässt sich fokussieren.
- Jedes Bedienelement hat einen Namen, der den sichtbaren Text enthält. Ein `aria-label` ergänzt, es ersetzt keinen sichtbaren Text.
- Bewegung richtet sich nach `prefers-reduced-motion`.
- Geprüft wird das in `frontend/e2e/a11y.spec.js` (axe-core, hell und dunkel). Eine neue Seite oder ein neuer Dialog bekommt dort einen Eintrag.

## Noch nicht erreicht

Die Regeln oben gelten für alles Neue. Der Bestand weicht an diesen Stellen noch ab:

- Knöpfe, die noch nicht angefasst wurden, sind kleiner als 44 px (der gemeinsame `Button` ist 36 px hoch; wer ihn neu einsetzt, gibt ihm `min-h-11`).
- „Löschen“ steht noch in der Zeile bei den nachgetragenen Urlaubszeiten (Fairness) sowie bei abgelaufenen Abfall- und Dienstplan-Einträgen. Für Abfall und Dienste gibt es kein Bearbeiten, in dem es liegen könnte.
- Ungespeicherte Erinnerungszeiten gehen beim Wechsel des Reiters ohne Rückfrage verloren.
- Die Beschriftung in der Illustration im Kopf der Startseite ist kleiner als 12 px (Teil des Bildes).

Erreicht am 25.12.2026 (Paket „Bedienung“): Einstellungen nur noch persönlich, Verwaltung in drei Reitern mit aufklappbaren Abschnitten, „Neue Aufgabe“ mit „Mehr Optionen“, Löschen von Aufgaben, Artikeln, Kategorien und Lagerorten im Bearbeiten, Plus und Minus im Vorrat 44 px groß, „Bearbeiten“ ausgeschrieben.

Erreicht am 25.12.2026 (Paket „Feinschliff“): „Heute nicht nötig“ als ruhiges Symbol statt rotem Kreuz, Nebentext 13 px und Navigation 12 px, Sortieren als eigener Zustand mit 44 px großen Griffen (Aufgaben, Vorrat, Lagerorte), Personen als Liste zum Antippen mit Dialog, eigener Seitentitel je Ansicht.
