"""
SonosPulse's own play queue (2.2) – may mix Spotify and YouTube Music.

Items are played one at a time on the default device (which follows the dashboard's active
group): Spotify tracks via go-librespot /player/play, YouTube songs via the bridge's direct
playback. When a track ends, the next one starts – switching the source when needed.

End-of-track detection
  * YouTube: the bridge reports "ended".
  * Spotify: go-librespot reports not_playing/stopped, or autoplay moves on to another track
    right after ours was near its end.
  * Something else starts on a source while ours was NOT near its end -> somebody took over
    (phone cast, Spotify app) -> the queue steps aside (items are kept).
"""
from __future__ import annotations

import asyncio
import json
import logging
import random
import time
import uuid
from pathlib import Path
from typing import Any, Awaitable, Callable

log = logging.getLogger("sonospulse.queue")

NEAR_END_S = 6.0
START_GRACE_S = 8.0
REPEAT_MODES = ("off", "all", "one")
MAX_SKIPS = 3  # 3.0: songs in a row that cannot play before the queue gives up
PROBLEM_S = 30  # 3.0: how long a message about a song stays in the state


class PlayQueue:
    def __init__(self, data_dir: str, start_item: Callable[[dict], Awaitable[None]],
                 pause_source: Callable[[str], Awaitable[None]], notify: Callable[[], None]) -> None:
        self.path = Path(data_dir) / "queue.json"
        self.start_item = start_item  # plays one item on its source
        self.pause_source = pause_source
        self.notify = notify
        self.items: list[dict] = []
        self.index = -1
        self.repeat = "off"
        self.shuffle = False
        self.active = False
        self.started_at = 0.0
        self.last_pos = 0.0
        self.last_dur: float | None = None
        self._lock = asyncio.Lock()
        self._gen = 0  # bumps with every started song; a newer choice wins over one still loading
        # 2.26: other music plays in the room (a Sonos favorite, a phone) – "Als Nächstes" waits behind it:
        # {"qid": first song to start, "title": what plays now}; Players starts it when that ends (or on ⏭)
        self.waiting: dict | None = None
        self.problem: dict | None = None  # 3.0: {"id", "text", "at"} – what every device of this room says
        self._launching = 0
        self._load()

    # ------------------------------------------------------------------ persistence
    def _load(self) -> None:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            self.items = [i for i in data.get("items", []) if i.get("source") in ("spotify", "youtube")]
            self.index = min(int(data.get("index", -1)), len(self.items) - 1)
            self.repeat = data.get("repeat", "off") if data.get("repeat") in REPEAT_MODES else "off"
            self.shuffle = bool(data.get("shuffle"))
        except (OSError, ValueError, TypeError):
            pass

    def _save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps({"items": self.items, "index": self.index, "repeat": self.repeat,
                                             "shuffle": self.shuffle}, ensure_ascii=False), encoding="utf-8")
        except OSError as exc:
            log.debug("queue save failed: %s", exc)

    def _changed(self) -> None:
        self._save()
        self.notify()

    @property
    def current(self) -> dict | None:
        return self.items[self.index] if 0 <= self.index < len(self.items) else None

    def snapshot(self) -> dict:
        return {"active": self.active, "index": self.index, "repeat": self.repeat, "shuffle": self.shuffle,
                "items": self.items, "waiting": self.waiting,
                "problem": {k: self.problem[k] for k in ("id", "text")}
                if self.problem and time.monotonic() - self.problem["at"] < PROBLEM_S else None}

    def _report(self, text: str) -> None:
        """3.0: a song failed on its own (nobody waits for an answer) -> say it instead of silence."""
        self.problem = {"id": uuid.uuid4().hex[:10], "text": text, "at": time.monotonic()}
        self._changed()

    @staticmethod
    def _new(items: list[dict]) -> list[dict]:
        out = []
        for it in items:
            if it.get("source") not in ("spotify", "youtube") or not it.get("ref"):
                continue
            entry = {"qid": uuid.uuid4().hex[:10], "source": it["source"], "ref": it["ref"],
                     "title": it.get("title", ""), "subtitle": it.get("subtitle", ""),
                     "cover": it.get("cover", ""), "duration": it.get("duration")}
            # 2.23: normal YouTube videos – other client, whose "Weiterhören", where to continue
            for k in ("client", "who", "start", "channel_id"):
                if it.get(k) not in (None, ""):
                    entry[k] = it[k]
            out.append(entry)
        return out

    # ------------------------------------------------------------------ editing
    async def play_now(self, items: list[dict]) -> None:
        new = self._new(items)
        if not new:
            raise ValueError("nichts zum Abspielen")
        async with self._lock:
            if self.active and self.current:
                pos = self.index + 1
                self.items[pos:pos] = new
            else:
                # 2.3.2: nothing of ours is playing -> start fresh instead of piling up old songs
                self.items, pos = new, 0
            launch = self._select(pos)
        await self._launch(*launch)

    async def play_next(self, items: list[dict]) -> None:
        new = self._new(items)
        if not new:
            raise ValueError("nichts hinzuzufügen")
        launch = None
        async with self._lock:
            pos = self.index + 1 if self.current else len(self.items)
            self.items[pos:pos] = new
            if self.active:
                self._changed()
            else:
                launch = self._select(pos)
        if launch:
            await self._launch(*launch)

    def wait_behind(self, items: list[dict], front: bool, playing_now: str) -> list[dict]:
        """2.26: other music plays in the room right now – instead of cutting it off ("Als Nächstes" used to
        start at once), the songs wait until it ends. front=True: "Als Nächstes" (before songs already waiting),
        False: "Zur Warteschlange" (behind them). Returns the new entries; nothing starts here."""
        new = self._new(items)
        if not new:
            raise ValueError("nichts hinzuzufügen")
        start = self._waiting_index()
        if start is None:
            pos = self.index + 1 if (front and self.current) else len(self.items)
        else:
            pos = start if front else len(self.items)
        self.items[pos:pos] = new
        if start is None or front:
            self.waiting = {"qid": new[0]["qid"], "title": playing_now or ""}
        log.info("queue: %d song(s) wait behind „%s“", len(new), playing_now)
        self._changed()
        return new

    def _waiting_index(self) -> int | None:
        if not self.waiting:
            return None
        return next((n for n, it in enumerate(self.items) if it["qid"] == self.waiting["qid"]), None)

    async def start_waiting(self) -> bool:
        """2.26: the music the songs waited for has ended (or ⏭) – start them."""
        async with self._lock:
            i = self._waiting_index()
            self.waiting = None
            if i is None:
                self._changed()
                return False
            launch = self._select(i)
        await self._launch(*launch)
        return True

    def cancel_waiting(self) -> None:
        if self.waiting:
            self.waiting = None
            self._changed()

    async def insert_after(self, items: list[dict], after: set[str]) -> None:
        """2.21.1 (party): new songs right after the playing one – but behind the songs in `after` that are
        still to come (earlier wishes keep their turn). Nothing of ours plays -> like add()."""
        new = self._new(items)
        if not new:
            raise ValueError("nichts hinzuzufügen")
        launch = None
        async with self._lock:
            if self.active and self.current:
                pos = self.index + 1
                for i in range(pos, len(self.items)):
                    if self.items[i]["qid"] in after:
                        pos = i + 1
                self.items[pos:pos] = new
                self._changed()
            else:
                self.items.extend(new)
                if self.active:
                    self._changed()
                else:
                    launch = self._select(len(self.items) - len(new))
        if launch:
            await self._launch(*launch)

    async def add(self, items: list[dict]) -> None:
        new = self._new(items)
        if not new:
            raise ValueError("nichts hinzuzufügen")
        launch = None
        async with self._lock:
            self.items.extend(new)
            if self.active:
                self._changed()
            else:
                launch = self._select(len(self.items) - len(new))
        if launch:
            await self._launch(*launch)

    def remove(self, qid: str) -> None:
        for i, it in enumerate(self.items):
            if it["qid"] == qid:
                if i == self.index and self.active:
                    raise ValueError("Der laufende Song kann nicht entfernt werden – mit ⏭ überspringen")
                del self.items[i]
                if self.waiting and self.waiting["qid"] == qid:  # 2.26: the next waiting song takes its turn
                    nxt = self.items[i] if i < len(self.items) else None
                    self.waiting = {**self.waiting, "qid": nxt["qid"]} if nxt else None
                if i < self.index:
                    self.index -= 1
                elif i == self.index:
                    self.index -= 1  # the playing song keeps playing; next() continues after it
                self._changed()
                return
        raise KeyError(f"unknown queue item {qid}")

    def move(self, qid: str, to: int) -> None:
        i = next((n for n, it in enumerate(self.items) if it["qid"] == qid), None)
        if i is None:
            raise KeyError(f"unknown queue item {qid}")
        to = max(0, min(int(to), len(self.items) - 1))
        cur = self.current
        item = self.items.pop(i)
        self.items.insert(to, item)
        if cur:
            self.index = self.items.index(cur)
        self._changed()

    def clear(self) -> None:
        """Remove everything except the song that is playing right now."""
        cur = self.current if self.active else None
        self.items = [cur] if cur else []
        self.index = 0 if cur else -1
        self.waiting = None
        self._changed()

    def set_repeat(self, mode: str) -> None:
        if mode not in REPEAT_MODES:
            raise ValueError(f"repeat must be one of {REPEAT_MODES}")
        self.repeat = mode
        self._changed()

    def set_shuffle(self, on: bool) -> None:
        """Shuffle the songs AFTER the current one (once, like Spotify)."""
        self.shuffle = bool(on)
        if on:
            upcoming = self.items[self.index + 1:]
            random.shuffle(upcoming)
            self.items[self.index + 1:] = upcoming
        self._changed()

    async def jump(self, qid: str) -> None:
        async with self._lock:
            i = next((n for n, it in enumerate(self.items) if it["qid"] == qid), None)
            if i is None:
                raise KeyError(f"unknown queue item {qid}")
            launch = self._select(i)
        await self._launch(*launch)

    # ------------------------------------------------------------------ playback
    def _select(self, i: int) -> tuple[dict, int]:
        """Make song i the current one (under the lock); the slow start happens in _launch."""
        self.index = i
        item = self.items[i]
        self.active = True
        self.waiting = None  # 2.26: our music plays again – nothing waits any more
        self.started_at = time.monotonic()
        self.last_pos, self.last_dur = 0.0, item.get("duration")
        self._gen += 1
        log.info("queue: %d/%d %s – %s (%s)", i + 1, len(self.items), item["title"], item["subtitle"], item["source"])
        self._changed()
        return item, self._gen

    async def _launch(self, item: dict, gen: int) -> None:
        # NOT under the lock: resolving a YouTube song can take many seconds, and picking
        # another song meanwhile must not wait for it (the bridge drops the superseded one)
        self._launching += 1
        try:
            await self.start_item(item)
        except Exception:
            if gen == self._gen:
                self.active = False
                self._changed()
            raise
        finally:
            self._launching -= 1

    async def _start(self, i: int) -> None:
        await self._launch(*self._select(i))

    def upcoming(self) -> dict | None:
        return self.items[self.index + 1] if self.index + 1 < len(self.items) else None

    async def _advance(self) -> None:
        """3.0: the song ended by itself -> next one. A song that cannot play is named and skipped;
        before, the music simply stopped there without a word."""
        for _ in range(MAX_SKIPS):
            try:
                await self.next(natural=True)
                return
            except Exception as exc:  # noqa: BLE001
                if self.active:
                    return  # somebody picked another song meanwhile
                log.warning("queue: cannot play the next song: %s", exc)
                self._report(str(exc) or "Der nächste Song lässt sich nicht abspielen")
                if self.repeat == "one":
                    return

    async def next(self, natural: bool = False) -> bool:
        async with self._lock:
            if natural and self.repeat == "one" and self.current:
                launch = self._select(self.index)
            elif self.index + 1 < len(self.items):
                launch = self._select(self.index + 1)
            elif self.repeat == "all" and self.items:
                launch = self._select(0)
            else:
                # end of the queue
                cur = self.current
                self.active = False
                self._changed()
                if cur:
                    # stop Spotify autoplay from taking over; 2.21.3: ⏭ on the last song stops too (before,
                    # the song played on while the queue said "nothing of ours plays" and ⏮ failed)
                    await self.pause_source(cur["source"])
                return False
        await self._launch(*launch)
        return True

    def still_loaded(self, state: Any) -> bool:
        """2.21.3: the queue stopped (end reached), but its last song is still loaded on the bridge ->
        ⏮ may take it back instead of asking the bridge (which knows no earlier song: HTTP 409)."""
        cur = self.current
        if not cur or state is None:
            return False
        extra = getattr(state, "extra", {}) or {}
        return (extra.get("uri") if cur["source"] == "spotify" else extra.get("videoId")) == cur["ref"]

    async def previous(self, position: float) -> None:
        async with self._lock:
            if position > 5 or self.index <= 0:
                launch = self._select(max(self.index, 0))  # restart the current song
            else:
                launch = self._select(self.index - 1)
        await self._launch(*launch)

    async def on_bridge_event(self, source: str, event: str, state: Any) -> None:
        """Called for every event of the default Spotify / YouTube bridge."""
        cur = self.current
        if not self.active or not cur:
            return
        now = time.monotonic()
        if source != cur["source"]:
            # the other source started on its own (phone cast) -> step aside
            if event in ("playing", "loading", "senderConnect") and now - self.started_at > START_GRACE_S:
                log.info("queue: %s took over – queue paused", source)
                self.active = False
                self._changed()
            return
        extra = getattr(state, "extra", {}) or {}
        ref_now = extra.get("uri") if source == "spotify" else extra.get("videoId")
        if ref_now == cur["ref"]:
            self.last_pos = state.current_position()
            self.last_dur = state.duration or self.last_dur
            near_end = bool(self.last_dur) and self.last_pos >= self.last_dur - NEAR_END_S
            if event == "error" and not self._launching:
                # the stream broke for good (the bridge already tried again); "ended" follows and moves on
                log.warning("queue: %s broke off: %s", cur["title"], extra.get("error"))
                self._report(f"„{cur['title'] or 'Der Song'}“ ist abgebrochen")
            elif source == "youtube" and event == "ended":
                await self._advance()
            elif source == "spotify" and event in ("not_playing", "stopped") and near_end:
                await self._advance()
            return
        if not ref_now or now - self.started_at < START_GRACE_S:
            return  # our start is still settling
        near_end = bool(self.last_dur) and self.last_pos >= self.last_dur - NEAR_END_S
        if near_end:
            await self._advance()  # Spotify autoplay moved on after our song -> our next song
        else:
            log.info("queue: something else plays on %s – queue paused", source)
            self.active = False
            self._changed()
