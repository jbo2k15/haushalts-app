# Haushalts-App

Mobile-first PWA für gemeinsames Haushaltsaufgaben-Management.

## Funktionen

Wofür die App da ist und was sie bewusst nicht ist: [`PRODUKT.md`](PRODUKT.md). Aussehen und Bedienmuster: [`DESIGN.md`](DESIGN.md).

- **Aufgaben** — Jede Aufgabe hat einen Aufwand (Leicht/Mittel/Aufwändig, Standard Mittel), der in Fairness-Statistik und optional in Rangliste und Statistik zählt. Tagesaufgaben können optional eine Tageszeit (morgens/mittags/abends) bekommen; sie dient nur der Gruppierung am Familien-Display und ändert nichts an Fälligkeit, Erinnerungen oder Punkten. Tägliche, wöchentliche (optional an einem festen Wochentag), monatliche (konfigurierbar alle 1–12 Monate, optional an einem festen Tag im Monat — bei 29.–31. in kürzeren Monaten am Monatsletzten) und einmalige Aufgaben (mit Fälligkeitsdatum); Aufgaben mit festem Wochen- bzw. Monatstag erscheinen erst ab diesem Tag; Drag & Drop zum Sortieren; tägliche Aufgaben können für den Tag übersprungen werden — sie bleiben dann ausgegraut sichtbar und lassen sich zurückholen; an bestimmte Wochentage gebundene Aufgaben bleiben nach einem verpassten Tag noch als überfällig sichtbar; nicht erledigte Monatsaufgaben verfallen zum Monatswechsel, danach gilt der nächste reguläre Termin (eine Änderung des Turnus berechnet den nächsten Termin neu)
- **Mehrfach erledigbare Aufgaben** — Tägliche und wöchentliche Aufgaben können bei Bedarf per Verwaltung so konfiguriert werden, dass sie mehrmals pro Tag/Woche erledigt werden können, mit Zähler und der Möglichkeit, die letzte Erledigung zurückzunehmen
- **Aufgabenlog** — Protokoll aller erledigten, abgelaufenen, übersprungenen und gelöschten Aufgaben (bis 100 Einträge); wird eine Aufgabe gelöscht, bleiben ihre bisherigen Erledigungen in Log, Statistik und Pokalen erhalten
- **Statistiken** — Erledigte Aufgaben pro Nutzer für heute, die laufende Woche und den laufenden Monat — wahlweise als Anzahl oder als Aufwands-Punkte (Admin-Einstellung „Zählweise“)
- **Ruhmeshalle** — Gesamtranking mit Trophäen für Tages-, Wochen- und Monatssieger (nach Anzahl oder Aufwands-Punkten, je nach Zählweise; beim Umstellen werden die Pokale aus dem gespeicherten Verlauf neu berechnet); per Wisch-Geste (links/rechts, Touch oder Maus) direkt von der Startseite erreichbar
- **Fairness-Statistik** — Karte in der Ruhmeshalle mit dem Anteil jeder Person an den erledigten Aufgaben der letzten 30 Tage, gewichtet nach Aufwand (Leicht/Mittel/Aufwändig pro Aufgabe), mit Trend und 4-Wochen-Verlauf; Urlaubszeiten (aus dem Urlaubsmodus oder vom Admin nachgetragen) werden herausgerechnet. Ein Admin kann einstellen, ob Rangliste (Pokale) und Statistik nach Anzahl oder nach Aufwands-Punkten zählen. Nur für Nutzer sichtbar, die ein Admin freigibt; komplett abschaltbar per `FAIRNESS_ENABLED=false` (Entfernen: `FAIRNESS-ENTFERNEN.md`)
- **Familien-Display** — Anbindung eines Wanddisplays (z. B. über Home Assistant) über einen eigenen Display-Schlüssel statt über ein Nutzerkonto: Aufgaben, Personen mit Anzeigefarbe und Punktestand sowie der Vorrat lassen sich abrufen; schreiben darf das Display nur Abhaken/Zurücknehmen für eine gewählte Person und Bestandsänderungen im Vorrat. Der Zugang ist standardmäßig aus (`DISPLAY_API_ENABLED`) und nur im Heimnetz nutzbar (Anfragen über Cloudflare werden abgewiesen). **Profile ohne Anmeldung** (z. B. für Kinder) können am Display als Erlediger gewählt werden und sammeln Punkte, können sich aber nie anmelden; jede Person bekommt eine Anzeigefarbe. Schlüssel, Farben und Profile pflegt ein Admin in der Verwaltung unter „Anbindungen → Familien-Display“; Details im Abschnitt [Familien-Display anbinden](#familien-display-anbinden)
- **Navigation** — Bottom-Navigation (unten) mit direktem Zugriff auf Aufgaben, Vorrat, Ruhmeshalle, Einstellungen und (für Admins) Verwaltung; zwischen Aufgaben und Ruhmeshalle zusätzlich per Wisch-Geste (links/rechts, Touch oder Maus). Der Browser-/System-Zurück-Pfeil verlässt Einstellungen/Verwaltung/Vorrat zuverlässig, auf der Startseite fragt er erst nach, ob die App wirklich geschlossen werden soll (abschaltbar)
- **Verwaltung und Einstellungen** — „Einstellungen“ enthält nur Persönliches (Erscheinungsbild, Profil, Push, Urlaubsmodus). Alles, was für den ganzen Haushalt gilt, steht für Admins in der „Verwaltung“ mit drei Reitern: *Aufgaben* (anlegen, sortieren, alle pausieren), *Haushalt* (Personen und Registrierung, Erinnerungszeiten, Fairness-Statistik) und *Anbindungen* (Wetter, Abfallkalender, Dienstplan, Familien-Display, Export/Import). Selten gebrauchte Abschnitte sind eingeklappt und zeigen ihren Stand in einer Zeile; eine neue Aufgabe fragt nur Titel, Rhythmus und Aufwand, alles Weitere liegt hinter „Mehr Optionen“. Aufgaben, Artikel, Kategorien, Lagerorte und Personen löscht man im Bearbeiten, jeweils mit Rückfrage. Sortiert wird über „Sortieren“ (im Vorrat „Reihenfolge ändern“): Erst dann erscheinen Griffe, im Alltag bleiben die Listen ruhig; mit der Tastatur geht es über Leertaste und Pfeiltasten
- **Vorratsschrank** — Lagerorte (z.B. Kühlschrank, Vorratsschrank; für Admins über ein eigenes Verwalten-Menü anlegbar/umbenennbar/sortierbar) als horizontal wechselbare Auswahl, damit immer nur ein Ort auf einmal angezeigt wird; darin frei anlegbare Kategorien (mit klebenbleibendem Header beim Scrollen) und Artikel (Menge — auch mit Komma, z. B. 1,5 kg —, Einheit, optionale eigene Mindestmenge je Artikel oder Kategorie-Standardwert), jeweils per Drag & Drop sortierbar, wahlweise umschaltbar auf eine Sortierung nach dringlichstem Nachkaufbedarf. Artikel bei/unter der Mindestmenge erscheinen automatisch in einer Einkaufsliste, lösen einen Hinweis auf der Startseite aus und eine einmalige Push-Benachrichtigung, sobald sie neu knapp werden
- **Erscheinungsbild** — Hell/Dunkel/System-Design sowie eine stufenweise anpassbare Textgröße (Zoom), beides unter Einstellungen konfigurierbar und geräteweise gespeichert
- **Push-Benachrichtigungen** — Tägliche, wöchentliche und monatliche Erinnerungen an offene Aufgaben (Tag/Uhrzeit legt ein Admin für den ganzen Haushalt fest); die tägliche Erinnerung nennt auch überfällige Wochentags-Aufgaben, Wochen- und Monatsaufgaben, deren fester Tag heute ist, die Tonne am Abend vor der Abholung sowie offene einmalige Aufgaben ab ihrem Fälligkeitstag; bei bis zu drei offenen Aufgaben werden deren Namen genannt, sonst nur die Anzahl. Genannt werden nur Aufgaben, die auch in der Liste gerade offen stehen (keine übersprungenen, pausierten oder laut Turnus noch nicht fälligen)
- **Abfallkalender** — Einmalige Aufgaben aus iCal-Feed für jeden konkreten Abholtermin; werden mehrmals täglich synchronisiert und bis zu eine Woche im Voraus vorgemerkt (robust gegen kurzzeitige Ausfälle des Feed-Dienstes). Ab 3 Tagen vor der Abholung erscheinen sie als Vorschau in der Aufgabenliste, ab dem Tag vor der Abholung sind sie abhakbar und bleiben es auch am Abholtag selbst (dann mit dem Hinweis „Abholung heute“); nicht abgehakte Termine laufen in der Nacht nach dem Abholtag ab und erscheinen im Log als „verfallen". Eine im Feed nicht erkannte Tonnenbezeichnung wird per Push an Admins gemeldet und in der Verwaltung angezeigt, statt stillschweigend keine Aufgabe zu erzeugen
- **Dienstplan-Kalender** — Dienste aus einem zweiten iCal-Abo (z. B. der Dienstplan eines gemeinsam betreuten Hühnerstalls) erscheinen als einmalige Aufgaben mit dem Badge „Dienst“ (ohne Uhrzeit im Titel; die Tageszeit morgens/mittags/abends wird aus der Uhrzeit des Termins gesetzt): am Vortag als Vorschau (nicht abhakbar, damit sich ein Dienst noch tauschen lässt), am Diensttag je Termin eine Aufgabe, einzeln abhakbar. Sie werden bis zu 7 Tage im Voraus vorgemerkt (ein Ausfall des Abos am Diensttag verschluckt nichts), bei Tausch im Dienstplan wieder entfernt und verfallen in der Nacht nach dem Diensttag. Wie Abfall-Termine zählen sie nicht in Statistik, Pokalen und Fairness-Statistik; 30 Minuten vor einem Dienst mit Uhrzeit bekommen alle Nutzer eine Push-Erinnerung, sofern er noch offen ist (nicht im Urlaubsmodus); die tägliche Erinnerung nennt offene Dienste von heute zusätzlich. Optional gleicht die App den Erledigt-Status mit der Quelle ab: Abhaken oder Zurücknehmen wird dorthin gemeldet (`DUTY_DONE_URL`; kommt die Meldung nicht an, bleibt der Haken stehen und sie wird mit wachsendem Abstand nachgeholt: nach 15, 30, 60, 120 Minuten, dann alle 4 Stunden), und Haken, die direkt in der Quelle gesetzt wurden, übernimmt der Kalender-Abgleich (iCal-Feld `X-HUHN-ERLEDIGT`). Im Verlauf erscheinen solche Haken mit der Herkunft „Dienstplan“ statt einer Person, weil der Kalender nicht nennt, wer dort abgehakt hat. Die Abrufe um 0 und 6 Uhr tragen außerdem Haken nach, die in der Quelle erst nach dem letzten Abruf des Diensttags gesetzt wurden: nur „erledigt“ für schon bekannte Dienste von gestern (Zuordnung über die Termin-UID), ohne Meldung zurück an die Quelle; eine späte Rücknahme wird nicht übernommen. Der zweite Durchlauf um 6 Uhr fängt Haken ab, die kurz vor Mitternacht gesetzt wurden und im Kalender der Quelle um 0 Uhr noch fehlten; bis dahin steht ein solcher Dienst als verfallen im Verlauf. Zeigt der Kalender bereits den Stand, den die App noch melden wollte (auch für Dienste von gestern), gilt die Meldung als angekommen und wird nicht weiter wiederholt; deshalb holt jeder Kalenderabruf ausstehende Meldungen erst nach dem Abgleich nach. Was die App von der Quelle erwartet und wie sie auf deren Antworten reagiert, steht in [`SCHNITTSTELLE-DIENSTPLAN.md`](SCHNITTSTELLE-DIENSTPLAN.md). Der Kalender wird tagsüber von 7 bis 22 Uhr alle 15 Minuten abgerufen (einstellbar über `DUTY_FETCH_MINUTES`: 15, 30 oder 60), nachts nur um 0 und 6 Uhr, dazu einmal je Neustart; ein in der Quelle gesetzter Haken erscheint damit tagsüber nach spätestens einer halben Stunde. Das Raster ist mit dem Betreiber der Quelle abzusprechen. Abgerufen wird mit `If-None-Match`/`If-Modified-Since`, sobald die Quelle `ETag` oder `Last-Modified` liefert; bei HTTP 429 oder `Retry-After` ruhen Abrufe und Meldungen für die verlangte Zeit. Jeder Abruf und jede Meldung steht mit Status und Dauer im Log (`docker compose logs | grep Dienstplan`), ohne Adresse und Schlüssel. Bei einer fehlgeschlagenen Meldung steht dort zusätzlich der Anfang des Antworttexts der Quelle. Im Admin-Bereich zeigt die Karte „Dienstplan“ das Ergebnis des letzten Kalenderabrufs und je Dienst, ob der Haken bei der Quelle angekommen ist (Gemeldet, Steht aus, Abgelehnt, Von dort übernommen), mit Grund, Request-ID der Quelle und nächstem Versuch sowie „Jetzt erneut senden“; hängt eine Meldung länger als 3 Stunden oder wird sie abgelehnt, bekommen Admins einmal eine Push-Nachricht.
- **Wetterabhängige Aufgaben** — Tägliche Aufgaben (z.B. „Blumen gießen") können als wetterabhängig markiert werden und entfallen automatisch, sobald seit Mitternacht eine einstellbare Regenmenge erreicht ist. Die Regenmenge stellen Admins unter Verwaltung → Anbindungen → Wetter ein (0,5 bis 50 mm, Standard 5 mm). Geprüft wird alle 15 Minuten über Open-Meteo, kein API-Key nötig; Verwaltung zeigt den aktuellen Wetter-Status, Benachrichtigung dazu ist pro Nutzer ein-/ausschaltbar
- **Pausenzeitraum für Aufgaben** — Tägliche, wöchentliche und monatliche Aufgaben können für einen Zeitraum pausiert werden, einzeln pro Aufgabe oder haushaltsweit über die Zeile „Alle Aufgaben pausieren" in der Verwaltung; pausierte Aufgaben verschwinden für den Zeitraum aus der Übersicht (Sammelzeile zeigt die Anzahl), einmalige Aufgaben und Abfallkalender-Termine sind davon ausgenommen
- **Urlaubsmodus** — Pausiert Benachrichtigungen für einzelne Nutzer und hält die Urlaubszeit fest, damit sie in der Fairness-Statistik herausgerechnet wird (Ein- und Ausschalttag zählen als normale Tage)
- **Export / Import** — Aufgaben als JSON exportieren und importieren (max. 200 Aufgaben)
- **Nutzerverwaltung** — Registrierung mit Admin-Freischaltung, Rollenverwaltung, Sperren/Entsperren, Löschen; die Selbst-Registrierung ist standardmäßig aus und wird von einem Admin in der Verwaltung (Haushalt → Personen) ein- und ausgeschaltet, Admins erhalten bei jeder neuen Registrierung eine Push-Nachricht, nie freigeschaltete Registrierungen werden nach 10 Tagen gelöscht
- **Passwort-Reset** — Per E-Mail-Link; invalidiert automatisch alle aktiven Sessions
- **PWA** — Installierbar auf Android und iOS; funktioniert nach Erstladen auch offline (statische Assets)
- **Echtzeit-Sync** — Änderungen anderer Nutzer erscheinen sofort per Server-Sent Events, mit Fallback-Polling
- **Barrierefreiheit** — Per Tastatur bedienbar (inkl. Abhaken von Aufgaben und Sortieren per Drag & Drop), Screenreader-Ansagen bei Änderungen durch andere Nutzer, echte Überschriften und beschriftete Formulare/Dialoge (Escape schließt), die nicht angezeigte Seite der Wisch-Ansicht ist für Tastatur und Screenreader ausgeblendet, Touch-Ziele mindestens 44 px, WCAG-AA-Kontraste in Hell und Dunkel; automatisierte axe-Prüfung der zentralen Seiten (inkl. Anmeldung, Registrierung, Passwort vergessen) in der CI
- **Sicherheit** — Rate-Limiting (pro Endpunkt und echter Client-IP, auch hinter dem Cloudflare Tunnel), Kontosperre für 15 Minuten nach 5 Fehlversuchen, Honeypot gegen Bot-Registrierungen, timing-safe Login/Passwort-Reset, serverseitige Eingabevalidierung, Protokoll jedes Login-Fehlversuchs (IP + maskierte E-Mail) und Warnung bei gehäuften Fehlversuchen inkl. häufigster IPs/Konten

---

## Voraussetzungen

- Docker + Docker Compose
- Node.js 26 und npm (wie in CI und Docker-Images; für Backend-Tests und Playwright-E2E-Tests, die `deploy.sh` beim manuellen Deploy vor dem Build ausführt)
- Git
- Cloudflare-Account (für externen Zugriff mit TLS)
- Gmail-Account mit App-Passwort (für E-Mail-Versand)
- Mindestens **20 GB Festplatte** und **1 GB RAM** auf dem Server — native Module (`better-sqlite3`) müssen kompiliert werden, und Docker-Builds + Test-Läufe brauchen spürbar mehr Headroom als der reine Laufzeitbetrieb

---

## Einrichtung

### 1. Repository klonen

```bash
git clone https://github.com/jbo2k15/haushalts-app.git
cd haushalts-app
```

### 2. VAPID-Keys generieren

```bash
cd backend
npm install
npx web-push generate-vapid-keys
cd ..
```

Die ausgegebenen Keys in die `.env`-Datei eintragen.

### 3. `.env`-Datei erstellen

```bash
cp .env.example .env
```

Alle Werte in `.env` ausfüllen:

| Variable | Beschreibung |
|---|---|
| `JWT_SECRET` | Langer zufälliger String — `openssl rand -hex 32` |
| `ADMIN_EMAIL` | E-Mail-Adresse des ersten Admin-Accounts |
| `ADMIN_PASSWORD` | Initiales Admin-Passwort (min. 10 Zeichen, Groß-/Kleinbuchstaben, Zahl, Sonderzeichen) |
| `FRONTEND_URL` | Deine Domain (z.B. `https://haushalt.meinedomain.de`): die Adresse, unter der die App im Browser geöffnet wird. Ohne https auf einem anderen Port als 80 muss sie genau stimmen, sonst werden die Anmeldung und jede Änderung abgelehnt (siehe „Herkunftsprüfung“). Ohne https bleibt man ohnehin nur bis zum Neuladen angemeldet, weil der Browser das Sitzungs-Cookie nur über https speichert |
| `API_ORIGIN_CHECK` | Nur für den Notfall: `log` stellt die Herkunftsprüfung vor den Routen außerhalb von `/api/auth` auf „nur protokollieren“ (optional; ohne Angabe und mit jedem anderen Wert ist die Prüfung aktiv). Siehe „Herkunftsprüfung“ |
| `SMTP_HOST` | SMTP-Server (z.B. `smtp.gmail.com`) |
| `SMTP_PORT` | SMTP-Port (z.B. `587`) |
| `SMTP_USER` | Absender-E-Mail-Adresse |
| `SMTP_PASS` | Gmail App-Passwort (siehe unten) |
| `VAPID_PUBLIC_KEY` | Aus Schritt 2 |
| `VAPID_PRIVATE_KEY` | Aus Schritt 2 |
| `VAPID_EMAIL` | `mailto:deine@email.de` |
| `WASTE_ICAL_URL` | iCal-URL des Abfallkalenders (optional, muss mit `https://` beginnen) |
| `DUTY_ICAL_URL` | iCal-URL eines Dienstplan-Kalenders (optional, muss mit `https://` beginnen). Der Link enthält in der Regel einen geheimen Schlüssel und gehört nur in die `.env` |
| `DUTY_ICAL_FILTER` | Nur Termine übernehmen, in denen dieser Text vorkommt (Titel, Beschreibung, Teilnehmer) — für ein Abo, das die Dienste mehrerer Familien enthält (optional) |
| `DUTY_DONE_URL` | Schnittstelle, an die abgehakte Dienste gemeldet werden (optional, `https://`): `POST` mit JSON `{ key, uid, erledigt }` — `uid` ist die UID des Kalendertermins; 200 = bestätigt, 404, 400, 405, 413, 415 = abgelehnt (kein automatischer neuer Versuch), sonst neuer Versuch mit wachsendem Abstand; `Retry-After` wird beachtet |
| `DUTY_DONE_KEY` | Schlüssel für `DUTY_DONE_URL` (optional). Ohne Angabe wird der Parameter `key` bzw. `token` aus `DUTY_ICAL_URL` verwendet |
| `DUTY_FETCH_MINUTES` | Abstand der Kalenderabrufe tagsüber (7–22 Uhr) in Minuten: `15`, `30` oder `60` (optional, Default `15`); nachts wird unabhängig davon nur um 0 und 6 Uhr abgerufen |
| `DUTY_ICAL_LABEL` | Vorsatz im Aufgabentitel, z. B. `Hühner` → „Hühner: Futter runterlassen“ (optional) |
| `WEATHER_LAT` / `WEATHER_LON` | Koordinaten des Haushalts für die Regenmessung (optional — ohne diese Werte bleibt die Wetterabhängigkeit inaktiv) |
| `WEATHER_RAIN_THRESHOLD_MM` | Startwert für die Regenmenge in mm seit Mitternacht, ab der wetterabhängige Aufgaben automatisch erledigt werden (optional, Default `5`). Gilt nur, bis ein Admin den Wert in der Verwaltung (Anbindungen → Wetter) speichert; danach zählt der gespeicherte Wert. Wird auf eine Nachkommastelle gerundet und auf 0,5 bis 50 begrenzt. |
| `FAIRNESS_ENABLED` | `false` schaltet die Fairness-Statistik komplett ab (Karte, Aufwand-Auswahl, Urlaubszeiten); optional, Default an |
| `DISPLAY_API_ENABLED` | `true` schaltet den Zugang für das Familien-Display (`/api/display`) frei; optional, Default aus (alle Display-Endpunkte antworten dann mit 404) |
| `DISPLAY_API_ALLOW_PROXIED` | `true` erlaubt den Display-Zugang auch über die öffentliche Adresse (Cloudflare); optional, Default aus — der Zugang funktioniert dann nur im Heimnetz |

**Registrierung:** Die Selbst-Registrierung ist standardmäßig **aus** (`POST /api/auth/register` antwortet mit 404, der Link auf der Anmeldeseite entfällt). Um ein neues Mitglied aufzunehmen, schaltet ein Admin sie unter *Verwaltung → Haushalt → Personen → Registrierung erlauben* ein, lässt das Konto anlegen, schaltet es frei und schaltet die Registrierung wieder aus. Admins bekommen bei jeder neuen Registrierung eine Push-Nachricht; nie freigeschaltete Registrierungen werden nach 10 Tagen automatisch gelöscht.

### 4. App starten

```bash
docker compose up --build -d
```

Der erste Admin-Account wird automatisch mit den Werten aus `ADMIN_EMAIL` und `ADMIN_PASSWORD` angelegt. Das Passwort muss beim ersten Login geändert werden.

---

## Deploy-Script

Für einfaches Einspielen von Updates steht ein Deploy-Script bereit:

```bash
# Einmalig einrichten
cp scripts/deploy.sh /usr/local/bin/deploy
chmod +x /usr/local/bin/deploy

# Danach von überall ausführbar
deploy
```

Das Script führt automatisch `git pull`, Backend-Tests, Playwright-E2E-Tests (nur bei Frontend-Änderungen), Docker Build & Start und den Smoke-Test aus. Gebaut werden nur die Images, deren Verzeichnis (`backend/` bzw. `frontend/`) sich seit dem letzten erfolgreichen Deploy tatsächlich geändert hat (Merker in `.last-deploy`, nicht versioniert).

### Automatischer Deploy (self-hosted Runner)

Optional: Ein Push nach `main` kann nach grüner CI automatisch deployen. Dafür läuft in LXC 103 ein GitHub-Actions-Runner (Label `proxmox-prod`, als root, weil `deploy.sh` apt/Docker-Volumes braucht). Der Job `deploy` in `.github/workflows/ci.yml` ruft `scripts/deploy.sh` mit `SKIP_CI_CHECK=1` (CI-Lauf ist der Aufrufer selbst), `SKIP_TESTS=1` (CI hat getestet) und `NOTIFY_ON_FAILURE=1` (Push an Admins bei Fehler) auf. Das gilt seit 2026-11-10 auch für Commits `chore: auto security patch` des Security-Scans (vorher ausgenommen) – ein automatisches Zurückrollen gibt es nicht: bei einem fehlgeschlagenen Deploy den Patch-Commit per `git revert` zurücknehmen und pushen.

- Vor jedem Deploy legt `deploy.sh` ein Backup `haushalt-<Datum>-predeploy-<HHMM>.db.gz` an.
- Nach einem erfolgreichen Deploy räumt `deploy.sh` den Docker-Build-Cache älter als 48 h und unbenannte Images ab (sonst wächst `/` um rund 1–1,5 GB je Deploy). Volumes bleiben unangetastet. Manuell: `docker system df`, `docker builder prune -f`.
- Runner-Status: `systemctl status 'actions.runner.*'` (Logs: `journalctl -u 'actions.runner.*' -n 50`).
- Runner offline → Deploy-Job wartet in der Queue; der manuelle `deploy` hängt dann am CI-Gate: `SKIP_CI_CHECK=1 deploy`.
- Deploy bricht mit `npm error code ECONNRESET` beim Docker-Build ab → kurzer Netzwerkfehler des Servers, kein Code-Problem: den fehlgeschlagenen Job in GitHub Actions einfach neu starten („Re-run failed jobs“). Die alten Container laufen bis dahin weiter.
- Voraussetzung (öffentliches Repo!): GitHub → Settings → Actions → General → „Require approval for all outside collaborators“. Zusätzlich sind Pull Requests auf „Collaborators only“ beschränkt (Settings → General → Features); Dependabot kann trotzdem PRs anlegen.

### Wöchentlicher Neubau

Die Basis-Images sind bewegliche Tags (`node:26-alpine`, `nginxinc/nginx-unprivileged:alpine`). Ihre Sicherheits-Patches kommen nur mit einem Neubau an, und gebaut wird sonst nur, wenn ein Push `backend/` oder `frontend/` ändert. Der Workflow `.github/workflows/rebuild.yml` baut deshalb montags um 02:37 UTC (03:37 MEZ / 04:37 MESZ) beide Images auf dem self-hosted Runner neu und startet die App neu. Er ruft `scripts/deploy.sh` mit `FORCE_REBUILD=1` auf; das CI-Gate bleibt aktiv, gebaut wird also nur ein Stand mit grüner CI.

- Folge: einmal pro Woche ein kurzer Neustart der App, wie bei jedem Deploy.
- Fällt ein verspäteter Lauf in die Zeit von 09:45 bis 10:35 Uhr (tägliches Backup des Servers), wartet er bis 10:35 Uhr.
- Der Lauf zeigt die Node-Version im Backend-Container vor und nach dem Neubau.
- Von Hand: `gh workflow run rebuild.yml`, oder auf dem Server `FORCE_REBUILD=1 SKIP_TESTS=1 deploy`.

Beim allerersten Lauf lädt Playwright einmalig Chromium herunter (~115 MB) — das kann etwas dauern, wird danach aber gecached (`~/.cache/ms-playwright`). Host-seitige `node_modules` bleiben zwischen Deploys erhalten (`npm ci` läuft nur erneut, wenn sich die jeweilige `package-lock.json` seit dem letzten Deploy geändert hat oder `node_modules` noch fehlt) — kostet dauerhaft ca. 500 MB Platz, spart aber die volle Neuinstallation bei jedem Deploy ohne Dependency-Änderung.

---

## Tests

**Backend** (Vitest):

```bash
cd backend
npm install
npm test
npm run test:coverage   # wie in der CI: mit Abdeckung und Untergrenzen (vitest.config.js)
npm run lint            # ESLint, ebenso in frontend/
```

**Frontend E2E** (Playwright, prüft u.a. dass Task-Toggles den echten Server-Zustand widerspiegeln und nicht durch den Service-Worker-Cache verfälscht werden):

```bash
cd frontend
npm install
npx playwright install chromium
npm run test:e2e
```

Der E2E-Test startet automatisch einen eigenen Backend- (Port 3101) und Frontend-Preview-Server (Port 4173) gegen eine isolierte Wegwerf-Datenbank (`backend/e2e.db`) — keine Auswirkung auf die eigentliche Entwicklungs- oder Produktions-Datenbank.

**Ohne Prisma-CLI und ohne Playwright-Browser** (z. B. in einer abgeschotteten Umgebung, in der sich die Prisma-Engine oder Chromium nicht herunterladen lassen) gibt es zwei Schalter:

| Variable | Wirkung |
|---|---|
| `DB_FROM_MIGRATIONS=1` | Backend- und E2E-Tests bauen ihre Wegwerf-Datenbank direkt aus `backend/prisma/migrations/` statt mit `prisma db push`. Prüft nebenbei, dass Schema und Migrationen zusammenpassen. |
| `PLAYWRIGHT_CHROME_PATH=/pfad/zu/chrome` | Playwright nutzt einen vorhandenen Chrome statt des mitgelieferten Chromium. |

CI und normaler lokaler Lauf nutzen beide Schalter nicht.

---

## Datenbank-Backup

Tägliches Backup der SQLite-Datenbank (21 Tage Aufbewahrung):

```bash
# Cronjob einrichten (einmalig)
crontab -e
# Folgende Zeilen einfügen (Backup nachts, Health-Monitor mit Mail-Alarm alle 5 min):
# 0 3 * * * bash /opt/haushalts-app/scripts/backup.sh >> /var/log/haushalts-backup.log 2>&1
# */5 * * * * bash /opt/haushalts-app/scripts/monitor.sh >> /var/log/haushalts-monitor.log 2>&1

# Manuell testen
bash scripts/backup.sh
ls -lh /opt/backups/haushalts-app/
```

Die Zeiten in der crontab gelten in der Zeitzone des Servers; steht er auf UTC, laufen die Jobs eine bzw. zwei Stunden später als nach Ortszeit.

Damit die Logs nicht unbegrenzt wachsen (das Monitor-Log bekommt alle 5 Minuten eine Zeile), eine logrotate-Regel anlegen, z. B. `/etc/logrotate.d/haushalts-app`:

```
/var/log/haushalts-backup.log /var/log/haushalts-monitor.log /var/log/haushalts-host-check.log {
    weekly
    rotate 4
    compress
    missingok
    notifempty
}
```

Prüfen ohne etwas zu ändern: `logrotate -d /etc/logrotate.d/haushalts-app`. Kein Skript wertet sein eigenes Log aus, die Rotation ist also gefahrlos.

Skripte in der crontab immer mit `bash …` aufrufen: Ein direkter Aufruf hängt am Ausführungsrecht der Datei, und das kann ein `git pull`/`git reset` auf dem Server zurücksetzen. Dann scheitert der Cron still mit „Permission denied“ (so geschehen bis 2026-11-30: nächtliche Backups und Monitor liefen nie). Der Host-Check meldet ein zu altes Backup.

## Host-Check

`scripts/host-check.sh` prüft den Server rein lesend: ausstehende (Sicherheits-)Updates und automatische Updates, ausstehender Neustart, unerwartet lauschende Ports, SSH-Einstellungen, Plattenplatz, Zustand und Härtung der Container, Tunnel- und Runner-Dienst, Rechte der `.env`, Alter und Lesbarkeit des letzten Backups. Exit-Code 0 = ok, 1 = Warnungen, 2 = Fehler.

```bash
# Im App-Container (LXC)
bash scripts/host-check.sh

# Auf dem Proxmox-Host selbst (ohne Docker-/App-Prüfungen)
HOST_ROLE=proxmox bash host-check.sh

# Wöchentlich per Cron, nur Auffälligkeiten ins Log
# 30 5 * * 1 bash /opt/haushalts-app/scripts/host-check.sh --quiet >> /var/log/haushalts-host-check.log 2>&1
```

## Container-CVEs (Trivy)

Der Workflow `.github/workflows/trivy.yml` scannt montags auf dem self-hosted Runner die gebauten Images und die Konfiguration (Dockerfiles, `docker-compose.yml`) mit Trivy (HIGH/CRITICAL, `.trivyignore` wird beachtet) und lädt die Ergebnisse nach GitHub Code Scanning hoch (Security → Code scanning, Tool „Trivy“). Manuell: `gh workflow run trivy.yml`. Funde in den Images werden in der Regel durch einen Rebuild (`deploy`) behoben. Ein zusätzliches Cron-Skript für Trivy auf dem Server ist nicht nötig.

---

## Gmail App-Passwort einrichten

1. Google-Konto öffnen → Sicherheit
2. 2-Faktor-Authentifizierung aktivieren (falls noch nicht aktiv)
3. Suche nach „App-Passwörter"
4. Neues App-Passwort erstellen → den 16-stelligen Code in `SMTP_PASS` eintragen

---

## Cloudflare Tunnel einrichten

1. [dash.cloudflare.com](https://dash.cloudflare.com) → Zero Trust → Networks → Tunnels
2. Neuen Tunnel erstellen
3. Connector installieren (Docker-Befehl auf dem Server ausführen)
4. Public Hostname hinzufügen:
   - Domain: `haushalt.meinedomain.de`
   - Service: `http://localhost:80`
5. `FRONTEND_URL` in `.env` entsprechend setzen und Container neu starten
6. Bei Cloudflare für die Domain „Always Use HTTPS“ einschalten (SSL/TLS → Edge Certificates), damit die App von außen nicht über `http://` erreichbar ist (siehe „Herkunftsprüfung“)

Echte Client-IP: Läuft `cloudflared` auf dem Docker-Host (oder in einem Docker-Netz), übernimmt nginx die Besucher-IP aus dem Header `CF-Connecting-IP` (`set_real_ip_from 172.16.0.0/12` in `frontend/nginx.conf`). Rate-Limiting und Login-Protokoll arbeiten dadurch pro echter IP. Läuft der Tunnel auf einer anderen Maschine im LAN, muss deren Adresse dort zusätzlich eingetragen werden — sonst greift das Rate-Limit für alle Besucher gemeinsam.

---

## Herkunftsprüfung

Die App nimmt unter `/api` nur Anfragen an, die laut Browser von ihr selbst kommen (Kopfzeilen `Sec-Fetch-Site` und `Origin`). Eine fremde Webseite oder eine andere Subdomain derselben Domain bekommt `403` („Diese Anfrage kommt nicht aus der App.“). So kann eine fremde Seite keine Anmeldung auslösen, und Anfragen, die sie selbst an die App schickt, brauchen die Anfragegrenzen nicht auf (die zählen je IP und damit für den ganzen Haushalt): Abgelehntes zählt nicht mit. Das gilt über https; was die Prüfung nicht abdeckt, steht in der Liste.

- **Wer durchkommt:** die App selbst, die unter `FRONTEND_URL` eingetragene Adresse und alles, was ohne Browser anfragt (Familien-Display über Home Assistant, Überwachung, `scripts/smoke-test.sh`). Solche Anfragen schicken keine der beiden Kopfzeilen; für sie gelten die Anfragegrenzen wie bisher.
- **Ohne https** schicken Browser `Sec-Fetch-Site` nicht. Dort entscheidet `Origin`, das Browser nur bei Änderungen mitschicken; lesende Anfragen einer fremden Seite (etwa eingebettete Bilder) erkennt die Prüfung dann nicht, sie laufen durch und zählen mit. Das betrifft die Adresse im Heimnetz und ebenso eine öffentliche Adresse, die auch `http://` annimmt. Für die öffentliche Adresse deshalb bei Cloudflare „Always Use HTTPS“ einschalten (SSL/TLS → Edge Certificates). Browser, die die App schon einmal über https geöffnet haben, wechseln wegen HSTS von selbst auf https.
- **App im fremden Fenster:** Eine fremde Seite konnte die App nach einem Klick in einem Fenster öffnen und dieses immer wieder neu laden lassen; die Anfragen, die die App dabei stellt (darunter die Sitzungserneuerung, 30 in 15 Minuten), sind ihre eigenen und zählen. Dagegen schickt der Frontend-Container die Kopfzeile `Cross-Origin-Opener-Policy: same-origin` (`frontend/security-headers.inc`): Die fremde Seite verliert den Zugriff auf das geöffnete Fenster, es bleibt bei einem Laden je Klick. Browser beachten die Kopfzeile nur über https. Auf einem Gerät, das die App schon kennt, liefert der Service Worker die Startseite aus seinem Vorrat, mit den Kopfzeilen von damals; eine geänderte Kopfzeile gilt dort erst, wenn die neue Version der App übernommen ist („Neue Version verfügbar“ oder alle Fenster der App geschlossen).
- **Ist die Grenze der Sitzungserneuerung doch erreicht,** springt die App nicht mehr zur Anmeldeseite. Sie zeigt den Hinweis „Einen Moment bitte“, wartet die vom Server genannte Zeit ab und versucht es dann von selbst wieder, auch nach einem Netzausfall oder wenn das Gerät geschlafen hat. Eine bestehende Anmeldung bleibt dabei erhalten. Wer nicht warten will, kann sich neu anmelden. Was jemand im Moment der Pause gerade speichern wollte, wird nicht nachgeholt; der Hinweis bittet dann darum, kurz nachzusehen, und nach der Pause zeigt die App den Stand des Servers.
- **Ist der Server beim Öffnen der App nicht zu erreichen** (kein Netz, keine Antwort, ein Serverfehler wie 502, solange ein Deploy läuft, oder eine Antwort, die nicht von der App stammt), wertet die App das ebenfalls nicht als abgemeldet. Sie zeigt „Server nicht erreichbar“, versucht es von selbst wieder (nach 5, 10, 20 bis höchstens 60 Sekunden, außerdem sofort, wenn das Netz zurück ist) und bietet „Erneut versuchen“ an. Zur Anmeldeseite führt erst die Absage des Servers selbst (401, oder 403 von der Herkunftsprüfung). Ganz ohne Netz erscheint der Hinweis nur über die Startadresse, unter der die installierte App öffnet; andere Adressen zeigen dann die Fehlerseite des Browsers.
- **Mitten in der Nutzung** schickt ein solcher Fehler niemanden mehr zur Anmeldeseite. Aufgabenliste, Vorrat und Verwaltung zeigen beim Laden eine Meldung. Scheitert eine einzelne Aktion (etwa Abhaken oder eine Menge ändern), springt die Anzeige zurück, und eine Meldung über der Navigation nennt Aktion und Grund. Danach lädt die App die Ansicht neu und räumt die Meldung weg, wenn die Änderung doch angekommen war. Auch das Abmelden meldet, wenn es nicht geklappt hat; man bleibt dann sichtbar angemeldet, weil nur der Server die Sitzung beenden kann. Nach einem Fehlversuch wartet die App mit der nächsten Sitzungserneuerung denselben wachsenden Abstand ab, damit Abfragen im Hintergrund den Server nicht im Sekundentakt fragen.
- **Mehrere Tabs oder Fenster** erneuern die Sitzung über https nacheinander (Sperre des Browsers). Gleichzeitig ginge sie verloren: Jede Erneuerung tauscht das Cookie aus, und die zweite bekäme eine Absage, die das neue Cookie löscht. Ohne https (Heimnetz) gibt es diese Sperre nicht.
- **Im Log** steht je abgelehnter Kombination aus Methode, Bereich und Herkunft höchstens eine Zeile pro Stunde: `docker compose logs backend | grep HERKUNFT`. Adressen, die es nicht gibt, stehen gemeinsam als `/api/(andere)` darin. Mehr als 200 Kombinationen je Stunde werden nicht gemeldet; ist die Obergrenze erreicht, steht das einmal im Log, und eine fehlende Zeile heißt dann nicht, dass nichts abgelehnt wurde.

**Rücksprung:** Sperrt die Prüfung ein echtes Gerät aus, in `.env` `API_ORIGIN_CHECK=log` setzen und das Backend neu starten (`docker compose up -d backend`). Die Routen außerhalb von `/api/auth` lassen dann wieder alles durch und schreiben nur die Zeile ins Log („nur protokolliert“ statt „abgelehnt“); an ihr lässt sich ablesen, welche Anfrage betroffen war (Methode, Bereich und Herkunft, nicht die genaue Adresse). Die Prüfung vor `/api/auth` (Anmelden, Sitzung erneuern, Passwort) bleibt dabei aktiv. Zum Wiedereinschalten die Zeile entfernen und das Backend neu starten.

---

## Familien-Display anbinden

Ein Wanddisplay (z. B. ein Home-Assistant-Dashboard) greift über `/api/display` auf die App zu — mit einem eigenen Schlüssel, getrennt von den Nutzerkonten.

1. In `.env` `DISPLAY_API_ENABLED=true` setzen und den Backend-Container neu starten.
2. In der App unter **Verwaltung → Anbindungen → Familien-Display** einen Display-Schlüssel anlegen. Der Schlüssel (beginnt mit `hd_`) wird nur einmal angezeigt; gespeichert wird nur sein Hash.
3. Das Display ruft die App **direkt im Heimnetz** auf (z. B. `http://<server>/api/display/overview`) und schickt den Schlüssel als `Authorization: Bearer hd_…`. Über die öffentliche Adresse (Cloudflare) wird der Zugang abgewiesen, auch mit gültigem Schlüssel — es sei denn, `DISPLAY_API_ALLOW_PROXIED=true` ist gesetzt. Der Aufruf muss ohne Browser geschehen (z. B. als REST-Sensor und REST-Befehl in Home Assistant): Eine Webseite auf einer anderen Adresse wird von der Herkunftsprüfung abgewiesen und käme wegen CORS ohnehin nicht an die Antwort.

| Endpunkt | Zweck |
|---|---|
| `GET /api/display/overview` | Aufgaben, Personen (Farbe, Punktestand) und knapper Vorrat in einer Antwort |
| `GET /api/display/storage` | Alle Lagerorte mit ihren Artikeln (Menge, Einheit, Mindestmenge, knapp ja/nein) |
| `POST /api/display/tasks/:id/complete` | Aufgabe für eine gewählte Person abhaken oder mit `completed: false` zurücknehmen (idempotent) |
| `POST /api/display/tasks/:id/uncomplete-last` | Letzte Erledigung einer mehrfach erledigbaren Aufgabe zurücknehmen |
| `POST /api/display/storage/items/:id/restock` | Bestand eines Artikels erhöhen |
| `POST /api/display/storage/items/:id/adjust` | Bestand um `delta` erhöhen oder verringern (nie unter 0) |

Jede Aufgabe in `overview` trägt neben Titel, Art (`type`), Tageszeit (`timeOfDay`), Fälligkeit (`dueDate`) und Erledigt-Stand zwei Felder zur Herkunft: `isAutoGenerated` ist bei automatisch angelegten Aufgaben `true`; `autoSource` ist dann `"duty"` für einen Dienst aus dem Dienstplan-Kalender und `null` für einen Abfalltermin. Von Hand angelegte Aufgaben haben `isAutoGenerated: false`. `dueTime` nennt die Uhrzeit eines Dienstes als Text `"HH:MM"` in Ortszeit (z. B. `"09:00"`); bei ganztägigen Diensten, Abfallterminen und allen übrigen Aufgaben ist es `null`. Damit kann das Display Dienste, Tonnen und eigene Aufgaben unterschiedlich darstellen.

Ein Display-Schlüssel gilt ausschließlich für diese Endpunkte, nicht für die übrige App. Bei jeder Erledigung wird gespeichert, ob sie aus der App oder vom Display kam (`TaskLog.source`), weil am Display jede Person ohne Anmeldung gewählt werden kann.

---

## App als PWA installieren

**Android (Chrome):** Menü → „Zum Startbildschirm hinzufügen"

**iOS (Safari):** Teilen-Symbol → „Zum Home-Bildschirm"

---

## Updates einspielen

```bash
deploy
```

oder manuell:

```bash
git pull
docker compose up --build -d
```

---

## Versionierung

Die App-Version steht in `frontend/package.json` und `backend/package.json` (Semantic Versioning: `MAJOR.MINOR.PATCH`) und wird in der App angezeigt. Releases laufen über den Claude-Code-Befehl `/release <version>` (`.claude/commands/release.md`): Version in beiden `package.json` und `package-lock.json` hochzählen, nutzerorientierte Release-Note in `backend/src/data/release-notes.json` (erscheint nach dem Update einmalig in der App), README-Checkliste, Tests, annotierter Tag.

Technische Release Notes werden zusätzlich als [GitHub Releases](https://github.com/jbo2k15/haushalts-app/releases) veröffentlicht.

---

## Lizenz

© 2026 jbo2k15. Alle Rechte vorbehalten.

Der Quellcode ist öffentlich einsehbar, steht aber unter keiner Open-Source-Lizenz. Kopieren, Weiterverwenden oder Weiterverbreiten — ganz oder in Teilen — ist ohne ausdrückliche Erlaubnis nicht gestattet.
