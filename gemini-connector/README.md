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

1. Setup-Seite öffnen: `https://gemini-connector.xuller4000.workers.dev/<CONNECTOR_SECRET>/setup`
2. Auf der Setup-Seite „Erweiterung herunterladen“, ZIP entpacken und im Browser laden (Chrome/Edge: `chrome://extensions` → Entwicklermodus → „Entpackte Erweiterung laden“; Firefox: `about:debugging` → „Temporäres Add-on laden“).
3. gemini.google.com öffnen, auf das Erweiterungssymbol klicken, „An Connector senden“. Die Erweiterung liest die Cookies (auch die HttpOnly-Cookies, an die eine Webseite nicht herankommt), zeigt sie an und schickt sie an `/<CONNECTOR_SECRET>/api/cookie`. Die Connector-URL steht im heruntergeladenen ZIP schon drin.

   Von Hand geht es weiterhin: F12 → Netzwerk → Seite neu laden → erster Request an `gemini.google.com` → Request-Header `Cookie` kopieren und auf der Setup-Seite einfügen.
4. In claude.ai unter Einstellungen → Connectors einen Custom Connector mit der URL `https://gemini-connector.xuller4000.workers.dev/<CONNECTOR_SECRET>/mcp` anlegen.

## Browser-Erweiterung

Liegt in `extension/` (Manifest V3, Chrome, Edge und Firefox ab 128). Sie braucht die Berechtigung `cookies` für `*.google.com` und schreibt nur an `*.workers.dev`. Ausgelesen wird nur auf Knopfdruck. Der Worker bettet die Dateien beim Build ein (`scripts/embed-extension.mjs`) und liefert sie unter `/<CONNECTOR_SECRET>/extension.zip` mit einer `config.json` aus, in der die eigene Connector-URL steht.

## Session warmhalten

Ein Durable-Object-Alarm läuft alle 10 Minuten (die fünf freien Cron-Trigger des Kontos sind von anderen Connectoren belegt). Er ruft `accounts.google.com/RotateCookies` auf, übernimmt das neue `__Secure-1PSIDTS` und lädt die App-Seite neu, damit der Access-Token frisch bleibt. Das macht der Browser genauso. Gestartet wird die Schleife von jedem autorisierten Request, also spätestens beim Speichern auf der Setup-Seite.

Beendet Google die Session selbst (Abmelden im Browser, Passwortwechsel, Admin-Vorgabe zur Sitzungsdauer, Sicherheitsprüfung), hilft kein Ping. Dann steht auf der Setup-Seite „Session-Problem“, und die Cookies müssen einmal neu eingetragen werden. Wer sich im Browser bei Google abmeldet, macht damit auch die Cookies des Workers ungültig; das Browserfenster also einfach schließen.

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
