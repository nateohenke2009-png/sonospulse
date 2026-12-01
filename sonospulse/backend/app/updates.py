"""
2.6.3: "Nach Updates suchen" – is a newer SonosPulse published on GitHub?

Reads the version from the add-on's config.yaml on the main branch (GitHub API, not the raw CDN,
which can serve a stale copy for minutes after a release) and compares it with the running one.
The result is cached for 5 minutes; a tap on the button may refresh it every 30 seconds.
"""
from __future__ import annotations

import logging
import os
import re
import time

import httpx

log = logging.getLogger("sonospulse.updates")

REPO = os.environ.get("SONOSPULSE_REPO", "nateohenke2009-png/sonospulse")
CONFIG_PATH = "sonospulse/config.yaml"
CACHE_S = 300
FORCE_MIN_S = 30

_cache: dict = {}


def parse_version(v: str | None) -> tuple[int, int, int] | None:
    m = re.match(r"^\s*v?(\d+)\.(\d+)\.(\d+)", v or "")
    return tuple(int(x) for x in m.groups()) if m else None


def is_newer(latest: str | None, current: str | None) -> bool | None:
    """True/False, or None when one side is not a version (e.g. a "dev" build)."""
    a, b = parse_version(latest), parse_version(current)
    if not a or not b:
        return None
    return a > b


def current_version() -> str:
    return os.environ.get("SONOSPULSE_VERSION") or "dev"


async def check(http: httpx.AsyncClient, force: bool = False) -> dict:
    now = time.time()
    age = now - _cache.get("at", 0)
    if _cache and (age < CACHE_S and not force or age < FORCE_MIN_S):
        return _cache["result"]
    cur = current_version()
    result = {"current": cur, "latest": None, "update": None, "error": None, "checked_at": int(now)}
    try:
        r = await http.get(
            f"https://api.github.com/repos/{REPO}/contents/{CONFIG_PATH}",
            params={"ref": "main"},
            headers={"accept": "application/vnd.github.raw+json", "user-agent": "SonosPulse"},
            timeout=10.0,
        )
        r.raise_for_status()
        m = re.search(r'^version:\s*"?([0-9][^"\s]*)"?', r.text, re.M)
        if not m:
            raise ValueError("keine Versionsangabe gefunden")
        result["latest"] = m.group(1)
        result["update"] = is_newer(result["latest"], cur)
    except Exception as exc:  # noqa: BLE001 – offline, rate limit, …: say so, never fail the page
        log.info("update check failed: %s", exc)
        result["error"] = f"GitHub nicht erreichbar ({str(exc)[:80]})"
    _cache.update(at=now, result=result)
    return result
