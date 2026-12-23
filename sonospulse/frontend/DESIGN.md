# SonosPulse – Gestaltungslinie (3.0)

## Der Gedanke: Licht im Haus
Ein Raum, in dem Musik läuft, ist **beleuchtet**. Ein stiller Raum ist dunkel. Mehr Farbe braucht die Oberfläche nicht:
Alles andere ist neutral, und die Cover bringen die Farbe mit. Das Lampengelb heißt in der ganzen App nur eines:
**Hier läuft gerade Musik.** Es ist nie Schmuck, nie ein Knopf, nie „ausgewählt“.

## Regeln
1. **Eine Ebene.** Die Seite ist eine Fläche. Keine Karten auf Karten, kein Glas, keine Schatten unter Flächen, keine Verläufe.
   Getrennt wird mit Abstand, dann mit einer Haarlinie, zuletzt mit einer Fläche (`fill`). Schatten hat nur, was wirklich darüber liegt (Blatt, Menü).
2. **Eine linke Kante.** Titel, Zeilen, Cover-Reihen und Knöpfe beginnen am selben Seitenrand (`px-page`: 20 px, ab 1024 px 32 px).
   Cover-Reihen laufen rechts aus dem Bild, links beginnen sie an der Kante.
3. **Daumen zuerst.** Täglich: Pause, Raum, Lautstärke, Weiterhören, Suchen. Das liegt unten. Einstellungen, Verbünde, Gleichlauf liegen hinten.
4. **Ein Raum sieht überall gleich aus.** Eine Zeile (`RoomRow`), egal ob Einzelraum, Verbund oder mitspielender Fernseher.
5. **Wörter statt Zeichen-Rätsel, aber keine Erklärtexte.** Braucht etwas einen Erklärsatz, ist das Layout falsch.
6. **Satzschreibung.** Keine gesperrten Großbuchstaben, keine Emojis als Symbole.

## Werte (tailwind.config.js, index.css)
| | |
|---|---|
| Schrift | eine Familie, mitgeliefert (woff2 im Build), nichts wird aus dem Internet geladen |
| Größen | `meta` 13 · `body` 15 · `row` 16 · `head` 20 · `title` 28 · (`clock` nur Bilderrahmen) |
| Strichstärken | 450 Text · 600 Zeilentitel · 700 Überschriften |
| Farben | `page` `fill` `fill-2` `line` · Text `fg` `fg-2` (≥ 4,5 : 1) · `lamp` (Musik läuft) · `bad` (Fehler) |
| Radien | `sm` 4 (kleine Cover) · `md` 8 (Cover, Knöpfe, Felder) · `lg` 16 (Blatt) · rund nur für Symbol-Knöpfe, Schalter, Personen |
| Abstände | Vielfache von 4; zwischen Abschnitten 32, zwischen Zeilen 0 (die Zeile ist 60 hoch) |
| Tippfläche | mindestens 44 × 44 px |
| Bewegung | 160 ms Farbe/Deckkraft, 280 ms Lage, eine Kurve. Nur `opacity` und `transform` (altes Tablet). |

## Aufbau
- **Handy:** Seite → unten eine feste, deckende Leiste: Musikzeile (Cover, Titel, Raum-Knopf, Pause) + drei Reiter **Musik · Haus · Suche**.
  Läuft nichts, bleibt nur eine schmale Zeile mit dem Raum, in dem gleich gespielt wird.
- **Tablet/PC:** links eine Spalte (Musik, Suche, Haus, darunter alle Räume mit Licht), rechts der Inhalt, unten die Musikzeile über die ganze Breite.
- **Raum-Blatt** (`RoomPicker`): der eine Ort für „wo“. Oben die Räume, die zusammen spielen, mit Lautstärke. Darunter die anderen: dazuschalten, mitnehmen, dorthin wechseln.
- **Großer Player:** die einzige Stelle, an der Farbe die Fläche übernimmt, als eine flache, dunkle Farbe aus dem Cover.
- **Haus:** der Grundriss im Dunkeln, Räume mit Musik hell, heller bei mehr Lautstärke.

## Bausteine
`btn` · `btn btn-main` (höchstens einer je Ansicht) · `btn-icon` · `field` · `label` · `row` · `RowShelf` (Songs als Dreier-Spalten,
nie zwei solche Reihen hintereinander) · `Sheet` · `Message` (leer oder Fehler, mit höchstens einem Knopf) · `Digits` (Zeiten ohne Lücke am Doppelpunkt).

## Zurück
Was sich öffnet, meldet sich mit `useBack(offen, schließen)` an (`lib/back.js`). Zurück-Taste und Zurück-Geste schließen immer das Oberste.

## Fehler
Ein Satz, was nicht geht, und höchstens ein Knopf. Nie „nichts gefunden“, wenn niemand geantwortet hat. Nie still stehen bleiben:
Bricht ein Song von selbst ab, meldet der Server das (`queue.problem`), und die nächste Musik beginnt.

## Zwei neue Dinge
1. **Musik mitnehmen:** Die Musik zieht mit einem Tipp in den Raum um, in den man geht (dazuschalten + alten Raum herausnehmen, vorhandene Befehle).
2. **Ruhe im Haus:** alle spielenden Räume auf einmal anhalten und genau diese später wieder weiterspielen lassen. Der Fernseher bleibt unberührt.
