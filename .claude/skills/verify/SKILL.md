---
name: verify
description: Prüft eine Änderung an der Haushalts-App, bevor sie als fertig gemeldet, gepusht oder zum Mergen vorgeschlagen wird (Backend-Tests, E2E-Tests mit Barrierefreiheit, Build, Geheimnisse, Doku). Immer vor „fertig“ verwenden, auch ohne Aufforderung.
---

# Änderung prüfen

Ziel: Am Ende steht eine belegte Aussage, was geprüft wurde, mit welchem Ergebnis, und was **nicht** geprüft werden konnte. „Sollte funktionieren“ ist kein Ergebnis. Erledigt ist nur, was eine Ausgabe bestätigt.

Arbeite die Schritte der Reihe nach ab. Schlägt einer fehl: Ursache beheben und ab diesem Schritt neu prüfen. Nie eine Prüfung abschalten, abschwächen oder überspringen, damit der Lauf grün wird.

## 1. Was hat sich geändert?

```bash
git status --short
git diff --stat origin/main...HEAD
```

Daraus ergibt sich der Umfang:

| Geändert | Mindestens nötig |
|---|---|
| nur Doku (`*.md`) | Schritt 5 und 6 |
| `backend/` | Schritt 2, 5, 6 |
| `.github/workflows/` | Schritt 5, 6, 7, 8; den Lauf der CI am Pull Request abwarten, lokal lässt sich ein Workflow nicht prüfen |
| `frontend/` | Schritt 3, 4, 5, 6 |
| Routen, Anmeldung, Rechte, Schema, Abhängigkeiten | alle Schritte |

Im Zweifel alle Schritte.

## 2. Backend-Tests

```bash
cd backend && npm run lint && npm run test:coverage
```

`test:coverage` ist der Lauf der CI: Er bricht ab, wenn die Abdeckung unter die Untergrenzen in `vitest.config.js` fällt.

**Wenn `prisma db push` scheitert** (Cloud-Sitzung: die Prisma-Engine lässt sich nicht laden, Fehler beim Zugriff auf `binaries.prisma.sh`), die Datenbank aus den Migrationen bauen:

```bash
cd backend
PRISMA_SCHEMA_ENGINE_BINARY=/bin/true CHECKPOINT_DISABLE=1 npx prisma generate   # einmal je Sitzung
DB_FROM_MIGRATIONS=1 npm run test:coverage
```

Dieser Weg prüft zusätzlich, dass Schema und Migrationen zusammenpassen. Fehlt für eine Schemaänderung die Migration, fallen hier Tests um, die in der CI grün wären, und der Deploy würde scheitern.

Für neue oder geänderte Logik gilt:

- Es gibt einen Test, der **ohne** die Änderung fehlschlägt. Einmal nachweisen: Änderung in `src/` zurückstellen (`git stash push backend/src`), Test rot sehen, zurückholen (`git stash pop`).
- Neue Route: Eintrag in `tests/routes/authz-matrix.test.js`, und fehlende sowie falsch typisierte Eingaben sind getestet (Muster: `tests/routes/malformed-input.test.js`).
- Neue Tabelle: Aufräumen in `tests/setup.js` ergänzt.

## 3. E2E-Tests und Barrierefreiheit

```bash
cd frontend && npm run test:e2e
```

In Umgebungen ohne Playwright-Browser und ohne Prisma-Download:

```bash
cd frontend
DB_FROM_MIGRATIONS=1 PLAYWRIGHT_CHROME_PATH=/usr/bin/google-chrome npm run test:e2e
```

Der Lauf enthält `e2e/a11y.spec.js` (axe-core, WCAG 2.1 AA): alle Hauptseiten hell und dunkel, die drei Reiter der Verwaltung mit jedem aufklappbaren Abschnitt, das Feld für die Regenschwelle samt Fehlermeldung, das Aufgabenformular mit „Mehr Optionen“, den Vorrat mit Artikeln und Einkaufsliste, die Dialoge für Aufgabe, Artikel und Person samt Rückfrage, das Sortieren per Tastatur (Aufgaben, Vorrat, Lagerorte), die kleinste Schriftgröße und den Seitentitel je Hauptseite und die Fokus-Rückgabe nach Dialogen. Bekannte Grenze: Nicht jeder Dialog und nicht jeder aufgeklappte Abschnitt wird geöffnet, und axe findet nur einen Teil der Barrieren. Eine neue Seite oder ein neuer Dialog bekommt dort einen eigenen Eintrag. Bei sichtbaren Änderungen an der Oberfläche zusätzlich selbst hinsehen:

- Seite im Browser öffnen und bedienen, hell und dunkel, bei 360 px Breite.
- Nur mit der Tastatur: Ist alles erreichbar, ist der Fokus sichtbar, landet er nach einem Dialog wieder auf dem auslösenden Knopf?
- Hat jedes Bedienelement einen Namen, der den sichtbaren Text enthält?

## 4. Build

```bash
cd frontend && npm run lint && npm run build
```

Neue Warnungen im Build lesen und entweder beheben oder benennen.

## 5. Nichts Privates

Das Repository ist öffentlich. Den gesamten Unterschied zu `main` durchsehen, auch Commit-Texte:

```bash
git diff origin/main...HEAD | grep -nEi "passwor[dt]|secret|token|api[_-]?key|BEGIN [A-Z ]*PRIVATE|@gmail|192\.168\.|10\.0\.|\.ts\.net" || echo "keine Treffer"
git log origin/main..HEAD --format='%an <%ae>%n%B'
if command -v gitleaks >/dev/null; then gitleaks git --redact --no-banner --log-opts="origin/main..HEAD"; else echo "gitleaks nicht vorhanden: nur Sichtprüfung"; fi
```

Treffer einzeln beurteilen (Testwerte und Variablennamen sind in Ordnung, echte Werte nie). Zusätzlich von Hand: keine echten Namen, keine Mailadressen, keine Adressen des Heimnetzes, keine Angaben zu Haus oder Ort.

## 6. Doku und Begleitdateien

- `README.md`: Funktionsliste und ENV-Tabelle passen zur Änderung.
- `.env.example`: jede neue Variable steht drin.
- `TODO.md`: Erledigtes abgehakt, neu entdeckte offene Punkte eingetragen.
- Partner-Schnittstelle berührt: passende `SCHNITTSTELLE-*.md` aktualisiert.
- Lockfiles: nur geändert, wenn sich Abhängigkeiten geändert haben, und dann mit npm 12 oder neuer erzeugt.

## 7. Unabhängige Durchsicht

Für alles außer reiner Doku und Kleinigkeiten: den Agenten `durchsicht` auf den Zweig ansetzen. Er kennt die Entstehung nicht und liest nur das Ergebnis. Befunde der Stufen „sperrt den Merge“ und „vor dem Merge beheben“ beheben und die Schritte oben wiederholen. Jeden Befund, der bewusst offen bleibt, mit Begründung in den Text des Pull Requests schreiben.

Ist der Agent in der Sitzung nicht verfügbar, das im Bericht unter „Nicht geprüft“ nennen.

## 8. Nach dem Push

Die CI ist die maßgebliche Prüfung (Node 26, frische Installation). Lauf abwarten und das Ergebnis lesen, nicht annehmen:

```bash
gh run list --branch "$(git branch --show-current)" --limit 3
```

Ein Push auf `main` wird nach grüner CI automatisch auf den echten Server ausgerollt. Danach prüfen, dass der Deploy-Job grün ist.

## Bericht

Zum Schluss kurz und ehrlich berichten:

- **Geprüft:** Schritt, Befehl, Ergebnis in Zahlen (zum Beispiel „Backend 738 von 738 grün“).
- **Nicht geprüft:** was fehlt und warum (zum Beispiel „E2E nicht gelaufen, kein Browser“, „nur Node 22 statt 26“, „echter Server nicht geprüft“).
- **Auffällig:** alles, was nebenbei aufgefallen ist und nicht zur Änderung gehört. Nicht stillschweigend mitreparieren.
