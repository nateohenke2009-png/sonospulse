"""
2.4: "Weiterhören" – what was started through SonosPulse (songs, albums, playlists, artists,
Sonos favorites), newest first, de-duplicated. Persisted to /data/history.json.

2.4 (prepared, no UI yet): HouseStore – floors of the house with an image per floor and the
position of each room on it, for the planned house view.
"""
from __future__ import annotations

import json
import logging
import re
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


MAX_IMAGE = 12 * 1024 * 1024
_IMG_NAME = re.compile(r"^[a-z0-9_-]{1,20}\.(png|jpg|webp)$")


def image_type(data: bytes) -> str | None:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


class HouseStore:
    """{"floors": [{"id", "name", "image", "rooms": {room_uid: [x, y]}}]} – x/y in 0..1 of the image.
    Floor images live in /data/house/<floor>.<png|jpg|webp>."""

    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "house.json"
        self.img_dir = Path(data_dir) / "house"

    def save_image(self, floor: str, data: bytes) -> str:
        floor = re.sub(r"[^a-z0-9_-]", "", (floor or "").lower())[:20]
        if not floor:
            raise ValueError("Stockwerk fehlt")
        if len(data) > MAX_IMAGE:
            raise ValueError("Bild ist zu groß (max. 12 MB)")
        ext = image_type(data)
        if not ext:
            raise ValueError("Bitte ein PNG-, JPG- oder WebP-Bild hochladen")
        self.img_dir.mkdir(parents=True, exist_ok=True)
        for old in self.img_dir.glob(f"{floor}.*"):
            old.unlink(missing_ok=True)
        name = f"{floor}.{ext}"
        (self.img_dir / name).write_bytes(data)
        return f"{name}?v={int(time.time())}"

    def image_path(self, name: str) -> Path:
        if not _IMG_NAME.match(name or ""):
            raise KeyError("unknown image")
        path = self.img_dir / name
        if not path.is_file():
            raise KeyError("unknown image")
        return path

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
