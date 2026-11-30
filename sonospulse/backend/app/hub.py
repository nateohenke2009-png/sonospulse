"""WebSocket fan-out: coalesces change notifications and pushes the full state when it really changed."""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Callable

from fastapi import WebSocket

log = logging.getLogger("sonospulse.hub")


class Hub:
    def __init__(self, build_state: Callable[[], dict]) -> None:
        self.build_state = build_state
        self.clients: set[WebSocket] = set()
        self._dirty = asyncio.Event()
        self._last_key: str | None = None
        self._task: asyncio.Task | None = None

    def notify(self) -> None:
        self._dirty.set()

    def start(self) -> None:
        self._task = asyncio.create_task(self._run())

    def state_message(self) -> dict:
        return {"type": "state", "data": {**self.build_state(), "server_time": int(time.time() * 1000)}}

    async def _run(self) -> None:
        while True:
            await self._dirty.wait()
            await asyncio.sleep(0.05)  # coalesce bursts (slider drags, poll results)
            self._dirty.clear()
            try:
                state = self.build_state()
            except Exception:  # noqa: BLE001
                log.exception("building state failed")
                continue
            key = json.dumps(state, sort_keys=True, default=str)
            if key == self._last_key or not self.clients:
                self._last_key = key
                continue
            self._last_key = key
            msg = json.dumps({"type": "state", "data": {**state, "server_time": int(time.time() * 1000)}},
                             default=str)
            await self._broadcast_text(msg)

    async def _broadcast_text(self, text: str) -> None:
        async def send(ws: WebSocket) -> None:
            try:
                await asyncio.wait_for(ws.send_text(text), 3)
            except Exception:  # noqa: BLE001
                self.clients.discard(ws)

        await asyncio.gather(*(send(ws) for ws in list(self.clients)))

    async def send(self, ws: WebSocket, obj: dict) -> None:
        await ws.send_text(json.dumps(obj, default=str))
