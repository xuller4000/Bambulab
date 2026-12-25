# Blatt: Spezifikation, Entwurf 1

Arbeitstitel. Ein Schreibprogramm für den Mac, in dem Text, Rechnung und Literatur in einem Dokument leben. Heraus kommt gewöhnliches LaTeX.

## 1. Festgelegt

| Punkt | Entscheidung | Herkunft |
|---|---|---|
| Gerät | Mac | von dir |
| Schreibweise | ruhiger Text, LaTeX darunter | von dir |
| Rechnen | eigener Rechenkern nach Art von Mathcad, kein Mathcad nötig | von dir |
| Übernahme in den Text | Ergebniswerte, Formeln, Rechengang | von dir |
| Layout | keine Vorgabe, eigener Entwurf | von dir |
| Literatur | eigenes Konzept, siehe Abschnitt 5 | mein Vorschlag |
| Kosten | keine, nur freie Bausteine | „für mich frei“, so verstanden |
| Sprache | Deutsch, Dezimalkomma | Annahme |

## 2. Drei Regeln, an denen sich alles misst

**Die Arbeit gehört dir, nicht dem Programm.** Gespeichert wird ein Ordner mit `.tex`, `.bib` und Bildern. Fällt Blatt zwei Tage vor der Abgabe aus, lädst du den Ordner in Overleaf und schreibst dort weiter.

**Keine Zahl wird abgetippt.** Jeder berechnete Wert im Text zeigt auf die Rechnung, aus der er stammt. Änderst du den Durchmesser, ändern sich Kapitel 3, die Tabelle in Kapitel 5 und die Zusammenfassung mit.

**Was nicht beim Schreiben hilft, ist nicht da.** Ein Fenster, eine Textspalte, keine Werkzeugleiste, kein Einstellungsdialog.

## 3. Oberfläche

```
┌──────────────────────────────────────────────────────────┐
│                                                          │
│        3.2  Festigkeitsnachweis                          │
│                                                          │
│        Die Vergleichsspannung am Übergang beträgt        │
│        193 MPa und liegt unter der Streckgrenze          │
│        von 355 MPa [4, S. 12].                           │
│                                                          │
│      │ F  := 12 kN              Zugkraft                 │
│      │ d  := 16 mm              Durchmesser              │
│      │ A  := π·d²/4             = 201 mm²                │
│      │ σ  := F/A                = 59,7 MPa               │
│                                                          │
│                                              2 314 Wörter│
└──────────────────────────────────────────────────────────┘
```

LaTeX-Befehle sind ausgeblendet und erscheinen nur in der Zeile, in der der Cursor steht. Der graue Strich links kennzeichnet eine Rechnung.

| Taste | Wirkung |
|---|---|
| `⌘K` | Alles andere: Bild, Tabelle, Sprung zu Kapitel, Export |
| `⌘P` | PDF daneben ein- und ausblenden, springt zur aktuellen Stelle |
| `⌘R` | Rechnung einfügen |
| `@` | Quelle zitieren |
| `#` | Auf Bild, Tabelle, Gleichung oder Kapitel verweisen |
| `=` nach Leerzeichen | berechneten Wert in den Satz setzen |

Gespeichert wird automatisch. Dazu legt Blatt bei jeder PDF-Erzeugung und mindestens einmal täglich einen Stand in `.verlauf/` ab, den du über `⌘K` zurückholen kannst.

## 4. Rechnen

### 4.1 Bedienung

Eine Zeile, eine Aussage. Gerechnet wird während des Tippens, von oben nach unten durch das ganze Dokument, wie in Mathcad.

```
F     := 12 kN              "Zugkraft"
d     := 16 mm              "Durchmesser"
T     := 85 N·m             "Torsionsmoment"
R_e   := 355 MPa            "Streckgrenze"   @din10025 S. 12
A     := π·d^2/4            = mm^2
W_p   := π·d^3/16           = mm^3
σ     := F/A                = MPa
τ     := T/W_p              = MPa
σ_v   := sqrt(σ^2 + 3·τ^2)  = MPa
S     := R_e/σ_v
S >= 1,5
```

`sigma` wird beim Tippen zu σ. Hinter `=` steht die gewünschte Einheit. Die letzte Zeile ist ein Nachweis: S beträgt hier 1,84 und die Zeile wird als erfüllt gesetzt. Kippt sie nach einer Änderung, meldet Blatt das sofort und noch einmal vor dem Export.

### 4.2 Darstellung im PDF

Pro Zeile umschaltbar mit `⌥↑` und `⌥↓`:

| Stufe | Beispiel |
|---|---|
| verborgen | wird gerechnet, erscheint nicht |
| Ergebnis | σ = 59,7 MPa |
| Formel | σ = F/A = 59,7 MPa |
| Rechengang | σ = F/A = 12 kN / 201 mm² = 59,7 MPa |

Gerechnet wird immer mit voller Genauigkeit. Gerundet wird erst bei der Anzeige, Standard sind drei signifikante Stellen.

### 4.3 Umfang

| Version 1 | Version 2 | Nicht geplant |
|---|---|---|
| Größen mit Einheiten, Einheitenprüfung | Vektoren und Matrizen | symbolisches Umformen und Ableiten |
| eigene Funktionen, Fallunterscheidung | Gleichungen numerisch lösen | Mathcad-Dateien einlesen |
| Wurzel, Winkelfunktionen, Logarithmus | Integrale und Summen | FEM |
| Tabellen mit Interpolation, z. B. Kerbfaktoren | Diagramme aus Funktionen und CSV | |

Fehler stehen in Klartext an der Zeile, etwa: „F ist eine Kraft, A eine Länge. Das ergibt N/m, verlangt ist MPa.“

Aus den Beschreibungen in Anführungszeichen entsteht das Formelzeichenverzeichnis von selbst.

### 4.4 Ablage in LaTeX

Die Rechnung steht als Kommentar in der `.tex`-Datei, das gesetzte Ergebnis direkt darunter. Overleaf sieht nur Letzteres.

```latex
%<rechnung 8f3a>
% σ := F/A = MPa | rechengang
%<satz>
\begin{align}
  \sigma = \frac{F}{A} = \frac{\qty{12}{\kN}}{\qty{201}{\mm\squared}} = \qty{59.7}{\MPa}
\end{align}
%</rechnung>
```

Im Satz steht `\wert{sigma_v}`, die Zahl dazu in der erzeugten Datei `werte.tex`. `8f3a` ist eine Prüfsumme: Wurde der gesetzte Teil von Hand geändert, überschreibt Blatt ihn nicht, sondern fragt.

## 5. Literatur

Übliche Programme verwalten Quellen. Beim Schreiben fehlt dir aber etwas anderes, nämlich die Stelle in der Quelle, die deine Aussage trägt. Darum ist hier die **Belegstelle** der Kern.

**Hineinziehen.** Du ziehst ein PDF ins Fenster oder fügst DOI, ISBN oder Link ein. Blatt holt Autor, Titel und Jahr, benennt die Datei und legt sie in `quellen/` ab. Normen und Richtlinien (DIN, VDI, FKM) bekommen einen eigenen Typ mit Nummer und Ausgabedatum, da sie meist keine DOI haben. Findet Blatt nichts, bleibt das Feld leer. Geraten wird nie.

**Zitieren mit Beleg.** `@` durchsucht Titel, Autoren und den Volltext deiner PDFs. Tippst du `@kerbwirkungszahl`, siehst du die Fundstellen mit Seite. Auswählen setzt `\cite[S.~112]{...}` und merkt sich die Textstelle.

**Zurückspringen.** Klick auf ein Zitat öffnet das PDF auf genau dieser Seite, Stelle markiert. Fragt der Betreuer nach, woher ein Wert kommt, dauert die Antwort einen Klick.

**Auch Zahlen haben Quellen.** `R_e := 355 MPa @din10025 S. 12` verknüpft den Kennwert mit seiner Herkunft. Von der Sicherheit im Fazit führt der Weg über die Rechnung bis in die Norm.

**Prüfung vor der Abgabe** (`⌘K`, „Prüfen“):

- Zitate ohne Seitenangabe
- unvollständige Einträge, Normen ohne Ausgabedatum, Webseiten ohne Abrufdatum
- Quellen, die nirgends zitiert sind
- Eingangswerte in Rechnungen ohne Quelle oder Vermerk „Annahme“
- nicht erfüllte Nachweise, Bilder ohne Verweis im Text

Gespeichert wird in `literatur.bib`, die Belegstellen liegen daneben in `belege.json`. PDFs verlassen den Rechner nicht. Ins Netz geht nur die Abfrage zu DOI oder ISBN. Zitierstil ist zunächst numerisch, umschaltbar auf Autor-Jahr.

## 6. Layout

KOMA-Script `scrreprt`, A4, 11 pt, Zeilenabstand etwa 1,2. Titelblatt, Kurzfassung, Verzeichnisse, Text, Anhang, eidesstattliche Erklärung; Sperrvermerk zuschaltbar. Alles steht in `layout.tex`. Kommt doch noch eine Vorgabe vom Betreuer, wird nur diese Datei getauscht.

## 7. Technik

| Teil | Wahl | Grund |
|---|---|---|
| Hülle | Tauri 2 | kleines Mac-Programm, nutzt die vorhandene Web-Ansicht von macOS |
| Editor | CodeMirror 6 | die Textdatei selbst ist das Dokument, beim Speichern geht nichts verloren |
| Formeln am Bildschirm | KaTeX | schnell, läuft offline |
| Rechenkern | eigenes TypeScript-Modul ohne Oberfläche | einzeln testbar, Rechengang braucht Zugriff auf den Formelbaum |
| PDF-Satz | Tectonic mit fest eingefrorenem Paketstand | keine TeX-Installation nötig |
| Literatursatz | biblatex, passendes `tectonic-biber` beigelegt | läuft unverändert in Overleaf |
| Metadaten | doi.org und Crossref, für ISBN voraussichtlich die Deutsche Nationalbibliothek | Crossref braucht keine Anmeldung |

### Ordner einer Arbeit

```
bachelorarbeit/
├─ arbeit.tex        Hauptdatei
├─ layout.tex
├─ werte.tex         erzeugt
├─ literatur.bib
├─ belege.json
├─ kapitel/
├─ bilder/
├─ quellen/          PDFs
└─ .verlauf/
```

## 8. Risiken

| Risiko | Umgang |
|---|---|
| Versionen von biblatex und biber passen oft nicht zusammen, bei Tectonic bekannt | beide Versionen einfrieren, erster technischer Versuch vor allem anderen |
| Ohne kostenpflichtiges Apple-Konto blockiert macOS geladene Programme | auf deinem Mac bauen oder die Sperre einmalig aufheben |
| Entwicklung läuft unter Linux, die Mac-Ansicht verhält sich leicht anders | früh eine Testversion auf deinem Mac starten |
| ISBN-Abfrage noch nicht geprüft | Eintrag geht immer auch von Hand |
| Ein Rechenfehler im eigenen Kern landet in der Arbeit | Tests gegen Handrechnungen und eine zweite Bibliothek; wichtige Nachweise einmal selbst gegenrechnen |

## 9. Reihenfolge

| Schritt | Ergebnis | Fertig, wenn |
|---|---|---|
| 0 | Versuch: PDF-Satz mit Literaturverzeichnis auf deinem Mac | ein Dokument mit Zitat und Formel wird ohne TeX-Installation gesetzt |
| 1 | Rechenkern | das Beispiel aus 4.1 liefert S = 1,84 und jede falsche Einheit wird abgefangen |
| 2 | Editor mit Rechnung, Dateiformat, PDF und Layout | ein Probekapitel lässt sich schreiben und läuft unverändert in Overleaf |
| 3 | Literatur mit Belegstellen | PDF hineinziehen, zitieren, zurückspringen klappt ohne Handarbeit |
| 4 | Prüfung vor der Abgabe, Verlauf | absichtlich eingebaute Fehler werden alle gefunden |
| 5 | Rechnen Version 2 | nach Bedarf deiner Arbeit |

Ab Schritt 2 kannst du damit schreiben.

## 10. Offen

1. Wann ist Abgabe? Bei wenig Zeit entfällt Schritt 5 und ein Teil von Schritt 3.
2. Welche Rechnungen kommen vor? Braucht dein Thema Matrizen, Diagramme oder Gleichungslöser, rutschen diese nach vorn.
3. Welcher Mac und welche macOS-Version?
