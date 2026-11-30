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


class SonosPulseClient:
    """Keeps the latest add-on state and sends commands."""

    def __init__(self, hass: HomeAssistant, host: str, port: int) -> None:
        self._session = async_get_clientsession(hass)
        self.base = f"http://{host}:{port}"
        self.state: dict[str, Any] = {}
        self.available = False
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
