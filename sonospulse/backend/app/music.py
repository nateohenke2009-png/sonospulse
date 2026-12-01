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
import logging
import time
from typing import Any

import httpx

from .config import Settings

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


def _thumb(thumbs: list[dict] | None) -> str:
    if not thumbs:
        return ""
    return sorted(thumbs, key=lambda t: t.get("width") or 0)[-1].get("url", "")


class MusicService:
    def __init__(self, settings: Settings, router) -> None:
        self.settings = settings
        self.router = router
        self.http = httpx.AsyncClient(timeout=15.0)
        self.librespot = f"http://127.0.0.1:{settings.librespot_api_port}"
        self.yt = f"http://127.0.0.1:{settings.yt_control_port}"
        self._token: tuple[str, float] | None = None
        self._ytm = None

    # ------------------------------------------------------------------ status
    async def status(self) -> dict:
        sp = {"available": False, "reason": ""}
        try:
            await self._spotify_token()
            sp["available"] = True
        except RuntimeError as exc:
            sp["reason"] = str(exc)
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

    async def _spotify_get(self, path: str, params: dict | None = None) -> dict:
        token = await self._spotify_token()
        r = await self.http.get(f"{SPOTIFY_API}{path}", params=params,
                                headers={"Authorization": f"Bearer {token}"})
        if r.status_code == 401:
            self._token = None
            token = await self._spotify_token()
            r = await self.http.get(f"{SPOTIFY_API}{path}", params=params,
                                    headers={"Authorization": f"Bearer {token}"})
        if r.status_code >= 400:
            raise RuntimeError(f"Spotify: {r.status_code} {r.text[:160]}")
        return r.json()

    @staticmethod
    def _sp_item(it: dict, kind: str) -> dict | None:
        if not it:
            return None
        if kind == "track":
            return {"service": "spotify", "kind": "track", "id": it["uri"], "title": it["name"],
                    "subtitle": ", ".join(a["name"] for a in it.get("artists", [])),
                    "cover": _img((it.get("album") or {}).get("images")),
                    "context": (it.get("album") or {}).get("uri")}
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
            return {"service": "youtube", "kind": "song", "id": r["videoId"], "title": r.get("title", ""),
                    "subtitle": artists or album.get("name", "") or "Song",
                    "cover": _thumb(r.get("thumbnails"))}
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
            if not item or (item["kind"], item["id"]) in seen:
                continue
            seen.add((item["kind"], item["id"]))
            out.append(item)
        return out[:30]

    async def _youtube_video_ids(self, kind: str, ref: str) -> list[str]:
        ytm = await self._ytmusic()
        if kind == "song":
            # the song first, then a matching radio mix (like "start radio" in YT Music)
            watch = await asyncio.to_thread(ytm.get_watch_playlist, ref, None, 25)
            ids = [t["videoId"] for t in watch.get("tracks", []) if t.get("videoId")]
            return [ref] + [i for i in ids if i != ref]
        if kind == "album":
            album = await asyncio.to_thread(ytm.get_album, ref)
            return [t["videoId"] for t in album.get("tracks", []) if t.get("videoId")]
        if kind == "playlist":
            pl = await asyncio.to_thread(ytm.get_playlist, ref, 100)
            return [t["videoId"] for t in pl.get("tracks", []) if t.get("videoId")]
        raise ValueError(f"unknown kind {kind}")

    async def youtube_play(self, kind: str, ref: str, uid: str | None = None) -> int:
        ids = await self._youtube_video_ids(kind, ref)
        if not ids:
            raise RuntimeError("Nichts zum Abspielen gefunden")
        if uid:
            await self.router.activate_group(uid)
        r = await self.http.post(f"{self.yt}/control/direct", json={"videos": ids[:100], "client": "YTMUSIC"})
        if r.status_code >= 400:
            raise RuntimeError(f"YouTube Music konnte nicht starten: {r.text[:160]}")
        return len(ids)
