# Schnittstelle zum Dienstplan (Sicht der Haushalts-App)

Stand: 2026-12-18, Code nach Version 1.26.0. Dieses Dokument beschreibt, was die Haushalts-App von der Quelle des Dienstplans erwartet und wie sie sich ihr gegenüber verhält. Es ist aus dem Code abgeleitet (`backend/src/services/duty-feed.js`, `duty-calendar.js`, `duty-done.js`, `duty-schedule.js`), nicht aus einer Spezifikation der Gegenseite; eine solche wurde bisher nicht veröffentlicht. Die Antworten der Gegenseite vom 2026-12-17 (huhn-support #6) sind eingearbeitet und in Abschnitt 4 zusammengefasst. Weicht die Gegenseite ab, gilt ihr Verhalten, und dieses Dokument wird angepasst.

Die Anbindung hat zwei Teile: Die Haushalts-App **liest** einen Kalender im iCal-Format und **meldet** erledigte Dienste an eine Schreibschnittstelle. Beides ist optional und wird über die `.env` eingeschaltet (siehe README). Der Kalenderlink enthält einen geheimen Schlüssel und steht nur dort.

## 1. Kalender lesen

### Abruf

| Punkt | Verhalten der Haushalts-App |
|---|---|
| Methode | `GET` auf den Kalenderlink (`DUTY_ICAL_URL`), nur HTTPS |
| Schlüssel | Teil des Links, als Parameter `key` oder `token` |
| Kopfzeilen | `Accept: text/calendar`; nach dem ersten erfolgreichen Abruf `If-None-Match` (wenn die Quelle `ETag` lieferte), sonst `If-Modified-Since` (wenn sie `Last-Modified` lieferte) |
| Zeitlimit | 15 Sekunden je Versuch |
| Abrufzeiten | alle 15 Minuten von 07:00 bis 22:00 Uhr, dazu 0 und 6 Uhr (Europe/Berlin); einmal nach jedem Neustart der App. Rechnerisch 63 Abrufe am Tag. Das Raster lässt sich über `DUTY_FETCH_MINUTES` auf 30 oder 60 Minuten strecken |

### Antworten

| Antwort der Quelle | Folge |
|---|---|
| `200` mit iCal-Inhalt | Kalender wird ausgewertet; `ETag` und `Last-Modified` werden für den nächsten Abruf gemerkt |
| `304` | Der zuletzt gelesene Kalender gilt weiter; ausgewertet wird trotzdem (der Tag kann gewechselt haben) |
| `429` oder jede Antwort mit `Retry-After` | Abrufpause für die genannte Zeit (Sekunden oder HTTP-Datum), ohne Angabe 60 Minuten, höchstens 24 Stunden; in der Pause kein Abruf. `429` steht bei der Quelle für eine Pause wegen ihres Datenbank-Kontingents, nicht für eine feste Zahl erlaubter Abrufe |
| übrige `4xx` | kein weiterer Versuch bis zum nächsten regulären Abruf |
| `5xx` ohne `Retry-After`, Zeitüberschreitung, Verbindungsfehler | bis zu drei Versuche mit 5 und 10 Sekunden Abstand, danach bis zum nächsten regulären Abruf Ruhe |

### Ausgewertete Angaben je Termin (`VEVENT`)

| Feld | Verwendung | Erwartung an die Quelle |
|---|---|---|
| `UID` | Zuordnung des Termins für Meldungen und für den Vortagsabgleich | bleibt für denselben Dienst unverändert, auch wenn sich der Termin sonst ändert |
| `SUMMARY` | Titel der Aufgabe; Emojis werden entfernt, ab 80 Zeichen wird gekürzt; ein optionales Präfix kommt aus `DUTY_ICAL_LABEL` | nicht leer |
| `DTSTART` | Datum des Dienstes in Europe/Berlin; eine Uhrzeit bestimmt Tageszeit (vor 11 Uhr morgens, vor 15 Uhr mittags, sonst abends), Reihenfolge und die Erinnerung 30 Minuten vorher; ein ganztägiger Termin hat keine Uhrzeit und keine Erinnerung | Datum oder Datum mit Uhrzeit |
| `X-HUHN-ERLEDIGT` | `TRUE` = in der Quelle erledigt, `FALSE` = offen; fehlt das Feld, gilt der Stand als unbekannt (nicht als offen) und es passiert nichts. Groß- und Kleinschreibung egal, auch ohne `X-` wird das Feld erkannt | je Termin gesetzt, sobald die Quelle den Stand kennt, auch für zuordenbare vergangene Termine im Fenster; ältere, nicht mehr zuordenbare Termine können ohne das Feld erscheinen |
| `DESCRIPTION`, `LOCATION`, `ATTENDEE`, `ORGANIZER` | nur für den optionalen Filter `DUTY_ICAL_FILTER` (Textsuche über diese Felder und `SUMMARY`) | keine |

Nicht ausgewertet werden `SEQUENCE`, `LAST-MODIFIED`, `STATUS` und Serienregeln. Von einem Serientermin (`RRULE`) zählt nur der erste Termin; die Quelle sollte Einzeltermine liefern.

### Was aus den Terminen wird

- **Zeitfenster:** Aufgaben entstehen für Termine von heute bis sieben Tage voraus. Termine der Vergangenheit werden nicht angelegt.
- **Anlegen, Umbenennen, Entfernen:** Ein Termin gilt als derselbe, wenn Titel, Datum und Uhrzeit übereinstimmen. Verschwindet ein Termin aus dem Kalender, wird seine Aufgabe entfernt, solange sie nicht erledigt ist.
- **Haken übernehmen (heute):** Liefert der Kalender für einen Dienst von heute `TRUE` und ist er hier offen, wird er hier erledigt, ohne Person und ohne Punkte, mit einem Verlaufseintrag unter „Dienstplan“. Liefert er `FALSE` für einen so übernommenen Haken, wird der Haken hier wieder entfernt. Beides löst keine Meldung an die Schreibschnittstelle aus.
- **Schonfrist:** In den zehn Minuten nach einer bestätigten eigenen Meldung wird ein abweichender Kalenderstand für diesen Dienst nicht übernommen, weil der Kalender den neuen Stand noch nicht zeigen muss. Eine feste Höchstdauer, bis ein Haken im Kalender sichtbar ist, sagt die Quelle nicht zu; nach einer Änderung aktualisiert sie den Kalender ereignisbezogen, bei Fehlern kann es länger dauern.
- **Vortagsabgleich:** Die Abrufe um 0 und 6 Uhr tragen für bekannte Dienste von gestern einen `TRUE`-Stand nach, zugeordnet über die `UID`. Eine Rücknahme (`FALSE`) für gestern bleibt ohne Wirkung. Dafür muss der Kalender die Termine des Vortags samt `X-HUHN-ERLEDIGT` noch enthalten.
- **Nachvollziehbarkeit:** Die Haushalts-App hält im Log fest, was der Kalender über die Dienste von heute sagt („Kalender für heute: 1 erledigt, 1 offen, 0 ohne Angabe“), einmal nach dem Start und danach bei jeder Änderung. Beim Vortagsabgleich steht dasselbe für gestern. So lässt sich ablesen, seit wann der Kalender einen Haken meldet. Nur Zahlen, keine Titel, Namen oder UIDs.

## 2. Erledigte Dienste melden

### Anfrage

| Punkt | Verhalten der Haushalts-App |
|---|---|
| Wann | sofort beim Abhaken oder Zurücknehmen eines Dienstes in der Haushalts-App oder am Familien-Display; nie als Folge eines aus dem Kalender übernommenen Standes |
| Methode | `POST` auf `DUTY_DONE_URL`, nur HTTPS, `Content-Type: application/json` |
| Inhalt | `{"key": "<Schlüssel>", "uid": "<UID des Termins>", "erledigt": true}` bzw. `false` |
| Schlüssel | `DUTY_DONE_KEY`, sonst der Parameter `key` oder `token` aus dem Kalenderlink |
| Zeitlimit | 8 Sekunden |
| Stand | Gemeldet wird immer der aktuelle Stand zum Zeitpunkt des Sendens, nicht der Auslöser; mehrfaches Senden desselben Standes muss folgenlos bleiben (idempotent) |

Wer abgehakt hat, wird nicht mitgeschickt.

### Antworten

| Antwort der Quelle | Folge |
|---|---|
| `200` (ohne Inhalt) | Meldung gilt als bestätigt; die Quelle antwortet so auch, wenn der gemeldete Stand dort schon bestand |
| `404` | endgültig abgelehnt (Termin unbekannt oder Schlüssel ohne Berechtigung): kein weiterer Versuch von selbst, Hinweis an die Admins; erneut senden nur von Hand |
| `400`, `405`, `413`, `415` | endgültig abgelehnt (ungültige Anfrage, Methode, Größe, Medientyp): die unveränderte Anfrage wird nicht wiederholt, Hinweis an die Admins; Konfiguration oder Format prüfen, danach erneut senden von Hand |
| `429` oder jede Antwort mit `Retry-After` | alle Meldungen ruhen für die genannte Zeit, ohne Angabe 60 Minuten, höchstens 24 Stunden. Ein `503` aus der Anwendung der Quelle nennt mindestens 900 Sekunden |
| jede andere Antwort (z. B. `503` ohne `Retry-After`), Zeitüberschreitung, Verbindungsfehler | neuer Versuch für diesen Dienst nach 15, 30, 60, 120 Minuten, danach alle 4 Stunden |

Antworten einer vorgeschalteten Schicht (Webserver, Proxy) können von dieser Tabelle abweichen; die Haushalts-App behandelt sie nach dem Statuscode.

- **503 heißt „unbekannt“:** Ein `503` sagt nichts darüber, ob der Haken bei der Quelle angekommen ist. Deshalb wird vor jeder Wiederholung beim Kalenderabruf erst der Kalender abgeglichen, und gesendet wird immer der aktuelle eigene Stand.
- **Erledigt sich von selbst:** Zeigt der Kalender für einen Dienst mit ausstehender Meldung bereits den hiesigen Stand, gilt die Meldung als nicht mehr nötig und wird nicht wiederholt. Das gilt für Dienste von heute und von gestern, bei jedem Abruf.
- **Nachholen:** Ausstehende Meldungen für Dienste von heute und gestern werden bei jedem Kalenderabruf nach dem Abgleich wiederholt, auch wenn der Abruf selbst fehlschlug. Zwischen den Abrufen (nachts) prüft die Haushalts-App sie zusätzlich alle 15 Minuten. Ältere Meldungen werden nicht mehr gesendet.
- **Hinweis an die Admins:** nach drei Stunden ohne erfolgreiche Meldung einmal je Dienst.
- **Fehlersuche:** Bei einer Antwort ungleich `200` protokolliert die Haushalts-App `Content-Type`, `Retry-After`, `X-Request-ID`, `Server` und die ersten 500 Zeichen des Antworttextes; Schlüssel und Adresse werden darin unkenntlich gemacht. Eine `X-Request-ID` (höchstens 80 Zeichen aus Buchstaben, Ziffern und `. _ : -`) wird in der Admin-Karte angezeigt und kann der Gegenseite zur Suche genannt werden.

## 3. Absprachen mit der Gegenseite

- Kalenderlink, Schlüssel und `UID`s bleiben stabil, auch über Umbauten der Quelle hinweg.
- Der Kalender ist seit 2026-12-11 eine statisch erzeugte Datei, die bei jeder Änderung neu geschrieben wird; er enthält Termine von 30 Tagen zurück bis 90 Tagen voraus und liefert `ETag` (Angaben der Gegenseite).
- Das Abrufraster von 15 Minuten ist von der Gegenseite für den Dauerbetrieb freigegeben (2026-12-11); verdichtet wird es nicht ohne Rücksprache.
- Keine Schreibaufrufe zu Testzwecken; `Retry-After` und Abrufpausen werden beachtet.
- Zugesagt, noch nicht geliefert: zusätzliche Felder im Kalender dafür, wer einen Dienst abgehakt hat und wann. Bis dahin zeigt der Verlauf „Dienstplan“ und den Zeitpunkt der Übernahme.

## 4. Antworten der Gegenseite (2026-12-17)

Die Fragen aus huhn-support #6 hat die Gegenseite anhand ihres Codes beantwortet, ohne produktive Aufrufe. Eingearbeitet in die Abschnitte oben.

1. **Schreibschnittstelle:** Felder und Idempotenz stimmen. `200` ohne Inhalt bestätigt auch einen schon bestehenden Stand, `404` ist endgültig. Dazu kommen `400`, `405`, `413` und `415`, bei denen die unveränderte Anfrage nicht wiederholt werden soll. `429` und `503` nennen `Retry-After`; bei einem `503` aus der Anwendung mindestens 900 Sekunden. Ein `503` belegt weder Erfolg noch Misserfolg.
2. **`X-HUHN-ERLEDIGT` in der Vergangenheit:** `TRUE` oder `FALSE`, solange der Stand bekannt und der Termin zuordenbar ist, auch an vergangenen Tagen im Fenster. Nicht mehr zuordenbare Alttermine können ohne das Feld erscheinen; eine Garantie für jeden alten Termin gibt es nicht. Für den Vortagsabgleich genügt das.
3. **Aktualität:** Nach einer bestätigten Änderung wird der Kalender ereignisbezogen neu geschrieben, mit neuem `ETag`. Eine feste Höchstdauer bis zur Sichtbarkeit ist nicht zugesagt. Schonfrist und Wiederholung des Vortagsabgleichs um 6 Uhr bleiben deshalb.
4. **Obergrenze:** Keine feste Zahl erlaubter Abrufe oder Meldungen. `429` steht für eine Pause wegen des Datenbank-Kontingents der Quelle. Das 15-Minuten-Raster bleibt freigegeben.
