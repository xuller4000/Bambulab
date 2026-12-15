# Gemini-Connector

Cloudflare Worker, der den Gemini-Chat (gemini.google.com) mit dem Google-Workspace-Konto der HM bedient und ihn Claude als MCP-Connector anbietet. Die Gemini-API ist für das Konto nicht freigeschaltet, deshalb spricht der Worker dieselben Endpunkte an wie die Weboberfläche und meldet sich mit den Browser-Cookies an.

## Tools

| Tool | Zweck |
|---|---|
| `ask_gemini` | Nachricht senden; ohne `chat_id` neuer Chat, mit `chat_id` Fortsetzung. Optional `model`, `temporary`, `extended_thinking`, `include_thoughts`. |
| `list_models` | Modelle, die das Konto in der Weboberfläche wählen darf |
| `list_chats` | letzte Chats aus dem Verlauf |
| `read_chat` | Verlauf eines Chats |
| `session_status` | prüft, ob die Cookies noch gelten |

## Einrichtung

1. Setup-Seite öffnen: `https://gemini-connector.xuller4000.workers.dev/<CONNECTOR_SECRET>/setup` (am besten als Lesezeichen).
2. **Am Handy (Android):** in Firefox die Erweiterung **Cookie-Editor** (cgagnier) installieren, `gemini.google.com` öffnen und anmelden, dann im Cookie-Editor **Export → Header String** wählen (landet in der Zwischenablage). Auf der Setup-Seite **Einfügen**, dann **Speichern & prüfen**.
3. **Am PC:** entweder die mitgelieferte Erweiterung (siehe unten) oder den `Cookie:`-Request-Header aus den Entwicklertools kopieren und einfügen.
4. In claude.ai unter Einstellungen → Connectors einen Custom Connector mit der URL `https://gemini-connector.xuller4000.workers.dev/<CONNECTOR_SECRET>/mcp` anlegen.

## Browser-Erweiterung

Liegt in `extension/` (Manifest V3, Chrome, Edge und Firefox ab 128). Sie braucht die Berechtigung `cookies` für `*.google.com` und schreibt nur an `*.workers.dev`. Ausgelesen wird nur auf Knopfdruck. Der Worker bettet die Dateien beim Build ein (`scripts/embed-extension.mjs`) und liefert sie unter `/<CONNECTOR_SECRET>/extension.zip` mit einer `config.json` aus, in der die eigene Connector-URL steht.

## Session warmhalten

Ein Durable-Object-Alarm läuft alle 10 Minuten (die fünf freien Cron-Trigger des Kontos sind von anderen Connectoren belegt). Er ruft `accounts.google.com/RotateCookies` auf, übernimmt das neue `__Secure-1PSIDTS` und lädt die App-Seite neu, damit der Access-Token frisch bleibt. Das macht der Browser genauso. Gestartet wird die Schleife von jedem autorisierten Request, also spätestens beim Speichern auf der Setup-Seite.

Beendet Google die Session selbst (Abmelden im Browser, Passwortwechsel, Admin-Vorgabe zur Sitzungsdauer, Sicherheitsprüfung), hilft kein Ping. Dann steht auf der Setup-Seite „Session-Problem“, und die Cookies müssen einmal neu eingetragen werden. Wer sich im Browser bei Google abmeldet, macht damit auch die Cookies des Workers ungültig; das Browserfenster also einfach schließen.

## Bilder, Videos, Audio

`ask_gemini` erkennt, wenn Gemini Bilder, Videos oder Audio erzeugt (auch Bilder aus der Websuche), und liefert sie mit: Bilder als echte Bilddaten, Videos und Audio als Link über `/dl/<token>` (zwei Stunden gültig, der Worker holt die Datei mit der gespeicherten Google-Anmeldung). `read_chat` zeigt Medien älterer Chats als Links.

**Stand:** Das Erkennen funktioniert (am Echtchat geprüft). Das Herunterladen der Dateien vom Worker aus hat Google in den Tests mit HTTP 403 abgelehnt, bei allen probierten Adressen (Vorschau, direkter Download-Link). Außerdem hat Google nach mehreren Testläufen die Missbrauchserkennung ausgelöst (Cookie `GOOGLE_ABUSE_EXEMPTION`), danach kam die Seite ohne Anmeldung. Deshalb gilt jetzt:

- Pro Bild gibt es genau einen Abruf, ohne Wiederholungen und nicht parallel.
- Wird ein Abruf abgelehnt, sperrt der Worker weitere Dateiabrufe für sechs Stunden (`media_block` in KV) und nennt stattdessen den direkten Google-Link, der sich im eigenen, angemeldeten Browser öffnen lässt.
- Ob Video und Audio funktionieren, ist ungetestet.

Bildaufträge dauern oft 30 bis 60 Sekunden; ein MCP-Client mit 60 Sekunden Zeitlimit bricht dann vorher ab.

## Grenzen

- Das Protokoll der Weboberfläche ist nicht dokumentiert. Die Feldpositionen stammen aus dem Open-Source-Projekt gemini-webapi (2.1.x) und können sich ändern.
- Google sieht die Requests von Cloudflare-IPs. Fehlercode 1060 heißt, die IP ist vorübergehend gesperrt.
- Bilder, Dateien und erzeugte Medien überträgt der Connector nicht, nur Text.

## Entwicklung

```
npm install
npm run typecheck
npm test
npx wrangler deploy
```

`CONNECTOR_SECRET` (mindestens 24 Zeichen) ist als Worker-Secret gesetzt; KV-Namespace und Durable Object stehen in `wrangler.jsonc`.
