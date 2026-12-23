# SonosPulse – Notizen für Claude

Self-hosted Steuerung für Sonos S1 als Home-Assistant-Add-on (amd64 + aarch64, fertige Images auf ghcr.io) plus Android-WebView-App.
Immer auf Deutsch antworten und einfach erklären.

## Aufbau
- `sonospulse/` = das Add-on (`config.yaml` → `version`, `CHANGELOG.md`, `DOCS.md`, `Dockerfile`).
  - `backend/app/` FastAPI: `main.py` (Routen, `_ok()`, ValueError→400, KeyError→404, RuntimeError→502),
    `music.py` (YouTube Music über ytmusicapi, Profile, Cookie-Keepalive, Premium-Fallback `same_song`/`_OTHER_VERSION`,
    Spotify Web API mit 429-Sperre und Cache), `yt_google.py` (Google-Login per Device-Code, 2.9.0),
    `spotify_app.py` (eigene Spotify-App, PKCE), `playqueue.py` (`_select`/`_launch`/`_gen`; 3.0: `_advance` überspringt kaputte Songs, `problem` meldet sie allen Geräten),
    `router.py` (Gruppen, `_align_volumes`), `sonos.py`, `diagnostics.py`, `updates.py`, `history.py`,
    `cast.py` (2.24: Google-Cast-Lautsprecher wie Nest Mini im Verbund, über die HA-API mit `SUPERVISOR_TOKEN`;
    Versatz `offset_ms` > 0 = `?delay=` am Cast-Stream, < 0 = Sonos-Stream später über `SonosManager.stream_delay`).
    2.26: Hall-Test ohne Musik = eigene Muxer-Zone `echo` (`CastSpeakers.echo_test/echo_stop`, `SonosManager.capture/restore`).
  - 2.26 Chef-Wechsel: S1 kann `DelegateGroupCoordinationTo` nicht → `SonosManager.take_over` (Musik samt Sonos-Queue
    umziehen, dann neu gruppieren); alles, was am alten Chef hing, zieht über `PlaybackRouter._rechef` mit
    (`_streaming_on`, Schlaf-Timer, Zonen). „Als Nächstes“ hinter fremder Musik: `PlayQueue.wait_behind` + `Players.wait`.
  - `backend/audio_streamer.py` Muxer: `?delay=<ms>` pro Hörer (bis 8 s, sonst Stille-Frames), `POST /clicks` = Hall-Test.
  - `backend/tests/smoke_test.py` – Smoke-Tests, bei jeder Backend-Änderung erweitern.
  - `yt-bridge/` Node: yt-cast-receiver im Dashboard-Modus.
  - `frontend/` React + Vite + Tailwind. **3.0: Gestaltungslinie in `frontend/DESIGN.md`, vor jeder Änderung an der Optik lesen**
    (Lampengelb = hier läuft Musik, eine Ebene, nur `btn`/`btn-main`/`btn-icon`/`field`/`row`). Zurück-Taste: `lib/back.js`.
    Entwickeln ohne echte Lautsprecher: `node mock/server.mjs --data <Aufnahme> --dist dist` (Aufnahme ist privat, nie ins Repo),
    Bilder und Prüfungen mit `mock/shoot.mjs` (`audit-shots.mjs` = Kontrast und Tippflächen, `gesten-shots.mjs` = Gesten,
    Zurück, Android-Brücke), fehlende Importe mit `mock/undef.mjs` (Vite meldet sie nicht).
    Gesten in `lib/gestures.js`, Lautstärke-Slider nur über den Griff ziehbar (Touch-sicher beim Scrollen).
- `android/` WebView-App (Bridge: isNight, setDarkBars, checkUpdates, keepScreenOn; Updater alle 3 h).
  Die APK wird nur von `main` in das Release `android-latest` veröffentlicht.
- `.github/workflows/check.yml` (check, ha-integration, integration) und `android.yml`.

## Release-Ablauf
1. Version in `sonospulse/config.yaml` hochzählen, Eintrag oben in `sonospulse/CHANGELOG.md` (Deutsch,
   nutzerverständlich), ggf. `DOCS.md` ergänzen.
2. Frontend bauen (`npm run build` in `sonospulse/frontend`), Smoke-Tests laufen lassen
   (`.venv/Scripts/python.exe tests/smoke_test.py` in `sonospulse/backend`).
   Achtung (seit 2026-12): Windows „Überwachter Ordnerzugriff“ verbietet node.exe/python.exe das Schreiben unter
   `Dokumente` → `npm run build` scheitert mit ENOENT. Lösung ohne Sicherheits-Änderung: `frontend` (ohne node_modules)
   in einen Temp-Ordner kopieren, `node_modules` als Junction verlinken, `config.yaml` daneben legen, dort bauen.
   `dist/` ist nicht im Git (Docker baut selbst). Dateien im Repo nur mit dem Editor-Werkzeug ändern.
3. Commit auf Arbeitsbranch, pushen, CI abwarten (alle Jobs grün – **auch `image`**: es baut und lädt die
   Images `ghcr.io/nateohenke2009-png/sonospulse-{amd64,aarch64}:<version>` hoch).
4. Erst nach grünem CI nach `main` (fast-forward) – dann sieht Home Assistant das Update.
   Wichtig (seit 2.14): `config.yaml` hat `image:` → HA lädt das Image. Ist es für die neue Version noch nicht da,
   schlägt das Update fehl. Darum immer erst Branch + Images, dann `main`.
   Seit 2026-12-04 aktualisiert Claude das Add-on selbst in HA (über Nates Chrome) und macht danach die Live-Tests.
   **Reine Bugfixes** darf Claude ohne Nachfrage veröffentlichen (Nate, 2026-12-04). Neue Funktionen weiter nur mit OK.
   Wöchentlicher Bug-Test (Do 10:00, geplanter Auftrag; seit 2026-12-05, vorher Sa): Anleitung im Vault `10 Projekte/SonosPulse/Anleitung Wochen-Bugtest.md`.

## Regeln aus der bisherigen Zusammenarbeit
- Neue Funktionsideen: erst Konzept/Vorschau zeigen und fragen, dann bauen. Bei Optik darf frei gestaltet werden.
- Nie nach Cookies, Passwörtern oder Tokens im Chat fragen; Zugangsdaten gibt der Nutzer selbst in der App ein.
  Entwickler-Apps (Spotify, Google Cloud) legt der Nutzer selbst an.
- Live-Tests am echten System: vorher Zustand sichern (Gruppen, Lautstärken, Stumm, aktive Gruppe),
  stumm/Lautstärke 0 testen, danach exakt wiederherstellen. Nicht stören, wenn gerade jemand Musik hört.
- Nach jeder Version Kontrast in Hell und Dunkel prüfen (≥ 4,5:1) und Handy- sowie Tablet-Größe ansehen.
- Der Nutzer unterbricht oft und schreibt dann „weiter“ – einfach dort weitermachen.

## Offene Punkte (Stand Übernahme, Dez. 2026)
- 2.9.0 (Google-Login per Code) live mit dem Nutzer einrichten: Google-Cloud-App anlegen, auf „In Produktion“
  stellen (sonst läuft die Anmeldung nach 7 Tagen ab), beide Profile anmelden.
- Optional: eigene Spotify-App einrichten, Haus-Bilder für die Haus-Ansicht hochladen.
