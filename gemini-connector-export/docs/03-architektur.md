# Architektur

## Übersicht

Ein einziger Cloudflare Worker in TypeScript, ohne Laufzeit-Abhängigkeiten. Er hat vier Aufgaben: das MCP-Protokoll für Claude sprechen, die Anfragen an Gemini im Format der Weboberfläche formulieren, die Google-Session am Leben halten und eine kleine Verwaltungsoberfläche anbieten.

```
src/index.ts      Einstieg, Routen, Setup-Seite, JSON-API, Durable Object (Keep-alive)
src/mcp.ts        MCP über HTTP (JSON-RPC), ohne SSE, mit Text- und Bild-Inhalten
src/tools.ts      Die fünf Werkzeuge und ihre Beschreibungen
src/gemini.ts     Der Gemini-Webclient: Startseite, StreamGenerate, batchexecute, Parser
src/session.ts    Cookie-Speicher, Cookie-Parser (Header, JSON, cookies.txt), Set-Cookie-Verarbeitung
src/media.ts      Bilder, Videos, Audio: Erkennen, Einbetten, Download-Links, /dl-Route
src/zip.ts        Minimaler ZIP-Schreiber für den Download der Browser-Erweiterung
extension/        Die Browser-Erweiterung (Manifest V3)
scripts/          Bettet extension/ beim Build in src/extension-files.ts ein
test/             Tests für Parser und Medien-Erkennung (node --test, ohne Netzwerk)
```

## Routen

Jede Anfrage braucht als ersten Pfadteil das Geheimnis. Fehlt es oder stimmt es nicht, antwortet der Worker mit 404, als gäbe es nichts. Der Vergleich ist zeitkonstant (`safeEqual`). Einzige Ausnahme ist `/dl/<token>`, das einen eigenen Zufallstoken trägt.

| Route | Methode | Zweck |
|---|---|---|
| `/<geheimnis>/mcp` | POST | MCP-Endpunkt für Claude. Ein GET aus dem Browser leitet auf die Setup-Seite um. |
| `/<geheimnis>/setup` | GET, POST | Setup-Seite: Cookies einfügen, prüfen, Status ansehen |
| `/<geheimnis>/api/status` | GET | Status als JSON (ohne Cookie-Werte) |
| `/<geheimnis>/api/cookie` | POST | Cookies als JSON `{cookie, accountIndex}` übernehmen; wird von der Erweiterung benutzt, prüft vor dem Speichern gegen Gemini |
| `/<geheimnis>/extension.zip` | GET | Die Browser-Erweiterung als ZIP mit eingetragener Adresse in `config.json` |
| `/dl/<token>` | GET | Download einer von Gemini erzeugten Datei, Token zwei Stunden gültig |

## Speicher (KV-Namespace `GEMINI_KV`)

| Schlüssel | Inhalt | Lebensdauer |
|---|---|---|
| `session` | Cookies, Konto-Index, Zeitstempel, letzter Status und Fehler, E-Mail des Kontos | bis zum Überschreiben |
| `init` | Zwischenspeicher der Startseiten-Werte (Access-Token, Build-Label, Sitzungs-ID) | 20 Minuten gültig, 1 Stunde im KV |
| `models` | Modellliste des Kontos | 6 Stunden |
| `chat:<cid>` | Chat-Zustand für Folgefragen und das gewählte Modell | 60 Tage |
| `dl:<token>` | Quelladresse und Name einer herunterladbaren Datei | 2 Stunden |
| `media_block` | Sperre für Dateiabrufe nach einer Ablehnung durch Google | 6 Stunden |

Das KV hat im kostenlosen Plan 1000 Schreibvorgänge pro Tag. Die Keep-alive-Schleife schreibt zweimal je Durchlauf (Session und Startseiten-Cache), das sind rund 290 am Tag und damit im Rahmen.

## Keep-alive: Durable Object statt Cron

Gedacht war ein Cron-Trigger alle 10 Minuten. Der kostenlose Cloudflare-Plan erlaubt aber nur fünf Cron-Trigger je Konto, und die waren bei uns durch andere Worker belegt (Fehlercode 10072 beim Deploy). Stattdessen läuft ein Durable Object namens `KeepAlive` mit einem Alarm. Jede autorisierte Anfrage ruft `ensure()` auf, das den Alarm setzt, falls keiner offen ist. Der Alarm führt `keepAlive()` aus und setzt sich danach selbst neu auf 10 Minuten.

`keepAlive()` ruft `accounts.google.com/RotateCookies` auf (das macht auch der Browser im Hintergrund), übernimmt die zurückgegebenen Set-Cookie-Werte in die gespeicherte Session und lädt die Gemini-Seite neu, damit der Access-Token frisch bleibt. Ist die Session als abgelaufen markiert, tut er nichts mehr, bis neue Cookies eingetragen sind.

Das Durable Object ist als `new_sqlite_classes` migriert, nur diese Variante steht im kostenlosen Plan zur Verfügung.

Wichtig: Dass das Warmhalten wirklich neue Cookies liefert, ließ sich in den Tests nicht belegen (siehe `05-erkenntnisse.md`).

## Ablauf einer Frage

1. Claude ruft `ask_gemini` auf, der Worker prüft das Geheimnis und lädt die Session aus dem KV.
2. Er holt (oder liest aus dem Cache) die Startseiten-Werte: `SNlM0e` als Access-Token, `cfb2h` als Build-Label, `FdrFJe` als Sitzungs-ID.
3. Bei einer Folgefrage lädt er den Chat-Zustand `[cid, rid, rcid, ..., Kontext]` aus `chat:<cid>`. Fehlt er (Chat aus dem Browser), liest er die letzte Runde per `hNvQHb`.
4. Er baut die StreamGenerate-Anfrage mit Modell-Header und schickt sie ab.
5. Er liest die längenpräfixierten Antwort-Frames, nimmt je Feld die längste Fassung (die Antwort wächst von Frame zu Frame), erkennt Medien und Fehlercodes.
6. Er speichert den neuen Chat-Zustand und gibt Text, Chat-ID und gegebenenfalls Bilder und Links zurück.

Gibt Google einen 400er zurück, holt er den Access-Token neu und versucht es einmal erneut. Leitet Google zur Anmeldung um, wirft er einen `SessionExpiredError`; das Werkzeug markiert die Session als ungültig und nennt der Anwenderin den Weg zur Setup-Seite.

## Wie Claude die Werkzeuge sieht

`src/mcp.ts` implementiert nur das Nötigste von MCP: `initialize`, `ping`, `tools/list`, `tools/call`. Antworten kommen als normales JSON, nicht als Event-Stream. Die Protokollversionen 2025-11-25, 2025-06-18, 2025-03-26 und 2024-11-05 werden akzeptiert. Ein Werkzeugergebnis besteht aus Text und optional Bildern (`type: "image"`, Base64).

| Werkzeug | Zweck |
|---|---|
| `ask_gemini` | Nachricht senden. Parameter: `prompt`, `chat_id`, `model`, `temporary`, `extended_thinking`, `include_thoughts` |
| `list_models` | Modelle, die das Konto wählen kann |
| `list_chats` | letzte Chats mit ID, Titel, Datum |
| `read_chat` | Verlauf eines Chats, Medien als Links |
| `session_status` | prüft die Session, zeigt Konto, Status, Modelle |

Modellauswahl: Die Namen entstehen aus der Kategorie, die Google in der Modellliste liefert (`gemini-automatic`, `gemini-4-hydrogen`, `gemini-neon` beim Testkonto). Der Worker merkt sich pro Chat das Modell und nimmt es bei Folgefragen automatisch, weil Google bei einem Modellwechsel im selben Chat Fehler 1050 meldet.
