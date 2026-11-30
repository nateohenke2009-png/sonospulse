"""
Cover-art proxy (./api/art?url=...).

Needed because Sonos art lives on http://<speaker>:1400 (mixed content under HTTPS ingress)
and because same-origin images let the UI sample the dominant colour via <canvas>.
SSRF guard: private/loopback targets are only allowed for known Sonos speaker IPs.
"""
from __future__ import annotations

import asyncio
import ipaddress
import socket
import time
from collections import OrderedDict
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException
from fastapi.responses import Response

MAX_BYTES = 5 * 1024 * 1024
CACHE_ENTRIES = 160
CACHE_TTL = 6 * 3600


class ArtProxy:
    def __init__(self, allowed_private_ips) -> None:
        self.allowed_private_ips = allowed_private_ips  # callable -> set[str]
        self.http = httpx.AsyncClient(timeout=6.0, follow_redirects=False,
                                      headers={"User-Agent": "SonosPulse/1.0"})
        self.cache: OrderedDict[str, tuple[float, str, bytes]] = OrderedDict()

    async def _check_target(self, url: str) -> None:
        p = urlparse(url)
        if p.scheme not in ("http", "https") or not p.hostname:
            raise HTTPException(400, "invalid url")
        host = p.hostname
        try:
            infos = await asyncio.get_running_loop().run_in_executor(
                None, lambda: socket.getaddrinfo(host, p.port or (443 if p.scheme == "https" else 80))
            )
        except socket.gaierror as exc:
            raise HTTPException(502, "cannot resolve host") from exc
        allowed = self.allowed_private_ips()
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved) and str(ip) not in allowed:
                raise HTTPException(403, "target not allowed")

    async def fetch(self, url: str) -> Response:
        hit = self.cache.get(url)
        if hit and time.time() - hit[0] < CACHE_TTL:
            self.cache.move_to_end(url)
            return self._response(hit[1], hit[2])
        await self._check_target(url)
        current = url
        for _ in range(3):  # follow redirects manually so every hop is checked
            try:
                async with self.http.stream("GET", current) as r:
                    if r.is_redirect and "location" in r.headers:
                        current = str(r.url.join(r.headers["location"]))
                        await self._check_target(current)
                        continue
                    if r.status_code != 200:
                        raise HTTPException(502, f"upstream {r.status_code}")
                    ctype = r.headers.get("content-type", "image/jpeg").split(";")[0]
                    if not ctype.startswith("image/"):
                        raise HTTPException(415, "not an image")
                    body = bytearray()
                    async for chunk in r.aiter_bytes():
                        body += chunk
                        if len(body) > MAX_BYTES:
                            raise HTTPException(413, "image too large")
            except httpx.HTTPError as exc:
                raise HTTPException(502, "upstream error") from exc
            data = bytes(body)
            self.cache[url] = (time.time(), ctype, data)
            while len(self.cache) > CACHE_ENTRIES:
                self.cache.popitem(last=False)
            return self._response(ctype, data)
        raise HTTPException(502, "too many redirects")

    @staticmethod
    def _response(ctype: str, data: bytes) -> Response:
        return Response(content=data, media_type=ctype, headers={"Cache-Control": "public, max-age=86400"})
