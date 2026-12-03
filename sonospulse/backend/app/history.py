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


USAGE_HALF_LIFE_S = 14 * 86400  # 2.16: old habits fade – after two weeks a minute counts half
USAGE_START_BONUS = 5.0  # a fresh start counts like 5 minutes, so short sessions matter too
USAGE_SAVE_S = 300


class Usage:
    """2.16: how much each room is used (minutes of music, fading over time).

    `observe()` is called about once a minute with the speakers that play right now. The UI sorts
    rooms by it: playing rooms first, then the ones used most."""

    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "usage.json"
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            self.scores: dict[str, float] = {str(k): float(v) for k, v in raw.get("scores", {}).items()}
            self.at = float(raw.get("at") or time.time())
        except (OSError, ValueError, AttributeError, TypeError):
            self.scores, self.at = {}, time.time()
        self._last: tuple[float, set[str]] | None = None  # (time, playing) of the previous sample
        self._saved = time.monotonic()

    def _decay(self, now: float) -> None:
        dt = now - self.at
        if dt <= 0:
            return
        f = 0.5 ** (dt / USAGE_HALF_LIFE_S)
        self.scores = {k: v * f for k, v in self.scores.items() if v * f >= 0.05}
        self.at = now

    def observe(self, playing: set[str], now: float | None = None) -> None:
        now = time.time() if now is None else now
        self._decay(now)
        if self._last:
            last_t, last_playing = self._last
            minutes = min(max(now - last_t, 0), 300) / 60  # a gap (restart, sleep) counts 5 min at most
            for uid in last_playing & playing:
                self.scores[uid] = self.scores.get(uid, 0.0) + minutes
            new = playing - last_playing
        else:
            new = set()  # first sample after a start: don't count music that was already on as a new start
        for uid in new:
            self.scores[uid] = self.scores.get(uid, 0.0) + USAGE_START_BONUS
        self._last = (now, set(playing))
        if new or time.monotonic() - self._saved > USAGE_SAVE_S:
            self.save()

    def save(self) -> None:
        self._saved = time.monotonic()
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps({"at": self.at, "scores": self.scores}), encoding="utf-8")
        except OSError as exc:
            log.debug("usage save failed: %s", exc)

    def snapshot(self) -> dict[str, float]:
        return {k: round(v, 1) for k, v in self.scores.items()}


def playing_speakers(groups: list[dict], views: dict) -> set[str]:
    """Speakers that really play music right now (not our silent stream, not paused)."""
    out: set[str] = set()
    for g in groups:
        np = (views.get(g["id"]) or {}).get("now_playing") or {}
        if np.get("playing") and np.get("title"):
            out.update(g.get("members") or [])
    return out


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


def _pt(p) -> list | None:
    try:
        x, y = float(p[0]), float(p[1])
    except (TypeError, ValueError, IndexError):
        return None
    if x != x or y != y:  # NaN
        return None
    return [round(min(max(x, 0.0), 1.0), 4), round(min(max(y, 0.0), 1.0), 4)]


def _plan(f: dict) -> dict:
    """2.13: the drawn floor plan – format, room areas (polygons), walls, picture as a template."""
    out: dict = {}
    try:
        ratio = float(f.get("ratio") or 0)
    except (TypeError, ValueError):
        ratio = 0.0
    if 0.25 <= ratio <= 4:
        out["ratio"] = round(ratio, 4)
    if f.get("hide_image"):
        out["hide_image"] = True
    areas = []
    for a in (f.get("areas") or [])[:60]:
        if not isinstance(a, dict):
            continue
        pts = [p for p in (_pt(p) for p in (a.get("pts") or [])[:40]) if p]
        if len(pts) < 3:
            continue
        areas.append({"id": str(a.get("id") or f"a{len(areas)}")[:20], "uid": str(a.get("uid") or "")[:60],
                      "name": str(a.get("name") or "")[:30], "pts": pts})
    if areas:
        out["areas"] = areas
    walls = []
    for w in (f.get("walls") or [])[:300]:
        a, b = _pt((w or [None])[:2]), _pt((w or [None] * 4)[2:4])
        if a and b and a != b:
            walls.append(a + b)
    if walls:
        out["walls"] = walls
    return out


class HouseStore:
    """{"floors": [{"id", "name", "image", "rooms": {room_uid: [x, y]}}]} – x/y in 0..1 of the image.
    2.13 (optional per floor): "ratio" (width/height), "hide_image", "areas": [{id, uid, name, pts: [[x, y], …]}],
    "walls": [[x1, y1, x2, y2], …] – all in 0..1 of the floor.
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
                           "image": str(f.get("image") or "")[:200], "rooms": rooms, **_plan(f)})
        out = {"floors": floors}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
        return out
