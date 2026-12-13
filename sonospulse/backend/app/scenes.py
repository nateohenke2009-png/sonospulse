"""
Persistent Verbünde and scenes (/data/scenes.json – survives add-on updates).

* Verbund (verbund=True): a "fixed room" made of several Sonos rooms, e.g. the living room
  = 2 Play:5 stereo pairs + 2 Amps. Shown as ONE card, one volume slider, a preferred
  coordinator (ideally the wired device), auto-assembled on playback start and – if
  keep_together – healed when a member drops out.
* Scene (verbund=False): a saved combination of rooms (+ volumes). One tap regroups
  exactly these rooms.
"""
from __future__ import annotations

import json
import logging
import os
import uuid
from pathlib import Path

log = logging.getLogger("sonospulse.scenes")


class SceneStore:
    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "scenes.json"
        self.items: list[dict] = []
        self._load()

    def _load(self) -> None:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            self.items = [self._normalise(x) for x in data if isinstance(x, dict) and x.get("id")]
        except FileNotFoundError:
            self.items = []
        except (OSError, ValueError) as exc:
            log.error("cannot read %s: %s", self.path, exc)
            self.items = []

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.items, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.path)

    @staticmethod
    def _cast(c) -> dict | None:
        """2.24: a Google Cast member of a Verbund – {entity, offset_ms, ratio} (a plain entity id is fine too).
        2.28: also a Sonos of another system (S2) as "sonos:<uid>"."""
        if isinstance(c, str):
            c = {"entity": c}
        if not isinstance(c, dict) or not str(c.get("entity") or "").startswith(("media_player.", "sonos:")):
            return None
        try:
            offset = max(-8000, min(8000, int(c.get("offset_ms") or 0)))
            ratio = max(0.0, min(4.0, float(c.get("ratio") if c.get("ratio") is not None else 1.0)))
        except (TypeError, ValueError):
            offset, ratio = 0, 1.0
        return {"entity": str(c["entity"]), "offset_ms": offset, "ratio": round(ratio, 3)}

    @classmethod
    def _normalise(cls, x: dict) -> dict:
        members = [str(u) for u in x.get("members") or []]
        coord = str(x.get("coordinator") or (members[0] if members else ""))
        if coord and coord not in members:
            members.insert(0, coord)
        casts = []
        if x.get("verbund"):
            for c in x.get("casts") or []:
                entry = cls._cast(c)
                if entry and all(e["entity"] != entry["entity"] for e in casts):
                    casts.append(entry)
        return {
            "id": str(x["id"]),
            "name": str(x.get("name") or "Szene")[:40],
            "verbund": bool(x.get("verbund")),
            "keep_together": bool(x.get("keep_together", x.get("verbund"))),
            # 2.17: floor plan shows only the Verbund's name (one marker instead of every speaker)
            "plan_name_only": bool(x.get("plan_name_only")) and bool(x.get("verbund")),
            "coordinator": coord,
            "members": members,
            "volumes": {str(k): int(v) for k, v in (x.get("volumes") or {}).items()},
            "casts": casts,  # 2.24: Google Cast speakers playing along (e.g. a Nest Mini)
        }

    def list(self) -> list[dict]:
        return list(self.items)

    def verbuende(self) -> list[dict]:
        return [x for x in self.items if x["verbund"]]

    def get(self, scene_id: str) -> dict:
        """By id, or by name (case-insensitive) – handy for Home Assistant automations."""
        for x in self.items:
            if x["id"] == scene_id:
                return x
        low = (scene_id or "").strip().lower()
        for x in self.items:
            if x["name"].lower() == low:
                return x
        raise KeyError(f"Szene „{scene_id}“ nicht gefunden")

    def verbund_of(self, uid: str) -> dict | None:
        for x in self.verbuende():
            if uid in x["members"]:
                return x
        return None

    def create(self, data: dict) -> dict:
        if not data.get("members"):
            raise ValueError("eine Szene braucht mindestens einen Raum")
        item = self._normalise({**data, "id": uuid.uuid4().hex[:8]})
        if item["verbund"]:
            self._check_overlap(item)
        self.items.append(item)
        self._save()
        return item

    def update(self, scene_id: str, data: dict) -> dict:
        old = self.get(scene_id)
        if isinstance(data.get("casts"), list):
            # the editor sends entity ids only – keep offset and volume balance of members that stay
            known = {c["entity"]: c for c in old.get("casts") or []}
            data = {**data, "casts": [known.get(c, c) if isinstance(c, str) else c for c in data["casts"]]}
        item = self._normalise({**old, **data, "id": scene_id})
        if item["verbund"]:
            self._check_overlap(item)
        self.items[self.items.index(old)] = item
        self._save()
        return item

    def delete(self, scene_id: str) -> None:
        self.items.remove(self.get(scene_id))
        self._save()

    def _check_overlap(self, item: dict) -> None:
        for other in self.verbuende():
            if other["id"] != item["id"] and set(other["members"]) & set(item["members"]):
                raise ValueError(f"ein Raum gehört schon zum Verbund „{other['name']}“")
            theirs = {c["entity"] for c in other.get("casts") or []}
            if other["id"] != item["id"] and theirs & {c["entity"] for c in item["casts"]}:
                raise ValueError(f"der Lautsprecher spielt schon im Verbund „{other['name']}“ mit")
