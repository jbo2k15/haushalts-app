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

Ein Testbestand neben dem laufenden Produktivbetrieb ist damit nicht möglich; das betrifft die Entnahmen (huhn-support #8), die ein eigener Schritt sind.
