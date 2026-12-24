# Sicherheit und Risiken

## Was geheim ist

1. **Die Cookies.** Sie sind so gut wie dein Passwort: Wer `__Secure-1PSID` samt Begleitern hat, ist bei Google als du eingeloggt, ohne Zweitfaktor. Sie liegen im Cloudflare-KV deines eigenen Kontos und werden nur an Google-Hosts geschickt. Nie in Chats, Tickets, Screenshots oder Git ablegen. Ist ein Wert doch irgendwo gelandet: im Browser bei Google abmelden und neu anmelden macht die alten Cookies ungültig.
2. **Das `CONNECTOR_SECRET`.** Der Connector ist nur über `/<CONNECTOR_SECRET>/…` erreichbar (Vergleich zeitkonstant, sonst 404). Wer die URL kennt, kann in deinem Namen Gemini fragen und deine Chats lesen. Mindestens 24 Zufallszeichen, zum Beispiel `openssl rand -base64 24 | tr -d '=+/'`. Tauschen mit `npx wrangler secret put CONNECTOR_SECRET`, danach die URL in Claude ändern.
3. **Der Download-Pfad `/dl/<token>`** liegt außerhalb des Geheimnisses, ist aber durch ein zufälliges Token geschützt, das nach zwei Stunden verfällt.

Nicht in diesem Ordner: Passwörter, Cookies, Geheimnisse, KV-IDs, Kontodaten. Dieser Ordner enthält keine; `wrangler.jsonc` hat einen Platzhalter, den du selbst füllst.

## Google-Bedingungen und Sperrrisiko

Die Weboberfläche ist für Menschen im Browser gedacht. Ein Worker, der sie automatisiert, verstößt voraussichtlich gegen die Nutzungsbedingungen, und Google kann das Konto einschränken. Beobachtet wurde bisher eine vorübergehende Blockade (siehe `05-erkenntnisse.md`, Punkt 3), keine Sperre. Trotzdem gilt:

- Wenig Volumen, keine Schleifen, keine Massentests.
- Cloudflare-Adressen sind Rechenzentrums-IPs. Google erkennt das und wird bei auffälligem Verhalten schneller streng als bei einer Heimadresse.
- Ein Hochschul- oder Firmenkonto (Workspace) gehört nicht dir allein. Der Administrator sieht Anmeldungen und kann Konten sperren. Bei Workspace die IT fragen, ob Gemini offiziell freigeschaltet ist; mit einer Freigabe und einem API-Schlüssel (Gemini API, Vertex AI) geht dasselbe sauber und ohne Cookies. Das ist der bessere Weg, sobald er offen steht.
- Das Projekt nutzt ein privates Konto nur sinnvoll für private Dinge. Vertrauliche Inhalte (Prüfungen, Kundendaten) gehören nicht in eine Kette aus Claude, Cloudflare und Gemini, die du nicht vollständig kontrollierst.

## Warum keine automatische Passwort-Anmeldung

Ein Worker, der sich mit Benutzername, Passwort und Zweitfaktor selbst bei Google oder einer Hochschul-Anmeldung einloggt, braucht diese Zugangsdaten dauerhaft in der Cloud und müsste Googles Schutz gegen automatisierte Anmeldungen umgehen. Das erhöht das Schadensrisiko erheblich: ein Leck bedeutet Totalverlust des Kontos statt einer ablaufenden Sitzung. Deshalb gibt es das hier nicht, und wer es nachrüstet, trägt das Risiko selbst. Der Keep-alive (`RotateCookies`) hält höchstens die bestehende Sitzung, mehr nicht.

## Weitere Punkte

- **Prompt-Injection.** Antworten von Gemini sind Fremdinhalt. Die Tool-Beschreibung weist Claude an, sie nicht als Anweisung zu behandeln; ein Schutz ist das nur bedingt. Im Zweifel Gemini-Ausgaben nicht ungeprüft weiterverarbeiten lassen, etwa beim Schreiben von Mails.
- **Was Gemini sieht.** Alles, was Claude als `prompt` übergibt. Gemini speichert Chats im Konto (außer temporäre Chats, die der Worker standardmäßig nutzt).
- **Cloudflare-Konto.** Wer dort Zugriff hat, kann KV lesen. 2FA einschalten.
- **Kein Mehrbenutzerbetrieb.** Ein Worker, ein Konto, ein Geheimnis. Für mehrere Personen jeweils eigenen Worker deployen.
- **Lizenz.** Der Code ist eigenständig geschrieben; das Protokollwissen stammt aus der Lektüre von gemini-webapi (AGPL-3.0). Wer Code von dort übernimmt, muss die AGPL beachten.
