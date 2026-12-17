"""
2.21: listening diary + monthly recap ("Dein November").

Every few seconds main.py hands over what plays in each group. A song counts once it ran 30 s;
a short pause (up to 10 min) of the same song does not count it twice. Who listened = the user
whose device started the music in that group (header X-SonosPulse-User, see main.py), else nobody
(Spotify app, Cast, the Sonos app). One JSON line per song in /data/diary/YYYY-MM.jsonl.
"""
from __future__ import annotations

import json
import logging
import re
import time
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

log = logging.getLogger("sonospulse.diary")

MIN_SECONDS = 30  # shorter = skipped, not listened
PAUSE_KEEP = 600  # a paused song that resumes within 10 min is the same listen
CLAIM_HOURS = 8  # a user "owns" the music of a group this long after starting it
MAX_STEP = 30  # never count more than this between two ticks (server asleep, slow poll)
_DEVICE_ID = re.compile(r"^RINCON_[0-9A-F]{12,}$", re.I)  # a Sonos device id, never a song


def _key(title: str, artist: str) -> str:
    return f"{title.strip().lower()}|{artist.strip().lower()}"


class Diary:
    def __init__(self, data_dir: str) -> None:
        self.dir = Path(data_dir) / "diary"
        self.current: dict[str, dict] = {}  # coordinator -> running listen
        self.claims: dict[str, tuple[str, float]] = {}  # coordinator -> (user id, since)

    # ------------------------------------------------------------------ recording
    def claim(self, coord: str | None, user: str | None, now: float | None = None) -> None:
        """A user's device started music in this group (play, favourite, wish …)."""
        if not coord:
            return
        if user:
            self.claims[coord] = (str(user)[:40], now or time.time())
        else:
            self.claims.pop(coord, None)
        cur = self.current.get(coord)
        if cur and cur["secs"] < MIN_SECONDS:  # the song that is starting right now belongs to them
            cur["user"] = user or None

    def _user(self, coord: str, now: float) -> str | None:
        c = self.claims.get(coord)
        if c and now - c[1] < CLAIM_HOURS * 3600:
            return c[0]
        return None

    def observe(self, playing: list[dict], now: float | None = None) -> None:
        """playing: [{coord, title, artist, album?, cover?, service?, rooms: [names]}] – the groups playing right now."""
        now = now or time.time()
        seen = set()
        for p in playing:
            coord, title = p.get("coord"), (p.get("title") or "").strip()
            if not coord or not title:
                continue
            seen.add(coord)
            key = _key(title, p.get("artist") or "")
            cur = self.current.get(coord)
            if cur and cur["key"] == key:
                if not cur.pop("paused", False):  # the first tick after a pause only restarts the clock
                    cur["secs"] += max(0.0, min(MAX_STEP, now - cur["last"]))
                cur["last"] = now
                cur["rooms"] = p.get("rooms") or cur["rooms"]
                continue
            if cur:
                self._flush(cur)
            self.current[coord] = {
                "key": key, "start": now, "last": now, "secs": 0.0, "title": title[:200],
                "artist": (p.get("artist") or "")[:200], "album": (p.get("album") or "")[:200],
                "cover": (p.get("cover") or "")[:500], "service": p.get("service") or "",
                "rooms": list(p.get("rooms") or [])[:12], "user": self._user(coord, now),
            }
        for coord in list(self.current):
            if coord in seen:
                continue
            cur = self.current[coord]
            if now - cur["last"] > PAUSE_KEEP:
                self._flush(cur)
                del self.current[coord]
            else:
                cur["paused"] = True
                cur["last"] = now  # paused time is not listening time

    def flush_all(self) -> None:
        for cur in self.current.values():
            self._flush(cur)
        self.current.clear()

    def _flush(self, cur: dict) -> None:
        if cur["secs"] < MIN_SECONDS:
            return
        entry = {"t": int(cur["start"]), "d": int(cur["secs"]), "title": cur["title"], "artist": cur["artist"],
                 "rooms": cur["rooms"]}
        for k in ("album", "cover", "service", "user"):
            if cur.get(k):
                entry[k] = cur[k]
        path = self.dir / f"{datetime.fromtimestamp(cur['start']).strftime('%Y-%m')}.jsonl"
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
        except OSError as exc:
            log.warning("diary write failed: %s", exc)

    # ------------------------------------------------------------------ reading
    def months(self) -> list[str]:
        if not self.dir.exists():
            return []
        return sorted((p.stem for p in self.dir.glob("*.jsonl")), reverse=True)

    def entries(self, month: str) -> list[dict]:
        if len(month) != 7 or month[4] != "-" or not month.replace("-", "").isdigit():
            raise ValueError("Monat bitte als JJJJ-MM")
        path = self.dir / f"{month}.jsonl"
        out = []
        try:
            for line in path.read_text(encoding="utf-8").splitlines():
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if _DEVICE_ID.match(str(e.get("title") or "")):
                    continue  # 2.29.4: a soundbar's TV, written before 2.29.1 with its device id as title – no music
                out.append(e)
        except OSError:
            pass
        # songs still running count too (the recap of the running month is live)
        for cur in self.current.values():
            if cur["secs"] >= MIN_SECONDS and datetime.fromtimestamp(cur["start"]).strftime("%Y-%m") == month:
                out.append({"t": int(cur["start"]), "d": int(cur["secs"]), "title": cur["title"], "artist": cur["artist"],
                            "album": cur.get("album"), "cover": cur.get("cover"), "rooms": cur["rooms"], "user": cur.get("user")})
        return out

    def recap(self, month: str, user: str | None = None) -> dict:
        all_entries = self.entries(month)
        users = sorted({e["user"] for e in all_entries if e.get("user")})
        es = [e for e in all_entries if not user or e.get("user") == user]
        secs = sum(e["d"] for e in es)
        songs: dict[str, dict] = {}
        artists: Counter = Counter()
        rooms: Counter = Counter()
        hours = [0] * 24
        weekdays = [0] * 7
        days: Counter = Counter()
        for e in es:
            k = _key(e["title"], e.get("artist") or "")
            s = songs.setdefault(k, {"title": e["title"], "artist": e.get("artist") or "", "cover": "", "plays": 0, "secs": 0})
            s["plays"] += 1
            s["secs"] += e["d"]
            if e.get("cover"):
                s["cover"] = e["cover"]
            for a in (e.get("artist") or "").replace(" & ", ", ").split(", "):
                if a.strip():
                    artists[a.strip()] += e["d"]
            for r in e.get("rooms") or []:
                rooms[r] += e["d"]
            dt = datetime.fromtimestamp(e["t"])
            hours[dt.hour] += e["d"]
            weekdays[dt.weekday()] += e["d"]
            days[dt.day] += e["d"]
        top = sorted(songs.values(), key=lambda s: (-s["plays"], -s["secs"]))[:10]
        best_day = max(days.items(), key=lambda kv: kv[1]) if days else None
        return {
            "month": month,
            "user": user,
            "users": users,
            "minutes": round(secs / 60),
            "plays": len(es),
            "songs": len(songs),
            "artists_count": len(artists),
            "top_songs": top,
            "top_artists": [{"name": n, "minutes": round(s / 60)} for n, s in artists.most_common(5)],
            "rooms": [{"name": n, "minutes": round(s / 60)} for n, s in rooms.most_common(6)],
            "hours": [round(h / 60) for h in hours],
            "weekdays": [round(w / 60) for w in weekdays],
            "days_active": len(days),
            "best_day": {"day": best_day[0], "minutes": round(best_day[1] / 60)} if best_day else None,
        }


def default_month(now: float | None = None) -> str:
    """In the first week the recap shows the month that just ended, afterwards the running one."""
    d = datetime.fromtimestamp(now or time.time())
    if d.day <= 7:
        y, m = (d.year, d.month - 1) if d.month > 1 else (d.year - 1, 12)
        return f"{y:04d}-{m:02d}"
    return d.strftime("%Y-%m")


def group_listening(state: dict) -> list[dict]:
    """What really plays per group – the same rules as frontend lib/groups.js groupNow()."""
    names = {s["uid"]: s["name"] for s in state.get("speakers", [])}
    speakers = {s["uid"]: s for s in state.get("speakers", [])}
    on = (state.get("server") or {}).get("streaming_on")
    out = []
    for g in state.get("groups", []):
        view = (state.get("views") or {}).get(g["id"]) or {}
        np = None
        if view.get("player") and view.get("now_playing"):
            v = view["now_playing"]
            if v.get("playing") and v.get("title"):
                np = v
        elif not g.get("zoneName") and on and (g["id"] == on or on in g.get("members", [])):
            v = state.get("now_playing") or {}
            if state.get("source") in ("spotify", "youtube") and v.get("playing") and v.get("title"):
                np = {**v, "service": v.get("service") or state.get("source")}
        else:
            t = g.get("track") or {}
            # 2.29.1: the TV of a soundbar is no music (not in the recap, nobody plays along with it)
            if g.get("transport") == "PLAYING" and t.get("title") and t.get("title") != "SonosPulse" and not t.get("tv"):
                np = t
        if np:
            out.append({"coord": g["id"], "title": np.get("title"), "artist": np.get("artist") or "",
                        "album": np.get("album") or "", "cover": np.get("cover") or "",
                        "service": np.get("service") or np.get("source") or "",
                        "rooms": [names.get(u, u) for u in g.get("members", [])],
                        # 2.21.2: every room muted or at 0 – plays, but nobody hears it (not for the recap)
                        "silent": all(speakers.get(u, {}).get("muted") or not speakers.get(u, {}).get("volume")
                                      for u in g.get("members", []))})
    return out
