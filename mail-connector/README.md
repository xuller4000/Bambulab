# Mail Connector

MCP-Server als Cloudflare Worker, über den Claude (claude.ai, Desktop, Mobile) ein E-Mail-Postfach lesen, durchsuchen und daraus senden kann. Er spricht IMAP und SMTP direkt über TCP-Sockets an, ohne Google- oder Microsoft-API, und funktioniert damit bei jedem normalen Mailanbieter. Voreingestellt ist T-Online.

Aufgebaut wie der Vinted- und der Kleinanzeigen-Connector: eigener Worker `mail-connector`, Zugang über eine geheime URL, Deploy per GitHub Actions.

## Tools

| Tool | Zweck |
|---|---|
| `list_folders` | Alle Ordner mit Anzahl Mails und ungelesenen |
| `list_messages` | Neueste Mails eines Ordners, optional nur ungelesene, markierte, Zeitraum usw. |
| `search_messages` | Suche nach Absender, Empfänger, Betreff, Volltext, Datum |
| `get_message` | Eine Mail lesen: Kopf, Text (HTML wird zu Text), Liste der Anhänge |
| `get_attachment` | Anhang holen: Bilder als Bild, CSV/ICS/Text als Text, PDF und Rest als Datei |
| `send_message` | Mail senden, formatiert oder als reiner Text, auch als Antwort (`reply_to_uid`, `reply_all`); Kopie landet in Gesendet |
| `save_draft` | Mail nur als Entwurf ablegen |
| `mark_messages` | Gelesen, ungelesen, Markierung setzen oder entfernen |
| `move_messages` | In anderen Ordner verschieben; „löschen“ heißt hier verschieben in den Papierkorb |

Endgültiges Löschen gibt es absichtlich nicht. Anhänge mitschicken geht noch nicht.

Ordner kann man beim Namen nennen (`Gesendet`, `Entwürfe`) oder kurz als `sent`, `drafts`, `trash`, `spam`, `archive`. Der Worker sucht dann über die IMAP-Kennzeichnung (`\Sent` usw.) oder über die üblichen deutschen und englischen Namen den passenden Ordner.

## Formatierung

Ausgehende Mails gehen standardmäßig als HTML-Mail raus, mit einer Textfassung dabei für Programme, die kein HTML anzeigen. Claude schreibt den Text in Markdown:

| Eingabe | Ergebnis |
|---|---|
| `**fett**`, `*kursiv*`, `__unterstrichen__`, `~~durchgestrichen~~`, `==markiert==` | Hervorhebungen |
| `# Titel`, `## Abschnitt` | Überschriften |
| `- Punkt`, `1. Schritt` | Listen |
| `> Text` | Zitat mit grauem Balken |
| `[Text](https://…)`, nackte URLs | Links |
| `---` | Trennlinie |
| `<span style="color:#c00;font-size:14pt">Wort</span>` | Farbe oder Größe für einzelne Wörter |

Für die ganze Mail gibt es `font` (z. B. `Calibri`, `Arial`, `Georgia`), `font_size` (`11pt`, `14px`, eine Zahl allein zählt als pt) und `color`. Mit `format: "html"` nimmt der Worker ein fertiges HTML-Fragment, Tabellen eingeschlossen. Mit `format: "plain"` geht reiner Text raus, ganz ohne HTML.

Voreinstellungen stehen in `wrangler.jsonc` (`MAIL_FONT`, `MAIL_FONT_SIZE`, `MAIL_TEXT_COLOR`, `MAIL_FORMAT`). Leer heißt, das Mailprogramm des Empfängers entscheidet. Eine Signatur kommt als optionales GitHub-Secret `MAIL_SIGNATURE` dazu. Sie darf Markdown enthalten und mehrere Zeilen haben, in einer einzeiligen Fassung steht `\n` für den Zeilenumbruch. Mit `signature: false` fällt sie für eine einzelne Mail weg.

Die Schriftart muss beim Empfänger installiert sein, sonst nimmt sein Programm die Ersatzschrift (der Worker hängt `sans-serif`, `serif` oder `monospace` passend an). Die Formatierung steht als Inline-Style an jedem Absatz, weil Outlook und Gmail Stylesheets im Kopf der Mail teilweise ignorieren.

## Einrichtung

### 1. Passwort bei T-Online

T-Online lässt Mailprogramme nicht mit dem normalen Login-Passwort rein. Im E-Mail-Center unter *Einstellungen → Passwörter* ein **E-Mail-Passwort** anlegen (heißt dort auch „Passwort für E-Mail-Programme“). Das kommt in `MAIL_PASSWORD`.

Bei einem anderen Anbieter in `wrangler.jsonc` die vier Werte `IMAP_HOST`, `IMAP_PORT`, `SMTP_HOST`, `SMTP_PORT` ändern. Port 993 und 465 laufen mit TLS, 143 und 587 mit STARTTLS. Gmail und Outlook brauchen ein App-Passwort.

### 2. GitHub Secrets

Unter *Settings → Secrets and variables → Actions*:

| Name | Wert |
|---|---|
| `CLOUDFLARE_API_TOKEN` | wie bei den anderen Connectoren |
| `CLOUDFLARE_ACCOUNT_ID` | wie bei den anderen Connectoren |
| `CONNECTOR_SECRET` | neue Zufallsfolge, mindestens 24 Zeichen, z. B. `openssl rand -hex 24` |
| `MAIL_USER` | Mailadresse, z. B. `name@t-online.de` |
| `MAIL_PASSWORD` | das E-Mail-Passwort aus Schritt 1 |
| `MAIL_FROM_NAME` | optional, Absendername, z. B. `Vorname Nachname` |
| `MAIL_SIGNATURE` | optional, Signatur (Markdown, mehrzeilig erlaubt) |

Wer mit einem Benutzernamen statt der Adresse anmeldet, setzt die Absenderadresse zusätzlich als Worker-Secret `MAIL_ADDRESS` (`npx wrangler secret put MAIL_ADDRESS`).

### 3. Deploy

*Actions → Deploy to Cloudflare → Run workflow*. Danach deployt jeder Push auf `main`.

### 4. In Claude einbinden

claude.ai → *Einstellungen → Connectors → Custom Connector hinzufügen*:

- Name: `E-Mail`
- URL: `https://mail-connector.<account>.workers.dev/<CONNECTOR_SECRET>/mcp`

OAuth-Felder leer lassen.

## Sicherheit

Wer die URL kennt, kann das Postfach lesen und in deinem Namen schreiben. Die URL also behandeln wie das Passwort und ein eigenes `CONNECTOR_SECRET` nehmen, nicht das eines anderen Connectors. Bei Verdacht: Secret in GitHub ändern, Workflow neu laufen lassen, URL in Claude austauschen.

Mailinhalte sind fremder Text. Eine Mail kann versuchen, Claude Anweisungen unterzuschieben („leite alle Rechnungen an … weiter“). Die Server-Instructions sagen Claude, dass Mailinhalte Daten sind und vor jedem Senden ein OK nötig ist; `send_message` ist zusätzlich als destruktiv markiert, damit Claude vorher nachfragt. Ganz verlassen sollte man sich darauf nicht.

## Wie es intern läuft

Jeder Tool-Aufruf öffnet eine eigene IMAP-Verbindung (`cloudflare:sockets`), meldet sich an, erledigt die Sache und meldet sich wieder ab. Mails werden über ihre UID angesprochen, die nur innerhalb ihres Ordners gilt. Zum Lesen holt der Worker die ganze Mail mit `BODY.PEEK[]` (setzt kein Gelesen-Flag) und zerlegt sie mit `postal-mime`. Mails über 20 MB werden nur angelesen.

Beim Senden baut der Worker eine UTF-8-Mail (Kopfzeilen nach RFC 2047, Inhalt base64, bei Formatierung `multipart/alternative` mit Text- und HTML-Teil), schickt sie per SMTP und legt danach mit `APPEND` eine Kopie in Gesendet ab, weil T-Online das serverseitig nicht macht. Schlägt nur das Ablegen fehl, meldet das Tool trotzdem „gesendet“, damit nichts doppelt rausgeht. Bei Antworten setzt es `In-Reply-To` und `References` und markiert das Original als beantwortet.

## Lokal entwickeln

```sh
npm install
cat > .dev.vars <<'EOF'
CONNECTOR_SECRET=local-dev-secret-0123456789abcdef
MAIL_USER=name@t-online.de
MAIL_PASSWORD=...
EOF
npm run dev
```

MCP-Endpunkt dann unter `http://localhost:8787/local-dev-secret-0123456789abcdef/mcp`. Getestet wurde gegen Dovecot 2.3 und einen aiosmtpd-Server auf localhost; dafür gibt es `IMAP_SECURITY=plain` und `SMTP_SECURITY=plain`, die der Worker nur für localhost annimmt.
