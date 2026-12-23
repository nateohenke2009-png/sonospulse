"""
Browse & play music from the dashboard (2.1) – no phone needed, e.g. on a living-room tablet.

Spotify
  * Uses the access token of the default go-librespot session (POST /token). No Spotify developer
    app is needed – the speaker only has to have been selected once in the Spotify app.
  * Search / own playlists / liked songs via the Spotify Web API.
  * Playback: go-librespot POST /player/play {uri | skip_to_uri} – plays on the default device,
    which streams to the dashboard's active group.

YouTube Music
  * Search / albums / playlists / "radio" mixes via ytmusicapi (unofficial, no login needed).
  * Playback: the YouTube bridge plays a list of video ids directly (POST /control/direct).
"""
from __future__ import annotations

import asyncio
import random
import hashlib
import json
import re
import uuid
import logging
import time
from pathlib import Path
from typing import Any

import httpx

from .config import Settings
from .spotify_app import SpotifyApp
from .yt_google import YtGoogle

log = logging.getLogger("sonospulse.music")
SPOTIFY_API = "https://api.spotify.com/v1"


def _img(images: list[dict] | None) -> str:
    if not images:
        return ""
    # medium size if available (covers are shown ~150 px)
    images = sorted(images, key=lambda i: i.get("width") or 0)
    for i in images:
        if (i.get("width") or 0) >= 200:
            return i["url"]
    return images[-1]["url"]


_GOOGLE_SIZE = re.compile(r"=w\d+-h\d+")


def _thumb(thumbs: list[dict] | None) -> str:
    if not thumbs:
        return ""
    best = sorted(thumbs, key=lambda t: t.get("width") or 0)[-1]
    url = best.get("url", "")
    if (best.get("width") or 0) < 300 and _GOOGLE_SIZE.search(url):
        # 2.19: search results bring tiny artist / album pictures (120 px) – Google scales them for free
        url = _GOOGLE_SIZE.sub("=w544-h544", url, count=1)
    return url


class MusicService:
    def __init__(self, settings: Settings, router) -> None:
        self.settings = settings
        self.router = router
        self.http = httpx.AsyncClient(timeout=15.0)
        self.librespot = f"http://127.0.0.1:{settings.librespot_api_port}"
        self.yt = f"http://127.0.0.1:{settings.yt_control_port}"
        self._token: tuple[str, float] | None = None
        self._ytm = None
        self.profiles = YtProfiles(settings.data_dir)  # 2.2: YouTube Music accounts
        self.profiles.google = YtGoogle(settings.data_dir, self.http)  # 2.9: own Google app (optional)
        self.sp_app = SpotifyApp(settings.data_dir, self.http)  # 2.7: own Spotify app (optional)
        # 2.6.4: Spotify Web API rate limit (429) – respect Retry-After, cache answers
        self._sp_blocked_until = 0.0
        self._sp_cache: dict[str, tuple[float, Any]] = {}

    # ------------------------------------------------------------------ status
    async def status(self) -> dict:
        sp = {"available": False, "reason": "", "via": "app" if self.sp_app.connected else "shared"}
        try:
            if self.sp_app.connected:
                await self.sp_app.token()  # own app: browsing works even before "Sonos" was picked once
            else:
                await self._spotify_token()
            sp["available"] = True
        except RuntimeError as exc:
            sp["reason"] = str(exc)
        except httpx.HTTPError as exc:
            sp["reason"] = f"Spotify nicht erreichbar ({exc})"
        yt = {"available": True, "reason": ""}
        try:
            await self._ytmusic()
        except Exception as exc:  # noqa: BLE001
            yt = {"available": False, "reason": f"YouTube Music nicht verfügbar: {exc}"}
        return {"spotify": sp, "youtube": yt}

    # ------------------------------------------------------------------ spotify
    async def _spotify_token(self) -> str:
        if self._token and self._token[1] > time.monotonic():
            return self._token[0]
        try:
            r = await self.http.post(f"{self.librespot}/token")
        except httpx.HTTPError as exc:
            raise RuntimeError("Spotify-Dienst von SonosPulse läuft nicht") from exc
        if r.status_code == 204:
            raise RuntimeError(
                f"Wähle einmal „{self.settings.device_name}“ in deiner Spotify-App aus – danach ist "
                "Spotify hier dauerhaft verbunden.")
        if r.status_code >= 400:
            raise RuntimeError(f"Spotify-Anmeldung fehlgeschlagen (HTTP {r.status_code})")
        token = r.json().get("token")
        if not token:
            raise RuntimeError("Spotify hat keinen Zugang geliefert")
        self._token = (token, time.monotonic() + 600)  # session tokens live ~1 h; refresh early
        return token

    async def _web_token(self) -> str:
        """Web API token: the own Spotify app when connected (2.7), else go-librespot's session token."""
        if self.sp_app.connected:
            return await self.sp_app.token()
        return await self._spotify_token()

    def _sp_wait_text(self) -> str:
        left = max(0.0, self._sp_blocked_until - time.monotonic())
        when = f"ca. {max(1, round(left / 3600))} Std." if left >= 5400 else f"ca. {max(1, round(left / 60))} Min."
        hint = "" if self.sp_app.connected else " Dauerhaft lösen: ⚙ Einstellungen → Musikdienste → Spotify → „Einrichten“."
        return ("Spotify bremst die Anfragen gerade (Limit erreicht). Abspielen über die Spotify-App geht weiter – "
                f"Bibliothek und Suche hier wieder in {when}.{hint}")

    async def _spotify_get(self, path: str, params: dict | None = None) -> dict:
        key = f"{path}?{sorted((params or {}).items())}"
        hit = self._sp_cache.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        if self._sp_blocked_until > time.monotonic():
            raise RuntimeError(self._sp_wait_text())  # do not hammer Spotify while it throttles us
        token = await self._web_token()
        r = await self.http.get(f"{SPOTIFY_API}{path}", params=params,
                                headers={"Authorization": f"Bearer {token}"})
        if r.status_code == 401:
            self._token = None
            if getattr(self, "sp_app", None) is not None:
                self.sp_app.expire()
            token = await self._web_token()
            r = await self.http.get(f"{SPOTIFY_API}{path}", params=params,
                                    headers={"Authorization": f"Bearer {token}"})
        if r.status_code == 429:
            try:
                wait = float(r.headers.get("retry-after") or 60)
            except ValueError:
                wait = 60.0
            self._sp_blocked_until = time.monotonic() + max(30.0, wait)
            log.warning("Spotify Web API rate limit – waiting %.0f s (Retry-After)", wait)
            raise RuntimeError(self._sp_wait_text())
        if r.status_code >= 400:
            raise RuntimeError(f"Spotify: {r.status_code} {r.text[:160]}")
        data = r.json()
        self._sp_cache[key] = (time.monotonic() + 600, data)  # 10 min: library and searches change rarely
        if len(self._sp_cache) > 200:
            for k in sorted(self._sp_cache, key=lambda k: self._sp_cache[k][0])[:50]:
                self._sp_cache.pop(k, None)
        return data

    @staticmethod
    def _sp_item(it: dict, kind: str) -> dict | None:
        if not it:
            return None
        if kind == "track":
            return {"service": "spotify", "kind": "track", "id": it["uri"], "title": it["name"],
                    "subtitle": ", ".join(a["name"] for a in it.get("artists", [])),
                    "cover": _img((it.get("album") or {}).get("images")),
                    "context": (it.get("album") or {}).get("uri"),
                    "duration": (it.get("duration_ms") or 0) / 1000 or None}
        if kind == "album":
            return {"service": "spotify", "kind": "album", "id": it["uri"], "title": it["name"],
                    "subtitle": ", ".join(a["name"] for a in it.get("artists", [])), "cover": _img(it.get("images"))}
        if kind == "playlist":
            return {"service": "spotify", "kind": "playlist", "id": it["uri"], "title": it["name"],
                    "subtitle": (it.get("owner") or {}).get("display_name") or "Playlist",
                    "cover": _img(it.get("images"))}
        if kind == "artist":
            return {"service": "spotify", "kind": "artist", "id": it["uri"], "title": it["name"],
                    "subtitle": "Künstler", "cover": _img(it.get("images"))}
        return None

    async def spotify_search(self, q: str) -> list[dict]:
        data = await self._spotify_get("/search", {"q": q, "type": "track,playlist,album,artist", "limit": 8})
        out: list[dict] = []
        for kind in ("track", "artist", "album", "playlist"):
            for it in (data.get(f"{kind}s") or {}).get("items") or []:
                item = self._sp_item(it, kind)
                if item:
                    out.append(item)
        return out

    async def spotify_library(self) -> dict:
        playlists, liked, recent = await asyncio.gather(
            self._spotify_get("/me/playlists", {"limit": 50}),
            self._spotify_get("/me/tracks", {"limit": 30}),
            self._spotify_get("/me/player/recently-played", {"limit": 20}),
            return_exceptions=True,
        )
        out: dict[str, Any] = {"playlists": [], "liked": [], "recent": []}
        if isinstance(playlists, dict):
            out["playlists"] = [x for x in (self._sp_item(p, "playlist") for p in playlists.get("items", [])) if x]
        if isinstance(liked, dict):
            out["liked"] = [x for x in (self._sp_item(i.get("track"), "track") for i in liked.get("items", [])) if x]
        if isinstance(recent, dict):
            seen, rec = set(), []
            for i in recent.get("items", []):
                item = self._sp_item(i.get("track"), "track")
                if item and item["id"] not in seen:
                    seen.add(item["id"])
                    rec.append(item)
            out["recent"] = rec
        errors = [str(e) for e in (playlists, liked, recent) if isinstance(e, Exception)]
        if errors and not any(out.values()):
            raise RuntimeError(errors[0])
        return out

    async def spotify_play(self, uri: str, context: str | None = None, uid: str | None = None) -> None:
        if uid:
            await self.router.activate_group(uid)
        await self._spotify_token()  # clear message if Spotify is not connected yet
        body: dict[str, Any] = {"uri": context or uri}
        if context and context != uri:
            body["skip_to_uri"] = uri
        r = await self.http.post(f"{self.librespot}/player/play", json=body)
        if r.status_code >= 400:
            raise RuntimeError(f"Spotify konnte nicht starten (HTTP {r.status_code})")

    # ------------------------------------------------------------------ youtube music
    async def _ytmusic(self):
        if self._ytm is None:
            from ytmusicapi import YTMusic  # imported lazily – optional at runtime
            self._ytm = await asyncio.to_thread(lambda: YTMusic(language="de", location="DE"))
        return self._ytm

    @staticmethod
    def _yt_item(r: dict) -> dict | None:
        rt = r.get("resultType")
        artists = ", ".join(a.get("name", "") for a in (r.get("artists") or []) if a.get("name"))
        if rt in ("song", "video") and r.get("videoId"):
            album = r.get("album") if isinstance(r.get("album"), dict) else {}
            item = {"service": "youtube", "kind": "song", "id": r["videoId"], "title": r.get("title", ""),
                    "subtitle": artists or album.get("name", "") or "Song",
                    "cover": _thumb(r.get("thumbnails"))}
            if r.get("duration_seconds"):
                item["duration"] = float(r["duration_seconds"])
            if rt == "video":
                # 2.19: uploads by anyone rank below real songs in the search
                item["video"] = "ugc" if r.get("videoType") == "MUSIC_VIDEO_TYPE_UGC" else "music"
            return item
        if rt == "artist":
            # 2.19: artists were dropped before. Two shapes: "Top result" (artists[0]) and the artist list
            first = (r.get("artists") or [{}])[0]
            aid = r.get("browseId") or first.get("id")
            name = r.get("artist") or first.get("name") or r.get("title")
            if aid and name:
                return {"service": "youtube", "kind": "artist", "id": aid, "title": name,
                        "subtitle": "Künstler", "cover": _thumb(r.get("thumbnails"))}
            return None
        if rt == "album" and r.get("browseId"):
            return {"service": "youtube", "kind": "album", "id": r["browseId"], "title": r.get("title", ""),
                    "subtitle": artists or "Album", "cover": _thumb(r.get("thumbnails"))}
        if rt == "playlist" and (r.get("browseId") or r.get("playlistId")):
            pid = r.get("playlistId") or r["browseId"]
            return {"service": "youtube", "kind": "playlist", "id": pid, "title": r.get("title", ""),
                    "subtitle": r.get("author") or "Playlist", "cover": _thumb(r.get("thumbnails"))}
        return None

    async def youtube_search(self, q: str) -> list[dict]:
        ytm = await self._ytmusic()
        songs, others = await asyncio.gather(
            asyncio.to_thread(ytm.search, q, "songs", None, 12),
            asyncio.to_thread(ytm.search, q, None, None, 20),
        )
        out, seen = [], set()
        for r in list(songs) + list(others):
            item = self._yt_item(r)
            if not item:
                continue
            key = (item["kind"], item["id"])
            if r.get("category") == "Top result":
                item["top"] = True  # 2.19: YouTube's own pick – only a hint for the top hit
                for o in out:
                    if (o["kind"], o["id"]) == key:
                        o["top"] = True
            if key in seen:
                continue
            seen.add(key)
            out.append(item)
        return out[:40]

    async def youtube_suggest(self, q: str) -> list[str]:
        """2.19: suggestions while typing (YouTube Music's autocomplete, no login needed)."""
        ytm = await self._ytmusic()
        found = await asyncio.to_thread(ytm.get_search_suggestions, q)
        return [x for x in found if isinstance(x, str)][:6]


# ====================================================================== 2.2
def _yt_duration(t: dict) -> float | None:
    if t.get("duration_seconds"):
        return float(t["duration_seconds"])
    text = t.get("duration") or t.get("length") or ""
    try:
        parts = [int(p) for p in str(text).split(":")]
    except ValueError:
        return None
    total = 0
    for p in parts:
        total = total * 60 + p
    return float(total) or None


def _yt_artists(t: dict) -> str:
    return ", ".join(a.get("name", "") for a in (t.get("artists") or []) if a.get("name"))


def yt_track_item(t: dict, cover: str = "") -> dict | None:
    """ytmusicapi track (album / playlist / watch list) -> queue item."""
    vid = t.get("videoId")
    if not vid:
        return None
    thumbs = t.get("thumbnails") or t.get("thumbnail") or []
    return {"source": "youtube", "ref": vid, "title": t.get("title", ""), "subtitle": _yt_artists(t),
            "cover": _thumb(thumbs) or cover, "duration": _yt_duration(t)}


def sp_track_item(t: dict | None, cover: str = "") -> dict | None:
    if not t or not t.get("uri") or t.get("is_local"):
        return None
    return {"source": "spotify", "ref": t["uri"], "title": t.get("name", ""),
            "subtitle": ", ".join(a["name"] for a in t.get("artists", [])),
            "cover": _img((t.get("album") or {}).get("images")) or cover,
            "duration": (t.get("duration_ms") or 0) / 1000 or None}


_HEADER_NAME = re.compile(r"^:?[a-z0-9-]+:?$", re.I)
_YT_KEEP = ("cookie", "x-goog-authuser", "user-agent", "accept-language", "x-goog-visitor-id")


def netscape_to_cookie(text: str) -> str | None:
    """2.14: a cookies.txt file (Netscape format, e.g. from the Firefox add-on "cookies.txt") ->
    "name=value; …" for YouTube. Returns None if the text is not such a file."""
    pairs: dict[str, str] = {}
    is_file = False
    for raw in (text or "").replace("\r", "").split("\n"):
        line = raw.strip()
        if line.startswith("#HttpOnly_"):
            line = line[len("#HttpOnly_"):]  # HttpOnly cookies are real cookies, just marked like a comment
        elif not line or line.startswith("#"):
            if "Netscape HTTP Cookie File" in line:
                is_file = True
            continue
        parts = line.split("\t")
        if len(parts) < 7:
            continue
        is_file = True
        domain, name, value = parts[0].lower(), parts[5], parts[6]
        if domain.lstrip(".").endswith("youtube.com") and name:
            pairs[name] = value
    if not is_file:
        return None
    if not pairs:
        raise ValueError("In der Datei sind keine YouTube-Cookies – beim Exportieren muss music.youtube.com offen sein")
    return "; ".join(f"{k}={v}" for k, v in pairs.items())


def normalize_yt_headers(text: str) -> str:
    """Accept whatever the browser gives us and return "name: value" lines for ytmusicapi.

    Supported: classic raw headers ("cookie: ..."), Chrome's newer copy format (name and value
    on separate lines), the bare cookie value alone ("YSC=...; SAPISID=...") and (2.14) a whole
    cookies.txt file.
    """
    from_file = netscape_to_cookie(text)
    if from_file:
        text = from_file
    lines = [ln.strip() for ln in (text or "").replace("\r", "").split("\n") if ln.strip()]
    if not lines:
        raise ValueError("Bitte den Cookie einfügen")
    headers: dict[str, str] = {}
    i = 0
    while i < len(lines):
        ln = lines[i]
        m = re.match(r"^([A-Za-z0-9-]+):\s+(.+)$", ln)
        if m:
            headers[m.group(1).lower()] = m.group(2)
            i += 1
        elif _HEADER_NAME.match(ln) and i + 1 < len(lines):
            # Chrome: name on one line, value on the next
            if not ln.startswith(":"):
                headers[ln.rstrip(":").lower()] = lines[i + 1]
            i += 2
        else:
            i += 1
    if "cookie" not in headers:
        # just the cookie value pasted
        joined = re.sub(r";\s*", "; ", "".join(lines))  # a wrapped paste must not split a cookie name
        if "=" in joined and ";" in joined:
            headers = {"cookie": joined}
    cookie = headers.get("cookie", "")
    if not cookie:
        raise ValueError("Kein Cookie gefunden – bitte in den Anfrage-Headern den Wert hinter „cookie“ kopieren")
    m = re.search(r"(?:^|;\s*)__Secure-3PAPISID=([^;\s]+)", cookie)
    if not m:
        raise ValueError("Der Cookie ist unvollständig (__Secure-3PAPISID fehlt) – bist du bei music.youtube.com "
                         "angemeldet? Bitte den kompletten Wert der Zeile „cookie“ kopieren")
    keep = {k: headers[k] for k in _YT_KEEP if headers.get(k)}  # e.g. content-encoding would break requests
    keep.setdefault("x-goog-authuser", "0")
    # ytmusicapi recognises browser auth by a SAPISIDHASH authorization header (and renews it per request)
    keep["authorization"] = sapisid_hash(m.group(1))
    return "\n".join(f"{k}: {v}" for k, v in keep.items())


def sapisid_hash(sapisid: str, origin: str = "https://music.youtube.com") -> str:
    ts = str(int(time.time()))
    return f"SAPISIDHASH {ts}_{hashlib.sha1(f'{ts} {sapisid} {origin}'.encode()).hexdigest()}"


NOT_LOGGED_IN = ("YouTube hat die Anmeldung nicht angenommen – der Cookie ist abgelaufen oder ungültig. "
                 "Am zuverlässigsten: das Profil „neu anmelden“ → „Mit Google“ (Code statt Cookie). Mit Cookie: in "
                 "Firefox (privates Fenster) kopieren und das Fenster danach nur schließen, nicht abmelden.")


async def account_name(ytm) -> str | None:
    """Name of the logged-in Google account, None when YouTube treats the requests as logged out."""
    try:
        info = await asyncio.to_thread(ytm.get_account_info)
        return (info or {}).get("accountName") or (info or {}).get("channelHandle") or None
    except Exception as exc:  # noqa: BLE001 – logged out: the account menu has no active account
        log.info("YouTube Music account check: not logged in (%s)", str(exc)[:120])
        return None


async def login_name(ytm, google: bool = False) -> str | None:
    """Account name when logged in. 2.9: for a Google (OAuth) profile a library request also proves
    the login, in case YouTube shows the account menu differently for OAuth tokens."""
    name = await account_name(ytm)
    if name or not google:
        return name
    try:
        await asyncio.to_thread(ytm.get_library_playlists, 1)
        return "Google-Konto"
    except Exception as exc:  # noqa: BLE001 – token revoked / expired
        log.info("YouTube Music Google login check failed: %s", str(exc)[:120])
        return None


LOGIN_CHECK_S = 1800  # 2.10.3: only checks whether a profile is still logged in – never renews the cookie


class YtProfiles:
    """Several YouTube Music accounts ("Nate", "Dad"): browser headers -> ytmusicapi auth file.

    2.10.3: the cookie is left exactly as copied. 2.5–2.10.2 renewed it every 9 minutes via
    accounts.youtube.com/RotateCookies like an open browser tab. That signs the session out instead:
    YouTube keeps one chain per login, a copy two rotations behind is logged out, a second rotation
    within 600 s gets a 429, and a cookie that is never renewed stays valid for weeks
    (same finding and removal in Music Assistant, PR #7448, Nov 2026).
    """

    def __init__(self, data_dir: str) -> None:
        self.dir = Path(data_dir) / "ytmusic"
        self.index = self.dir / "profiles.json"
        self._clients: dict[str, Any] = {}
        self.keepalive: dict[str, dict] = {}  # pid -> {"ok", "at", "detail"}
        self.google = None  # 2.9: YtGoogle (own Google app) – set by MusicService
        self.on_change = None  # 2.20: called when a login was lost / is back (live state for Home Assistant)

    def login_states(self) -> list[dict]:
        """2.20: per profile – logged in? (the last check counts, else what the profile file remembers)."""
        out = []
        for p in self.list():
            ka = self.keepalive.get(p["id"]) or {}
            ok = ka.get("ok")
            if ok is None:
                ok = not p.get("login_lost_at")
            out.append({"id": p["id"], "name": p.get("name", p["id"]), "account": p.get("account") or "",
                        "ok": bool(ok), "since": p.get("login_lost_at") if not ok else p.get("login_ok_at"),
                        "checked": int(ka["at"]) if ka.get("at") else None})
        return out

    def note_login(self, pid: str, ok: bool) -> None:
        """2.8: when a profile was last seen logged in and since when YouTube refuses it – shows how
        long a copied login holds (diagnostics). login_ok_at is refreshed at most once an hour."""
        profiles = self.list()
        entry = next((p for p in profiles if p["id"] == pid), None)
        if entry is None:
            return
        now = int(time.time())
        changed = False
        if ok:
            changed = entry.pop("login_lost_at", None) is not None
            if now - int(entry.get("login_ok_at") or 0) > 3600:
                entry["login_ok_at"] = now
                changed = True
        elif not entry.get("login_lost_at"):
            entry["login_lost_at"] = now
            changed = True
            log.warning("YouTube Music profile %r is logged out now", entry.get("name"))
        if changed:
            self._write(profiles)

    async def check_logins(self, http: httpx.AsyncClient, rounds: int = 0) -> None:
        """One round: is every profile still logged in? Reads only – the stored cookie is never changed."""
        before = [(x["id"], x["ok"]) for x in self.login_states()]
        try:
            await self._check_logins(http, rounds)
        finally:
            if self.on_change and [(x["id"], x["ok"]) for x in self.login_states()] != before:
                self.on_change()

    async def _check_logins(self, http: httpx.AsyncClient, rounds: int) -> None:
        for p in self.list():
            if p.get("login_lost_at") and rounds % 2:
                continue  # 2.8: a logged-out profile is only looked at about once an hour
            google = p.get("auth") == "google"
            try:
                try:
                    acc = await asyncio.wait_for(login_name(await self.client(p["id"]), google), 30)
                except asyncio.TimeoutError:
                    continue  # YouTube slow – next round
                if not acc:
                    # a failed check only means "logged out" when YouTube itself is reachable
                    # (plain request without the cookie – it does not touch the login)
                    r = await http.get("https://music.youtube.com/", timeout=15.0)
                    if r.status_code >= 500:
                        raise RuntimeError(f"YouTube antwortet {r.status_code}")
                self.note_login(p["id"], bool(acc))
                detail = ("Google-Anmeldung (erneuert sich selbst)" if google
                          else "Cookie bleibt unverändert, nur geprüft")
                self.keepalive[p["id"]] = {"ok": bool(acc), "at": time.time(), "detail": detail}
            except Exception as exc:  # noqa: BLE001 – network hiccup: try again next round
                self.keepalive[p["id"]] = {"ok": None, "at": time.time(), "detail": str(exc)[:120]}
                log.info("YouTube Music login check for %r failed: %s", p["name"], exc)

    async def keepalive_loop(self, http: httpx.AsyncClient) -> None:
        await asyncio.sleep(30)
        rounds = 0
        while True:
            rounds += 1
            await self.check_logins(http, rounds)
            await asyncio.sleep(LOGIN_CHECK_S)

    def list(self) -> list[dict]:
        try:
            return json.loads(self.index.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []

    def _write(self, profiles: list[dict]) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        self.index.write_text(json.dumps(profiles, ensure_ascii=False, indent=2), encoding="utf-8")

    def auth_file(self, pid: str) -> Path:
        return self.dir / f"{pid}.json"

    async def save(self, name: str, headers: str, pid: str | None = None) -> dict:
        name = (name or "").strip()[:30]
        if not name:
            raise ValueError("Bitte einen Namen angeben")
        headers = normalize_yt_headers(headers)
        pid = pid or re.sub(r"[^a-z0-9]", "", name.lower())[:12] or uuid.uuid4().hex[:8]
        self.dir.mkdir(parents=True, exist_ok=True)
        from ytmusicapi import YTMusic, setup

        tmp = self.dir / f"{pid}.tmp.json"
        try:
            await asyncio.to_thread(setup, filepath=str(tmp), headers_raw=headers)
        except Exception as exc:  # noqa: BLE001 – ytmusicapi raises its own error types
            log.warning("YouTube Music profile setup failed: %s", exc)
            raise ValueError(f"Die Anmeldedaten konnten nicht gelesen werden: {exc}") from exc
        try:
            ytm = await asyncio.to_thread(lambda: YTMusic(str(tmp), language="de", location="DE"))
        except Exception as exc:  # noqa: BLE001
            tmp.unlink(missing_ok=True)
            log.warning("YouTube Music login check failed: %s", exc)
            raise ValueError(f"Anmeldung bei YouTube Music fehlgeschlagen: {exc}") from exc
        # 2.3.1: the home page also loads when logged OUT – only the account menu proves the login
        account = await account_name(ytm)
        if not account:
            tmp.unlink(missing_ok=True)
            raise ValueError(NOT_LOGGED_IN)
        tmp.replace(self.auth_file(pid))
        self._clients.pop(pid, None)
        entry = {"id": pid, "name": name, "account": account, "login_ok_at": int(time.time())}
        old = next((p for p in self.list() if p["id"] == pid), {})
        if old.get("greet"):
            entry["greet"] = old["greet"]  # a re-login keeps the greeting name
        profiles = [p for p in self.list() if p["id"] != pid] + [entry]
        self._write(profiles)
        log.info("YouTube Music profile %r logged in as %r", name, account)
        return entry

    async def save_google(self, name: str, pid: str | None, token: dict,
                          test_mode_days: int | None = None) -> dict:
        """2.9: profile logged in through the own Google app – a ytmusicapi oauth.json instead of
        browser headers. Re-logging a cookie profile this way replaces its cookie."""
        creds = self.google.credentials() if self.google else None
        if not creds:
            raise ValueError("Zuerst die eigene Google-App einrichten (Client-ID und Geheimnis)")
        name = (name or "").strip()[:30]
        pid = pid or re.sub(r"[^a-z0-9]", "", name.lower())[:12] or uuid.uuid4().hex[:8]
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.dir / f"{pid}.tmp.json"
        tmp.write_text(json.dumps(token), encoding="utf-8")
        try:
            ytm = await self._oauth_client(tmp, creds)
            account = await login_name(ytm, google=True)
        except Exception as exc:  # noqa: BLE001
            tmp.unlink(missing_ok=True)
            log.warning("YouTube Music Google login check failed: %s", exc)
            raise ValueError(f"Anmeldung bei YouTube Music fehlgeschlagen: {exc}") from exc
        if not account:
            tmp.unlink(missing_ok=True)
            # 2.10: YouTube Music refuses tokens of own Google apps (HTTP 400, ytmusicapi #813 since
            # Sep 2025) – not a setup mistake, so don't send the user hunting in the Cloud Console
            raise ValueError("Google hat die Anmeldung bestätigt, aber YouTube Music sperrt diese Art der "
                             "Anmeldung seit 2025 für eigene Google-Apps (HTTP 400). Bitte „Mit Cookie“ "
                             "(Firefox) nutzen oder Mixes in der Sonos-App als Favorit speichern.")
        # ytmusicapi may have renewed the token meanwhile and written it to the temporary file
        tmp.replace(self.auth_file(pid))
        self._clients.pop(pid, None)
        entry = {"id": pid, "name": name, "account": account, "auth": "google", "login_ok_at": int(time.time())}
        if test_mode_days:
            entry["google_test_until"] = int(time.time()) + int(test_mode_days) * 86400
        old = next((p for p in self.list() if p["id"] == pid), {})
        if old.get("greet"):
            entry["greet"] = old["greet"]
        self._write([p for p in self.list() if p["id"] != pid] + [entry])
        log.info("YouTube Music profile %r logged in with Google as %r", name, account)
        return entry

    @staticmethod
    async def _oauth_client(path: Path, creds: tuple[str, str]):
        from ytmusicapi import YTMusic
        from ytmusicapi.auth.oauth import OAuthCredentials

        return await asyncio.to_thread(lambda: YTMusic(str(path), oauth_credentials=OAuthCredentials(*creds),
                                                       language="de", location="DE"))

    def is_google(self, pid: str) -> bool:
        return any(p["id"] == pid and p.get("auth") == "google" for p in self.list())

    def set_greet(self, pid: str, greet: str) -> dict:
        """2.4.1: name used in the start page greeting ("Hallo, Oli" for the profile "Dad")."""
        profiles = self.list()
        entry = next((p for p in profiles if p["id"] == pid), None)
        if entry is None:
            raise KeyError(f"Profil {pid} unbekannt")
        greet = (greet or "").strip()[:30]
        if greet and greet != entry["name"]:
            entry["greet"] = greet
        else:
            entry.pop("greet", None)
        self._write(profiles)
        return entry

    def delete(self, pid: str) -> None:
        self._write([p for p in self.list() if p["id"] != pid])
        self.auth_file(pid).unlink(missing_ok=True)
        self._clients.pop(pid, None)

    async def client(self, pid: str):
        if pid not in self._clients:
            if not self.auth_file(pid).is_file():
                raise KeyError(f"Profil {pid} unbekannt")
            if self.is_google(pid):
                creds = self.google.credentials() if self.google else None
                if not creds:
                    raise ValueError("Für dieses Profil fehlt die Google-App (Client-ID) – unter ⚙ Einstellungen → Musikdienste einrichten")
                self._clients[pid] = await self._oauth_client(self.auth_file(pid), creds)
                return self._clients[pid]
            from ytmusicapi import YTMusic
            self._clients[pid] = await asyncio.to_thread(
                lambda: YTMusic(str(self.auth_file(pid)), language="de", location="DE"))
        return self._clients[pid]


def _yt_any_item(r: dict) -> dict | None:
    """Home-shelf / library entry -> browser tile."""
    if not isinstance(r, dict):  # 2.21.4: YouTube sometimes sends empty slots in a shelf
        return None
    title = r.get("title", "")
    cover = _thumb(r.get("thumbnails"))
    sub = _yt_artists(r) or r.get("description") or r.get("subtitle") or ""
    if r.get("videoId"):
        return {"service": "youtube", "kind": "song", "id": r["videoId"], "title": title, "subtitle": sub or "Song",
                "cover": cover, "duration": _yt_duration(r)}
    if r.get("playlistId"):
        return {"service": "youtube", "kind": "playlist", "id": r["playlistId"], "title": title,
                "subtitle": sub or "Playlist", "cover": cover}
    bid = r.get("browseId") or ""
    if bid.startswith("MPRE"):
        return {"service": "youtube", "kind": "album", "id": bid, "title": title, "subtitle": sub or "Album",
                "cover": cover}
    return None


async def search_all(self: MusicService, q: str, favorites: list[dict],
                     spotify: bool = True, youtube: bool = True) -> dict:
    """One search for every source; a failing source does not hide the others.
    2.18: a source switched off under "Funktionen" is not asked at all."""
    low = q.lower()
    fav = [{"service": "sonos", "kind": "favorite", "id": f["id"], "title": f["title"],
            "subtitle": "Sonos-Favorit", "cover": f.get("cover", "")}
           for f in favorites if low in f["title"].lower()]

    async def none() -> list:
        return []

    sp, yt = await asyncio.gather(self.spotify_search(q) if spotify else none(),
                                  self.youtube_search(q) if youtube else none(), return_exceptions=True)
    return {
        "spotify": sp if isinstance(sp, list) else [],
        "spotify_error": str(sp) if isinstance(sp, Exception) else None,
        "youtube": yt if isinstance(yt, list) else [],
        "youtube_error": str(yt) if isinstance(yt, Exception) else None,
        "favorites": fav,
    }


async def expand(self: MusicService, item: dict, with_radio: bool = False) -> list[dict]:
    """A browser tile (song / album / playlist / artist) -> list of playable queue items."""
    svc, kind, ref = item.get("service"), item.get("kind"), item.get("id", "")
    if svc == "spotify":
        sid = ref.split(":")[-1]
        if kind == "track":
            return [{"source": "spotify", "ref": ref, "title": item.get("title", ""),
                     "subtitle": item.get("subtitle", ""), "cover": item.get("cover", ""),
                     "duration": item.get("duration")}]
        if kind == "album":
            data = await self._spotify_get(f"/albums/{sid}")
            cover = _img(data.get("images"))
            return [x for x in (sp_track_item(t, cover) for t in (data.get("tracks") or {}).get("items", [])) if x]
        if kind == "playlist":
            data = await self._spotify_get(f"/playlists/{sid}/tracks", {"limit": 100})
            return [x for x in (sp_track_item(i.get("track")) for i in data.get("items", [])) if x]
        if kind == "artist":
            data = await self._spotify_get(f"/artists/{sid}/top-tracks", {"market": "from_token"})
            return [x for x in (sp_track_item(t) for t in data.get("tracks", [])) if x]
    if svc == "youtube":
        if kind == "song":
            first = {"source": "youtube", "ref": ref, "title": item.get("title", ""),
                     "subtitle": item.get("subtitle", ""), "cover": item.get("cover", ""),
                     "duration": item.get("duration")}
            if not with_radio:
                return [first]
            return [first] + await _song_radio(self, await self._ytm_for(item), first)
        if kind == "artist":  # 2.19: YouTube artists appear in the search now
            return (await artist_page(self, item))["songs"]
        ytm = await self._ytm_for(item)  # private playlists ("Musik, die ich mag") need the profile login
        if kind == "album":
            album = await asyncio.to_thread(ytm.get_album, ref)
            cover = _thumb(album.get("thumbnails"))
            return [x for x in (yt_track_item(t, cover) for t in album.get("tracks", [])) if x]
        if kind == "playlist":
            pl = await asyncio.to_thread(ytm.get_playlist, ref, 100)
            return [x for x in (yt_track_item(t) for t in pl.get("tracks", [])) if x]
    raise ValueError(f"{svc}/{kind} kann nicht in die Warteschlange")


def _yt_error(r) -> str:
    """Readable reason from a failed yt-bridge call (yt-dlp message instead of the raw status JSON)."""
    try:
        err = (r.json().get("status") or {}).get("error") or r.json().get("error")
    except ValueError:
        err = None
    err = str(err or f"HTTP {r.status_code}")
    if "Sign in to confirm your age" in err or "age" in err.lower() and "confirm" in err.lower():
        return "Altersbeschränkt – YouTube verlangt eine Anmeldung"
    if "premium" in err.lower():
        return "bei YouTube nur für Music-Premium freigegeben"
    if "not available" in err.lower():
        return "in deinem Land nicht verfügbar oder entfernt"
    return err.replace("ERROR: ", "")[:200]


# 2.6.4: YouTube refuses some album tracks (Premium-only, region locks, removed uploads) –
# then the same song is usually free as the official music video or another upload.
_ALTERNATIVE_HINTS = ("premium", "not available", "unavailable", "private video", "removed", "blocked",
                      "copyright", "nicht verfügbar")


def needs_alternative(reason: str) -> bool:
    low = (reason or "").lower()
    return any(h in low for h in _ALTERNATIVE_HINTS)


async def _yt_direct(self: MusicService, ref: str, base: str | None = None, client: str = "YTMUSIC",
                     position: float = 0.0):
    body = {"videos": [ref], "client": client}
    if position > 0:
        body["position"] = round(position, 1)  # 2.23: continue a story where it stopped
    return await self.http.post(f"{base or self.yt}/control/direct", json=body,
                                timeout=60.0)  # yt-dlp may need a while on small hosts


_NOISE = re.compile(r"\b(official|offizielles|video|musikvideo|audio|lyrics?|visualizer|hd|4k|"
                    r"remaster(ed)?|explicit|feat|ft)\b")


def norm_title(text: str | None) -> str:
    s = (text or "").lower()
    s = re.sub(r"[([].*?[)\]]", " ", s)  # (Official Video), [Remastered 2011]
    s = _NOISE.sub(" ", s)
    s = re.sub(r"[^\w\s]", " ", s)
    return " ".join(s.split())


_OTHER_VERSION = re.compile(r"\b(cover|karaoke|instrumental|nightcore|sped up|slowed|reverb|remix|8d|live|"
                            r"acoustic|reaction|tutorial|lesson)\b")


def same_song(want: str | None, got: str | None, artist: str | None = "") -> bool:
    """Is `got` (a video title, often "Artist - Title (Official Video)") the song `want`?
    Apart from the title words, `got` may only contain the artist's name (noise is removed);
    covers, live, karaoke, remixes … count as other songs unless `want` says so itself."""
    raw_w, raw_g = (want or "").lower(), (got or "").lower()
    if any(m not in raw_w for m in _OTHER_VERSION.findall(raw_g)):
        return False
    w, g = norm_title(want), norm_title(got)
    if not w or not g:
        return False
    wt, gt, at = set(w.split()), set(g.split()), set(norm_title(artist).split())
    extra = gt - wt - at
    if wt <= gt:
        return not extra
    # long titles: tolerate one missing/changed word (e.g. "and" vs "&"), nothing foreign
    return len(wt) >= 3 and len(wt & gt) / len(wt) >= 0.8 and len(extra) <= 1


async def _yt_alternative(self: MusicService, item: dict) -> str | None:
    """A freely playable version of the SAME song (2.7.1: verified – never just a related one):
    the music video YouTube Music links to exactly this track ("counterpart"), else a video from
    a search whose title is this song (artist matches first)."""
    ref, title = item["ref"], item.get("title") or ""
    ytm = await self._ytmusic()
    try:
        watch = await asyncio.to_thread(ytm.get_watch_playlist, ref, None, 5)
        for t in watch.get("tracks") or []:
            if t.get("videoId") != ref:
                continue  # for a locked song the list may start with OTHER (related) songs
            cp = t.get("counterpart") or {}
            if cp.get("videoId") and cp["videoId"] != ref and (
                    not cp.get("title") or same_song(title, cp["title"], item.get("subtitle"))):
                return cp["videoId"]
    except Exception as exc:  # noqa: BLE001
        log.info("no counterpart for %s: %s", ref, exc)
    artist = (item.get("subtitle") or "").strip()
    query = f"{title} {artist}".strip()
    if not title:
        return None
    try:
        results = await asyncio.to_thread(ytm.search, query, "videos", None, 8)
    except Exception as exc:  # noqa: BLE001
        log.info("video search for %r failed: %s", query, exc)
        return None
    candidates = [r for r in results or []
                  if r.get("videoId") and r["videoId"] != ref and same_song(title, r.get("title"), artist)]
    by_artist = [r for r in candidates
                 if artist and any(norm_title(a.get("name")) in norm_title(artist) or norm_title(artist) in norm_title(a.get("name"))
                                   for a in r.get("artists") or [] if a.get("name"))]
    # 3.0: another uploader's video only counts when it names the artist – a short title alone
    # ("Mein Heroin") is also the name of somebody else's song
    named = [r for r in candidates if artist and norm_title(artist.split(",")[0]) in norm_title(r.get("title"))]
    pick = (by_artist or named or (candidates if not artist else None) or [None])[0]
    if pick is None:
        log.info("no free version of %r found", title)
    return pick["videoId"] if pick else None


async def _song_radio(self: MusicService, ytm, song: dict) -> list[dict]:
    """Radio mix after a song (like "start radio" in YT Music).
    2.8: YouTube has no radio for a song that is locked for this account (Premium-only, region) –
    "No content returned by the server" used to fail the whole play. Then the radio of the song's
    free version is used, and without one the song simply plays alone."""
    ref, skip = song["ref"], {song["ref"]}
    try:
        watch = await asyncio.to_thread(ytm.get_watch_playlist, ref, None, 25)
    except Exception as exc:  # noqa: BLE001
        log.info("no radio for %s: %s", ref, exc)
        watch = {}
        alt = await _yt_alternative(self, song)
        if alt:
            skip.add(alt)  # the free version itself plays as the song, not again in the radio
            try:
                watch = await asyncio.to_thread(ytm.get_watch_playlist, alt, None, 25)
            except Exception as exc2:  # noqa: BLE001
                log.info("no radio for the free version %s either: %s", alt, exc2)
    return [x for x in (yt_track_item(t) for t in watch.get("tracks") or []) if x and x["ref"] not in skip]


async def _ytm_for(self: MusicService, item: dict):
    pid = item.get("profile")
    if pid:
        try:
            return await self.profiles.client(pid)
        except KeyError:
            pass
    return await self._ytmusic()


async def start_queue_item(self: MusicService, item: dict, upcoming: dict | None = None,
                           yt: str | None = None, librespot: str | None = None, room: str | None = None) -> None:
    """Play one queue item. 2.12: `yt` / `librespot` / `room` address a zone (a room's own player)."""
    yt = yt or self.yt
    if item["source"] == "spotify":
        if librespot is None:
            await self._spotify_token()
        try:
            r = await self.http.post(f"{librespot or self.librespot}/player/play", json={"uri": item["ref"]})
        except httpx.HTTPError as exc:
            raise RuntimeError("Spotify-Dienst von SonosPulse läuft nicht") from exc
        if r.status_code >= 400 and room:
            # a room's own Spotify device only knows an account after it was picked once in the app
            raise RuntimeError(
                f"Spotify in „{room}“: Wähle „{room}“ einmal in deiner Spotify-App aus – danach geht es "
                "auch hier. YouTube Music geht sofort.")
        if r.status_code >= 400:
            raise RuntimeError(f"Spotify konnte nicht starten (HTTP {r.status_code})")
    else:
        client = "YT" if item.get("client") == "YT" else "YTMUSIC"
        # 2.23: a video continues where its listener stopped – only once (repeat / ⏮ start from 0)
        start = float(item.pop("start", 0) or 0)
        r = await _yt_direct(self, item["ref"], yt, client, start)
        if r.status_code >= 400:
            reason = _yt_error(r)
            # the "free version of the same song" only makes sense for music
            alt = await _yt_alternative(self, item) if client == "YTMUSIC" and needs_alternative(reason) else None
            if alt:
                log.info("YouTube %s %r: %s – playing the free version %s instead", item["ref"],
                         item.get("title"), reason, alt)
                # the queue keeps this very dict: it now follows the version that really plays
                item["alt_of"], item["ref"] = item["ref"], alt
                r = await _yt_direct(self, alt, yt)
                if r.status_code >= 400:
                    reason = f"{reason}; auch die freie Version geht nicht ({_yt_error(r)})"
            if r.status_code >= 400:
                raise RuntimeError(f"„{item.get('title') or item['ref']}“ lässt sich nicht abspielen: {reason}")
    if upcoming and upcoming["source"] == "youtube":
        # resolve the next YouTube song in the background -> shorter gap between songs
        asyncio.create_task(self.http.post(f"{yt}/control/prefetch", json={
            "videoId": upcoming["ref"], "client": "YT" if upcoming.get("client") == "YT" else "YTMUSIC"}))


async def youtube_home(self: MusicService, pid: str) -> dict:
    ytm = await self.profiles.client(pid)
    home, liked, playlists, account = await asyncio.gather(
        asyncio.to_thread(ytm.get_home, 6),
        asyncio.to_thread(ytm.get_liked_songs, 40),
        asyncio.to_thread(ytm.get_library_playlists, 25),
        account_name(ytm),
        return_exceptions=True,
    )
    if isinstance(account, Exception):
        account = None
    if not account and self.profiles.is_google(pid) and isinstance(playlists, list):
        account = "Google-Konto"  # 2.9: the library answered with the OAuth token -> logged in
    if all(isinstance(x, Exception) for x in (home, liked, playlists)):
        raise RuntimeError(f"Anmeldung abgelaufen oder ungültig – bitte das Profil neu anmelden ({home})")
    shelves = []
    for shelf in home if isinstance(home, list) else []:
        if not isinstance(shelf, dict):
            continue
        items = [x for x in (_yt_any_item(c) for c in shelf.get("contents") or []) if x]
        if items:
            shelves.append({"title": shelf.get("title", ""), "items": items[:12]})
    if isinstance(liked, dict):
        items = [x for x in (_yt_any_item(t) for t in liked.get("tracks", [])) if x]
        if items:
            shelves.append({"title": "Lieblingssongs", "items": items})
    if isinstance(playlists, list):
        items = [x for x in (_yt_any_item(p) for p in playlists) if x]
        if items:
            shelves.append({"title": "Deine Playlists", "items": items})
    for shelf in shelves:
        for it in shelf["items"]:
            it["profile"] = pid
    # logged out -> YouTube shows a generic start page; say so instead of pretending it is yours
    return {"shelves": shelves, "account": account, "warning": None if account else NOT_LOGGED_IN}


async def artist_page(self: MusicService, item: dict) -> dict:
    """2.19: artist page – picture, popular songs (queue items), albums and singles (tiles)."""
    svc, ref = item.get("service"), item.get("id", "")
    if svc == "spotify":
        sid = ref.split(":")[-1]
        info, top, albums = await asyncio.gather(
            self._spotify_get(f"/artists/{sid}"),
            self._spotify_get(f"/artists/{sid}/top-tracks", {"market": "from_token"}),
            self._spotify_get(f"/artists/{sid}/albums", {"include_groups": "album,single", "limit": 30, "market": "from_token"}),
        )
        tiles = [x for x in (self._sp_item(a, "album") for a in albums.get("items", [])) if x]
        kinds = {a.get("uri"): a.get("album_type") for a in albums.get("items", [])}
        return {"name": info.get("name") or item.get("title", ""), "cover": _img(info.get("images")) or item.get("cover", ""),
                "songs": [x for x in (sp_track_item(t) for t in top.get("tracks", [])) if x],
                "albums": [t for t in tiles if kinds.get(t["id"]) != "single"],
                "singles": [t for t in tiles if kinds.get(t["id"]) == "single"]}
    if svc == "youtube":
        ytm = await self._ytmusic()
        art = await asyncio.to_thread(ytm.get_artist, ref)

        def tiles(section: str) -> list[dict]:
            out = []
            for a in (art.get(section) or {}).get("results") or []:
                if a.get("browseId"):
                    out.append({"service": "youtube", "kind": "album", "id": a["browseId"], "title": a.get("title", ""),
                                "subtitle": str(a.get("year") or ("Single" if section == "singles" else "Album")),
                                "cover": _thumb(a.get("thumbnails"))})
            return out

        return {"name": art.get("name") or item.get("title", ""), "cover": _thumb(art.get("thumbnails")) or item.get("cover", ""),
                "songs": [x for x in (yt_track_item(t) for t in (art.get("songs") or {}).get("results") or []) if x],
                "albums": tiles("albums"), "singles": tiles("singles"), "radio": art.get("radioId") or ""}
    raise ValueError(f"{svc} hat keine Künstler-Seite")


async def artist_mix(self: MusicService, item: dict) -> list[dict]:
    """2.19: "Mix starten" – YouTube's artist radio; for Spotify the popular songs, shuffled."""
    if item.get("service") == "youtube":
        page = await artist_page(self, item)
        if page.get("radio"):
            ytm = await self._ytmusic()
            try:
                watch = await asyncio.to_thread(ytm.get_watch_playlist, None, page["radio"], 50)
                tracks = [x for x in (yt_track_item(t) for t in watch.get("tracks") or []) if x]
                if tracks:
                    return tracks[:50]
            except Exception as exc:  # noqa: BLE001
                log.info("no artist radio for %s: %s", item.get("id"), exc)
        songs = page["songs"]
    else:
        songs = (await artist_page(self, item))["songs"]
    random.shuffle(songs)
    return songs


MusicService.search_all = search_all
MusicService.artist_page = artist_page
MusicService.artist_mix = artist_mix
MusicService.expand = expand
MusicService.start_queue_item = start_queue_item
MusicService.youtube_home = youtube_home
MusicService._ytm_for = _ytm_for
