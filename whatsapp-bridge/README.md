# whatsapp-bridge

Ein normaler WhatsApp-Account (eigene Nummer) als verknüpftes Gerät, über Baileys. Der Dienst liest alle Gruppen mit, springt an, wenn jemand den Account markiert, ihn beim Namen nennt oder auf eine seiner Nachrichten antwortet, und schreibt die Antwort zurück. Zusätzlich gibt es eine kleine HTTP-API zum Lesen und Schreiben.

Wichtig: Das ist ein inoffizieller Weg. Meta kann die Nummer sperren. Deshalb eine eigene Zweitnummer nehmen, nie die Hauptnummer.

## Start

```
cd whatsapp-bridge
npm install
cp .env.example .env   # API_TOKEN, PAIRING_NUMBER, ANTHROPIC_API_KEY ausfüllen
node --env-file=.env src/index.js
```

Beim ersten Start erscheint im Log ein achtstelliger Kopplungscode (wenn `PAIRING_NUMBER` gesetzt ist), sonst ein QR-Code. In WhatsApp auf dem Handy mit der Nummer: Einstellungen > Verknüpfte Geräte > Gerät hinzufügen (bei Code: "Mit Telefonnummer verknüpfen"). Die Sitzung liegt danach in `data/auth`. Dieser Ordner ist so sensibel wie ein Passwort.

Die Nummer darf nicht gleichzeitig als WhatsApp Business API registriert sein.

## Antworten

Zwei Quellen, die erste gesetzte gewinnt:

1. `ANTHROPIC_API_KEY`: Der Dienst fragt die Anthropic API direkt, mit den letzten `CONTEXT_MESSAGES` Nachrichten der Gruppe als Kontext.
2. `MENTION_WEBHOOK_URL`: POST mit `{chat, how, asker, question, history, message}`, erwartet `{"reply": "..."}`. Damit lässt sich z. B. ein Cloudflare Worker anhängen.

Ohne beides wird nur mitgelesen. `ALLOWED_CHATS` begrenzt, in welchen Gruppen der Bot reagieren darf, `COOLDOWN_SECONDS` bremst pro Chat.

## HTTP-API

Alle Aufrufe außer `/health` brauchen `Authorization: Bearer <API_TOKEN>`. Standardmäßig nur auf 127.0.0.1; für Zugriff von außen einen Reverse Proxy mit TLS davorsetzen.

| Aufruf | Zweck |
|---|---|
| `GET /health` | läuft, verbunden? |
| `GET /groups` | alle Gruppen mit JID, Name, Teilnehmerzahl |
| `GET /messages?chat=<jid>&limit=50` | letzte mitgelesene Nachrichten (max. 500 pro Chat, in `data/messages.json`) |
| `POST /send` `{"chat": "<jid>", "text": "..."}` | Nachricht senden |

## Kostenlos betreiben

Der Dienst braucht einen dauerhaft laufenden Prozess. Eine Always-Free-VM (Oracle Cloud, Google e2-micro) reicht; Gratis-Container, die im Leerlauf schlafen, kappen die Verbindung. Mit systemd oder `pm2` starten, `data/` sichern. Die aktuellen Konditionen der Anbieter vorher prüfen.

## Tests

`npm test` prüft die Erkennung von Markierung, Antwort und Namen. Die Verbindung zu WhatsApp selbst ist nicht automatisch getestet.
