# Gemini-Connector: Gemini im Browser als Claude-Connector

Dieses Paket enthält alles, was nötig ist, um den Gemini-Chat von gemini.google.com (mit einem normalen Google-Konto oder einem Google-Workspace-Konto) für Claude nutzbar zu machen, wenn die offizielle Gemini-API nicht zur Verfügung steht. Dazu gehören der fertige Quellcode, eine Anleitung von null an, die Beschreibung des Protokolls, die Erkenntnisse aus dem Aufbau (auch die Fehlschläge) und eine Fehlersuche.

## Worum geht es

Ein kleiner Cloudflare Worker spielt den Gemini-Webclient nach. Er meldet sich mit den Cookies eines im Browser angemeldeten Google-Kontos an und stellt Claude über das MCP-Protokoll fünf Werkzeuge bereit: Gemini etwas fragen, Modelle auflisten, Chats auflisten, einen Chat lesen und die Session prüfen. Claude trägt die Adresse des Workers in den Connector-Einstellungen ein, danach kann Claude Gemini als Zweitmeinung befragen, Aufgaben delegieren oder alte Gemini-Chats weiterverarbeiten.

```
Claude (claude.ai)  --MCP über HTTPS-->  Cloudflare Worker  --Cookies-->  gemini.google.com
                                           |  KV: Cookies, Chat-Zustand
                                           |  Durable Object: erneuert die Cookies alle 10 Minuten
```

## Inhalt

| Datei oder Ordner | Zweck |
|---|---|
| `docs/01-setup-schritt-fuer-schritt.md` | Komplette Einrichtung von null, inklusive Windows |
| `docs/02-cookies-auslesen.md` | Alle Wege, an die Cookies zu kommen (PC, Android, warum nicht iPad) |
| `docs/03-architektur.md` | Aufbau des Workers, Routen, Speicher, Keep-alive |
| `docs/04-gemini-protokoll.md` | Die Endpunkte und Datenfelder der Gemini-Weboberfläche, wie sie sich uns gezeigt haben |
| `docs/05-erkenntnisse.md` | Was funktioniert, was nicht, was schiefging und warum |
| `docs/06-fehlersuche.md` | Fehlermeldungen und was dagegen hilft |
| `docs/07-sicherheit-und-risiken.md` | Was geheim ist, was Google dazu sagt, welche Risiken bleiben |
| `projekt/` | Der Worker samt Browser-Erweiterung und Tests, deploybereit |

## Kurzfassung der Einrichtung

1. Cloudflare-Konto (kostenlos reicht), Node.js 20 oder neuer.
2. In `projekt/` `npm install`, dann einen KV-Speicher anlegen und seine ID in `wrangler.jsonc` eintragen, dann `npx wrangler deploy` und ein langes Zufallsgeheimnis als `CONNECTOR_SECRET` setzen.
3. Die Setup-Seite `https://<worker>.<subdomain>.workers.dev/<geheimnis>/setup` öffnen, die Google-Cookies einfügen (am besten per Browser-Erweiterung oder Cookie-Editor), speichern und prüfen.
4. In claude.ai einen eigenen Connector mit `https://<worker>.<subdomain>.workers.dev/<geheimnis>/mcp` anlegen.

Die ausführliche Fassung steht in `docs/01-setup-schritt-fuer-schritt.md`.

## Was geprüft ist und was nicht

Am echten Konto getestet: Session prüfen, Modelle auflisten, Chats auflisten, eine Frage in einem temporären Chat stellen, zwischen zwei Modellen wählen, das Erkennen erzeugter Bilder in der Antwort. Nicht bewiesen oder gescheitert: das automatische Erneuern der Cookies (hat in den Tests nie einen neuen Wert geliefert), das Herunterladen von Bildern (Google lehnt mit HTTP 403 ab), Videos und Audio. Die genaue Liste steht in `docs/05-erkenntnisse.md`. Wer das Paket weitergibt oder benutzt, sollte das vorher lesen.

## Was nicht enthalten ist

Keine Passwörter, keine Cookies, keine Zugangsdaten, keine Konto- oder Namensangaben. Der Worker braucht ein eigenes Geheimnis (`CONNECTOR_SECRET`) und die Cookies des eigenen Google-Kontos. Beides erzeugt jeder selbst. Eine automatische Neuanmeldung mit Benutzername und Passwort ist bewusst nicht enthalten (Begründung in `docs/07-sicherheit-und-risiken.md`).

## Herkunft und Lizenzhinweis

Die Feldpositionen und Endpunkte stammen aus der Beobachtung der Weboberfläche und aus dem Studium des Open-Source-Projekts [gemini-webapi](https://github.com/HanaokaYuzu/Gemini-API) (Version 2.1.1, Lizenz AGPL-3.0). Aus diesem Projekt wurde kein Code übernommen, der Worker ist eine eigene Umsetzung in TypeScript. Das Protokoll gehört Google und ist nicht dokumentiert; es kann sich jederzeit ändern.
