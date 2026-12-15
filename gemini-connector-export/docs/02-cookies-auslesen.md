# Die Cookies auslesen

Der Worker kennt dein Google-Passwort nicht und soll es auch nie kennen. Er meldet sich mit den Cookies an, die dein Browser nach der Anmeldung bei Google hat. Das Auslesen ist der einzige Schritt, der sich nicht automatisieren lässt, und der häufigste Grund für Fehler.

## Welche Cookies gebraucht werden

Nicht eines, sondern der ganze Satz, den Google nach der Anmeldung setzt. In den Tests reichte das Cookie `__Secure-1PSID` allein nicht: Google leitete die Seite dann zur Anmeldung um (`accounts.google.com/ServiceLogin`). Mit dem vollständigen Satz von 21 Cookies lief es, obwohl `__Secure-1PSIDTS` darin fehlte.

| Cookie | Bedeutung | Pflicht |
|---|---|---|
| `__Secure-1PSID`, `__Secure-3PSID` | Hauptkennung der Anmeldung, HttpOnly | ja |
| `SID`, `HSID`, `SSID`, `APISID`, `SAPISID` | Klassische Anmelde-Cookies | ja, in der Praxis |
| `__Secure-1PAPISID`, `__Secure-3PAPISID`, `OSID`, `__Secure-OSID` | Weitere Anmeldekennungen | mitnehmen |
| `__Secure-1PSIDTS`, `__Secure-3PSIDTS` | Zeitstempel-Cookie, wird von Google regelmäßig erneuert | wünschenswert, in den Tests nicht nötig |
| `__Secure-1PSIDCC`, `__Secure-3PSIDCC`, `SIDCC` | Kurzlebige Begleit-Cookies | mitnehmen |
| `NID`, `AEC`, `SOCS`, `COMPASS`, `__Secure-ENID`, `__Secure-BUCKET`, `SEARCH_SAMESITE` | Einstellungen, Zustimmung, Sitzungshilfen | mitnehmen |

Die Regel ist einfach: nicht auswählen, sondern alles mitnehmen. Die Setup-Seite zeigt nach dem Speichern die Namen der gespeicherten Cookies (nie die Werte) und nennt, welche der Pflichtkandidaten fehlen.

## Warum eine Webseite die Cookies nicht lesen kann

`__Secure-1PSID` und die Geschwister sind als HttpOnly markiert. Das heißt: Skripte auf einer Seite, auch Lesezeichen-Skripte, kommen nicht heran. Nur Browser-Erweiterungen mit der Berechtigung `cookies` und die Entwicklertools sehen sie. Deshalb gibt es hier drei Wege.

## Weg A: Die mitgelieferte Erweiterung (Chrome, Edge, Firefox am Rechner)

Der Worker liefert sie selbst aus, mit deiner Adresse schon eingetragen.

1. Die Setup-Seite öffnen und dort „Erweiterung herunterladen“ wählen, oder direkt `https://<worker>.<subdomain>.workers.dev/<geheimnis>/extension.zip` aufrufen.
2. ZIP entpacken (Windows: Rechtsklick, „Alle extrahieren“).
3. Erweiterungsseite öffnen: Chrome `chrome://extensions`, Edge `edge://extensions`.
4. Oben rechts „Entwicklermodus“ einschalten.
5. „Entpackte Erweiterung laden“ (Edge: „Entpackt laden“), den entpackten Ordner wählen.
6. https://gemini.google.com öffnen und anmelden.
7. Oben rechts auf das Puzzle-Symbol, dann auf „Gemini-Connector Cookies“. Das Popup liest die Cookies sofort aus und zeigt sie gekürzt an. „An Connector senden“ überträgt sie, der Worker prüft sie gegen Gemini, bevor er sie speichert.

In Firefox am Rechner geht es über `about:debugging#/runtime/this-firefox`, „Temporäres Add-on laden“, dann die Datei `manifest.json` im entpackten Ordner. Firefox entfernt solche Add-ons beim Neustart wieder, man lädt sie dann neu.

Die Erweiterung liest nur, wenn du das Popup öffnest, und schickt die Cookies nur an Adressen unter `workers.dev`. Ihr Quelltext liegt in `projekt/extension/`, er ist kurz genug zum Gegenlesen.

## Weg B: Cookie-Editor (Firefox am Rechner und am Android-Handy)

1. Die Erweiterung „Cookie-Editor“ von cgagnier installieren: https://addons.mozilla.org/firefox/addon/cookie-editor/ . Auf Firefox für Android ab Version 120 verfügbar, dort über Menü, Erweiterungen.
2. In Firefox https://gemini.google.com öffnen und anmelden.
3. Cookie-Editor öffnen, unten „Export“, dann „Header String“. Der Wert liegt in der Zwischenablage. Es ist eine einzige lange Zeile im Format `name=wert; name=wert; ...`.
4. Die Setup-Seite öffnen, auf „Einfügen“ tippen (oder von Hand ins Feld einfügen), „Speichern und prüfen“.

Die Setup-Seite versteht auch die JSON- und die cookies.txt-Ausgabe von Cookie-Exportern.

## Weg C: Entwicklertools, ohne jede Erweiterung

1. Bei https://gemini.google.com anmelden.
2. F12, Reiter „Netzwerk“ (englisch „Network“), Seite neu laden.
3. Den ersten Eintrag mit der Adresse `gemini.google.com` anklicken.
4. Bei den Anfrage-Headern (Request Headers) die Zeile `Cookie:` suchen, den ganzen Wert kopieren und auf der Setup-Seite einfügen.

Dieser Weg liefert die Cookies genau so, wie der Browser sie sendet, und ist damit der verlässlichste.

## Mehrere Google-Konten im selben Browser

Steht in der Adresszeile `gemini.google.com/u/1/app`, ist die Zahl der Konto-Index. Er muss auf der Setup-Seite im Feld „Konto-Index“ stehen, sonst fragt der Worker das falsche Konto. Bei nur einem Konto bleibt es 0. Die mitgelieferte Erweiterung übernimmt den Index aus dem offenen Tab.

## Geht nicht: iPad und iPhone

Firefox auf iOS und iPadOS kennt keine Erweiterungen, Apple lässt dort nur WebKit zu. Safari hat zwar Cookie-Editor als App, aber Safari zeigt Erweiterungen keine HttpOnly-Cookies, und genau dazu gehört `__Secure-1PSID`. Das ist keine Einstellung, sondern eine feste Sperre. Am iPad oder iPhone lässt sich der Cookie-Satz deshalb nicht auslesen. Praktische Lösung: einmal an einem Rechner oder einem Android-Gerät eintragen, danach funktioniert der Connector von überall, weil der Worker die Cookies speichert.

## Wichtig nach dem Eintragen

Im Browser nicht aktiv bei Google abmelden. Das beendet die Session serverseitig, und damit sind auch die Cookies im Worker wertlos. Das Fenster einfach schließen reicht. Auch ein Passwortwechsel, eine Sicherheitsprüfung durch Google oder eine kurze Sitzungsdauer, die der Workspace-Administrator festgelegt hat, beenden die Session. Dann hilft nur ein neuer Export.

Die Cookies sind so mächtig wie ein Passwort. Sie nie in Chats, Tickets oder Mails einfügen, sondern nur direkt auf der Setup-Seite. Ist es doch einmal passiert: bei Google abmelden und neu anmelden, damit die alten Werte ungültig werden.
