<p align="center">
  <img src="docs/logo.png" alt="SonosPulse" width="360">
</p>

<p align="center"><b>Die moderne Steuerung für Sonos S1 – Spotify Connect, YouTube Music Cast, echte Raumgruppen.</b></p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fnateohenke2009-png%2Fsonospulse">
    <img src="https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg" alt="Zu Home Assistant hinzufügen">
  </a>
</p>

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="SonosPulse Dashboard" width="820">
</p>
<p align="center">
  <img src="docs/screenshot-mobile.png" alt="SonosPulse auf dem Handy" width="260">
</p>

---

Self-hosted Ersatz für die Sonos S1 App – als **Home Assistant OS Add-on (amd64)** und zum Testen per
**docker compose** auf einem Linux-PC.

- **Spotify Connect** (go-librespot) und **YouTube / YouTube Music Cast** (yt-cast-receiver + yt-dlp)
  erscheinen als „Wohnzimmer Sonos“ direkt in den offiziellen Apps.
- **Native S1-Gruppierung** über UPnP/SOAP (SoCo) – kein Software-Sync. Der Stream geht nur an den Group Coordinator.
- **Unterbrechungsfreier MP3-Stream** (`x-rincon-mp3radio://<LAN_IP>:8090/stream.mp3`): Pause oder Songwechsel
  reißen die TCP-Verbindung nie ab – der Muxer füllt Lücken mit echtzeitgetakteter Stille.
- **Dashboard + PWA** (React/Vite/Tailwind): Now Playing mit Cover-Blur, Raum-Karten mit Ein-Tipp-Gruppierung,
  Master-Lautstärke, Favoriten/Radio, TV-Code fürs YouTube-Pairing.

---

## Architektur

```
 Spotify-App ──Zeroconf/Connect──> go-librespot ──PCM s16le──> /tmp/fifo_spotify ─┐
                                                                                  │  audio_streamer.py
 YouTube/YTM-App ─DIAL+Lounge──> yt-bridge (Node) ─yt-dlp→ffmpeg─PCM─> /tmp/fifo_youtube ─┤  20-ms-Takt, Stille bei
                                                                                  │  Pause/Laden, 1× ffmpeg
                                                                                  ▼  (libmp3lame 320k CBR)
                                                     HTTP :8090/stream.mp3  ──>  Sonos Group Coordinator
                                                                                  ▲  play_uri(x-rincon-mp3radio://…)
 Browser/Tablet/PWA ──./api + ./ws──> FastAPI :8077 ──SoCo (UPnP/SOAP)───────────┘  join/unjoin, Volume, Favoriten
```

| Prozess | Port | Aufgabe |
|---|---|---|
| `supervisor.py` | – | legt FIFOs an, startet/überwacht alle Prozesse (Backoff-Restart) |
| `audio_streamer.py` | 8090 (LAN) | PCM-Muxer + persistenter ffmpeg + Icecast-kompatibler HTTP-Stream |
| `uvicorn app.main` | 8077 (LAN, Ingress) | REST `./api/*`, WebSocket `./ws`, Frontend |
| `go-librespot` | 3678 (localhost), Zeroconf | Spotify Connect, Events per WebSocket |
| `yt-bridge` | 8099 (DIAL), 8098 (localhost) | YouTube-Cast-Receiver |

Alles läuft in **einem** Container – identisch fürs HAOS-Add-on und für compose (FIFOs bleiben lokal,
`host_network` ist Pflicht für SSDP/DIAL/mDNS).

### Die vier kritischen Punkte – und wie sie gelöst sind

1. **Keine S1-Dropouts:** `audio_streamer.py` liest im 20-ms-Takt exakt 3528 Byte aus der aktiven FIFO (O_RDWR|O_NONBLOCK,
   dadurch nie EOF/Blocking) und füllt fehlende Bytes mit `0x00`. Ein einziger ffmpeg-Prozess läuft dauerhaft.
   Watchdog: stdin blockiert > 500 ms oder 3 s kein Output → ffmpeg wird neu gestartet, die HTTP-Clients bleiben verbunden.
   Neue Clients bekommen 1 s Burst ab einer MP3-Frame-Grenze für schnellen Start.
2. **SOAP-Schutz:** `VolumeCoalescer` – max. ein `SetVolume` pro Lautsprecher alle 120 ms, nur der letzte Zielwert,
   ein Retry bei UPnP-500. Gruppen-Lautstärke skaliert proportional zum lautesten Mitglied; die Basis-Verhältnisse
   werden beim Drag-Start eingefroren (Drag auf 0 und zurück stellt die Balance wieder her).
3. **Pause/Seek ohne hängendes ffmpeg:** Pause = Muxer liest die FIFO nicht mehr → Backpressure blockiert den Writer.
   Seek/Track-Wechsel = alter ffmpeg wird per SIGKILL beendet, FIFO wird geflusht. Abgestürzte ffmpeg-Prozesse
   werden ab aktueller Position neu gestartet (3 Versuche, danach yt-dlp-URL neu auflösen).
4. **Ingress:** Vite `base: './'`, alle Calls relativ (`./api/...`), WebSocket aus `location` gebaut.

---

## Variante A: Home Assistant OS Add-on

1. Den Ordner `sonospulse/` (der mit `config.yaml` und `Dockerfile`) nach **`/addons/sonospulse/`** auf den HA-Host kopieren
   (Samba-Add-on → Freigabe `addons`, oder SSH-Add-on).
   *Alternativ* dieses Repo auf GitHub legen und unter **Einstellungen → Add-ons → Add-on Store → ⋮ → Repositories** hinzufügen.
2. **Add-on Store → ⋮ → Nach Updates suchen**. Unter „Lokale Add-ons“ erscheint **SonosPulse**.
3. **Installieren** – der erste Build dauert einige Minuten (go-librespot wird kompiliert, Frontend gebaut).
4. Tab **Konfiguration**:
   ```yaml
   device_name: Wohnzimmer Sonos
   default_coordinator: Wohnzimmer        # Raumname, IP oder RINCON-UID
   static_speaker_ips: [192.168.1.20]     # nur nötig, wenn SSDP-Discovery scheitert
   spotify_bitrate: "320"
   youtube_cookies_path: ""               # z. B. /share/sonospulse/cookies.txt
   lan_ip: ""                             # leer = automatisch
   idle_stop_minutes: 15
   sync_source_volume: false
   log_level: info
   ```
5. **Starten**, „In Seitenleiste anzeigen“ aktivieren → Panel **SonosPulse** (Ingress).
6. Wohnzimmer-Tablet: `http://<HA-IP>:8077/?kiosk=1` öffnen (oder als App zum Startbildschirm hinzufügen).

## Variante B: docker compose (Test auf einem Linux-PC)

Voraussetzung: Linux mit Docker Engine + Compose-Plugin im **selben LAN/VLAN** wie die Sonos-Lautsprecher.
(Docker Desktop auf Windows/macOS reicht nicht zuverlässig für Multicast/`network_mode: host`.)

```bash
cp .env.example .env          # Werte anpassen, v. a. SONOSPULSE_STATIC_SPEAKER_IPS / DEFAULT_COORDINATOR
docker compose up -d --build
docker compose logs -f
```

Dann `http://<PC-IP>:8077` öffnen. Stream direkt testen: `ffplay http://<PC-IP>:8090/stream.mp3` (Stille, solange nichts spielt).

Firewall: eingehend TCP 8090, 8077, 8099 und UDP 1900 (SSDP), UDP 5353 (mDNS) sowie den von go-librespot gewählten
Zeroconf-TCP-Port erlauben (`ufw allow from 192.168.1.0/24`).

---

## Benutzung

- **Spotify:** Spotify-App → Geräte-Symbol → „Wohnzimmer Sonos“. Die Anmeldung wird in `/data/go-librespot` gespeichert.
- **YouTube / YouTube Music:** Cast-Symbol → „Wohnzimmer Sonos“. Klappt das Auffinden nicht (z. B. Gäste-WLAN):
  YouTube-App → Einstellungen → *Fernseher ansehen* → *Mit TV-Code verknüpfen* – den Code zeigt das ⓘ-Menü im Dashboard.
  Pairings liegen persistent in `/data/yt-cast/store.json`.
- **Räume:** „Dazuschalten“ / „Dabei“ auf jeder Raum-Karte = `join()` / `unjoin()` gegen die aktive Gruppe.
  Wird der Koordinator selbst entfernt, übergibt SonosPulse die Koordination (`DelegateGroupCoordinationTo`) und
  verschiebt den Stream automatisch.
- **Zielgruppe:** Gruppen-Auswahl oben links. Läuft gerade Spotify/YouTube, zieht der Stream mit um.
- **Favoriten/Radio:** werden aus den Sonos-Favoriten gelesen; ein Tipp startet sie nativ (Bridges werden pausiert).
- **Verbund (ab 1.1.0):** „Verbund erstellen“ unten im Räume-Bereich. Mehrere Sonos-Räume (z. B. zwei Stereopaare
  und zwei Amps) werden zu einem festen Raum mit einem Lautstärkeregler. Das Chef-Gerät (am besten das mit
  Netzwerkkabel) verteilt die Musik. Startet Spotify/YouTube, wird der Verbund automatisch zusammengeschaltet;
  fällt ein Gerät während der Wiedergabe raus, wird es zurückgeholt (abschaltbar). Ein Raum, den du selbst
  herausnimmst, bleibt 10 Minuten draußen. Gespeichert in `/data/scenes.json`.
- **Szenen:** Gruppe zusammenstellen → „Aktuelle Gruppe speichern“ → später ein Tipp. Lautstärken werden mitgespeichert.
- **Raum-Einstellungen:** Tipp auf den Raumnamen (Zahnrad). Umbenennen wirkt direkt im Sonos-System.
  Sub-Einstellungen erscheinen nur bei Räumen mit gekoppeltem Sub, Nachtmodus/Sprache nur bei Soundbars.
- **Neue Lautsprecher** und das erstmalige Koppeln von Stereopaaren/Sub gehen weiterhin nur mit der Sonos-S1-App;
  SonosPulse findet neue Geräte danach automatisch innerhalb einer Minute.

## API (Kurzreferenz)

| Methode | Pfad | Body |
|---|---|---|
| GET | `./api/state` | – (Gesamtzustand inkl. Räume, Gruppen, Track, Quelle, Favoriten, Health) |
| GET | `./api/health` | – |
| POST | `./api/transport/{play\|pause\|toggle\|next\|previous\|seek\|stop}` | `{"position": 42.0}` bei seek |
| POST | `./api/speakers/{uid}/volume` | `{"volume": 35}` |
| POST | `./api/speakers/{uid}/mute` | `{"mute": true}` (leer = toggle) |
| POST | `./api/groups/{coordinator_uid}/volume` | `{"volume": 50, "phase": "start\|end"}` |
| POST | `./api/groups/{coordinator_uid}/mute` | `{"mute": true}` |
| POST | `./api/groups/{coordinator_uid}/members/{uid}` | `{"member": true\|false}` (leer = toggle) |
| POST | `./api/groups/active` | `{"uid": "RINCON_…"}` |
| POST | `./api/groups/all` / `./api/groups/none` | – |
| GET/POST | `./api/favorites` / `./api/favorites/play` | `{"id": "FV:2/3"}` |
| WS | `./ws` | Server → `{"type":"state","data":{…}}`; Client → `{"type":"command","id":1,"action":"group_volume","args":{…}}` |

OpenAPI-Doku: `http://<ip>:8077/api/docs`.

## Fehlersuche

| Symptom | Ursache / Lösung |
|---|---|
| Keine Lautsprecher | Multicast blockiert (VLAN, AP-Isolation) → `static_speaker_ips` setzen. |
| Sonos spielt nicht / „kann Titel nicht abspielen“ | `lan_ip` falsch erkannt (mehrere Interfaces) → `lan_ip` explizit setzen; Port 8090 in der Firewall öffnen. |
| YouTube erscheint nicht im Cast-Menü | Handy im selben Netz? UDP 1900 erlaubt? Sonst TV-Code nutzen. |
| YouTube: „Sign in to confirm you're not a bot“ | `cookies.txt` (Netscape-Format) exportieren, nach `/share/sonospulse/` legen, `youtube_cookies_path` setzen. |
| YouTube-Titel brechen plötzlich ab | yt-dlp veraltet → Add-on neu bauen (*Neu erstellen*) bzw. `docker compose build --no-cache`. |
| Lautstärke ruckelt | normal bis ~120 ms – das ist die bewusst gewählte SOAP-Drosselung für S1-Hardware. |

Logs: HA → Add-on → *Protokoll*, bzw. `docker compose logs -f`. Präfixe `[muxer]`, `[spotify]`, `[youtube]`, `[api]`.

## Projektstruktur

```
.
├── docker-compose.yml, .env.example, repository.yaml
└── sonospulse/                    ← HA-Add-on-Ordner = Docker-Build-Kontext
    ├── config.yaml, build.yaml, Dockerfile, DOCS.md
    ├── backend/
    │   ├── supervisor.py          Prozess-Supervisor (PID unter tini)
    │   ├── audio_streamer.py      PCM-Muxer + ffmpeg + HTTP-Stream :8090
    │   └── app/                   FastAPI: config, sonos, bridges, router, hub, art, main
    ├── yt-bridge/src/             index.js, player.js, pipeline.js, resolver.js, datastore.js
    └── frontend/                  React + Vite + Tailwind (PWA)
```
