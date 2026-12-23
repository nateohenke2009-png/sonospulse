# SonosPulse – Anleitung

SonosPulse macht deine Sonos-S1-Lautsprecher fit für Spotify Connect und YouTube Music
und ersetzt die alte S1-App durch ein modernes Dashboard.

## So funktioniert es

```
Handy (Spotify / YouTube)  →  SonosPulse in Home Assistant  →  deine Sonos-Lautsprecher
```

SonosPulse erscheint in Spotify und YouTube als eigener Lautsprecher. Die Musik wird in einen
durchgehenden Stream umgewandelt, den deine Sonos wie einen Radiosender abspielen. Lautstärke,
Gruppen und Klang steuert SonosPulse direkt über das Heimnetz – so wie die originale S1-App.

> **Wichtig:** Home Assistant und die Sonos-Lautsprecher müssen im selben Heimnetz sein.
> Dein Handy muss im selben WLAN sein, damit es SonosPulse findet.

## Erste Schritte

1. Im Reiter **Info** auf **Starten** klicken und **„In Seitenleiste anzeigen“** einschalten.
2. Links in der Seitenleiste **SonosPulse** öffnen. Der **Einrichtungs-Assistent** (ab 2.14) zeigt die
   gefundenen Räume, wie Spotify und YouTube sofort funktionieren, QR-Codes fürs Handy und macht einen Selbsttest.
3. Fertig. Mehr musst du nicht einstellen – alle Optionen unten sind nur für Sonderfälle.

**Auf dem Tablet oder Handy:** **Einstellungen → Weiteres Handy** → QR-Code mit der Kamera scannen → „Zum Startbildschirm
hinzufügen“. Für ein festes Wohnzimmer-Tablet am besten die automatische Bildschirmsperre ausschalten.

**Läuft auf:** normalen PCs/Mini-PCs (amd64) und ab 2.14 auch auf Raspberry Pi 4/5, Home Assistant Green
und Yellow (aarch64). Ältere 32-Bit-Raspberrys gehen nicht.

## Musik abspielen

**Spotify:** Spotify-App → Geräte-Symbol → **„Wohnzimmer Sonos“** (bzw. dein `device_name`).
Spotify Premium ist nötig. Die Verbindung wird gespeichert.

**YouTube / YouTube Music:** Cast-Symbol → **„Wohnzimmer Sonos“**.
Taucht es nicht auf: YouTube-App → Einstellungen → *Fernseher ansehen* → *Mit TV-Code verknüpfen*.
Den Code zeigt SonosPulse unter **Einstellungen → Musikdienste** (dein Buchstabe oder das Zahnrad oben rechts,
am Tablet und PC links unten).

**Favoriten & Radio:** Auf der Startseite unter **Sonos-Favoriten** – ein Tipp startet einen gespeicherten Favoriten.

## Eigene Spotify-Verbindung (ab 2.7)

Ohne eigene Verbindung fragt SonosPulse Spotify mit einer Kennung, die viele freie Spotify-Programme
teilen – dann kann Spotify bremsen („Limit erreicht“). Mit einer eigenen, kostenlosen Spotify-App nicht.

1. Einstellungen → **Musikdienste → Spotify → Einrichten** (am besten am PC).
2. Auf **developer.spotify.com/dashboard** anmelden → **Create app** → bei *Redirect URIs* die Adresse
   aus dem Assistenten eintragen (`http://127.0.0.1:8077/api/spotify/callback`) → *Web API* ankreuzen → Save.
3. Unter *Settings* die **Client ID** kopieren → in SonosPulse einfügen → **Weiter**.
4. **Bei Spotify anmelden** → *Agree*. Der Browser zeigt danach „Seite nicht erreichbar“ – das ist richtig:
   die **Adresse aus der Adresszeile** kopieren und in SonosPulse einfügen → **Verbinden**.

Meldet Spotify, dass dein Konto nicht zugelassen ist: im Dashboard bei der App unter *User Management*
deine Spotify-E-Mail eintragen. Spotify-eigene Mix-Playlists (Daily Mix, Mix der Woche) geben neue Apps
nicht mehr heraus; eigene Playlists, Lieblingssongs, Alben und Suche gehen.

## Hell oder dunkel (ab 2.6)

Einstellungen → **Dieses Gerät → Darstellung**: Automatisch, Hell oder Dunkel – für jedes Gerät einzeln. „Automatisch“
folgt dem Handy/Computer. In der Android-App braucht „Automatisch“ das App-Update 2.6 (die App
meldet sich selbst mit „Update verfügbar“). Der Bilderrahmen bleibt immer dunkel.

## Startseite und Player (ab 2.4)

**Startseite:** oben, was gerade **auch im Haus** läuft, dann **Weiterhören**, deine YouTube-Music-Mixes,
Spotify-Playlists und Sonos-Favoriten. Ordner-Favoriten (z. B. Künstler-Seiten) kann Sonos nur öffnen, nicht abspielen –
speichere in der Sonos-App lieber ein Album oder eine Playlist daraus als Favorit.
**Neu laden:** am Seitenanfang nach unten ziehen. „Neue Vorschläge“ holt frische YouTube-Mixe.

**Raum wählen (ab 3.0):** Der Lautsprecher-Knopf in der Musikzeile zeigt alle Räume. Oben stehen die, die zusammen
spielen, mit eigener Lautstärke; **＋** schaltet einen Raum dazu, **✕** nimmt ihn heraus. Einen anderen Raum antippen:
**Musik hierher mitnehmen** (der alte Raum wird still) oder dorthin wechseln.

**Mini-Player** (unten): Tippen oder nach oben wischen öffnet den großen Player. Nach links wischen =
nächster Song, nach rechts = voriger. Im großen Player nach unten wischen = schließen.

**Personen (ab 2.18):** Einstellungen → ganz oben **Wechseln** wählt, wem dieses Gerät gehört (oder **Niemand**,
z. B. für ein Tablet). Dort fügst du auch jemanden hinzu, verknüpfst ein YouTube-Music-Profil oder änderst den Namen.

**Funktionen (ab 2.18):** Einstellungen → **Funktionen** schaltet Spotify, YouTube Music, YouTube (Videos), Songtexte und den Schlaf-Timer
für den ganzen Haushalt ein oder aus. Was aus ist, verschwindet aus der App. Räume, Player, Gruppen, Szenen und
das Haus sind immer da.

**Lange drücken** auf eine Kachel (am PC Rechtsklick): Abspielen, Öffnen, Als Nächstes,
Zur Warteschlange oder **In anderem Raum spielen**.

**Zurück-Taste (ab 3.0):** Die Zurück-Taste oder -Geste schließt immer das, was gerade offen ist: Menü, Player, Album, Haus.

**Menüs** (Einstellungen, Warteschlange, Raum-Einstellungen …) gleiten von unten herein. Zum Schließen den
Griff oben nach unten ziehen, daneben tippen, ✕ drücken oder am PC die Esc-Taste (Esc schließt nur
das oberste Menü, nicht zugleich den großen Player dahinter).

## Haus-Ansicht (ab 2.5)

Handy: unten **Haus**. Tablet und PC: links **Haus**. Über dem Plan wechselst du das Stockwerk (oder wischst zur Seite).
Räume mit Musik sind hell, stille dunkel. Eine gelbe Lampe am Stockwerk heißt: dort läuft Musik.
**Alles pausieren (ab 3.0)** hält alle Räume auf einmal an, **Weiterspielen** holt genau diese zurück.

**Einrichten:** Haus → **Bearbeiten** → Stockwerke anlegen (Reihenfolge oben → unten) → pro
Stockwerk **Bild hochladen** → Räume aus der Liste links auf die richtige Stelle im Bild ziehen.
Ohne Bild zeigt SonosPulse eine einfache Fläche – die Räume kannst du trotzdem platzieren.

**Grundriss selbst zeichnen (ab 2.13, am PC):** Haus → **Bearbeiten**. Oben das **Format** wählen
(16:9, 4:3, 3:2, 1:1, 3:4, „Wie Bild“ oder frei: Ecke unten rechts ziehen), dann zeichnen:

| Werkzeug | Taste | So geht's |
|---|---|---|
| Auswählen | V | Fläche, Ecke oder Wand anklicken und ziehen. Punkt zwischen zwei Ecken = neue Ecke, Doppelklick auf Ecke = weg, Entf = löschen |
| Wand | W | Klick = Anfang, Klick = Ende, es geht gleich weiter. Doppelklick/Esc = fertig. Shift = 45°/90° |
| Raum ▭ | R | Rechteck aufziehen |
| Raum ⬠ | P | Ecken anklicken (auch schräg), auf erste Ecke klicken oder Enter = fertig |

Raster (G) lässt alles sauber einrasten, Alt gedrückt = frei. Strg+Z = zurück. Eine Fläche gehört zu
einem Sonos-Raum, wenn du links den Raum wählst oder den Raum in die Fläche ziehst. Flächen ohne
Sonos (z. B. Flur) bekommen einen Namen. **Kopieren** übernimmt Wände und Flächen auf ein neues Stockwerk.
Ein hochgeladenes Bild kann als **Vorlage** dienen (nur beim Zeichnen sichtbar). Im Haus leuchtet ein
spielender Raum, je lauter, desto heller; Fläche antippen = Raum wählen.
Am Handy wird der Plan nur angezeigt.

**Bilder mit Gemini erzeugen** – pro Stockwerk ein Bild, alle im selben Gespräch:

> Isometrische 3D-Ansicht von schräg oben eines einzelnen Stockwerks eines Wohnhauses, ohne Dach und
> ohne Decke, aufgeschnitten wie ein Puppenhaus. Räume: Wohnzimmer mit Sofa, offene Küche,
> Esszimmer, Flur. Moderner Stil, warme Holzböden, weiche Schatten, einfarbig dunkler Hintergrund
> (fast schwarz), keine Beschriftungen, kein Text, Querformat 16:9.

Für die weiteren Stockwerke: „Jetzt das **1. Obergeschoss** im **gleichen Stil und gleicher
Perspektive**: Schlafzimmer, Bad, …“. Tipps: dunkler Hintergrund passt zum SonosPulse-Look;
Räume grob in der echten Lage beschreiben („Küche links hinten, Wohnzimmer vorne“); genau muss es
nicht sein – die Punkte setzt du selbst.

**Bilderrahmen:** Einstellungen → Dieses Gerät → Tablet-Modus → „Haus statt Cover“.

## YouTube-Music-Anmeldung

**Ohne Anmeldung: Sonos-Favoriten.** Mixes und Playlists, die du in der Sonos-App (S1) bei YouTube Music
als Favorit speicherst, erscheinen in SonosPulse unter den Favoriten. ▶ spielt sie direkt auf dem Sonos –
mit dem Konto, das in der Sonos-App verknüpft ist. Kein Cookie, nichts läuft ab.
(Der Test „YouTube Music über Sonos“ aus 2.10 wurde in 2.10.2 entfernt: Google lässt diesen Zugang nur
für echte Sonos-Geräte zu.)

**Google-Anmeldung (2.9):** YouTube Music lehnt Anmeldungen über eigene Google-Apps seit 2025 ab. Der Weg wird
nur noch angezeigt, wenn er schon eingerichtet war. Nimm die Datei oder den Cookie (unten).

**Mit Cookie (wie bisher):**

Seit 2.10.3 lässt SonosPulse den Cookie **unverändert** und prüft nur noch alle 30 Minuten, ob das
Profil angemeldet ist. (2.5 bis 2.10.2 haben ihn wie ein offener Browser-Tab alle ~10 Minuten erneuert –
das hat die Anmeldung aber eher beendet. Ein nie erneuerter Cookie hält dagegen Wochen.)

So hält er am längsten:
- Cookie in einem **privaten Fenster** holen und das Fenster danach **sofort nur schließen**,
  nicht abmelden. Abmelden beendet die Sitzung auch für SonosPulse.
- Diese Sitzung nie wieder im Browser öffnen und denselben Cookie **nirgends sonst** eintragen
  (jede zweite Stelle, die ihn benutzt, kann ihn ungültig machen). Jedes Profil bekommt seine eigene Anmeldung.

**Am besten mit Firefox** (privates Fenster: Strg+Umschalt+P). Chrome bindet Google-Anmeldungen
seit 2026 an den Computer („Device Bound Session Credentials“). Ein aus Chrome kopierter Cookie läuft
dann oft schon nach Stunden ab. Die Schritte stehen im YouTube-Reiter unter „＋ Profil“ bzw. „neu anmelden“.

**Seit wann abgemeldet?** Einstellungen → System zeigt bei jedem Profil „nicht angemeldet seit …
(zuletzt angemeldet …)“. So siehst du, wie lange eine Anmeldung hält.

## Normales YouTube zum Zuhören (ab 2.23)
**Musik → YouTube** spielt normale YouTube-Videos als Ton – gedacht für Geschichten, Hörspiele, Podcasts und Vorträge.
Keine Anmeldung nötig.
- **Suchen:** Suchfeld auf der YouTube-Seite (oder oben in der Kopfleiste) findet Videos, Kanäle und Playlists.
  Die Themen-Knöpfe (Hörbücher, Hörspiele, …) starten eine Suche mit einem Tipp.
- **Weiterhören:** Wo du in einem Video aufgehört hast, wird alle paar Sekunden gespeichert. Tippen = es geht genau
  dort weiter. ⋯ → „Von vorn abspielen“ / „Aus dem Verlauf entfernen“. Fast zu Ende gehört = „Gehört“.
- **Verlauf:** „YouTube“ (ab 2.23.3) = der echte YouTube-Verlauf des Kontos wie in der App, nach Tagen, mit rotem
  Fortschrittsbalken; startet an der Stelle aus der App. „In SonosPulse“ = was hier gehört wurde (ab 2.23.1).
  Ist der Verlauf im Google-Konto pausiert, steht dort YouTubes Hinweis.
- **Deine YouTube-Playlists (ab 2.23.1):** kommen aus dem eigenen Konto, wenn die Person unter Einstellungen → Wechseln ein
  YouTube-Music-Profil verknüpft hat (gleiches Google-Konto = gleiche Playlists). Private Playlists gehen auch.
- **Läuft gerade (ab 2.23.1):** Läuft ein Video dieser Person in einem anderen Raum, steht es oben.
  „Hier weiterhören“ pausiert es dort und spielt es im Raum dieses Geräts an derselben Stelle weiter.
- **Kanäle:** Kanal antippen → neueste Videos und Playlists. „Merken“ legt ihn unter „Deine Kanäle“ ab.
- **Für jede Person getrennt:** Gehört ein Gerät einer Person (Einstellungen → Wechseln), zeigt der Reiter nur deren Liste.
  Auf gemeinsamen Geräten fragt er „Wer hört zu?“. Gespeichert wird in `/data/videos.json`.

## Suchen, Warteschlange und Songtexte (ab 2.2)

**Suche:** PC: Suchfeld oben in der Kopfleiste. Handy: oben auf 🔍 tippen („Abbrechen“ schließt die Suche). Gesucht wird gleichzeitig in Spotify, YouTube Music und
den Sonos-Favoriten. Seit 2.19:

- **Top-Treffer** groß oben, darunter **Songs, Künstler, Alben, Playlists** und **Sonos-Favoriten** – sortiert nach Art,
  nicht nach Dienst. Das kleine Logo (grün = Spotify, rot = YouTube Music) zeigt, woher ein Treffer kommt.
- Gibt es einen Song bei **Spotify und YouTube**, steht er nur **einmal** da (zwei Logos). Gespielt wird dann über Spotify.
- **Filter** unter dem Suchfeld: Alle · Songs · Künstler · Alben · Playlists · Favoriten.
- **Beim Tippen** erscheinen Vorschläge (von YouTube Music), **leeres Feld** = deine letzten Suchen (pro Gerät, löschbar)
  und zuletzt gehörte Künstler.
- Ergebnisse kommen, **sobald der erste Dienst antwortet** – der andere wird nachgeladen.
- **Künstler antippen** öffnet die Künstler-Seite: großes Bild, beliebte Songs, Alben, Singles, **Mix starten**
  (YouTube: Künstler-Radio; Spotify: beliebte Songs gemischt), **Alle abspielen**.

Bei jedem Treffer:

- **Tippen** – sofort spielen (Song) bzw. öffnen (Album, Playlist, Künstler)
- **Nach rechts wischen** (Handy) oder **⤵** – kommt als Nächstes
- **＋** – hinten an die Warteschlange (PC/Tablet)
- **⋯** oder **gedrückt halten** – Menü (auch „In anderem Raum spielen“)

Apple Music lässt sich nicht durchsuchen: Apple-Music-Playlists in der Sonos-S1-App als Favorit speichern.

**Playlists und Alben öffnen:** Ein Tipp auf eine Playlist, ein Album oder einen Künstler zeigt alle
Songs. **Alle abspielen**, **Zufällig** oder ein Tipp auf einen Song (spielt ab dort weiter).
Der ▶-Knopf daneben spielt die ganze Playlist sofort, ohne sie zu öffnen.

**Warteschlange:** im großen Player unten **Liste**. Songs aus Spotify und YouTube Music dürfen gemischt
sein. Am Griff rechts ziehen = verschieben, ✕ entfernen, Tippen springt zum Song; dazu Zufall, Wiederholen
(aus → alle → Song) und Leeren. Spielt jemand vom Handy aus etwas anderes, pausiert die
Warteschlange – ein Tipp auf einen Song setzt sie fort.

**„Als Nächstes“ während etwas anderes läuft (ab 2.26):** Läuft im Raum ein Sonos-Favorit, die Spotify-App oder
Musik vom Handy, wird nichts abgeschnitten: Der Song wartet, bis das laufende Lied zu Ende ist, und startet dann.
In der Warteschlange steht „Startet als Nächstes“; **⏭** oder **Jetzt starten** startet sofort.

**Songtexte:** Gibt es zum Song einen Text, erscheint unter dem Titel **„Songtext“**. Die aktuelle Zeile
läuft mit. Im Tablet-Modus zeigt der Bilderrahmen die aktuelle und die nächste Zeile.

## YouTube-Music-Profile (für jede Person eins)

Damit jeder seine eigene YouTube-Music-Startseite bekommt (Schnellauswahl, Mixes, Lieblingssongs, Playlists).
Am einfachsten **per Datei (ab 2.14)**:

1. Am **PC** in **Firefox** das Add-on **„cookies.txt“** installieren und „In privaten Fenstern ausführen“ erlauben.
2. **Privates Fenster** (Strg+Umschalt+P) → **music.youtube.com** → mit dem Konto anmelden.
3. Auf das cookies.txt-Symbol → **Current Site** → Datei speichern.
4. SonosPulse → **Musik** → **YouTube Music** → **+ Profil** → **Datei** → Name eingeben, Datei wählen, Speichern.
   Das Profil wird automatisch auch ein Benutzer (ab 2.18) – oder du verknüpfst es über den Namen oben → **Bearbeiten**.

Ohne Add-on geht es auch mit **Cookie kopieren**: im privaten Fenster **F12** → **Netzwerk** → Filter `browse` →
links **Startseite** klicken → Eintrag `browse?…` → **Kopfzeilen** → bei **Cookie** den ganzen Wert kopieren und einfügen.

Danach das Inkognito-Fenster **nur schließen, nicht abmelden** – beim Abmelden macht Google den Cookie ungültig. SonosPulse zeigt „Angemeldet als …“, wenn alles passt.

Den Cookie nirgends sonst einfügen oder verschicken – er ist wie ein Schlüssel zum Konto. Die Anmeldung bleibt auf deinem Home Assistant. Meldet ein Profil „Anmeldung abgelaufen“, einfach
**neu anmelden** und die Header erneut einfügen. Ein Profil entfernen: unten „Profil … entfernen“.

## Räume, Gruppen, Verbund und Szenen

| Begriff | Was es ist | Wie |
|---|---|---|
| **Raum** | ein Sonos-Raum (auch ein Stereopaar oder Raum mit Sub) | Raum-Karte |
| **Gruppe** | mehrere Räume spielen dasselbe, perfekt synchron | **Dazuschalten** / **Dabei** auf der Raum-Karte |
| **Verbund** | mehrere Räume als **ein fester Raum**, z. B. 2 Stereopaare + 2 Amps = Wohnzimmer – ab 2.24 auch mit Google-Lautsprecher (Nest Mini) | **Vorschlag** annehmen oder **Verbund erstellen** unten im Räume-Bereich |
| **Szene** | eine gespeicherte Zusammenstellung, z. B. „Party“ | **Aktuelle Gruppe speichern** |

Die Räume-Liste findest du unter **Haus** – am Handy unter dem Grundriss, am PC rechts daneben.

**Verbund-Vorschläge:** SonosPulse schlägt von selbst Verbünde vor, wenn Räume ähnlich heißen
(„Wohnzimmer“, „Wohnzimmer 2“, „Wohnzimmer Hinten“) oder im gezeichneten Grundriss im selben Raum liegen.
**Anlegen** speichert ihn sofort, **Anpassen** öffnet ihn zum Ändern, **Nein danke** blendet ihn auf diesem Gerät aus.
Passt ein Raum zu einem schon angelegten Verbund, heißt der Vorschlag **Dazunehmen**.

**Verbund im Detail**
- Wähle als **Chef-Gerät** am besten das Gerät mit Netzwerkkabel – es verteilt die Musik.
- Beim Start von Spotify/YouTube wird der Verbund automatisch zusammengeschaltet.
- Mit **„Automatisch zusammenhalten“** holt SonosPulse ein Gerät zurück, das während der Wiedergabe
  herausfällt. Nimmst du selbst einen Raum heraus, bleibt er 10 Minuten draußen.
- Die Lautstärke-Verhältnisse der Räume werden beim Speichern gemerkt.

**Google-Lautsprecher im Verbund (ab 2.24)** – z. B. ein Nest Mini neben dem Sonos im Schlafzimmer
- Voraussetzung: Der Lautsprecher ist in Home Assistant über die Integration **Google Cast** eingebunden
  (passiert meist von selbst). SonosPulse steuert ihn über Home Assistant – ohne Home Assistant gibt es die Funktion nicht.
- **Verbund bearbeiten** (oder neu erstellen) → unter **Google-Lautsprecher** den Nest Mini anhaken → Speichern.
  Ein Verbund darf auch aus nur einem Sonos plus Nest Mini bestehen.
- Läuft im Verbund **SonosPulse-Musik** (Spotify, YouTube, YouTube Music, Warteschlange), spielt der Nest Mini
  nach 2–3 Sekunden mit. Hört die Musik auf (oder ist sie 30 Sekunden pausiert), hört er auch auf; geht sie weiter,
  ist er nach ein paar Sekunden wieder dabei. **Sonos-Favoriten und Sonos-Radio** spielen nur auf Sonos.
- **Lautstärke:** Der Nest Mini hält sein Verhältnis zum Sonos – Verbund-Regler, Schlaf-Timer (sanft leiser),
  Home Assistant und Stumm wirken auf beide. Stellst du den Nest selbst lauter/leiser (eigener Regler unter
  **Lautsprecher & Gleichlauf** oder am Gerät), merkt sich SonosPulse das neue Verhältnis.
- **Gleichlauf (Hall wegmachen):** Google und Sonos puffern die Musik unterschiedlich lang. Unter
  **Lautsprecher & Gleichlauf** → **Hall-Test**: 30 Sekunden lang tickt es einmal pro Sekunde. Hörst du zwei Ticks,
  mit **+** (Nest später) oder **−** (Nest früher) verschieben, bis es nur noch ein Tick ist. Beim Verstellen
  setzt der Nest kurz aus – das ist normal. Der Wert wird gespeichert. Ab 2.26 geht der Test auch ohne Musik:
  SonosPulse spielt dann nur die Ticks (andere Räume der Gruppe sind solange stumm) und lädt danach wieder, was
  vorher da war. **Stopp** beendet ihn früher. Läuft gerade ein Sonos-Favorit, erst kurz pausieren.
- Lässt jemand bewusst etwas anderes auf dem Nest laufen (z. B. „Hey Google, spiel …“ oder Cast vom Handy),
  lässt SonosPulse ihn in Ruhe, bis im Verbund wieder neue Musik startet.
- **Home Assistant:** Der Verbund ist dort wie jeder Verbund ein SonosPulse-Player – Abspielen, Lautstärke und
  Schlaf-Timer gelten für Sonos und Nest zusammen.
- **Im Haus-Plan (ab 2.25):** Haus → Bearbeiten → unter „Noch nicht platziert“ den Nest Mini neben einen Sonos
  ziehen. SonosPulse fragt dann, ob er dort mitspielen soll (in den Verbund des Sonos – oder es legt einen Verbund
  an). Im Plan steht er mit eigenem Symbol, das leuchtet, wenn er mitspielt; antippen = sein Verbund.

**Zweites Sonos-System = eigener Raum (ab 2.29)** – z. B. ein Heimkino (Playbase + One SL) auf S2 neben der S1-Anlage
- SonosPulse findet beide Systeme selbst (neue Sonos-App fürs S2-Heimkino, gleiches WLAN). Die Räume des zweiten Systems
  sind **ganz normale Räume**: Spotify, YouTube, YouTube Music, Lautstärke, Play/Pause, Einstellungen.
- Ihre Karte trägt den Hinweis **„Sonos S2 · eigenes System“**.
- **Zusammen spielen:** Sonos gruppiert S1 und S2 nie. Drückst du trotzdem **„Dazuschalten“**, spielt der Raum
  **über SonosPulse mit**: dieselbe Musik, Lautstärke und Stumm laufen mit, und er hört auf, wenn die Musik aufhört.
  Unter „Deine Gruppe“ hat er einen eigenen Regler, ✕ zum Herausnehmen und **Gleichlauf −/+**: Hörst du ein Echo,
  stell ihn in 50-ms-Schritten später (+) oder früher (−), bis beide Räume gleich klingen.
  Das geht nur mit SonosPulse-Musik (Spotify, YouTube, YouTube Music, Warteschlange), nicht mit Sonos-Favoriten.
  Ein Verbund bleibt in einem System.
- **Fernseher zuerst:** Läuft im Heimkino der Fernseher, schickt SonosPulse dort **nichts** hin – keine Musik,
  kein Stopp, kein Pause/Weiter, keine automatische Lautstärke. Ist er aus, spielt das Heimkino von selbst wieder mit.
  Den TV-Ton in die S1-Räume schicken geht nicht (das sperrt Sonos).
- Das Hauptsystem ist das mit den meisten Lautsprechern; Sonos-Favoriten kommen von dort.
- (2.28 hatte so einen Lautsprecher nur als „Mitspieler“ im Verbund – das braucht es seit 2.29 nicht mehr.)

**Klang & Name:** Raum antippen → **Klang und Name**. Dort stellst du Bass, Höhen, Loudness und –
falls vorhanden – Sub und Soundbar-Funktionen ein. Der neue Name gilt im ganzen Sonos-System.

**Neue Lautsprecher**, Stereopaare und Subs richtest du einmalig in der Sonos-S1-App ein.
SonosPulse findet sie danach automatisch.

## Mehrere Räume, verschiedene Musik (ab 2.0)

Neben dem Hauptgerät (`device_name`) erscheint **jeder Raum, jeder Verbund und jede Szene** als
eigenes Gerät in Spotify und im YouTube-Cast-Menü.

Beispiel:
1. Papa wählt in Spotify **„Party“** → Wohnzimmer, Küche und Bad spielen seine Musik.
2. Du wählst mit deinem Handy und deinem Konto **„Bad“** → das Bad wird aus seiner Gruppe
   genommen und spielt deine Musik. Bei Papa läuft es in Wohnzimmer und Küche weiter.
3. Du trennst in der App oder pausierst länger als 10 Minuten → das Bad geht **automatisch zurück**
   zu Papas Musik (wenn die noch läuft).

**Wichtig:** Jede Person braucht ihr eigenes Spotify-Premium-Konto (z. B. Spotify Family). Mit
demselben Konto erlaubt Spotify nur eine Wiedergabe gleichzeitig.

Welche Geräte angeboten werden, stellst du im Dashboard unter **Einstellungen → Räume in Spotify und YouTube**
ein. Dort kannst du eine laufende Zone auch beenden und die Räume zurückgeben. Räume eines Verbunds
erscheinen nicht einzeln, sondern als der Verbund. Mit der Option `multiroom: false` gibt es nur das
Hauptgerät wie in 1.x.

## Jedes Gerät steuert seinen Raum (ab 2.12)

- Oben den Raum wählen oder im **Haus** antippen gilt **nur für dieses Gerät** – keine Musik wird
  verschoben. Laptop = Bad, Handy = Wohnzimmer: Jedes Gerät zeigt und steuert seinen Raum mit eigener
  Musik und eigener Warteschlange.
- **Chef-Regel:** Jede Gruppe hat einen Chef (👑, der Koordinator). Neue Musik am Chef → ganze Gruppe.
  Neue Musik in einem Raum, der nur mitspielt → nur dieser Raum verlässt die Gruppe; er kommt zurück,
  wenn seine Musik endet oder 10 Minuten pausiert.
- **Chef „nur hier“ (ab 2.12.1):** Im Raum-Menü beim Chef **nur hier** wählen → neue Musik spielt nur
  in diesem Raum, die anderen behalten ihre Musik (einer wird neuer Chef). Danach geht er zurück in die Gruppe.
- **Chef wechseln / herausnehmen (ab 2.26):** In **Deine Gruppe** neben jedem Raum **⋯** → **Zum Chef machen**:
  Die Musik zieht zum neuen Chef um (gleicher Song, gleiche Sekunde, auch eine Sonos-Warteschlange), jeder Raum
  ist dabei etwa eine Sekunde still. **Aus der Gruppe nehmen** geht auch beim Chef – die Musik läuft in den anderen
  Räumen weiter, einer von ihnen wird Chef. Im Haus-Plan: Raum antippen → **Zum Chef**.
  TV-Ton lässt sich nicht umziehen; dann bleibt der Chef, wie er war.
- Spielt SonosPulse schon in einem anderen Raum, übernimmt der **eigene Player des Raums** (die Geräte aus
  „Mehrere Räume“ unten). Spotify braucht dafür einmal die Auswahl des Raums in der Spotify-App.

## Als App auf dem Handy

- **Am einfachsten:** **Einstellungen → Weiteres Handy** → QR-Code mit der Handy-Kamera scannen (ab 2.14).
- **Android-App:** Im selben Menü unter „Android-App“. Beim ersten Start sucht die App SonosPulse selbst im WLAN.
- **Android (Browser):** `http://<IP>:8077` in Chrome öffnen → ⋮ → **Zum Startbildschirm hinzufügen**.
  Eine „echte“ Installation erlaubt Chrome nur über https; die Verknüpfung verhält sich aber gleich.
- **iPhone:** in Safari öffnen → Teilen → **Zum Home-Bildschirm**.
- Mit der **Home-Assistant-App** funktioniert SonosPulse auch unterwegs (Seitenleiste, oder als
  Verknüpfung auf den Pfad `/app/<add-on-slug>`).

## Sleep-Timer

Tippe neben den Wiedergabe-Knöpfen auf den **Mond** und wähle 10–90 Minuten. Die Musik läuft normal
weiter, wird in den letzten Minuten (einstellbar, Standard 3) langsam leiser und pausiert dann.
Danach wird die Lautstärke jeder Box wieder auf den alten Wert gesetzt. Ein Countdown zeigt die
restliche Zeit; ein Tipp darauf bricht ab. Schiebst du während des Leiserwerdens selbst an der
Lautstärke, stoppt der Timer und deine neue Lautstärke bleibt.

## Steuerung aus Home Assistant

Beim ersten Start installiert das Add-on die **SonosPulse-Integration** automatisch und zeigt eine
Benachrichtigung. Einmalig:

1. **Home Assistant neu starten** (Einstellungen → System → oben rechts ⏻ → Home Assistant neu starten).
2. Unter **Einstellungen → Geräte & Dienste** steht **„Neu entdeckt: SonosPulse“** (ab 2.14) → **Hinzufügen**.
   (Falls nicht: **Integration hinzufügen** → nach **SonosPulse** suchen → vorgegebene Werte bestätigen.)

Danach gibt es:

| Was | Name in Home Assistant |
|---|---|
| Ein Medien-Gerät pro Raum | z. B. `media_player.sonospulse_schlafzimmer` |
| Ein Medien-Gerät pro Verbund | z. B. `media_player.sonospulse_wohnzimmer` |
| Ein Knopf pro Szene | z. B. `button.sonospulse_szene_party` |
| Ein Knopf pro Sonos-Favorit (ab 2.20) – spielt im aktiven Raum | z. B. `button.sonospulse_favorit_hey_you` |
| Klang pro Raum (ab 2.20): Bass, Höhen, Loudness, ggf. Nachtmodus, Sprachverbesserung, Subwoofer | z. B. `number.sonospulse_schlafzimmer_bass`, `switch.sonospulse_schlafzimmer_loudness` |
| Schlaf-Timer pro Raum als Zahl (ab 2.20) – Restminuten, 0 = aus | z. B. `number.sonospulse_schlafzimmer_schlaf_timer` |
| YouTube-Anmeldung pro Profil (ab 2.20) | z. B. `binary_sensor.sonospulse_youtube_music_nate_angemeldet` |
| Funktions-Schalter (ab 2.20) | z. B. `switch.sonospulse_funktion_songtexte` |
| Aktion **Sleep-Timer starten** | `sonospulse.sleep_timer` |
| Aktion **Sleep-Timer abbrechen** | `sonospulse.cancel_sleep_timer` |
| Aktion **Sonos-Favorit abspielen** | `sonospulse.play_favorite` |
| Aktion **Szene anwenden** | `sonospulse.apply_scene` |

Die Medien-Geräte können Play/Pause, Weiter, Lautstärke, Stumm und Gruppieren
(`media_player.join`). Die **Quelle** ist die Liste deiner Sonos-Favoriten – „Quelle wählen“
startet also einen Favoriten. Ab 2.20 auch **Zufall** und **Wiederholen** (bei Musik aus SonosPulse und bei
Sonos-Playlists/Alben, nicht bei Radio).

Nach einem Update mit neuer Integration meldet Home Assistant „Integration bereit“ – dann **Home Assistant einmal
neu starten**.

### Vorlage: Nachricht, wenn die YouTube-Anmeldung abläuft

```yaml
alias: YouTube-Anmeldung abgelaufen
triggers:
  - trigger: state
    entity_id: binary_sensor.sonospulse_youtube_music_nate_angemeldet
    to: "off"
    for: "00:30:00"
actions:
  - action: notify.notify
    data:
      message: SonosPulse – YouTube Music „Nate“ ist abgemeldet. Bitte in der App neu anmelden.
mode: single
```

### Vorlage: Einschlafen mit Musik

Einstellungen → Automationen → **Neue Automation** → ⋮ → **In YAML bearbeiten**, einfügen,
Raum und Favorit anpassen, speichern:

```yaml
alias: Einschlafen mit Musik
description: Spielt „Hey You“ im Schlafzimmer, nach 10 Minuten langsam leiser, dann aus.
triggers:
  - trigger: time
    at: "22:30:00"
actions:
  - action: sonospulse.play_favorite
    target:
      entity_id: media_player.sonospulse_schlafzimmer
    data:
      favorite: Hey You
  - action: media_player.volume_set
    target:
      entity_id: media_player.sonospulse_schlafzimmer
    data:
      volume_level: 0.15
  - action: sonospulse.sleep_timer
    target:
      entity_id: media_player.sonospulse_schlafzimmer
    data:
      minutes: 13        # 10 Minuten normal + 3 Minuten leiser werden
      fade_minutes: 3
mode: single
```

Statt der Uhrzeit kannst du als Auslöser z. B. einen Knopf auf dem Dashboard, einen Schalter am
Bett oder „Handy wird geladen“ nehmen.

### Spotify aus Home Assistant starten

Mit der offiziellen **Spotify-Integration** von Home Assistant kann eine Automation eine Playlist
direkt auf SonosPulse starten (Spotify Premium nötig, und SonosPulse muss einmal aus der
Spotify-App ausgewählt worden sein):

```yaml
actions:
  - action: media_player.select_source
    target:
      entity_id: media_player.spotify_DEIN_NAME
    data:
      source: Wohnzimmer Sonos
  - action: media_player.play_media
    target:
      entity_id: media_player.spotify_DEIN_NAME
    data:
      media_content_type: playlist
      media_content_id: spotify:playlist:DEINE_PLAYLIST_ID
```

## Party, Monatsrückblick und Suche aus Home Assistant (ab 2.21)

- **Party:** Einstellungen → **Party**. Die Party läuft in der Gruppe, die gerade auf diesem Gerät spielt
  (ein Verbund zählt als ein Raum, mitspielende Räume gehören dazu) – „Anderer Raum“ nimmt eine andere.
  Gäste scannen den QR-Code (gleiches WLAN) und wünschen sich Songs. Ein Wunsch läuft direkt nach dem aktuellen Song,
  mehrere Wünsche der Reihe nach. Läuft gerade etwas, das nicht über SonosPulse kommt (z. B. Radio), löst der erste
  Wunsch es ab.
- **Rückblick:** Einstellungen → **Rückblick** (erste Woche im Monat auch auf der Startseite).
- **Suchen und abspielen aus HA:**

```yaml
actions:
  - action: sonospulse.play_search
    target:
      entity_id: media_player.sonospulse_bad
    data:
      query: Mein Heroin
```

- **Ereignis bei neuem Song:** `sonospulse_song_changed` mit `rooms`, `title`, `artist`, `cover`.

## Optionen

| Option | Beschreibung |
|---|---|
| `device_name` | Name in Spotify und YouTube, z. B. „Wohnzimmer Sonos“. |
| `default_coordinator` | Standard-Raum (Raumname, IP oder RINCON-UID). Leer = automatisch. |
| `static_speaker_ips` | Feste Lautsprecher-IPs, falls die automatische Suche nichts findet. |
| `spotify_bitrate` | 96, 160 oder 320 kbit/s von Spotify. Zu den Sonos geht immer MP3 mit 320 kbit/s. |
| `youtube_cookies_path` | Optional: `cookies.txt` für YouTube, z. B. `/share/sonospulse/cookies.txt`. |
| `lan_ip` | IP, unter der die Sonos SonosPulse erreichen. Leer = automatisch. |
| `idle_stop_minutes` | Stoppt die Sonos nach so vielen Minuten Pause (0 = nie). |
| `sync_source_volume` | Lautstärke-Tasten in Spotify/YouTube steuern die Sonos-Gruppe. |
| `log_level` | `debug`, `info`, `warning` oder `error`. |

## Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| Es werden keine Lautsprecher gefunden | `static_speaker_ips` mit den IPs der Sonos eintragen. |
| Sonos meldet „kann nicht abspielen“ | `lan_ip` auf die IP von Home Assistant setzen. |
| YouTube taucht im Cast-Menü nicht auf | Handy im selben WLAN? Sonst den TV-Code nutzen. |
| YouTube: „Bestätige, dass du kein Bot bist“ | `cookies.txt` exportieren, nach `/share/sonospulse/` legen, `youtube_cookies_path` setzen. |
| Lautstärke reagiert minimal verzögert | Normal – SonosPulse bremst Befehle bewusst auf ~8 pro Sekunde, das mögen die S1-Lautsprecher. |

**Diagnose:** Einstellungen → **System → Selbsttest starten** prüft Lautsprecher, Stream, Spotify, YouTube, Profile
und Versionen. **Bericht kopieren** legt Ergebnis und Protokoll in die Zwischenablage – zum Einfügen,
wenn du Hilfe brauchst.

Logs findest du auch im Reiter **Protokoll**. Zeilen beginnen mit `[api]`, `[muxer]`, `[spotify]` oder `[youtube]`.

## Technik

Ports im Heimnetz: **8077** (Oberfläche), **8090** (Audio-Stream), **8099** (YouTube-Cast),
dazu SSDP (1900/udp) und mDNS (5353/udp). Gespeicherte Daten in `/data` bleiben bei Updates erhalten:
Spotify-Anmeldung, YouTube-Kopplungen, Verbünde und Szenen.
