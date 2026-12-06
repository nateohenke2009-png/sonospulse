"""
2.18: the household – who uses SonosPulse, and which extras are switched on.

Users (/data/users.json): any number of people. A user needs only a name ("Hallo, Oli");
a YouTube Music profile can be linked for their mixes. On the first start the existing
YouTube profiles become users with the SAME id, so a device that already "belongs" to a
profile (localStorage sonospulse.owner) keeps its owner.

Features (/data/features.json): one switch per optional part, for the whole household.
Everything is on by default; only switched-off ids are stored. The core (rooms, player,
groups, scenes, house) has no switch. A later slim edition = the same code with other defaults.
"""
from __future__ import annotations

import json
import logging
import re
import secrets
from pathlib import Path
from typing import Callable

log = logging.getLogger("sonospulse.household")

MAX_USERS = 50

# id -> (group, name, hint). Order = order in the app. New extras add their switch here.
FEATURES: dict[str, tuple[str, str, str]] = {
    "spotify": ("sources", "Spotify", "Spotify-Bibliothek, Suche und Reiter. In der Spotify-App bleiben die Räume als Lautsprecher sichtbar."),
    "youtube": ("sources", "YouTube Music", "Profile, Mixes, Suche und Reiter. Cast vom Handy geht weiter."),
    "video": ("sources", "YouTube (Videos)", "Normale YouTube-Videos als Ton – Geschichten, Hörspiele, Podcasts. Jede Person sieht nur ihr eigenes „Weiterhören“ und ihre Kanäle."),
    "lyrics": ("extras", "Songtexte", "Knopf „Songtext“ im Player und mitlaufende Texte im Bilderrahmen."),
    "sleep": ("extras", "Schlaf-Timer", "Mond-Knopf im Player: Musik nach X Minuten leiser werden lassen und stoppen."),
    "recap": ("extras", "Monatsrückblick", "Merkt sich, was wann wo lief, und zeigt am Monatsanfang „Dein Monat“. Aus = nichts wird gespeichert."),
    "party": ("extras", "Party-Modus", "Gäste scannen einen QR-Code und wünschen sich Songs – ohne Zugriff auf Lautstärke oder Räume."),
}


def _read(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _write(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _clean_name(name: str) -> str:
    name = re.sub(r"\s+", " ", str(name or "")).strip()[:30]
    if not name:
        raise ValueError("Bitte einen Namen eingeben")
    return name


class Users:
    def __init__(self, data_dir: str, yt_profiles: Callable[[], list[dict]]) -> None:
        self.path = Path(data_dir) / "users.json"
        self._yt_profiles = yt_profiles
        data = _read(self.path, None)
        if isinstance(data, list):
            self.items: list[dict] = [u for u in data if isinstance(u, dict) and u.get("id") and u.get("name")]
        else:
            self.items = self._from_profiles()
            if self.items:
                _write(self.path, self.items)
                log.info("users: %d taken over from the YouTube profiles", len(self.items))

    def _from_profiles(self) -> list[dict]:
        """First start of 2.18: every YouTube profile becomes a user (name = its greeting)."""
        out = []
        for p in self._yt_profiles():
            name = (p.get("greet") or p.get("name") or "").strip()[:30]
            if p.get("id") and name:
                out.append({"id": p["id"], "name": name, "yt": p["id"]})
        return out

    def list(self) -> list[dict]:
        valid = {p.get("id") for p in self._yt_profiles()}
        # a deleted YouTube profile simply unlinks (the person stays)
        return [{**u, "yt": u.get("yt") if u.get("yt") in valid else None} for u in self.items]

    def get(self, uid: str) -> dict:
        for u in self.items:
            if u["id"] == uid:
                return u
        raise KeyError(f"Benutzer {uid} unbekannt")

    def _check_yt(self, yt) -> str | None:
        yt = str(yt or "").strip() or None
        if yt and yt not in {p.get("id") for p in self._yt_profiles()}:
            raise ValueError("Dieses YouTube-Profil gibt es nicht")
        return yt

    def add(self, name: str, yt: str | None = None, uid: str | None = None) -> dict:
        name = _clean_name(name)
        if len(self.items) >= MAX_USERS:
            raise ValueError(f"Höchstens {MAX_USERS} Benutzer")
        if any(u["name"].lower() == name.lower() for u in self.items):
            raise ValueError(f"„{name}“ gibt es schon")
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:20] or "user"
        entry = {"id": uid or f"{slug}-{secrets.token_hex(3)}", "name": name, "yt": self._check_yt(yt)}
        self.items.append(entry)
        _write(self.path, self.items)
        return entry

    def update(self, uid: str, data: dict) -> dict:
        entry = self.get(uid)
        if "name" in data:
            name = _clean_name(data["name"])
            if any(u is not entry and u["name"].lower() == name.lower() for u in self.items):
                raise ValueError(f"„{name}“ gibt es schon")
            entry["name"] = name
        if "yt" in data:
            entry["yt"] = self._check_yt(data["yt"])
        _write(self.path, self.items)
        return entry

    def delete(self, uid: str) -> None:
        self.get(uid)
        self.items = [u for u in self.items if u["id"] != uid]
        _write(self.path, self.items)

    def ensure_for_profile(self, profile: dict) -> None:
        """A YouTube profile added in the YouTube tab also becomes a person (like before 2.18)."""
        pid = profile.get("id")
        if not pid or any(u.get("yt") == pid or u["id"] == pid for u in self.items):
            return
        name = (profile.get("greet") or profile.get("name") or "").strip()[:30]
        if not name:
            return
        if any(u["name"].lower() == name.lower() and not u.get("yt") for u in self.items):
            # someone with this name exists without YouTube – link instead of a second "Nate"
            next(u for u in self.items if u["name"].lower() == name.lower())["yt"] = pid
        elif not any(u["name"].lower() == name.lower() for u in self.items):
            self.items.append({"id": pid, "name": name, "yt": pid})
        _write(self.path, self.items)


class Features:
    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "features.json"
        data = _read(self.path, {})
        self.off: set[str] = {k for k, v in (data.items() if isinstance(data, dict) else []) if v is False}

    def enabled(self, fid: str) -> bool:
        return fid not in self.off

    def state(self) -> dict[str, bool]:
        return {fid: fid not in self.off for fid in FEATURES}

    def catalog(self) -> list[dict]:
        return [{"id": fid, "group": g, "name": n, "hint": h, "on": fid not in self.off}
                for fid, (g, n, h) in FEATURES.items()]

    def set(self, fid: str, on: bool) -> dict[str, bool]:
        if fid not in FEATURES:
            raise KeyError(f"Funktion {fid} unbekannt")
        if on:
            self.off.discard(fid)
        else:
            self.off.add(fid)
        _write(self.path, {k: False for k in sorted(self.off)})
        return self.state()
