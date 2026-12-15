# Erkenntnisse: was geprüft ist und was nicht

Diese Liste trennt, was am echten Konto lief, was nur lokal getestet wurde und was offen oder gescheitert ist. Wer das Projekt nachbaut, sollte sich auf den ersten Block verlassen und den dritten ernst nehmen.

## Am echten Konto bestätigt

- **Anmeldung per Cookie.** Mit dem vollständigen Cookie-Satz (21 Cookies aus dem Browser) lädt `/app` angemeldet, der Access-Token ist da, `session_status` meldet das Konto.
- **Nur `__Secure-1PSID` reicht nicht.** Google leitet dann auf `accounts.google.com/ServiceLogin` um. Der erste Fehlertext sagte deshalb irreführend „abgelaufen“; heute nennt er Weiterleitungsziel, vorhandene und fehlende Cookies.
- **`__Secure-1PSIDTS` war nicht nötig.** Das Testkonto lief ohne dieses Cookie. Andere Konten können es verlangen, der Worker nimmt es mit, wenn es da ist.
- **Frage und Antwort.** `ask_gemini` im temporären Chat lieferte Text, Folgefragen mit `chat_id` behalten den Kontext.
- **Modelle.** `list_models` liefert die Modelle des Kontos, die Auswahl über `model` wirkt (das gewählte Modell nannte sich in der Antwort selbst so). Wechsel des Modells mitten im Chat führt zu Fehler 1050; der Worker merkt sich das Modell je Chat und weist darauf hin.
- **Chats.** `list_chats` und `read_chat` zeigen die echten Chats.
- **Medien erkennen.** Erzeugte Bilder werden in der Antwort gefunden (Name, Größe, Adressen), siehe `04-gemini-protokoll.md`.

## Nur lokal getestet

- Die Setup-Seite, der Cookie-Parser (Header, JSON, cookies.txt), `/api/status` und `/api/cookie` mit `wrangler dev`.
- Die Browser-Erweiterung im Popup in einem Chromium mit Testcookies; das ZIP aus dem Worker auf Vollständigkeit.
- Die 18 Unit-Tests (`npm test`) decken Parser, Medien-Extraktion, Platzhalter und Größen-URLs ab. Sie laufen ohne Netz und ohne Konto.

## Offen oder gescheitert

1. **Cookie-Rotation ist unbewiesen.** Der Keep-alive ruft `RotateCookies` alle zehn Minuten auf, aber im Testkonto kam nie ein neuer Cookie-Wert zurück (`lastRotateAt` blieb leer, ein `__Secure-1PSIDTS` tauchte nie auf). Ob die Sitzung dadurch Tage oder Wochen hält, weiß niemand sicher. Plane damit, dass du die Cookies gelegentlich neu eintragen musst.
2. **Bilder herunterladen geht nicht.** Alle Abrufe vom Worker aus endeten in HTTP 403, die Vorschau-Adresse genauso wie der direkte Download-Link, mit und ohne Cookies. Der Weg über den internen Abruf `c8o8Fe` gab 405 oder nichts zurück. Der Worker liefert deshalb standardmäßig Links, die in deinem Browser funktionieren, und versucht pro Bild nur einmal, es einzubetten. Nach einer Ablehnung pausiert er 6 Stunden (`media_block`).
3. **Missbrauchserkennung.** Nach etwa sechs Bilderzeugungen und vielen Abrufversuchen innerhalb kurzer Zeit setzte Google das Cookie `GOOGLE_ABUSE_EXEMPTION`, Gemini antwortete „Bist Du angemeldet?“ und der Worker meldete „nicht angemeldet“. Nach einiger Zeit gingen Textanfragen wieder durch, das Konto selbst blieb unbeschädigt. Daraus folgt: nicht in Schleifen testen, besonders nicht Bildabrufe.
4. **Das 60-Sekunden-Limit der MCP-Clients.** Bildgenerierung dauert teils länger, der Client bricht dann ab, obwohl der Worker noch arbeitet. Zweimal passiert. Die Antwort wird nicht nachgeliefert, man liest sie anschließend mit `read_chat`.
5. **Video und Audio.** Die Erkennung ist nach der Referenz gebaut, aber nie mit echten Daten geprüft. Die Route `/dl/<token>` wurde live nicht benutzt.
6. **iPad und iPhone gehen nicht.** Dort gibt es keinen Weg, an HttpOnly-Cookies zu kommen (Safari zeigt sie nicht, Firefox für iOS hat keine Erweiterungen). Android mit Firefox und Cookie-Editor oder ein Rechner sind nötig.
7. **Header auf der Setup-Seite einfügen scheiterte einmal** beim Besitzer (Ursache nicht gefunden, vermutlich Eingabefeld oder Zwischenablage am Handy). Die Seite hat deshalb zwei Wege: Einfügen-Knopf und Textfeld. Wenn beides nicht geht, `wrangler kv key put` direkt (siehe Fehlersuche).
8. **Kein Dateiupload zu Gemini.** Nur Text hinein; Text und Bilder heraus.

## Entscheidungen, die man begründen können sollte

- **Durable Object statt Cron.** Das Konto hatte bereits fünf Cron-Trigger (Obergrenze im Free-Tarif, Fehlercode 10072). Ein Durable-Object-Alarm macht dasselbe und braucht keinen Trigger. Der Alarm wird bei jeder berechtigten Anfrage neu gesetzt, falls er fehlt.
- **Keine automatische SSO-Anmeldung.** Gewünscht war, die Hochschul-Anmeldung dauerhaft „anzupingen“. Ein Worker, der Passwort und SAML-Ablauf nachspielt, würde Zugangsdaten in der Cloud halten und Googles Anmeldeschutz umgehen. Das wurde bewusst nicht gebaut. Der Keep-alive hält nur die bestehende Sitzung am Leben.
- **Geheimer Pfad statt Login.** Der Connector hängt unter `/<CONNECTOR_SECRET>/…`, weil Claude-Connectoren kein einfaches Kopfzeilen-Token anbieten. Wer die URL kennt, kann Gemini in deinem Namen benutzen.
- **KV-Schreibbudget.** Der Free-Tarif erlaubt 1000 Schreibzugriffe am Tag. Der Keep-alive schreibt nur, wenn sich etwas ändert (etwa 290 Schreibzugriffe am Tag im Dauerbetrieb).
- **Kein Code aus gemini-webapi kopiert.** Das Projekt steht unter AGPL-3.0; es wurde nur gelesen, um das Protokoll zu verstehen, und der Worker ist eine eigene Umsetzung.
