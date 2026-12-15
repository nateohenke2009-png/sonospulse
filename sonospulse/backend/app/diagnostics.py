"""Self-test and recent log for the dashboard's "Diagnose" section (2.2)."""
from __future__ import annotations

import asyncio
import json
import os
import platform
import time
from pathlib import Path

import httpx

LOG_FILE = Path("/tmp/sonospulse.log")
HA_INTEGRATION = Path("/homeassistant/custom_components/sonospulse/manifest.json")
BUNDLED_INTEGRATION = Path("/app/ha-integration/sonospulse/manifest.json")


def _version(path: Path) -> str | None:
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError):
        return None


def tail_log(lines: int = 300) -> list[str]:
    try:
        with LOG_FILE.open("rb") as fh:
            fh.seek(0, 2)
            size = fh.tell()
            fh.seek(max(0, size - 200_000))
            data = fh.read().decode("utf-8", errors="replace")
    except OSError:
        return []
    return data.splitlines()[-lines:]


def youtube_cast_check(bridge, zones: list[dict]) -> tuple[bool, str]:
    """2.29.3: the yt-bridge stays up when YouTube refuses its cast receiver – say what still works."""
    if not bridge.state.online:
        return False, "offline"
    no_cast = [z["name"] for z in zones if z.get("youtube_online") and not z.get("youtube_cast", True)]
    if getattr(bridge, "cast_ok", True) and not no_cast:
        return True, "bereit"
    why = getattr(bridge, "cast_error", None)
    where = f" (Räume: {', '.join(no_cast)})" if no_cast else ""
    return False, ("YouTube aus SonosPulse geht · Casten vom Handy gerade gestört" + where
                   + (f": {why}" if why else "") + " – neuer Versuch läuft von selbst")


async def self_test(ctx) -> list[dict]:
    """Each check: name, ok (True/False/None = info), detail."""
    checks: list[dict] = []

    def add(name: str, ok, detail: str) -> None:
        checks.append({"name": name, "ok": ok, "detail": detail})

    sonos = ctx.sonos
    n = len(sonos.speakers)
    add("Sonos-Lautsprecher gefunden", n > 0, f"{n} Räume" if n else "keine – static_speaker_ips prüfen")
    unreachable = [s.name for s in sonos.speakers.values() if not s.reachable]
    add("Alle Lautsprecher erreichbar", not unreachable, ", ".join(unreachable) if unreachable else "ja")
    if sonos.last_error:
        add("Letzter Sonos-Fehler", False, sonos.last_error)
    separate = [sp for sp in sonos.speakers.values() if getattr(sp, "separate", False)]
    if separate:  # 2.29: e.g. an S2 home theater next to the S1 system – its own room(s), info only
        add("Zweites Sonos-System im Netz", None, ", ".join(
            f"{sp.name} ({' · '.join(x for x in (sp.model, sp.system) if x)})" for sp in separate)
            + " – eigener Raum; dazugeschaltet spielt er über SonosPulse mit (nicht, solange der Fernseher läuft)")

    mux = await ctx.muxer.status()
    add("Audio-Stream (Muxer)", bool(mux and mux.get("encoder_running")),
        f"{mux.get('underruns', 0)} Aussetzer, {mux.get('encoder_restarts', 0)} Neustarts" if mux else "läuft nicht")

    lan = ctx.router.lan_ip
    try:
        async with httpx.AsyncClient(timeout=4) as http:
            r = await http.get(f"http://{lan}:{ctx.router.settings.stream_port}/status")
        add("Stream für Sonos erreichbar", r.status_code == 200, f"http://{lan}:{ctx.router.settings.stream_port}")
    except httpx.HTTPError as exc:
        add("Stream für Sonos erreichbar", False, f"{lan}: {exc} – lan_ip in den Optionen setzen")

    sp = ctx.spotify.state
    add("Spotify-Gerät", sp.online, ("verbunden" if sp.active else "bereit") if sp.online else "offline")
    zones = ctx.zones.snapshot() if ctx.router.settings.multiroom else []
    enabled = [z for z in zones if z["enabled"]]
    add("YouTube-Cast-Empfänger", *youtube_cast_check(ctx.youtube, enabled))

    if zones:
        offline = [z["name"] for z in enabled if z["running"] and not (z["spotify_online"] and z["youtube_online"])]
        add("Raum-Geräte (Mehrraum)", not offline,
            f"{len(enabled)} aktiv" + (f", noch nicht bereit: {', '.join(offline)}" if offline else ""))

    try:
        music = await asyncio.wait_for(ctx.music.status(), 12)
    except asyncio.TimeoutError:
        timeout = {"available": False, "reason": "antwortet nicht (Zeitüberschreitung)"}
        music = {"spotify": timeout, "youtube": timeout}
    add("Musik-Bereich: Spotify", music["spotify"]["available"], music["spotify"]["reason"] or "verbunden")
    add("Musik-Bereich: YouTube Music", music["youtube"]["available"], music["youtube"]["reason"] or "bereit")
    profiles = ctx.music.profiles.list()
    if not profiles:
        add("YouTube-Music-Profile", None, "keine angelegt")
    from .music import login_name  # local import: keeps diagnostics importable without ytmusicapi

    async def profile_login(p):
        # 2.6.1: all profiles at once and at most 12 s – the self-test used to hang on YouTube
        try:
            acc = await asyncio.wait_for(login_name(await ctx.music.profiles.client(p["id"]),
                                                    p.get("auth") == "google"), 12)
            return acc, "nicht angemeldet – Profil neu anmelden"
        except asyncio.TimeoutError:
            return None, "YouTube antwortet nicht (Zeitüberschreitung)"
        except Exception as exc:  # noqa: BLE001
            return None, str(exc)[:120]

    def when(ts) -> str:
        return time.strftime("%d.%m. %H:%M", time.localtime(ts))

    logins = await asyncio.gather(*(profile_login(p) for p in profiles))
    for p, (acc, err) in zip(profiles, logins):
        if acc:
            ctx.music.profiles.note_login(p["id"], True)
        elif err.startswith("nicht angemeldet") and p.get("login_lost_at"):
            # 2.8: since when – shows how long a copied login held
            err = f"nicht angemeldet seit {when(p['login_lost_at'])}"
            if p.get("login_ok_at"):
                err += f" (zuletzt angemeldet {when(p['login_ok_at'])})"
            err += " – Profil neu anmelden (Anleitung: am besten mit Firefox)"
        if acc and p.get("google_test_until"):
            # 2.9: Google ends logins of apps in "Testing" after 7 days
            acc += (f" · Achtung: Google-App steht auf „Testen“ – Anmeldung endet am {when(p['google_test_until'])}; "
                    "in der Google Cloud Console auf „In Produktion“ stellen und neu anmelden")
        ka = ctx.music.profiles.keepalive.get(p["id"])
        if ka:
            mins = int((time.time() - ka["at"]) / 60)
            err += f" · Anmeldeprüfung: {ka['detail']} (vor {mins} min)"
            if acc:
                acc += f" · Anmeldeprüfung: {ka['detail']} (vor {mins} min)"
        add(f"YouTube-Music-Profil „{p['name']}“", bool(acc), f"angemeldet als {acc}" if acc else err)

    bundled, installed = _version(BUNDLED_INTEGRATION), _version(HA_INTEGRATION)
    if bundled:
        if installed is None:
            add("Home-Assistant-Integration", None, "nicht installiert (nur im HA-Add-on)")
        else:
            add("Home-Assistant-Integration", installed == bundled,
                f"Version {installed}" + ("" if installed == bundled else f" – {bundled} verfügbar, HA neu starten"))

    try:
        import yt_dlp.version
        ytdlp = yt_dlp.version.__version__
    except Exception:  # noqa: BLE001
        ytdlp = "?"
    addon = os.environ.get("SONOSPULSE_VERSION") or "?"
    add("Versionen", None, f"SonosPulse {addon} · Integration {bundled or '?'} · yt-dlp {ytdlp} · Python {platform.python_version()}")
    return checks
