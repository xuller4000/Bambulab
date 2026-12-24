# Fehlersuche

Erst die Setup-Seite (`https://<worker>/<geheimnis>/setup`) öffnen. Sie zeigt, welche Cookies gespeichert sind und welche fehlen. Danach im Claude-Chat `session_status` aufrufen lassen.

| Symptom | Ursache | Abhilfe |
|---|---|---|
| Fehler nennt „Weiterleitung zu accounts.google.com/ServiceLogin“ | Cookies unvollständig oder ungültig | Alle Cookies von `gemini.google.com` neu auslesen (Header-String), nicht nur `__Secure-1PSID` |
| `SNlM0e` nicht gefunden, „Bist Du angemeldet?“ als Antwort | Google hat die Sitzung abgelehnt oder die Anfrage als Automatisierung eingestuft (Cookie `GOOGLE_ABUSE_EXEMPTION`) | Eine Stunde nichts senden, dann `session_status`; hilft das nicht: im Browser bei Gemini normal chatten, Cookies neu auslesen |
| Nach Tagen plötzlich abgemeldet | Sitzung abgelaufen oder du hast dich im Browser abgemeldet (das macht die Cookies ungültig) | Neu einloggen, Cookies neu eintragen; den Browser danach nicht mehr abmelden, sondern das Fenster schließen |
| Cookies eingefügt, Seite meldet „fehlt“ | Eingefügt wurde nur ein Teil oder JSON mit Fremdinhalt | Die Seite zeigt Namen der gespeicherten Cookies; fehlen `__Secure-1PSID` oder `SID`, neu exportieren |
| Fehler 1037 | Nutzungslimit des gewählten Modells | Anderes Modell wählen oder warten |
| Fehler 1050 | Modell im laufenden Chat gewechselt | Neuen Chat beginnen |
| Fehler 1052 | Modell-Header veraltet (Google hat etwas geändert) | `list_models` aufrufen, anderes Modell wählen; sonst Protokoll-Update nötig |
| Fehler 1060 | IP blockiert | Warten; bei Cloudflare-Adressen kann das öfter vorkommen |
| Tool-Aufruf bricht nach etwa 60 s ab | Client-Zeitlimit | Später mit `read_chat` die fertige Antwort lesen; kürzere Prompts, keine Bildanfragen im Stapel |
| Bilder erscheinen nur als Link | Google lehnt den Abruf vom Worker aus ab (403) | Link im Browser öffnen, in dem du angemeldet bist |
| Deploy meldet Fehler 10072 | Zu viele Cron-Trigger im Konto | Dieses Projekt braucht keinen, die `triggers`-Einträge aus `wrangler.jsonc` fernhalten |
| Deploy meldet Durable-Object-Fehler | Migration fehlt oder Tarif | `migrations` in `wrangler.jsonc` stehen lassen; `new_sqlite_classes` läuft auch im Free-Tarif |
| `npm run typecheck` schlägt wegen `extension-files` fehl | Die generierte Datei fehlt | `node scripts/embed-extension.mjs` (der Typecheck-Befehl macht das selbst) |
| 404 auf allen Pfaden | Falsches oder zu kurzes `CONNECTOR_SECRET` | Mindestens 24 Zeichen, URL exakt wie gesetzt |
| Setup-Seite zeigt Anmeldung, Claude nicht | Connector-URL in Claude ohne Geheimnis eingetragen | URL ist `https://<worker>/<geheimnis>/mcp` |

## Cookies von Hand setzen

Wenn die Setup-Seite sich nicht bedienen lässt, geht es direkt über die Kommandozeile. Das Projekt speichert die Sitzung als JSON unter dem Schlüssel `session` im KV. Am einfachsten ist trotzdem der Weg über die API des Workers:

```bash
curl -X POST "https://<worker>/<geheimnis>/api/cookie" \
  -H "Content-Type: application/json" \
  -d '{"cookie":"<kompletter Header-String>","accountIndex":0}'
```

Die Antwort sagt, ob Google die Cookies akzeptiert hat. Den Header-String nie in Chats oder Tickets einfügen.

## Prüfen, ob die Rotation funktioniert

Die Setup-Seite zeigt „zuletzt rotiert“. Bleibt das Feld nach einer Stunde leer, tut `RotateCookies` nichts für dein Konto. Dann hält die Sitzung nur so lange, wie Google die Cookies von sich aus gültig lässt, und du solltest sie bei Bedarf neu eintragen (siehe `05-erkenntnisse.md`, Punkt 1).

## Lokal entwickeln

```bash
cp .dev.vars.example .dev.vars   # Geheimnis eintragen
npx wrangler dev
```

`gemini.google.com` ist aus manchen Sandboxes oder Firmennetzen nicht erreichbar. Dann lassen sich nur Seite, Parser und Tests prüfen, nicht die Chats selbst.
