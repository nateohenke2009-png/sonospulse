# SonosPulse

Ersetzt die Sonos S1 App: Spotify Connect und YouTube/YouTube Music Cast für Sonos S1,
native Hardware-Gruppierung und ein Dashboard für Tablet und Smartphone.

## Optionen

| Option | Beschreibung |
|---|---|
| `device_name` | Name im Spotify-Connect- und YouTube-Cast-Menü. |
| `default_coordinator` | Standard-Zielraum (Raumname, IP oder RINCON-UID). Leer = automatisch. |
| `static_speaker_ips` | Feste Lautsprecher-IPs, falls die SSDP-Discovery nicht funktioniert. |
| `spotify_bitrate` | 96, 160 oder 320 kbit/s (Spotify → go-librespot). Der Sonos-Stream ist immer MP3 320k CBR. |
| `youtube_cookies_path` | Optional: Netscape-`cookies.txt` für yt-dlp, z. B. `/share/sonospulse/cookies.txt`. |
| `lan_ip` | IP, unter der die Lautsprecher dieses System erreichen. Leer = automatisch erkennen. |
| `idle_stop_minutes` | Stoppt den Sonos-Stream nach N Minuten Pause (0 = nie). |
| `sync_source_volume` | Lautstärke aus der Spotify-/YouTube-App auf die Sonos-Gruppe übertragen. |
| `log_level` | debug, info, warning, error. |

## Zugriff

- Home Assistant Seitenleiste (Ingress) **oder** direkt `http://<HA-IP>:8095` (Wohnzimmer-Tablet, `?kiosk=1`).
- Stream: `http://<HA-IP>:8090/stream.mp3`.

## Ports (Host-Netzwerk)

8090/tcp (Audio-Stream), 8095/tcp (UI/API), 8099/tcp (YouTube DIAL), 1900/udp (SSDP), 5353/udp (mDNS),
dazu ein zufälliger Zeroconf-Port von go-librespot. 3678 und 8098 lauschen nur auf localhost.

## Persistente Daten (`/data`)

- `go-librespot/` – Spotify-Zugangsdaten (Zeroconf) und Status
- `yt-cast/store.json` – YouTube-Pairings (auch „Mit TV-Code verknüpfen“)
