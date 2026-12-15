# Einrichtung von null an

Alle Befehle funktionieren unter Windows (PowerShell), macOS und Linux gleich, außer dort, wo es extra steht.

## Was du brauchst

| Voraussetzung | Hinweis |
|---|---|
| Google-Konto mit Zugriff auf gemini.google.com | Privat oder Workspace. Bei Workspace muss Gemini für das Konto freigeschaltet sein. |
| Cloudflare-Konto | Der kostenlose Plan reicht. Anmeldung: https://dash.cloudflare.com/sign-up |
| Node.js 20 oder neuer | https://nodejs.org (LTS). Prüfen mit `node -v`. |
| Ein Browser, in dem du bei Google angemeldet bist | Chrome, Edge oder Firefox am Rechner. |
| Ein claude.ai-Konto mit Custom Connectors | Einstellungen, Connectors. Welche Pläne das erlauben, steht in der Claude-Hilfe. |

## Schritt 1: Projekt vorbereiten

Den Ordner `projekt/` irgendwohin kopieren und in der Konsole hineinwechseln.

```
cd projekt
npm install
```

Das installiert Wrangler (das Cloudflare-Werkzeug), TypeScript und die Typen. Danach prüfen, ob alles passt:

```
npm run typecheck
npm test
```

Der Typecheck baut dabei auch `src/extension-files.ts`, die eingebettete Browser-Erweiterung. Beide Befehle sollten ohne Fehler laufen, und `npm test` meldet 18 bestandene Tests.

## Schritt 2: Bei Cloudflare anmelden

```
npx wrangler login
```

Es öffnet sich ein Browserfenster, dort „Allow“ wählen. Alternativ mit einem API-Token arbeiten: Im Cloudflare-Dashboard unter Mein Profil, API-Tokens, die Vorlage „Edit Cloudflare Workers“ nehmen, und dann in der Konsole `CLOUDFLARE_API_TOKEN` setzen (PowerShell: `$env:CLOUDFLARE_API_TOKEN="..."`, bash: `export CLOUDFLARE_API_TOKEN=...`).

Beim ersten Deploy fragt Cloudflare nach einem workers.dev-Unterdomänen-Namen, falls du noch keinen hast. Der wird Teil der Adresse.

## Schritt 3: Speicher (KV) anlegen

```
npx wrangler kv namespace create GEMINI_KV
```

Die Ausgabe enthält eine `id`. Die trägst du in `wrangler.jsonc` anstelle von `HIER-KV-NAMESPACE-ID-EINTRAGEN` ein. Im KV liegen die Cookies, der Zustand der Chats und kurzlebige Download-Links.

## Schritt 4: Deployen

```
npx wrangler deploy
```

Das lädt den Worker hoch, legt den Durable Object (die Keep-alive-Schleife) an und gibt die Adresse aus, etwa `https://gemini-connector.<deine-subdomain>.workers.dev`. Wenn der Befehl wegen eines Cron-Limits oder wegen Durable Objects meckert, siehe `06-fehlersuche.md`.

## Schritt 5: Geheimnis setzen

Der Worker ist nur über einen geheimen Pfad erreichbar, jede andere Adresse liefert 404. Das Geheimnis muss mindestens 24 Zeichen haben. Eines erzeugen (funktioniert überall, wo Node läuft):

```
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Dann hinterlegen und die Ausgabe an der Eingabeaufforderung einfügen:

```
npx wrangler secret put CONNECTOR_SECRET
```

Das Geheimnis irgendwo sicher notieren (Passwortmanager). Es ist Teil der Adresse und damit der einzige Schutz des Connectors. Deine drei Adressen sind jetzt:

| Zweck | Adresse |
|---|---|
| Setup-Seite | `https://<worker>.<subdomain>.workers.dev/<geheimnis>/setup` |
| Connector für Claude | `https://<worker>.<subdomain>.workers.dev/<geheimnis>/mcp` |
| Browser-Erweiterung (ZIP) | `https://<worker>.<subdomain>.workers.dev/<geheimnis>/extension.zip` |

## Schritt 6: Cookies eintragen

Das ist der heikelste Schritt und hat ein eigenes Dokument: `02-cookies-auslesen.md`. Kurz gesagt: Auf gemini.google.com anmelden, mit der Browser-Erweiterung aus dem ZIP oder mit dem Cookie-Editor alle Cookies der Seite exportieren und auf der Setup-Seite einfügen. Danach „Speichern und prüfen“. Erscheint „Verbindung funktioniert“ mit deiner Mailadresse, ist der Worker angemeldet.

## Schritt 7: Connector in Claude eintragen

1. https://claude.ai öffnen, Einstellungen, Connectors.
2. „Eigenen Connector hinzufügen“ (englisch „Add custom connector“).
3. Name frei wählen, bei der Adresse die `/mcp`-Adresse aus Schritt 5 einfügen.
4. Speichern. Eine Anmeldung ist nicht nötig, das Geheimnis steckt in der Adresse.

## Schritt 8: Testen

In einem Claude-Chat den Connector aktivieren und der Reihe nach bitten:

1. „Prüfe die Gemini-Session.“ Erwartet: „Session gültig für <deine Mailadresse>“.
2. „Welche Gemini-Modelle gibt es?“ Erwartet: eine Liste, bei dem Konto aus den Tests drei Einträge.
3. „Frag Gemini in einem temporären Chat, was 17 mal 23 ist.“ Erwartet: eine Antwort und eine `chat_id`.

Eine Frage in einem temporären Chat taucht im Gemini-Verlauf nicht auf. Ohne „temporär“ legt Gemini einen normalen Chat an, den du auch in der Weboberfläche siehst.

## Später

Läuft die Anmeldung irgendwann aus, meldet das Werkzeug das, und die Setup-Seite zeigt „Session-Problem“. Dann Cookies neu exportieren und einfügen. Siehe `06-fehlersuche.md`.

Ein Update des Codes spielst du mit `npx wrangler deploy` ein. Die Cookies bleiben im KV erhalten.
