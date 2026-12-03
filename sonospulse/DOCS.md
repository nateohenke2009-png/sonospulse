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

1. Im Reiter **Konfiguration** bei `default_coordinator` den Raum eintragen, in dem standardmäßig
   gespielt werden soll (z. B. `Wohnzimmer`). Speichern.
2. Im Reiter **Info** auf **Starten** klicken und **„In Seitenleiste anzeigen“** einschalten.
3. Links in der Seitenleiste **SonosPulse** öffnen. Nach wenigen Sekunden erscheinen deine Räume.

**Auf dem Tablet oder Handy:** `http://<IP-deines-Home-Assistant>:8077` im Browser öffnen und
„Zum Startbildschirm hinzufügen“ – dann verhält es sich wie eine App. Für ein festes
Wohnzimmer-Tablet am besten in den Tablet-Einstellungen die automatische Bildschirmsperre ausschalten.

## Musik abspielen

**Spotify:** Spotify-App → Geräte-Symbol → **„Wohnzimmer Sonos“** (bzw. dein `device_name`).
Spotify Premium ist nötig. Die Verbindung wird gespeichert.

**YouTube / YouTube Music:** Cast-Symbol → **„Wohnzimmer Sonos“**.
Taucht es nicht auf: YouTube-App → Einstellungen → *Fernseher ansehen* → *Mit TV-Code verknüpfen*.
Den Code zeigt SonosPulse im ⓘ-Menü oben rechts.

**Favoriten & Radio:** Oben rechts **Musik** → **Favoriten** – ein Tipp startet einen gespeicherten Sonos-Favoriten.

## Eigene Spotify-Verbindung (ab 2.7)

Ohne eigene Verbindung fragt SonosPulse Spotify mit einer Kennung, die viele freie Spotify-Programme
teilen – dann kann Spotify bremsen („Limit erreicht“). Mit einer eigenen, kostenlosen Spotify-App nicht.

1. ⓘ-Menü → **Spotify → Einrichten** (am besten am PC).
2. Auf **developer.spotify.com/dashboard** anmelden → **Create app** → bei *Redirect URIs* die Adresse
   aus dem Assistenten eintragen (`http://127.0.0.1:8077/api/spotify/callback`) → *Web API* ankreuzen → Save.
3. Unter *Settings* die **Client ID** kopieren → in SonosPulse einfügen → **Weiter**.
4. **Bei Spotify anmelden** → *Agree*. Der Browser zeigt danach „Seite nicht erreichbar“ – das ist richtig:
   die **Adresse aus der Adresszeile** kopieren und in SonosPulse einfügen → **Verbinden**.

Meldet Spotify, dass dein Konto nicht zugelassen ist: im Dashboard bei der App unter *User Management*
deine Spotify-E-Mail eintragen. Spotify-eigene Mix-Playlists (Daily Mix, Mix der Woche) geben neue Apps
nicht mehr heraus; eigene Playlists, Lieblingssongs, Alben und Suche gehen.

## Hell oder dunkel (ab 2.6)

ⓘ-Menü → **Darstellung**: Automatisch, Hell oder Dunkel – für jedes Gerät einzeln. „Automatisch“
folgt dem Handy/Computer. In der Android-App braucht „Automatisch“ das App-Update 2.6 (die App
meldet sich selbst mit „Update verfügbar“). Der Bilderrahmen bleibt immer dunkel.

## Startseite und Player (ab 2.4)

**Startseite:** Begrüßung mit Szenen-Schnellstart, **Weiterhören**, **Räume** (antippen = Raum
wählen, ⏯ und Lautstärke direkt auf der Karte), deine YouTube-Music-Mixes, Spotify-Playlists und
Sonos-Favoriten. Ordner-Favoriten (z. B. Künstler-Seiten) kann Sonos nur öffnen, nicht abspielen –
speichere in der Sonos-App lieber ein Album oder eine Playlist daraus als Favorit.

**Mini-Player** (unten): Tippen oder nach oben wischen öffnet den großen Player. Nach links wischen =
nächster Song, nach rechts = voriger. Im großen Player nach unten wischen = schließen.

**Lange drücken** auf eine Kachel (am PC Rechtsklick): Abspielen, Öffnen, Als Nächstes,
Zur Warteschlange oder **In anderem Raum spielen**.

**Menüs** (ⓘ, Warteschlange, Raum-Einstellungen …) gleiten von unten herein. Zum Schließen den
Griff oben nach unten ziehen, daneben tippen, ✕ drücken oder am PC die Esc-Taste (Esc schließt nur
das oberste Menü, nicht zugleich den großen Player dahinter).

## Haus-Ansicht (ab 2.5)

PC: oben **Musik | Haus**. Handy/Tablet: unten in der Player-Insel **Haus**. Ein Stockwerk wird groß gezeigt, rechts
wechselst du das Stockwerk (oder wischst hoch/runter). Ein Punkt ● am Stockwerk heißt: dort läuft Musik.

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
spielender Raum in der Cover-Farbe, je lauter, desto kräftiger; Fläche antippen = Raum wählen.
Am Handy wird der Plan nur angezeigt.

**Bilder mit Gemini erzeugen** – pro Stockwerk ein Bild, alle im selben Gespräch:

> Isometrische 3D-Ansicht von schräg oben eines einzelnen Stockwerks eines Wohnhauses, ohne Dach und
> ohne Decke, aufgeschnitten wie ein Puppenhaus. Räume: Wohnzimmer mit Sofa, offene Küche,
> Esszimmer, Flur. Moderner Stil, warme Holzböden, weiche Schatten, einfarbig dunkler Hintergrund
> (fast schwarz), keine Beschriftungen, kein Text, Querformat 16:9.

Für die weiteren Stockwerke: „Jetzt das **1. Obergeschoss** im **gleichen Stil und gleicher
Perspektive**: Schlafzimmer Nate, Bad, …“. Tipps: dunkler Hintergrund passt zum SonosPulse-Look;
Räume grob in der echten Lage beschreiben („Küche links hinten, Wohnzimmer vorne“); genau muss es
nicht sein – die Punkte setzt du selbst.

**Bilderrahmen:** ⓘ-Menü → Tablet-Modus → „Bilderrahmen zeigt das Haus“.

## YouTube-Music-Anmeldung

**Ohne Anmeldung: Sonos-Favoriten.** Mixes und Playlists, die du in der Sonos-App (S1) bei YouTube Music
als Favorit speicherst, erscheinen in SonosPulse unter den Favoriten. ▶ spielt sie direkt auf dem Sonos –
mit dem Konto, das in der Sonos-App verknüpft ist. Kein Cookie, nichts läuft ab.
(Der Test „YouTube Music über Sonos“ aus 2.10 wurde in 2.10.2 entfernt: Google lässt diesen Zugang nur
für echte Sonos-Geräte zu.)

**Hinweis zur Google-App (2.9):** YouTube Music lehnt Anmeldungen über eigene Google-Apps seit 2025 ab
(HTTP 400, nicht durch dich behebbar). Der folgende Weg funktioniert deshalb derzeit nicht.

**Mit Google statt Cookie (2.9, derzeit von YouTube gesperrt).** Einmalig legst du eine eigene, kostenlose Google-App an
(ⓘ-Menü → „YouTube-Anmeldung“ → „Einrichten“, der Assistent führt durch die Google Cloud Console:
Projekt, „YouTube Data API v3“ aktivieren, Google Auth Platform mit Zielgruppe „Extern“, **App
veröffentlichen**, Client vom Typ „Fernseher und Geräte mit eingeschränkter Eingabe“). Client-ID und
Clientschlüssel einfügen – fertig.

Danach pro Profil im YouTube-Reiter „＋ Profil“ bzw. „neu anmelden“ → **„Mit Google“** → „Code anzeigen“.
Auf irgendeinem Handy oder PC **google.com/device** öffnen, den Code eingeben, das Konto wählen. Kommt
„Google hat diese App nicht überprüft“: „Erweitert“ → „Zu SonosPulse (unsicher)“ – es ist deine eigene
App. SonosPulse merkt die Bestätigung von selbst. Die Anmeldung erneuert sich danach selbst; Chrome,
Abmelden im Browser usw. spielen keine Rolle mehr.

Wichtig: Steht die Google-App noch auf „Testen“, beendet Google die Anmeldung nach 7 Tagen. SonosPulse
warnt dann direkt nach der Anmeldung und in der Diagnose.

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

**Seit wann abgemeldet?** ⓘ-Menü → Diagnose zeigt bei jedem Profil „nicht angemeldet seit …
(zuletzt angemeldet …)“. So siehst du, wie lange eine Anmeldung hält.

## Suchen, Warteschlange und Songtexte (ab 2.2)

**Suche:** PC: Suchfeld oben in der Kopfleiste. Handy: oben auf 🔍 tippen („Abbrechen“ schließt die Suche). Gesucht wird gleichzeitig in Spotify, YouTube Music und
den Sonos-Favoriten. Bei jedem Treffer:

- **▶ (Tippen)** – sofort spielen
- **⤵** – kommt als Nächstes
- **＋** – hinten an die Warteschlange

Apple Music lässt sich nicht durchsuchen: Apple-Music-Playlists in der Sonos-S1-App als Favorit speichern.

**Playlists und Alben öffnen:** Ein Tipp auf eine Playlist, ein Album oder einen Künstler zeigt alle
Songs. **Alle abspielen**, **Zufällig** oder ein Tipp auf einen Song (spielt ab dort weiter).
Der ▶-Knopf daneben spielt die ganze Playlist sofort, ohne sie zu öffnen.

**Warteschlange:** Listen-Symbol links neben ⏮. Songs aus Spotify und YouTube Music dürfen gemischt
sein. Mit ↑/↓ verschieben, ✕ entfernen, Tippen springt zum Song; dazu Zufall, Wiederholen
(aus → alle → Song) und Leeren. Spielt jemand vom Handy aus etwas anderes, pausiert die
Warteschlange – ein Tipp auf einen Song setzt sie fort.

**Songtexte:** Gibt es zum Song einen Text, erscheint unter dem Titel **„Songtext“**. Die aktuelle Zeile
läuft mit. Im Tablet-Modus zeigt der Bilderrahmen die aktuelle und die nächste Zeile.

## YouTube-Music-Profile (Nate, Dad, …)

Damit jeder seine eigene YouTube-Music-Startseite bekommt (Schnellauswahl, Mixes, Lieblingssongs, Playlists):

1. Am **PC** in Chrome oder Edge ein **Inkognito-Fenster** öffnen (Strg+Umschalt+N), **music.youtube.com** öffnen und mit dem Konto anmelden.
2. **F12** → Reiter **Netzwerk** → im Filterfeld `browse` eingeben → auf der Seite links **Startseite** klicken.
3. Einen Eintrag `browse?…` anklicken → **Header** → unter **Anfrage-Header** bei **cookie** den ganzen Wert kopieren.
4. SonosPulse → **Musik** → **YouTube Music** → **+ Profil** → Name eingeben, Cookie einfügen, Speichern.

Danach das Inkognito-Fenster **nur schließen, nicht abmelden** – beim Abmelden macht Google den Cookie ungültig. SonosPulse zeigt „Angemeldet als …“, wenn alles passt.

Den Cookie nirgends sonst einfügen oder verschicken – er ist wie ein Schlüssel zum Konto. Die Anmeldung bleibt auf deinem Home Assistant. Meldet ein Profil „Anmeldung abgelaufen“, einfach
**neu anmelden** und die Header erneut einfügen. Ein Profil entfernen: unten „Profil … entfernen“.

## Räume, Gruppen, Verbund und Szenen

| Begriff | Was es ist | Wie |
|---|---|---|
| **Raum** | ein Sonos-Raum (auch ein Stereopaar oder Raum mit Sub) | Raum-Karte |
| **Gruppe** | mehrere Räume spielen dasselbe, perfekt synchron | **Dazuschalten** / **Dabei** auf der Raum-Karte |
| **Verbund** | mehrere Räume als **ein fester Raum**, z. B. 2 Stereopaare + 2 Amps = Wohnzimmer | **Verbund erstellen** unten im Räume-Bereich |
| **Szene** | eine gespeicherte Zusammenstellung, z. B. „Party“ | **Aktuelle Gruppe speichern** |

**Verbund im Detail**
- Wähle als **Chef-Gerät** am besten das Gerät mit Netzwerkkabel – es verteilt die Musik.
- Beim Start von Spotify/YouTube wird der Verbund automatisch zusammengeschaltet.
- Mit **„Automatisch zusammenhalten“** holt SonosPulse ein Gerät zurück, das während der Wiedergabe
  herausfällt. Nimmst du selbst einen Raum heraus, bleibt er 10 Minuten draußen.
- Die Lautstärke-Verhältnisse der Räume werden beim Speichern gemerkt.

**Klang & Name:** Tippe auf den **Raumnamen** (⚙). Dort stellst du Bass, Höhen, Loudness und –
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

Welche Geräte angeboten werden, stellst du im Dashboard unter **ⓘ → Geräte für Spotify & YouTube**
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
- Spielt SonosPulse schon in einem anderen Raum, übernimmt der **eigene Player des Raums** (die Geräte aus
  „Mehrere Räume“ unten). Spotify braucht dafür einmal die Auswahl des Raums in der Spotify-App.

## Als App auf dem Handy

- **Android:** `http://<IP>:8077` in Chrome öffnen → ⋮ → **Zum Startbildschirm hinzufügen**.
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
2. **Einstellungen → Geräte & Dienste → Integration hinzufügen** → nach **SonosPulse** suchen.
3. Die vorgegebenen Werte (`127.0.0.1`, Port `8077`) bestätigen.

Danach gibt es:

| Was | Name in Home Assistant |
|---|---|
| Ein Medien-Gerät pro Raum | z. B. `media_player.sonospulse_bedroom_nate` |
| Ein Medien-Gerät pro Verbund | z. B. `media_player.sonospulse_wohnzimmer` |
| Ein Knopf pro Szene | z. B. `button.sonospulse_szene_party` |
| Aktion **Sleep-Timer starten** | `sonospulse.sleep_timer` |
| Aktion **Sleep-Timer abbrechen** | `sonospulse.cancel_sleep_timer` |
| Aktion **Sonos-Favorit abspielen** | `sonospulse.play_favorite` |
| Aktion **Szene anwenden** | `sonospulse.apply_scene` |

Die Medien-Geräte können Play/Pause, Weiter, Lautstärke, Stumm und Gruppieren
(`media_player.join`). Die **Quelle** ist die Liste deiner Sonos-Favoriten – „Quelle wählen“
startet also einen Favoriten.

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
      entity_id: media_player.sonospulse_bedroom_nate
    data:
      favorite: Hey You
  - action: media_player.volume_set
    target:
      entity_id: media_player.sonospulse_bedroom_nate
    data:
      volume_level: 0.15
  - action: sonospulse.sleep_timer
    target:
      entity_id: media_player.sonospulse_bedroom_nate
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

**Diagnose:** ⓘ-Menü → **Selbsttest starten** prüft Lautsprecher, Stream, Spotify, YouTube, Profile
und Versionen. **Bericht kopieren** legt Ergebnis und Protokoll in die Zwischenablage – zum Einfügen,
wenn du Hilfe brauchst.

Logs findest du auch im Reiter **Protokoll**. Zeilen beginnen mit `[api]`, `[muxer]`, `[spotify]` oder `[youtube]`.

## Technik

Ports im Heimnetz: **8077** (Oberfläche), **8090** (Audio-Stream), **8099** (YouTube-Cast),
dazu SSDP (1900/udp) und mDNS (5353/udp). Gespeicherte Daten in `/data` bleiben bei Updates erhalten:
Spotify-Anmeldung, YouTube-Kopplungen, Verbünde und Szenen.
