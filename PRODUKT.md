# Produkt-Leitlinie

Wofür die Haushalts-App da ist, für wen, und was sie bewusst nicht ist. Zusammengetragen aus den bisher getroffenen Entscheidungen; Stand 25.12.2026. Diese Datei entscheidet, wenn eine neue Funktion oder ein Umbau strittig ist. Was die App im Einzelnen kann, steht in der `README.md`.

## Zweck

Die App nimmt einer Familie die Denkarbeit rund um wiederkehrende Haushaltsaufgaben ab. Niemand soll im Kopf behalten müssen, was wann dran ist, wer es zuletzt gemacht hat und was im Vorrat fehlt.

## Für wen

- **Ein Haushalt.** Wenige Personen, die sich kennen und vertrauen.
- **Erwachsene mit eigenem Konto**, meist am Handy, zwischen zwei anderen Dingen.
- **Kinder als Profil ohne Anmeldung**, die am Wanddisplay abhaken und Punkte sammeln.
- **Ein oder zwei Admins**, die Aufgaben und Haushalt einrichten. Das ist selten und darf mehr Aufmerksamkeit kosten als der Alltag.

## Grundsätze

1. **Der Alltag ist ein Tipp.** Abhaken, Menge ändern, als eingekauft markieren: ohne Dialog, ohne Umweg. Alles Seltene (Einrichten, Bearbeiten, Löschen) darf einen Schritt mehr kosten und steht dem Alltag nicht im Weg.
2. **Nichts staut sich.** Wiederkehrende Aufgaben verfallen am Ende ihres Zeitraums und stehen zum nächsten regulären Termin wieder an. Es gibt keinen wachsenden Berg an Überfälligem, der ein schlechtes Gewissen macht.
3. **Die App pflegt sich selbst, wo sie kann.** Abfalltermine, Dienste und wetterabhängige Aufgaben kommen und gehen von allein. Wer etwas von Hand eintragen muss, was die App wissen könnte, hat einen Fehler gefunden.
4. **Fair, aber spielerisch.** Ruhmeshalle und Pokale sollen motivieren. Die Fairness-Statistik zeigt Anteile nur denen, die ein Admin dafür freigibt, und rechnet Urlaub heraus. Die App rechnet niemandem etwas vor.
5. **Vorrat ist eine Gedächtnisstütze, keine Warenwirtschaft.** Menge, Mindestmenge, Einkaufsliste. Keine Preise, keine Haltbarkeitsdaten, keine Rezepte.
6. **Geschlossene Gesellschaft.** Neue Konten gibt es nur mit Freischaltung durch einen Admin; die Selbst-Registrierung ist im Normalfall aus.
7. **Die Daten bleiben zu Hause.** Selbst gehostet, eine Datenbankdatei, keine Analyse- oder Werbedienste. Nach außen geht nur, was eine Funktion braucht (Kalender abrufen, Wetter, Push, Mail).
8. **Anbindungen sind eng und einzeln abschaltbar.** Ein Partner-System bekommt genau die eine Fähigkeit, die es braucht, mit eigenem Schlüssel, ohne Namen von Personen, und einen Schalter zum Abstellen.
9. **Für alle bedienbar.** Tastatur, Screenreader, große Schrift, helles und dunkles Design sind kein Zusatz, sondern Teil von „fertig“ (Maßstab: WCAG 2.1 AA).
10. **Verständliche Sprache.** Oberfläche und Versionshinweise sprechen Deutsch in der Du-Form, ohne Fachwörter und ohne Abkürzungen.

## Bewusst nicht

- **Mehrere Haushalte.** Kein Ziel. Es wird aber nichts gebaut, was das grundsätzlich verhindert, und nichts „auf Vorrat“ dafür.
- **Aufgaben mit Zuständigkeit.** Aufgaben gehören dem Haushalt; wer sie erledigt, hakt ab. Keine Zuweisung, keine Schichtpläne.
- **Kalender- oder Chat-Ersatz.** Termine kommen aus Kalendern herein, die App wird keiner.
- **Native App.** Die App ist eine installierbare Web-App.
- **Vorerst: mehrere Geräte gleichzeitig pro Konto.** Eine neue Anmeldung meldet die alte ab. Das kann sich ändern, wenn es gebraucht wird.

## Wenn sich Grundsätze widersprechen

- Einfachheit im Alltag geht vor Funktionsumfang.
- Sicherheit und Privatsphäre gehen vor Bequemlichkeit für Admins, nicht vor Bedienbarkeit im Alltag: Lieber einmal sauber einrichten als täglich eine Hürde.
- Eine Funktion, die nur ein Admin versteht, ist noch nicht fertig.

## Wie hier entschieden wird

Der Betreiber entscheidet. Eine Änderung, die einem Grundsatz widerspricht, ändert zuerst diese Datei, mit Begründung, und erst dann die App.
