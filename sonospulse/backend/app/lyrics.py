"""Synced lyrics from LRCLIB (free, open database: https://lrclib.net)."""
from __future__ import annotations

import logging
import re
import time
from collections import OrderedDict

import httpx

log = logging.getLogger("sonospulse.lyrics")
API = "https://lrclib.net/api"
LRC_LINE = re.compile(r"^\[(\d+):(\d+(?:\.\d+)?)\](.*)$")
NOISE = re.compile(
    r"\s*[\(\[][^)\]]*(official|video|audio|lyrics?|visualizer|remaster(ed)?|hd|4k|live|mv|explicit)[^)\]]*[\)\]]",
    re.IGNORECASE)


def clean(title: str, artist: str) -> tuple[str, str]:
    """YouTube titles like 'Kings of Leon - Use Somebody (Official Video)' -> ('Use Somebody', 'Kings of Leon')."""
    t = NOISE.sub("", title or "").strip()
    a = (artist or "").split(",")[0].strip()
    if " - " in t:
        left, right = t.split(" - ", 1)
        if not a or left.lower() in a.lower() or a.lower() in left.lower():
            a, t = left.strip(), right.strip()
    t = re.split(r"\s+(feat\.?|ft\.?)\s+", t, flags=re.IGNORECASE)[0].strip()
    return t, a


def parse_lrc(text: str) -> list[list]:
    """'[01:02.50] line' -> [[62.5, 'line'], ...] sorted by time."""
    out = []
    for raw in (text or "").splitlines():
        m = LRC_LINE.match(raw.strip())
        if m:
            out.append([int(m.group(1)) * 60 + float(m.group(2)), m.group(3).strip()])
    return sorted(out, key=lambda x: x[0])


class Lyrics:
    def __init__(self) -> None:
        self.http = httpx.AsyncClient(timeout=10.0, headers={"User-Agent": "SonosPulse (https://github.com/nateohenke2009-png/sonospulse)"})
        self.cache: OrderedDict[str, tuple[float, dict]] = OrderedDict()

    async def get(self, title: str, artist: str, album: str = "", duration: float | None = None) -> dict:
        t, a = clean(title, artist)
        if not t:
            return {"found": False}
        key = f"{t}|{a}".lower()
        hit = self.cache.get(key)
        if hit and time.time() - hit[0] < 6 * 3600:
            return hit[1]
        data = None
        params = {"track_name": t, "artist_name": a}
        if album:
            params["album_name"] = album
        if duration:
            params["duration"] = int(duration)
        try:
            r = await self.http.get(f"{API}/get", params=params)
            if r.status_code == 200:
                data = r.json()
            if not data or not (data.get("syncedLyrics") or data.get("plainLyrics")):
                r = await self.http.get(f"{API}/search", params={"track_name": t, "artist_name": a})
                if r.status_code == 200:
                    results = r.json() or []
                    data = next((x for x in results if x.get("syncedLyrics")), None) or (results[0] if results else None)
        except (httpx.HTTPError, ValueError) as exc:
            log.debug("lyrics lookup failed: %s", exc)
            return {"found": False, "error": "Songtext-Dienst nicht erreichbar"}
        result = {"found": False, "title": t, "artist": a}
        if data and (data.get("syncedLyrics") or data.get("plainLyrics")):
            result = {"found": True, "title": t, "artist": a, "synced": parse_lrc(data.get("syncedLyrics") or ""),
                      "plain": data.get("plainLyrics") or "", "instrumental": bool(data.get("instrumental"))}
        self.cache[key] = (time.time(), result)
        while len(self.cache) > 200:
            self.cache.popitem(last=False)
        return result
