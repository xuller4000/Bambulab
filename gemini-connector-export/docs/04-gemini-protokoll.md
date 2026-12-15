# Das Protokoll der Gemini-Weboberfläche

Gemini hat für Privat- und Workspace-Konten keine offene Schnittstelle, die die Weboberfläche benutzt. Was die Seite im Hintergrund an Google schickt, ist undokumentiert und bekommt keine Stabilitätszusage. Dieses Dokument hält fest, was wir beobachtet und aus dem Open-Source-Projekt gemini-webapi (2.1.1) gelernt haben. Alles hier ist Stand Dezember 2026. Was selbst am echten Konto bestätigt wurde, ist mit **(bestätigt)** markiert; der Rest stammt aus der Referenz oder ist abgeleitet.

Die Schreibweise `a[4][0]` bedeutet: im JSON-Array `a` das Element 4, darin das Element 0.

## 1. Startseite: der Access-Token

`GET https://gemini.google.com/app` (bei zweitem Konto `/u/1/app`) mit den Cookies. Die Seite enthält ein JSON-Fragment mit Werten, die jede weitere Anfrage braucht. Der Worker holt sie per Regex `"<Schlüssel>":\s*"(.*?)"`:

| Schlüssel | Bedeutung | Parameter oder Feld |
|---|---|---|
| `SNlM0e` | Access-Token, ohne ihn antwortet Google mit 400 | Formularfeld `at` |
| `cfb2h` | Build-Label der Weboberfläche | URL-Parameter `bl` |
| `FdrFJe` | Sitzungs-ID | URL-Parameter `f.sid` |
| `TuX5cc` | Sprachcode der Oberfläche, z. B. `de` | URL-Parameter `hl` |
| `oPEP7c` | E-Mail des angemeldeten Kontos (bestätigt) | nur Anzeige |

Fehlt `SNlM0e`, ist die Anfrage nicht angemeldet (bestätigt: so sah es aus, als Cookies fehlten oder Googles Missbrauchserkennung eingriff). Eine Weiterleitung zu `accounts.google.com/ServiceLogin` bedeutet dasselbe (bestätigt, bei unvollständigen Cookies). Der Worker speichert die Werte 20 Minuten und holt sie bei einem 400er neu.

## 2. Frage stellen: StreamGenerate

```
POST https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate
     ?hl=<hl>&_reqid=<zahl>&rt=c&bl=<bl>&f.sid=<f.sid>
```

`_reqid` ist eine Zufallszahl zwischen 10000 und 99999 beim Start, die bei jeder Anfrage um 100000 wächst. Der Rumpf ist `application/x-www-form-urlencoded` mit zwei Feldern: `at` (Access-Token) und `f.req`. Letzteres ist `JSON([null, JSON(innen)])`, also ein doppelt verpacktes JSON, wobei `innen` ein Array mit 81 Elementen ist.

Header: `Content-Type: application/x-www-form-urlencoded;charset=utf-8`, `Origin: https://gemini.google.com`, `Referer: https://gemini.google.com/`, `X-Same-Domain: 1`, `x-goog-ext-525005358-jspb: ["<UUID>",1]` mit derselben UUID wie in `innen[59]`.

Belegte Positionen im Array `innen` (alle anderen bleiben `null`):

| Index | Wert | Zweck |
|---|---|---|
| 0 | `[prompt, 0, null, null, null, null, 0]` | die Nachricht |
| 1 | `[hl]` | Sprache |
| 2 | Chat-Zustand `[cid, rid, rcid, null, null, null, null, null, null, kontext]`, bei neuem Chat `["","","",null,...,""]` | Fortsetzung eines Chats |
| 6 | `[1]` | |
| 7 | `1` | Streaming |
| 10 | `1` | |
| 11 | `0` | |
| 17 | `[[0]]` | |
| 18 | `0` | |
| 27 | `1` | |
| 30 | `[4]` | |
| 41 | `[1]` | |
| 45 | `1` | nur bei temporärem Chat |
| 53 | `0` | |
| 59 | UUID in Großbuchstaben | Anfrage-ID |
| 61 | `[]` | |
| 68 | `1` | |
| 79 | Modellnummer (sonst `1`) | |
| 80 | `1`, bei erweitertem Nachdenken `2` | |

**Modellwahl** erfolgt über einen zusätzlichen Header `x-goog-ext-525001261-jspb`:

```
[1,null,null,null,"<modell-id>",null,null,0,[4,5,6,8],null,null,<kapazität>,null,null,<modellnummer>,<denken>,"<sitzungs-uuid>"]
```

`<kapazität>` ist eine Zahl, die vom Konto abhängt; bei Konten mit `capacity_field = 13` stehen stattdessen zwei Elemente `null,<kapazität>`. Dazu `x-goog-ext-73010989-jspb: [0]` und `x-goog-ext-73010990-jspb: [0,0,0]`. Ohne Modell-Header nimmt Gemini sein Standardmodell. Im selben Chat muss das Modell gleich bleiben, sonst Fehler 1050.

Kapazität aus den Konto-Flags (Referenz): `tier` ist `otAQ7b`-Antwort `[16]`, `caps` ist `[17]`.

| Bedingung | (Kapazität, Feld) |
|---|---|
| `21` in tier | (1, 13) |
| `22` in tier | (2, 13) |
| `115` in caps | (4, 12) |
| `16` in tier oder `106` in caps | (3, 12) |
| `8` in tier oder `19` in caps | (2, 12) |
| sonst | (1, 12) |

Das Testkonto (ein Workspace-Konto) lief mit diesen Regeln, ohne dass ein Zweig erkennbar wurde, der es hätte anders einstufen müssen (bestätigt: Modellwahl wirkte).

### Die Antwort

Der Rumpf beginnt mit `)]}'`, danach folgen Frames im Format „Länge, Zeilenumbruch, JSON-Array“. Die Länge zählt UTF-16-Einheiten. Der Worker liest vereinfacht zeilenweise jede Zeile, die mit `[` beginnt. Jedes Frame ist ein Array von Teilen, ein Teil sieht aus wie `["wrb.fr", null, "<json als string>", ...]`.

| Pfad | Inhalt |
|---|---|
| `teil[2]` | JSON-String; geparst `body` |
| `body[1]` | `[cid, rid]`, Chat-ID (`c_…`) und Antwort-ID (`r_…`) |
| `body[4][0]` | erster Antwortkandidat `cand` |
| `cand[0]` | Kandidaten-ID (`rcid`, `rc_…`) |
| `cand[1][0]` | Antworttext, im Stream wachsend; jedes Frame enthält den bisherigen Text vollständig |
| `cand[22][0]` | Ersatztext, wenn `cand[1][0]` nur einen Karten-Platzhalter (`…/card_content/<zahl>`) enthält |
| `cand[37][0][0]` | Gedankengang des Modells, falls vorhanden |
| `cand[12]` | Block mit „reichen“ Inhalten (Bilder, Videos, Audio, Quellen), siehe 5. |
| `body[25]` | Kontext-String, kommt mit dem letzten Frame; muss in `innen[2][9]` bei der Folgefrage mit |
| `teil[5][2][0][1][0]` | Fehlercode (Zahl), wenn Google die Anfrage ablehnt |

Weil jeder Frame den bisherigen Text enthält, nimmt der Worker pro Feld die längste Fassung und stellt den Chat-Zustand aus den zuletzt gesehenen `cid`, `rid`, `rcid` und dem Kontext zusammen. Im Text stehen Platzhalter-Adressen wie `http://googleusercontent.com/image_generation_content/<kennung>`, die entfernt werden; die Kennung kann Unterstriche enthalten (bestätigt, ein erster Filter hatte die Reste stehen gelassen).

### Fehlercodes in der Antwort

| Code | Bedeutung |
|---|---|
| 1013 | vorübergehender Fehler, kurz danach nochmal |
| 1037 | Nutzungslimit des Modells erreicht |
| 1050 | Modell passt nicht zum Chatverlauf |
| 1052 | Modell-Header ungültig oder veraltet |
| 1060 | IP vorübergehend blockiert |

## 3. Alles andere: batchexecute

```
POST https://gemini.google.com/_/BardChatUi/data/batchexecute
     ?rpcids=<id>&source-path=/app&hl=<hl>&_reqid=<zahl>&rt=c&bl=<bl>&f.sid=<f.sid>
Rumpf: at=<token>&f.req=[[["<id>","<payload als JSON-String>",null,"generic"]]]
```

Header wie oben, dazu `x-goog-ext-525001261-jspb` mit 16 Elementen `[1,null,null,null,null,null,null,null,[4,5,6,8],null,null,null,null,null,null,null,"<sitzungs-uuid>"]` und `x-goog-ext-73010989-jspb: [0]`. Die Antwort wird wie oben in Frames gelesen; passend ist der Teil, dessen `teil[1]` gleich der RPC-ID ist. Ist `teil[5][0] == 7`, hat Google den Zugriff verweigert (nicht angemeldet). Das Ergebnis steht als JSON-String in `teil[2]`.

| RPC-ID | Zweck | Payload | Ergebnis |
|---|---|---|---|
| `otAQ7b` | Konto-Status und Modelle (bestätigt) | `[]` | `body[14]` Statuscode, `body[15]` Modellliste, `body[16]`/`[17]` Konto-Flags |
| `MaZiqc` | Chats auflisten (bestätigt) | `[limit, null, [flag, null, 1]]`, `flag` 1 und 0 für angeheftete und normale | `body[2]` Liste von `[cid, titel, angeheftet, …, [sekunden, nanosekunden] an Position 5]` |
| `hNvQHb` | Chat lesen (bestätigt) | `[cid, limit, null, 1, [1], [4], null, 1]` | `body[0]` Runden, neueste zuerst; je Runde `r[0][1]` Antwort-ID, `r[3][0][0]` Kandidat, `r[2][0][0]` Nutzertext |
| `c8o8Fe` | Bild in Originalgröße (nicht funktionsfähig, siehe 5.) | siehe Referenz | |

Aus der Referenz bekannt, aber nicht selbst benutzt: `GzXR5e` Chat löschen, `MUAZcd` Chat umbenennen oder anheften, `CNgdBe`, `oMH3Zd`, `HcT8bb`, `kHv0Vd`, `UXcSJb` für Gems (eigene Assistenten), `ZKcapf`, `xVRQX`, `gSnMcd`, `Ok9j9b`, `YgU2Cc` für gespeicherte Informationen, `qpEbW`, `aPya6c` für Kontingente, `Jba3ib`, `kwDCne` für Aufgaben und Deep Research.

### Modellliste

Je Eintrag in `body[15]`: `m[0]` ist die Modell-ID (Hex-Text), `m[1]` oder `m[10]` die Kategorie, `m[11]`, `m[19]` oder `m[1]` der Anzeigename, `m[12]` oder `m[2]` die Beschreibung, `m[17]` oder `m[9]` die Modellnummer. Der Worker bildet daraus Namen wie `gemini-<kategorie>`. Das Testkonto lieferte `gemini-automatic` („Automatic“), `gemini-4-hydrogen` („Hilfe im Alltag“) und `gemini-neon` („Detaillierte Analyse“) (bestätigt).

### Statuscodes des Kontos (`body[14]`)

| Code | Bedeutung |
|---|---|
| 1000 | in Ordnung (auch bei fehlendem Wert) |
| 1014 | Zugriff vorübergehend eingeschränkt |
| 1016 | nicht angemeldet |
| 1021 | Konto abgelehnt |
| 1033 | Vertrauensprüfung nicht bestanden |
| 1040, 1042 | Nutzungsbedingungen müssen im Browser bestätigt werden |
| 1054, 1057 | Zugriff durch Aufsichtsperson gesperrt oder freigabepflichtig |
| 1060 | Gemini in der Region nicht verfügbar |

## 4. Cookies erneuern: RotateCookies

```
POST https://accounts.google.com/RotateCookies
Content-Type: application/json
Origin: https://accounts.google.com
Rumpf: [000,"-0000000000000000000"]
```

Das macht der Browser im Hintergrund. Die Antwort setzt ein neues `__Secure-1PSIDTS` (und gegebenenfalls weitere Cookies per Set-Cookie). Ein 401 heißt: Session beendet. Die Referenz bremst auf höchstens eine Anfrage pro Minute, sonst droht 429. In unseren Tests lieferte dieser Aufruf nie einen neuen Wert (siehe `05-erkenntnisse.md`).

## 5. Medien in der Antwort

Im Block `cand[12]` stehen reiche Inhalte als nummerierte Felder. Ein Feld `n` liegt an Position `n`; ist die Position leer, steht es in einem Wörterbuch im letzten Element des Arrays unter dem Schlüssel `"<n+1>"` (JSPB-Regel der „dünn besetzten“ Felder). Beide Formen kommen vor, der Worker liest beide.

| Feld | Inhalt | Lage der Adressen |
|---|---|---|
| 1 | Bilder aus der Websuche | je Eintrag `e[0][0][0]` Adresse, `e[0][4]` Beschreibung |
| 7 | von Gemini erzeugte Bilder | `feld[0][i]`, siehe unten |
| 59 | erzeugtes Video | `feld[0][0][0][0][7]` ist `[vorschaubild, video]` |
| 86 | Musik oder Clip | `feld[0][1][7]` ist `[vorschau, mp3]`, `feld[1][1][7]` ist `[vorschau, mp4]` |
| 43 | Quellenangaben | nicht ausgewertet |
| 55, 56, 69 | Deep-Research-Plan | nicht ausgewertet |

**Erzeugtes Bild (bestätigt am Echtchat).** Ein Eintrag `g` in Feld 7 hat diese Form:

| Pfad | Inhalt |
|---|---|
| `g[0][3][2]` | Dateiname, z. B. `watermarked_img_<zahl>.jpg`, dient als Beschreibung |
| `g[0][3][3]` | Vorschau-Adresse auf `lh3.googleusercontent.com/gg-dl/...` (rund 220 Zeichen) |
| `g[0][3][15]` | `[breite, höhe, bytes]`, z. B. `[1152, 864, 369761]` |
| `g[1][0]` | Platzhalter `http://googleusercontent.com/image_generation_content/<kennung>`, die „Bild-ID“ |
| `g[3][22][7][1]` | direkter Download-Link auf `contribution-rt.usercontent.google.com/download...` (rund 245 Zeichen) |

**Herunterladen.** In den Tests lehnte Google die Abrufe vom Worker aus mit HTTP 403 ab: die Vorschau (mit und ohne Größenzusatz `=s1536-rj`, mit und ohne Cookies) und den direkten Download-Link (mit Cookies). Die Antwort war jeweils die allgemeine Google-Fehlerseite „Error 403 (Forbidden)“. Der in der Referenz beschriebene Umweg über `c8o8Fe` (Payload `[[[null,null,null,[null,null,null,null,null,""]],[<bild-id>,0],null,[19,""],null,null,null,null,null,""],[<rid>,<rcid>,<cid>,null,""],1,0,1]`, danach `<url>=d-I?alr=yes` zweimal nacheinander, dessen Antworttext jeweils die nächste Adresse ist) antwortete mit HTTP 405 beziehungsweise ohne Daten. Ob das an der Cloudflare-Adresse, an fehlenden Browser-Eigenschaften oder an etwas anderem liegt, ist offen. Es blieb deshalb bei Links, die in einem angemeldeten Browser funktionieren.

**Video und Audio.** Die Adressen liegen in Feld 59 beziehungsweise 86. Nach der Referenz liefert der Download den Status 206, solange das Video noch erzeugt wird. Das ist ungetestet, weil das Testkonto keine Videoerzeugung hatte.
