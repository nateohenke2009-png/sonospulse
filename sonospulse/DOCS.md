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

**Favoriten & Radio:** Oben rechts **Favoriten** – ein Tipp startet einen gespeicherten Sonos-Favoriten.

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

Logs findest du im Reiter **Protokoll**. Zeilen beginnen mit `[api]`, `[muxer]`, `[spotify]` oder `[youtube]`.

## Technik

Ports im Heimnetz: **8077** (Oberfläche), **8090** (Audio-Stream), **8099** (YouTube-Cast),
dazu SSDP (1900/udp) und mDNS (5353/udp). Gespeicherte Daten in `/data` bleiben bei Updates erhalten:
Spotify-Anmeldung, YouTube-Kopplungen, Verbünde und Szenen.
