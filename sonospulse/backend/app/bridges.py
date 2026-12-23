"""Clients for the local helper processes: muxer, go-librespot (Spotify), yt-bridge (YouTube)."""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Awaitable, Callable

import httpx
import websockets

from .config import Settings

log = logging.getLogger("sonospulse.bridges")

EventCallback = Callable[[str, str], Awaitable[None]]  # (source, event)


class MuxerClient:
    def __init__(self, settings: Settings) -> None:
        self.base = f"http://127.0.0.1:{settings.stream_port}"
        self.http = httpx.AsyncClient(timeout=2.0)
        self._state: tuple[str | None, bool] | None = None
        self._zone_state: dict[str, tuple[str | None, bool]] = {}

    async def set_state(self, source: str | None, playing: bool, force: bool = False) -> None:
        """Default zone (1.x behaviour)."""
        if not force and self._state == (source, playing):
            return
        try:
            await self.http.post(f"{self.base}/control", json={"source": source, "playing": playing})
            self._state = (source, playing)
        except httpx.HTTPError as exc:
            log.warning("muxer control failed: %s", exc)
            self._state = None

    async def set_zone_state(self, zone: str, source: str | None, playing: bool) -> None:
        if self._zone_state.get(zone) == (source, playing):
            return
        try:
            r = await self.http.post(f"{self.base}/control", json={"zone": zone, "source": source, "playing": playing})
            if r.status_code < 400:
                self._zone_state[zone] = (source, playing)
        except httpx.HTTPError as exc:
            log.warning("muxer zone control failed: %s", exc)
            self._zone_state.pop(zone, None)

    async def add_zone(self, zone: str) -> dict:
        r = await self.http.post(f"{self.base}/zones", json={"id": zone})
        r.raise_for_status()
        self._zone_state.pop(zone, None)
        return r.json()

    async def remove_zone(self, zone: str) -> None:
        self._zone_state.pop(zone, None)
        try:
            await self.http.post(f"{self.base}/zones/remove", json={"id": zone})
        except httpx.HTTPError as exc:
            log.debug("muxer remove zone failed: %s", exc)

    async def clicks(self, zone: str, seconds: float = 20) -> dict:
        """2.24: echo test – a tick every second on top of this zone's music for `seconds`."""
        r = await self.http.post(f"{self.base}/clicks", json={"zone": zone, "seconds": seconds})
        r.raise_for_status()
        return r.json()

    async def status(self) -> dict | None:
        try:
            r = await self.http.get(f"{self.base}/status")
            return r.json()
        except (httpx.HTTPError, ValueError):
            return None


class BridgeState:
    """Normalised now-playing state of one bridge."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.online = False
        self.active = False  # a sender/controller is connected
        self.playing = False
        self.loading = False
        self.title = ""
        self.artist = ""
        self.album = ""
        self.cover = ""
        self.duration: float | None = None
        self.position: float = 0.0
        self.position_ts: float = time.time()
        self.volume: int | None = None
        self.extra: dict = {}

    def current_position(self) -> float:
        pos = self.position + (time.time() - self.position_ts if self.playing else 0.0)
        if self.duration:
            pos = min(pos, self.duration)
        return max(0.0, pos)

    def set_position(self, seconds: float | None) -> None:
        if seconds is None:
            return
        self.position = max(0.0, float(seconds))
        self.position_ts = time.time()

    def track_dict(self) -> dict:
        # stored anchor (position @ position_ts) – clients extrapolate while playing,
        # so the state only changes on real events and is not re-broadcast every second
        return {
            "title": self.title, "artist": self.artist, "album": self.album, "cover": self.cover,
            "duration": self.duration, "position": round(self.position, 2),
            "position_ts": int(self.position_ts * 1000), "playing": self.playing, "loading": self.loading,
        }


class SpotifyBridge:
    """go-librespot: REST control + websocket event stream (/events)."""

    def __init__(self, settings: Settings, on_event: EventCallback, port: int | None = None,
                 device_name: str | None = None) -> None:
        port = port or settings.librespot_api_port
        self.base = f"http://127.0.0.1:{port}"
        self.ws_url = f"ws://127.0.0.1:{port}/events"
        self.http = httpx.AsyncClient(timeout=4.0)
        self.state = BridgeState("spotify")
        self.on_event = on_event
        self.device_name = device_name or settings.device_name
        self._task: asyncio.Task | None = None
        self.last_volume_change = 0.0

    def start(self) -> None:
        self._task = asyncio.create_task(self._run())

    def stop(self) -> None:
        if self._task:
            self._task.cancel()

    async def _run(self) -> None:
        backoff = 1.0
        while True:
            try:
                async with websockets.connect(self.ws_url, ping_interval=20, open_timeout=5) as ws:
                    self.state.online = True
                    backoff = 1.0
                    log.info("connected to go-librespot events")
                    await self.refresh_status()
                    await self.on_event("spotify", "online")
                    async for raw in ws:
                        try:
                            msg = json.loads(raw)
                        except ValueError:
                            continue
                        await self._handle(msg.get("type", ""), msg.get("data") or {})
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                if self.state.online:
                    log.warning("go-librespot events lost: %s", exc)
                self.state.online = False
                self.state.playing = False
                await self.on_event("spotify", "offline")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 15.0)

    async def _handle(self, etype: str, data: dict) -> None:
        s = self.state
        if etype == "metadata":
            s.title = data.get("name") or ""
            s.artist = ", ".join(data.get("artist_names") or [])
            s.album = data.get("album_name") or ""
            s.cover = data.get("album_cover_url") or ""
            s.duration = (data.get("duration") or 0) / 1000 or None
            s.set_position((data.get("position") or 0) / 1000)
            s.extra = {"uri": data.get("uri"), "context_uri": data.get("context_uri")}
        elif etype == "will_play":
            s.loading = True
        elif etype == "playing":
            s.playing, s.loading, s.active = True, False, True
            await self.refresh_status()
        elif etype == "paused":
            s.playing = False
            s.loading = False
            await self.refresh_status()
        elif etype in ("not_playing", "stopped"):
            s.playing = s.loading = False
        elif etype == "seek":
            s.set_position((data.get("position") or 0) / 1000)
            if data.get("duration"):
                s.duration = data["duration"] / 1000
        elif etype == "volume":
            mx = data.get("max") or 100
            s.volume = round((data.get("value") or 0) * 100 / mx)
            self.last_volume_change = time.monotonic()
        elif etype == "active":
            s.active = True
        elif etype == "inactive":
            s.active = s.playing = s.loading = False
        elif etype == "playback_error":
            log.warning("spotify playback error: %s", data)
            s.loading = False
        else:
            return
        await self.on_event("spotify", etype)

    async def refresh_status(self) -> None:
        try:
            r = await self.http.get(f"{self.base}/status")
        except httpx.HTTPError:
            return
        if r.status_code == 204:
            self.state.active = False
            return
        try:
            st = r.json()
        except ValueError:
            return
        s = self.state
        s.active = True
        s.playing = not st.get("paused") and not st.get("stopped")
        s.loading = bool(st.get("buffering"))
        steps = st.get("volume_steps") or 100
        if st.get("volume") is not None:
            s.volume = round(st["volume"] * 100 / steps)
        tr = st.get("track")
        if tr:
            s.title = tr.get("name") or ""
            s.artist = ", ".join(tr.get("artist_names") or [])
            s.album = tr.get("album_name") or ""
            s.cover = tr.get("album_cover_url") or ""
            s.duration = (tr.get("duration") or 0) / 1000 or None
            s.set_position((tr.get("position") or 0) / 1000)

    async def command(self, action: str, position: float | None = None) -> None:
        path, body = {
            "play": ("/player/resume", None),
            "resume": ("/player/resume", None),
            "pause": ("/player/pause", None),
            "playpause": ("/player/playpause", None),
            "next": ("/player/next", None),
            "previous": ("/player/prev", None),
            "stop": ("/player/pause", None),
            "seek": ("/player/seek", {"position": int((position or 0) * 1000), "relative": False}),
        }[action]
        r = await self.http.post(f"{self.base}{path}", json=body) if body else await self.http.post(f"{self.base}{path}")
        if r.status_code >= 400:
            raise RuntimeError(f"go-librespot {path}: HTTP {r.status_code}")
        if action == "seek":
            self.state.set_position(position)


class YouTubeBridge:
    """yt-bridge (Node): pushes events to /internal/youtube, accepts control on :8098."""

    def __init__(self, settings: Settings, on_event: EventCallback, zone: str | None = None,
                 on_missing: Callable[[], Awaitable[None]] | None = None) -> None:
        root = f"http://127.0.0.1:{settings.yt_control_port}"
        # default zone keeps the 1.x routes; extra zones live under /zones/<id>
        self.base = f"{root}/zones/{zone}" if zone else root
        self.http = httpx.AsyncClient(timeout=4.0)
        self.state = BridgeState("youtube")
        self.on_event = on_event
        self.on_missing = on_missing  # called when the bridge does not know this zone (restarted)
        self.pairing_code: str | None = None
        self.senders: list[str] = []
        # 2.29.3: phone casting can be down while playback from SonosPulse still works
        self.cast_ok = True
        self.cast_error: str | None = None
        self._task: asyncio.Task | None = None
        self.last_volume_change = 0.0

    def start(self) -> None:
        self._task = asyncio.create_task(self._watch())

    def stop(self) -> None:
        if self._task:
            self._task.cancel()

    async def _watch(self) -> None:
        """Health check + resync in case a webhook got lost."""
        while True:
            try:
                r = await self.http.get(f"{self.base}/status")
                if r.status_code == 404 and self.on_missing:
                    await self.on_missing()
                    raise ValueError("zone missing in yt-bridge")
                was_online = self.state.online
                self.apply_status(r.json())
                if not was_online:
                    await self.on_event("youtube", "online")
            except (httpx.HTTPError, ValueError):
                if self.state.online:
                    self.state.online = False
                    self.state.playing = False
                    await self.on_event("youtube", "offline")
            await asyncio.sleep(5)

    def apply_status(self, st: dict) -> None:
        s = self.state
        s.online = True
        meta = st.get("meta") or {}
        s.title = meta.get("title") or ""
        s.artist = meta.get("artist") or ""
        s.album = meta.get("album") or ""
        s.cover = meta.get("cover") or ""
        s.duration = meta.get("duration") or None
        state = st.get("state")
        s.playing = state == "playing"
        s.loading = state == "loading"
        s.set_position(st.get("position"))
        vol = st.get("volume") or {}
        if vol.get("level") is not None:
            s.volume = int(vol["level"])
        self.senders = st.get("senders") or []
        s.active = bool(self.senders) or state in ("playing", "paused", "loading")
        self.pairing_code = st.get("pairingCode")
        self.cast_ok = st.get("cast", True) is not False  # older bridges do not send it
        self.cast_error = None if self.cast_ok else (st.get("castError") or "unbekannter Fehler")
        s.extra = {"client": meta.get("client"), "videoId": meta.get("videoId"), "error": st.get("error")}

    async def handle_webhook(self, payload: dict) -> None:
        event = payload.get("event", "status")
        status = payload.get("status")
        if status:
            self.apply_status(status)
        if event == "volume":
            self.last_volume_change = time.monotonic()
        await self.on_event("youtube", event)

    async def command(self, action: str, position: float | None = None) -> None:
        body = {"position": position} if action == "seek" else None
        r = await self.http.post(f"{self.base}/control/{action}", json=body or {})
        if r.status_code == 409 and action in ("next", "previous"):
            # 2.21.3: the bridge has no further / earlier song – a sentence instead of its raw answer
            raise ValueError("Kein weiterer Song" if action == "next" else "Kein vorheriger Song")
        if r.status_code >= 400:
            raise RuntimeError(f"yt-bridge {action}: HTTP {r.status_code} {r.text[:200]}")
