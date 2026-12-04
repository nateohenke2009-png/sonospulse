"""Small client for the SonosPulse add-on: live state over WebSocket, commands over REST."""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

import aiohttp

from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession

_LOGGER = logging.getLogger(__name__)
TIMEOUT = aiohttp.ClientTimeout(total=15)
EVENT_SONG_CHANGED = "sonospulse_song_changed"  # 2.21


class SonosPulseClient:
    """Keeps the latest add-on state and sends commands."""

    def __init__(self, hass: HomeAssistant, host: str, port: int) -> None:
        self.hass = hass
        self._session = async_get_clientsession(hass)
        self._songs: dict[str, tuple[str, str]] | None = None  # 2.21: coordinator -> (title, artist)
        self.base = f"http://{host}:{port}"
        self.state: dict[str, Any] = {}
        self.available = False
        self.sound: dict[str, dict[str, Any]] = {}  # 2.20: uid -> {"bass": 0, "loudness": True, ...}
        self.feature_names: dict[str, str] = {}  # 2.20: feature id -> "Songtexte"
        self._listeners: list[Callable[[], None]] = []

    # ------------------------------------------------------------------ listeners
    @callback
    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        @callback
        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    @callback
    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    # ------------------------------------------------------------------ state
    async def fetch_state(self) -> dict[str, Any]:
        async with self._session.get(f"{self.base}/api/state", timeout=TIMEOUT) as resp:
            resp.raise_for_status()
            self.state = await resp.json()
        self.available = True
        return self.state

    async def run(self) -> None:
        """Follow the live WebSocket forever (cancelled when the entry unloads)."""
        backoff = 1
        while True:
            try:
                async with self._session.ws_connect(f"{self.base}/ws", heartbeat=30) as ws:
                    backoff = 1
                    async for msg in ws:
                        if msg.type != aiohttp.WSMsgType.TEXT:
                            break
                        data = msg.json()
                        if data.get("type") == "state":
                            self.state = data.get("data") or {}
                            self.available = True
                            self._song_events()
                            self._notify()
            except asyncio.CancelledError:
                raise
            except Exception as err:  # noqa: BLE001 – reconnect on anything
                _LOGGER.debug("SonosPulse connection lost: %s", err)
            if self.available:
                self.available = False
                self._notify()
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 30)

    @callback
    def _song_events(self) -> None:
        """2.21: fire "sonospulse_song_changed" when a room starts a new song (not on the first state)."""
        now = {g["coord"]: (g.get("title") or "", g.get("artist") or "") for g in self.state.get("listening") or []}
        before, self._songs = self._songs, now
        if before is None:
            return
        for g in self.state.get("listening") or []:
            key = now[g["coord"]]
            if key[0] and before.get(g["coord"]) != key:
                self.hass.bus.async_fire(EVENT_SONG_CHANGED, {
                    "group": g["coord"], "rooms": g.get("rooms") or [], "title": key[0], "artist": key[1],
                    "album": g.get("album") or "", "service": g.get("service") or "",
                    "cover": self.art_url(g.get("cover")) or "",
                })

    async def get(self, path: str) -> Any:
        async with self._session.get(f"{self.base}/api/{path}", timeout=TIMEOUT) as resp:
            resp.raise_for_status()
            return await resp.json(content_type=None)

    async def refresh_sound(self) -> None:
        """2.20: bass, treble, loudness … of every room (not part of the live state – read now and then)."""
        uids = [sp["uid"] for sp in self.state.get("speakers", []) if sp.get("reachable", True)]

        async def one(uid: str) -> None:
            try:
                data = await self.get(f"speakers/{quote(uid)}/settings")
            except Exception as err:  # noqa: BLE001 – a room that does not answer keeps its last values
                _LOGGER.debug("sound settings of %s: %s", uid, err)
                return
            if isinstance(data, dict):
                self.sound[uid] = data

        await asyncio.gather(*(one(u) for u in uids))
        self._notify()

    async def refresh_features(self) -> None:
        try:
            cat = await self.get("features")
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("feature catalog: %s", err)
            return
        self.feature_names = {f["id"]: f["name"] for f in cat if isinstance(f, dict) and "id" in f}

    # ------------------------------------------------------------------ helpers
    def art_url(self, url: str | None) -> str | None:
        if not url:
            return None
        return f"{self.base}/api/art?url={quote(url, safe='')}"

    async def post(self, path: str, body: dict[str, Any] | None = None) -> Any:
        try:
            async with self._session.post(f"{self.base}/api/{path}", json=body, timeout=TIMEOUT) as resp:
                data = await resp.json(content_type=None)
                if resp.status >= 400:
                    raise HomeAssistantError(f"SonosPulse: {data.get('error') if isinstance(data, dict) else data}")
                return data.get("result") if isinstance(data, dict) else data
        except aiohttp.ClientError as err:
            raise HomeAssistantError(f"SonosPulse nicht erreichbar: {err}") from err

    # ------------------------------------------------------------------ commands
    async def transport(self, action: str, uid: str | None = None, position: float | None = None) -> None:
        await self.post(f"transport/{action}", {"uid": uid, "position": position})

    async def set_volume(self, uid: str, volume: int) -> None:
        await self.post(f"speakers/{quote(uid)}/volume", {"volume": volume})

    async def set_mute(self, uid: str, mute: bool) -> None:
        await self.post(f"speakers/{quote(uid)}/mute", {"mute": mute})

    async def set_member(self, coordinator: str, uid: str, member: bool) -> None:
        await self.post(f"groups/{quote(coordinator)}/members/{quote(uid)}", {"member": member})

    async def play_favorite(self, favorite: str, uid: str | None = None) -> None:
        await self.post("favorites/play", {"title": favorite, "uid": uid})

    async def sleep_start(self, minutes: float, fade_minutes: float, uid: str | None = None) -> None:
        await self.post("sleep", {"minutes": minutes, "fade_minutes": fade_minutes, "uid": uid})

    async def sleep_cancel(self, uid: str | None = None) -> None:
        await self.post("sleep/cancel", {"uid": uid})

    async def apply_scene(self, scene: str) -> None:
        await self.post(f"scenes/{quote(scene, safe='')}/apply")

    async def scene_volume(self, scene_id: str, volume: int) -> None:
        await self.post(f"scenes/{quote(scene_id, safe='')}/volume", {"volume": volume})

    # ------------------------------------------------------------------ 2.20
    async def set_sound(self, uid: str, key: str, value: Any) -> None:
        result = await self.post(f"speakers/{quote(uid)}/settings", {"key": key, "value": value})
        self.sound.setdefault(uid, {})[key] = value if result is None else result
        self._notify()

    async def set_play_mode(self, uid: str, shuffle: bool | None = None, repeat: str | None = None) -> None:
        body: dict[str, Any] = {"uid": uid}
        if shuffle is not None:
            body["shuffle"] = shuffle
        if repeat is not None:
            body["repeat"] = repeat
        await self.post("playmode", body)

    async def set_feature(self, fid: str, on: bool) -> None:
        await self.post(f"features/{quote(fid)}", {"on": on})

    # ------------------------------------------------------------------ 2.21
    async def play_item(self, item: dict[str, Any], uid: str | None) -> None:
        await self.post("queue/play", {"item": item, "uid": uid})

    async def play_search(self, query: str, uid: str | None, kind: str | None = None, shuffle: bool = False) -> Any:
        body: dict[str, Any] = {"query": query, "uid": uid, "shuffle": shuffle}
        if kind:
            body["kind"] = kind
        return await self.post("music/play_search", body)

    async def party_start(self, uid: str | None) -> None:
        await self.post("party/start", {"uid": uid})

    async def party_stop(self) -> None:
        await self.post("party/stop")

    async def get_safe(self, path: str, default: Any = None) -> Any:
        try:
            return await self.get(path)
        except Exception as err:  # noqa: BLE001 – a missing source just shows nothing in the media browser
            _LOGGER.debug("GET %s: %s", path, err)
            return default
