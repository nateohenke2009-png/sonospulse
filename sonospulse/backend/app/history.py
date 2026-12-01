"""
2.4: "Weiterhören" – what was started through SonosPulse (songs, albums, playlists, artists,
Sonos favorites), newest first, de-duplicated. Persisted to /data/history.json.

2.4 (prepared, no UI yet): HouseStore – floors of the house with an image per floor and the
position of each room on it, for the planned house view.
"""
from __future__ import annotations

import json
import logging
import time
from pathlib import Path

log = logging.getLogger("sonospulse.history")

MAX_ENTRIES = 24
_FIELDS = ("service", "kind", "id", "title", "subtitle", "cover", "profile")


class History:
    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "history.json"
        try:
            self.items: list[dict] = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.items = []

    def add(self, item: dict | None) -> None:
        if not item or not item.get("id") or not item.get("title") or not item.get("service"):
            return
        entry = {k: item[k] for k in _FIELDS if item.get(k) not in (None, "")}
        entry["at"] = int(time.time())
        key = (entry["service"], entry.get("kind"), entry["id"])
        self.items = [entry] + [i for i in self.items if (i.get("service"), i.get("kind"), i.get("id")) != key]
        self.items = self.items[:MAX_ENTRIES]
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(self.items, ensure_ascii=False), encoding="utf-8")
        except OSError as exc:
            log.debug("history save failed: %s", exc)

    def list(self) -> list[dict]:
        return self.items


class HouseStore:
    """{"floors": [{"id", "name", "image", "rooms": {room_uid: [x, y]}}]} – x/y in 0..1 of the image."""

    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "house.json"

    def get(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return data if isinstance(data.get("floors"), list) else {"floors": []}
        except (OSError, ValueError, AttributeError):
            return {"floors": []}

    def put(self, data: dict) -> dict:
        floors = []
        for f in (data or {}).get("floors", [])[:8]:
            if not isinstance(f, dict) or not f.get("id"):
                continue
            rooms = {}
            for uid, pos in (f.get("rooms") or {}).items():
                try:
                    x, y = float(pos[0]), float(pos[1])
                except (TypeError, ValueError, IndexError):
                    continue
                rooms[str(uid)] = [min(max(x, 0.0), 1.0), min(max(y, 0.0), 1.0)]
            floors.append({"id": str(f["id"])[:20], "name": str(f.get("name") or f["id"])[:30],
                           "image": str(f.get("image") or "")[:200], "rooms": rooms})
        out = {"floors": floors}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
        return out
