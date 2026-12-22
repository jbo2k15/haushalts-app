# Schnittstelle Eierbestand (Sicht der Haushalts-App)

Stand: 2026-12-21. Abgestimmt in huhn-support #7: Angebot der Haushalts-App, Annahme durch die Hühner-App am 2026-12-20. Abgeleitet aus dem Code (`backend/src/services/egg-stock.js`). Der Stand der Absprachen steht in Abschnitt 4. Weicht die Gegenseite ab, gilt ihr Verhalten, und dieses Dokument wird angepasst.

Die Haushalts-App meldet den Bestand **eines** Vorrats-Artikels (Eier, Lagerort Garage) von sich aus an die Hühner-App. Auf unserer Seite entsteht keine neue Schnittstelle. Die Meldung ist optional und wird über die `.env` eingeschaltet (siehe README). Adresse und Schlüssel werden auf privatem Weg ausgetauscht und stehen nur dort.

## 1. Anfrage

| Punkt | Verhalten der Haushalts-App |
|---|---|
| Methode | `POST` auf `EGG_STOCK_URL`, nur HTTPS, `Content-Type: application/json` |
| Inhalt | `{"key": "<Schlüssel>", "bestand": 20, "einheit": "Stück", "stand": "2026-12-20T18:19:13.482Z"}` |
| Schlüssel | `EGG_STOCK_KEY`, ein eigener Schlüssel nur für Bestandsmeldungen. Kein Rückfall auf den Kalender- oder Dienstschlüssel; ist einer davon eingetragen, bleibt die Meldung aus |
| `bestand` | die **verfügbaren** Eier: Bestand des Artikels (Kommazahlen abgerundet) minus Reserve (`EGG_STOCK_RESERVE`, Default 0), nie unter 0. Ganze Zahl ab 0, die genaue Anzahl, keine Stufen. `0` ist ein gültiger Bestand. Der Gesamtbestand und die Reserve selbst werden nicht übertragen |
| `einheit` | immer `Stück` |
| `stand` | Zeitpunkt der letzten Änderung des Bestands, UTC mit Millisekunden. Jede Meldung mit geändertem Bestand hat einen späteren `stand` als die vorige, auch bei zwei Änderungen in derselben Millisekunde oder wenn die Serveruhr zurückspringt. Gemessen wird beim Abgleich, also bis zu einer Minute nach der Änderung |
| Zeitlimit | 8 Sekunden |
| Weiterleitungen | werden nicht verfolgt (Schlüssel im Body) |

Mehr verlässt die Haushalts-App nicht: keine anderen Artikel, keine Namen, keine internen Kennungen.

## 2. Wann gemeldet wird

- **Bei Änderung:** nach jeder Mengenänderung im Vorrat (App und Familien-Display); rasche Änderungen hintereinander werden über eine Minute zusammengefasst. Zusätzlich prüft der Scheduler alle 15 Minuten.
- **Lebenszeichen:** 24 Stunden nach der letzten bestätigten Meldung wird derselbe Stand (gleicher `bestand`, gleicher `stand`) erneut gesendet.
- **Unbekannt ist nicht 0:** Ist der Artikel gelöscht, liegt er nicht im Lagerort aus `EGG_STOCK_LOCATION` (Default `Garage`) oder hat er eine andere Einheit als Stück (leer, `Stück`, `Stk.`), wird nichts gesendet, auch kein Lebenszeichen. Die Hühner-App zeigt den Bestand dann nach 48 Stunden als nicht aktuell.
- **Genauigkeit:** Der Bestand wird von Hand gepflegt; er stimmt so gut, wie er nachgetragen wird.

## 3. Antworten

Wie bei „Dienst erledigt“ (`SCHNITTSTELLE-DIENSTPLAN.md`, Abschnitt 2):

| Antwort der Gegenseite | Folge |
|---|---|
| `200` | bestätigt; das Lebenszeichen läuft ab jetzt neu |
| `400`, `404`, `405`, `413`, `415`, `3xx` | endgültig abgelehnt: kein automatischer neuer Versuch, kein Lebenszeichen, Hinweis an die Admins. Nach Korrektur der `.env` genügt ein Neustart; eine neue Bestandsänderung versucht es ebenfalls einmal |
| `429` oder jede Antwort mit `Retry-After` | alle Meldungen ruhen für die genannte Zeit, ohne Angabe 60 Minuten, höchstens 24 Stunden |
| jede andere Antwort, Zeitüberschreitung, Verbindungsfehler | neuer Versuch nach 15, 30, 60, 120 Minuten, danach alle 4 Stunden |

- **Hinweis an die Admins:** wenn eine Meldung (Änderung oder Lebenszeichen) über 6 Stunden aussteht, einmal.
- **Log:** jede Meldung mit Ergebnis und Dauer (`docker compose logs | grep Eierbestand`), ohne Adresse und Schlüssel; bei Fehlschlag zusätzlich `Content-Type`, `Retry-After`, `X-Request-ID`, `Server` und der Anfang des Antworttexts.
- **Tests:** keine Testmeldungen an das Produktivsystem der Gegenseite, solange sie den Empfang nicht freigibt.

## 4. Absprachen und offene Fragen

Vereinbart (Hühner-App, 2026-12-20): eigener Schlüssel; Meldung bei Änderung und täglich als Lebenszeichen; `0` ist gültig; ältere Stände überschreiben neuere nicht; gleiche Meldungen sind idempotent; nach 48 Stunden ohne Lebenszeichen gilt der Bestand dort als nicht aktuell. Entnahmen aus der Hühner-App sind nicht Teil dieses Schritts.

Entschieden (Betreiber der Haushalts-App, 2026-12-21, auf die Frage der Hühner-App vom selben Tag): `bestand` ist die genaue Anzahl der verfügbaren Eier nach Abzug einer einstellbaren Reserve (zunächst 0); keine Stufen. Eine geänderte Reserve wirkt wie eine Bestandsänderung und wird mit späterem `stand` gemeldet.

Antworten der Hühner-App (2026-12-21) auf unsere Rückfragen vom 2026-12-20. Es sind Vertragsdetails; der Empfang dort ist noch nicht produktiv geprüft:

- **Lebenszeichen:** Eine gültige Meldung mit unverändertem `bestand` und `stand` erneuert das Lebenszeichen. Die 48 Stunden zählen ab dem Empfang der letzten gültigen Meldung. Veraltete Meldungen ändern nichts und erneuern es nicht.
- **Format:** `stand` in UTC mit Millisekunden wird angenommen.
- **Uhrabweichung:** Ein `stand` bis fünf Minuten nach der Serverzeit der Gegenseite wird angenommen, darüber `400` ohne Übernahme.
- **Widerspruch:** gleicher `stand` mit anderem `bestand` ergibt `400`. Unsere Meldungen lösen das nicht aus, weil jeder geänderte Bestand einen späteren `stand` bekommt.
- **Anzeige dort:** nur die genaue Anzahl der verfügbaren Eier, keine Zeitangabe; nach 48 Stunden ohne Lebenszeichen „Bestand nicht aktuell“.

Entschieden (Betreiber der Haushalts-App, 2026-12-21): Die Grenze von fünf Minuten und die Ablehnung bei Widerspruch werden akzeptiert. Vor dem Produktivbetrieb wird getrennt getestet, siehe Abschnitt 5.

Folge einer vorgehenden Uhr: Da `stand` nie kleiner wird, können Meldungen auch nach der Korrektur der Uhr noch abgelehnt werden, bis die Uhrzeit den zuletzt gespeicherten `stand` höchstens um fünf Minuten unterschreitet. Danach genügt eine Bestandsänderung oder ein Neustart.

## 5. Test und Umstellung auf Produktion

Die App meldet genau einen Artikel an eine Adresse. Getestet wird deshalb **vor** dem Produktivbetrieb, nicht daneben:

1. Eigenen Testartikel im eingestellten Lagerort anlegen. Er ist im Vorrat für alle sichtbar.
2. Testadresse und Testschlüssel der Hühner-App sowie die ID des Testartikels in die `.env` eintragen, Backend neu starten. Der echte Bestand wird dabei nicht gemeldet.
3. Nach Freigabe beider Betreiber Adresse, Schlüssel und Artikel-ID auf Produktion umstellen, neu starten, Testartikel löschen.
4. Den Bestand des echten Artikels einmal ändern und die Bestätigung im Log prüfen. Grund: Der Meldestand wird beim Umstellen nicht zurückgesetzt. Ist die Zahl zufällig dieselbe wie zuletzt beim Testartikel, käme die erste Meldung sonst erst mit dem nächsten Lebenszeichen, also bis zu 24 Stunden später.

Ein Testbestand neben dem laufenden Produktivbetrieb ist in derselben App damit nicht möglich. Für die Entnahmen (Abschnitt 6) wird deshalb in einer getrennten Testinstanz getestet.

## 6. Entnahmen über die Hühner-App (huhn-support #8)

Mitglieder der Hühnergemeinschaft buchen eine Entnahme in der Hühner-App; deren Server schreibt sie in die Haushalts-App. Das ist die einzige Stelle, an der etwas von außen in die Haushalts-App schreibt. Auffüllen und jede andere Korrektur bleiben der Haushalts-App vorbehalten.

Stand: gebaut und mit automatischen Tests geprüft, nicht eingeschaltet. Eine gemeinsame Abnahme hat noch nicht stattgefunden.

### 6.1 Zugang

| Punkt | Wert |
|---|---|
| Adresse | `<Adresse der Haushalts-App>/api/partner/eier`, wird privat ausgetauscht; keine Weiterleitung |
| Transport | nur HTTPS |
| Schlüssel | eigener Schlüssel nur für Entnahmen, im Kopf `Authorization: Bearer <Schlüssel>`. Die Haushalts-App speichert nur seinen SHA-256. Er gilt nirgendwo sonst in der App |
| Hauptschalter | `EGG_WITHDRAW_ENABLED=true`. Ohne ihn antwortet die Adresse mit `404`, als gäbe es sie nicht |
| Limit | 30 Anfragen in 10 Minuten je Absenderadresse, darüber `429` mit `Retry-After` |
| Inhalt | `Content-Type: application/json`, höchstens 1 KB |
| Reihenfolge der Prüfungen | Hauptschalter, Limit, Schlüssel, dann erst der Inhalt. Ohne gültigen Schlüssel wird kein Inhalt gelesen |

Jede Antwort trägt eine `X-Request-ID` und `Cache-Control: no-store`. Fehler haben die Form `{"fehler": "<kennung>"}`.

### 6.2 Entnahme buchen

`POST /api/partner/eier/entnahmen`

```json
{"vorgang": "3f2c9a1e-7b54-4d0a-9c1e-5a6b7c8d9e0f", "menge": 6}
```

| Feld | Regel |
|---|---|
| `vorgang` | von der Hühner-App erzeugt, 16 bis 64 Zeichen aus `A-Z a-z 0-9 . _ : -`; empfohlen eine UUID. Keine Personen- oder Familienkennung |
| `menge` | ganze Zahl von 1 bis 30 |
| weitere Felder | nicht erlaubt (`400`) |

Antwort `200`:

```json
{"vorgang": "3f2c9a1e-7b54-4d0a-9c1e-5a6b7c8d9e0f", "status": "gebucht", "menge": 6, "bestand": 14, "stand": "2026-12-22T09:04:05.123Z", "gebucht": "2026-12-22T09:04:05.101Z"}
```

- `bestand` und `stand` haben dieselbe Bedeutung wie in der Bestandsmeldung (Abschnitt 1): verfügbare Eier nach Abzug der Reserve und der Zeitpunkt der letzten Bestandsänderung. Es sind die Werte, die die nächste Bestandsmeldung trägt.
- `gebucht` ist der ursprüngliche Buchungszeitpunkt und ändert sich bei Wiederholungen nicht.
- Gebucht wird nur aus dem verfügbaren Bestand, nie teilweise und nie unter die Reserve.
- Prüfen, Abziehen und Speichern des Vorgangs laufen in einer Datenbank-Transaktion; Buchungen werden nacheinander verarbeitet.

### 6.3 Storno

`POST /api/partner/eier/entnahmen/<vorgang>/storno`, ohne Inhalt.

Antwort `200` wie beim Buchen, mit `"status": "storniert"` und zusätzlich `storniert` (Zeitpunkt). Der Bestand wird um die gebuchte Menge erhöht.

- Nur vollständig, nur einmal, nur innerhalb von 24 Stunden nach `gebucht`.
- Nur Vorgänge, die über diese Schnittstelle gebucht wurden.
- Dass nur das buchende Mitglied storniert, stellt die Hühner-App sicher; die Haushalts-App kennt keine Mitglieder.

### 6.4 Antworten

| Antwort | Bedeutung | Wiederholen? |
|---|---|---|
| `200` `gebucht` / `storniert` | gebucht bzw. storniert, mit aktuellem `bestand` und `stand` | nicht nötig |
| `200` bei Wiederholung derselben `vorgang` mit derselben `menge` | es wird nicht erneut gebucht; die Antwort nennt den gespeicherten Status (`gebucht` oder `storniert`), den ursprünglichen Zeitpunkt und den aktuellen `bestand` | – |
| `200` bei wiederholtem Storno | folgenlos, auch nach Ablauf der Frist | – |
| `409` `bestand_reicht_nicht` (mit `bestand`, `stand`) | weniger verfügbar als angefragt. Für diese `vorgang` endgültig, auch wenn später aufgefüllt wird | nein; neue Auswahl mit neuer `vorgang` |
| `409` `vorgang_abweichend` | dieselbe `vorgang` mit anderer `menge` | nein |
| `409` `frist_abgelaufen` | erstmaliges Storno nach mehr als 24 Stunden | nein |
| `409` `nicht_gebucht` | Storno eines abgelehnten Vorgangs | nein |
| `409` `vorgang_abgelaufen` | die `vorgang` ist älter als 90 Tage und nur noch als Sperre gespeichert | nein, manuelle Klärung |
| `404` `vorgang_unbekannt` | Storno eines Vorgangs, den die Haushalts-App nicht kennt | nein |
| `404` `nicht_gefunden` | Schnittstelle aus oder Pfad unbekannt | nein |
| `400` `ungueltig` (mit `hinweis`) | Inhalt entspricht nicht den Regeln oder ist kein lesbares JSON | nein |
| `401` `nicht_autorisiert` | Schlüssel fehlt oder ist ungültig | nein |
| `405` `methode_nicht_erlaubt` | andere Methode als `POST` | nein |
| `413` `zu_gross`, `415` `kein_json` | mehr als 1 KB bzw. falscher Inhaltstyp | nein |
| `429` `zu_viele_anfragen` mit `Retry-After` | Limit erreicht | nach der genannten Zeit, mit **derselben** `vorgang` |
| `503` `bestand_unbekannt` mit `Retry-After` | der Bestand ist gerade nicht bestimmbar (Artikel fehlt, anderer Lagerort, andere Einheit). Es wird nichts gebucht und nichts gespeichert | nach der genannten Zeit, mit **derselben** `vorgang` |
| Zeitüberschreitung, Verbindungsfehler, `5xx` | Schreibstatus unklar | mit **derselben** `vorgang`, nie mit einer neuen |

`nicht_gebucht` und `vorgang_abgelaufen` standen nicht im abgestimmten Entwurf; sie decken Fälle ab, die dort offen waren, und sind der Hühner-App noch mitzuteilen.

### 6.5 Zusammenspiel mit der Bestandsmeldung

Nach jeder Buchung und jedem Storno geht die übliche Bestandsmeldung raus, zusammengefasst innerhalb von etwa einer Minute, mit demselben `bestand` und `stand` wie in der Antwort. Entnahmen der Familie in der Haushalts-App erreichen die Hühner-App nur über die Bestandsmeldung. Die Entnahmen funktionieren auch, wenn die Bestandsmeldung ausgeschaltet ist; sinnvoll ist der Betrieb nur mit beidem.

### 6.6 Daten und Aufbewahrung

Gespeichert werden je Vorgang: Vorgangs-ID, Status, Menge, verfügbarer Bestand danach, Buchungs- und Storno-Zeitpunkt. Keine Namen, keine Familien, keine Absenderadresse.

- Nach 90 Tagen entfernt der Nachtlauf Menge, Bestand und Storno-Zeitpunkt; die Vorgangs-ID bleibt mit dem Buchungsdatum als Sperre.
- Nach einem Jahr wird auch die Sperre gelöscht.
- Die Hühner-App wiederholt automatisch höchstens 7 Tage, danach nur manuelle Klärung, nie mit neuer ID (vereinbart 2026-12-22).

### 6.7 Einrichten

1. Schlüssel erzeugen: `docker compose exec backend node src/scripts/egg-withdraw-key.js`. Die Ausgabe zeigt den Schlüssel einmal und die Zeile für die `.env`.
2. In die `.env`: `EGG_WITHDRAW_ENABLED=true` und `EGG_WITHDRAW_KEY_SHA256=<Wert aus Schritt 1>`. `EGG_STOCK_ITEM_ID`, `EGG_STOCK_LOCATION` und `EGG_STOCK_RESERVE` gelten gemeinsam für Bestandsmeldung und Entnahmen.
3. Backend neu starten (`docker compose up -d`).
4. Den Schlüssel auf privatem Weg an den Betreiber der Hühner-App geben. Nicht in ein Issue, nicht in einen Chat.

Widerruf: `EGG_WITHDRAW_KEY_SHA256` entfernen oder ersetzen und neu starten. Abschalten: `EGG_WITHDRAW_ENABLED` entfernen.

Eine Beschränkung auf die Absenderadresse der Hühner-App gehört vor die App (Cloudflare), nicht in die App; sie wird erst eingerichtet, wenn die Hühner-App ihre Adresse geprüft und privat mitgeteilt hat. Der Schlüssel bleibt in jedem Fall Pflicht.

### 6.8 Test

Getestet wird nur in der getrennten Testinstanz mit eigener Datenbank, eigenem Schlüssel und einem Testartikel. Die Produktion wird für Tests nicht angefasst. Die gemeinsame Abnahme: eine Entnahme von 1 Ei mit anschließendem Storno, beide Seiten vergleichen Protokoll und Bestand.
