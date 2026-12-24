"""
2.29: rooms of two Sonos systems play together – through SonosPulse (S1 + an S2 home theater).

Sonos never groups an S1 room with an S2 room. When such a room is „dazugeschaltet“, it becomes a *guest* of the
group: SonosPulse sends it the same stream the group plays (later by its offset if it runs ahead), its volume follows
the group (turned up or down on its own, that becomes its new balance – the ratio) and it follows mute. When the
group's SonosPulse music ends (stopped, or only silence for a while) the guest stops too.
Only SonosPulse music travels this way (Spotify, YouTube, YouTube Music, the queue) – not Sonos favorites or radio.

The TV comes first: while the guest's TV plays (Playbase / Beam / Arc TV input) SonosPulse sends it nothing at all –
no music, no stop, no volume. Once the TV is off and the group plays, the guest joins again by itself.
3.0.2: a room whose TV plays cannot be added at all (link refuses), it stays exactly as it is.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from pathlib import Path
from typing import Callable

from .sonos import TvPlaying

log = logging.getLogger("sonospulse.links")

TICK_S = 1.0
STOP_AFTER_S = 5.0  # the group's stream gone this long -> the guest stops
QUIET_STOP_S = 30.0  # only SonosPulse's silence for this long -> the guest stops
RETRY_S = 20.0  # the guest did not take the stream -> try again after
OWN_VOLUME_GRACE_S = 4.0  # the poll may still show the old volume right after we set it
MAX_OFFSET_MS = 8000
MAX_RATIO = 4.0


def _delay_of(uri: str) -> int:
    try:
        return int(uri.split("delay=", 1)[1].split("&", 1)[0]) if "delay=" in uri else 0
    except ValueError:
        return 0


class SystemLinks:
    def __init__(self, settings, sonos, router, notify: Callable[[], None]) -> None:
        self.settings, self.sonos, self.router, self.notify = settings, sonos, router, notify
        self.links: dict[str, str] = {}  # guest room -> host room (the guest follows the host's group)
        self.offsets: dict[str, int] = {}  # guest room -> ms (+ = guest later, - = the group later); kept
        self.ratios: dict[str, float] = {}  # guest room -> its volume / the group's volume
        self.status: dict[str, str] = {}  # guest -> playing / starting / waiting / tv / offline
        # real music in a group (not the silent stream SonosPulse holds after a pause) – main.py wires it up
        self.music_on: Callable[[str], bool] = lambda _coord: True
        self._want: dict[str, str] = {}
        self._lost: dict[str, float] = {}
        self._quiet: dict[str, float] = {}
        self._heard: set[str] = set()
        self._last_play: dict[str, float] = {}
        self._sent: dict[str, tuple[int, float]] = {}
        self._we_muted: set[str] = set()
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._file = Path(settings.data_dir) / "links.json"
        self._load()

    # ------------------------------------------------------------------ storage
    def _load(self) -> None:
        try:
            data = json.loads(self._file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        self.links = {str(k): str(v) for k, v in (data.get("links") or {}).items()}
        self.offsets = {str(k): int(v) for k, v in (data.get("offsets") or {}).items()}
        self.ratios = {str(k): float(v) for k, v in (data.get("ratios") or {}).items()}

    def _save(self) -> None:
        try:
            self._file.parent.mkdir(parents=True, exist_ok=True)
            self._file.write_text(json.dumps({"links": self.links, "offsets": self.offsets, "ratios": self.ratios}),
                                  encoding="utf-8")
        except OSError as exc:
            log.warning("links not saved: %s", exc)

    # ------------------------------------------------------------------ loop
    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    async def _loop(self) -> None:
        while True:
            await asyncio.sleep(TICK_S)
            if not self.links:
                continue
            try:
                await self.tick()
            except Exception:  # noqa: BLE001 – the loop must survive anything
                log.exception("links tick failed")

    # ------------------------------------------------------------------ helpers
    @property
    def _marker(self) -> str:
        return f":{self.settings.stream_port}/"

    def _group(self, uid: str):
        sp = self.sonos.speakers.get(uid)
        return self.sonos.groups.get(sp.group) if sp else None

    def _lead(self, uid: str) -> str:
        sp = self.sonos.speakers.get(uid)
        return (sp.group or uid) if sp else uid

    def guest_for(self, uid: str) -> str | None:
        """The guest this room belongs to (the guest itself or a room grouped with it in its own system)."""
        if uid in self.links:
            return uid
        sp = self.sonos.speakers.get(uid)
        for guest in self.links:
            g = self.sonos.speakers.get(guest)
            if sp and g and sp.group and g.group == sp.group:
                return guest
        return None

    def linked_to(self, uid: str) -> str | None:
        """The group (coordinator) this room plays along with – None if it does not."""
        guest = self.guest_for(uid)
        g = self._group(self.links[guest]) if guest else None
        return g.id if g else None

    def guests_of(self, coord: str) -> list[str]:
        out = []
        for guest, host in self.links.items():
            g = self._group(host)
            if g is not None and g.id == coord:
                out.append(guest)
        return out

    def host_delay(self, coord: str) -> int:
        """Extra delay (ms) for the host group's own stream: a guest that lags behind (negative offset)."""
        delay = 0
        for guest in self.guests_of(coord):
            delay = max(delay, -int(self.offsets.get(guest, 0)))
        return max(0, min(MAX_OFFSET_MS, delay))

    def _stream(self, g) -> tuple[str, str, int] | None:
        """(uri without delay, path, delay) of the SonosPulse stream the group plays now – None if none of ours."""
        if not g or g.transport != "PLAYING" or self._marker not in (g.uri or ""):
            return None
        base = g.uri.split("?", 1)[0]
        return base, "/" + base.split(self._marker, 1)[1], _delay_of(g.uri)

    def _is_quiet(self, guest: str, coord: str, now: float) -> bool:
        try:
            on = bool(self.music_on(coord))
        except Exception:  # noqa: BLE001
            on = True
        if on:
            self._heard.add(guest)
            self._quiet.pop(guest, None)
            return False
        if guest not in self._heard:
            return False
        return now - self._quiet.setdefault(guest, now) >= QUIET_STOP_S

    def _muted(self, g) -> bool:
        sps = [self.sonos.speakers[u] for u in (g.members if g else []) if u in self.sonos.speakers]
        return bool(sps) and all(sp.muted for sp in sps)

    def _target(self, guest: str, hg) -> int:
        return max(0, min(100, round(self.sonos.group_volume(hg.id) * self.ratios.get(guest, 1.0))))

    def _set_volume(self, guest: str, lead: str, value: int) -> None:
        g = self.sonos.groups.get(lead)
        if g and len(g.members) > 1:
            self.sonos.set_group_volume(lead, value)
        else:
            self.sonos.set_volume(guest, value)
        self._sent[guest] = (value, time.monotonic())

    async def _set_mute(self, lead: str, on: bool) -> None:
        g = self.sonos.groups.get(lead)
        for uid in (g.members if g else [lead]):
            with contextlib.suppress(Exception):
                await self.sonos.set_mute(uid, on)

    # ------------------------------------------------------------------ the rules
    async def tick(self) -> None:
        async with self._lock:
            await self._tick()

    async def _tick(self) -> None:
        now = time.monotonic()
        changed = False
        for guest, host in list(self.links.items()):
            sp, hs = self.sonos.speakers.get(guest), self.sonos.speakers.get(host)
            if sp is None or hs is None:
                changed |= self._set_status(guest, "offline")
                continue
            if self.sonos.same_system(guest, host):  # now in the same Sonos system -> normal grouping instead
                log.info("%s is in the same Sonos system as %s now – link ended", sp.name, hs.name)
                self._forget(guest)
                changed = True
                continue
            lead = self._lead(guest)
            if self.sonos.tv_on(guest):  # the TV comes first: nothing at all from SonosPulse
                if self._set_status(guest, "tv"):
                    log.info("%s: TV plays – SonosPulse sends nothing there", sp.name)
                    changed = True
                self._want.pop(guest, None)
                self._lost.pop(guest, None)
                continue
            hg = self._group(host)
            stream = self._stream(hg)
            if stream and self._is_quiet(guest, hg.id, now):
                stream = None
            elif not stream:
                self._heard.discard(guest)
                self._quiet.pop(guest, None)
            gg = self.sonos.groups.get(lead)
            cur = (gg.uri or "") if gg else ""
            if stream:
                base, _path, host_delay = stream
                want = self.sonos.with_delay(base, max(0, min(MAX_OFFSET_MS, host_delay + self.offsets.get(guest, 0))))
                self._lost.pop(guest, None)
                playing = bool(gg and cur == want and gg.transport == "PLAYING")
                if not playing:
                    fresh = want != self._want.get(guest)
                    foreign = bool(gg and gg.transport == "PLAYING" and cur and self._marker not in cur)
                    if fresh or (not foreign and now - self._last_play.get(guest, 0) > RETRY_S):
                        await self._play(guest, lead, hg, want)
                        changed = True
                self._want[guest] = want
                changed |= self._set_status(guest, "playing" if playing else "starting")
                if playing:
                    await self._sync(guest, lead, hg, now)
            else:
                changed |= self._set_status(guest, "waiting")
                if self._want.get(guest):
                    if now - self._lost.setdefault(guest, now) >= STOP_AFTER_S:
                        await self._stop(guest, lead, self._want[guest])
                        self._want.pop(guest, None)
                        self._lost.pop(guest, None)
                        changed = True
        if changed:
            self.notify()

    def _set_status(self, guest: str, status: str) -> bool:
        old = self.status.get(guest)
        self.status[guest] = status
        return old != status

    async def _play(self, guest: str, lead: str, hg, uri: str) -> None:
        self._last_play[guest] = time.monotonic()
        name = self.sonos.speakers[guest].name
        try:
            await self.sonos.refuse_tv(guest)  # 3.0.2: before the volume – the TV may have started since the last poll
            self._set_volume(guest, lead, self._target(guest, hg))
            # 2.29.4: muted on its own already -> it stays the guest's mute (not unmuted again when the music ends)
            if self._muted(hg) and not self._muted(self.sonos.groups.get(lead)):
                await self._set_mute(lead, True)
                self._we_muted.add(guest)
            await self.sonos.play_guest(lead, uri)
            log.info("%s plays along with %s (%s)", name, hg.id, uri)
        except TvPlaying:
            self._set_status(guest, "tv")
        except Exception as exc:  # noqa: BLE001
            log.warning("%s: could not start the stream: %s", name, exc)

    async def _stop(self, guest: str, lead: str, want: str) -> None:
        """Stop the guest – only if it still plays exactly our stream (never the TV, never its own music)."""
        if self.sonos.tv_on(guest) or self._marker not in want:
            return
        path = "/" + want.split(self._marker, 1)[1].split("?", 1)[0]
        try:
            if await self.sonos.stop_if_uri(lead, path):
                log.info("%s stopped (no SonosPulse music in its group any more)", self.sonos.speakers[guest].name)
        except Exception as exc:  # noqa: BLE001
            log.warning("%s: stop failed: %s", guest, exc)
        if guest in self._we_muted:
            self._we_muted.discard(guest)
            await self._set_mute(lead, False)

    async def _sync(self, guest: str, lead: str, hg, now: float) -> None:
        hv, gv = self.sonos.group_volume(hg.id), self.sonos.group_volume(lead)
        sent = self._sent.get(guest)
        recent = bool(sent and now - sent[1] < OWN_VOLUME_GRACE_S)
        if sent and not recent and abs(gv - sent[0]) > 1 and hv > 0:
            if await self.sonos.tv_now(guest):
                # 3.0.3: the Playbase fades its TV in (10 -> 0 -> 10, seen live) – nobody turned the room down
                return
            # turned up/down on its own (slider, Sonos app, TV remote) -> that is the new balance
            self.ratios[guest] = round(max(0.0, min(MAX_RATIO, gv / hv)), 3)
            self._sent[guest] = (gv, now)
            self._save()
            log.info("%s: own volume -> ratio %.2f", guest, self.ratios[guest])
        else:
            target = self._target(guest, hg)
            if abs(gv - target) >= 1 and not (recent and sent and sent[0] == target):
                if await self.sonos.tv_now(guest):  # 3.0.2: switched on since the last poll – hands off
                    return
                self._set_volume(guest, lead, target)
        gg = self.sonos.groups.get(lead)
        if self._muted(hg) and not self._muted(gg):
            await self._set_mute(lead, True)
            self._we_muted.add(guest)
        elif not self._muted(hg) and self._muted(gg) and guest in self._we_muted:
            await self._set_mute(lead, False)
            self._we_muted.discard(guest)

    # ------------------------------------------------------------------ commands
    async def link(self, uid: str, coord: str) -> None:
        """Dazuschalten across Sonos systems: `uid` (and the rooms grouped with it) plays along with `coord`."""
        if uid not in self.sonos.speakers or coord not in self.sonos.speakers:
            raise KeyError(f"unknown room {uid if uid not in self.sonos.speakers else coord}")
        if self.sonos.same_system(uid, coord):
            raise ValueError("same Sonos system – group normally")
        if self.guest_for(coord):
            raise ValueError(f"„{self.sonos.speakers[coord].name}“ spielt selbst schon bei einer anderen Gruppe mit.")
        await self.sonos.refuse_tv(uid)  # 3.0.2: the TV plays there -> nothing happens
        async with self._lock:
            guest = self.guest_for(uid) or uid
            for other in self.guests_of(self._lead(guest)):  # it was a host itself: its guests now follow the new group
                self.links[other] = coord
            self.links[guest] = coord
            self.ratios[guest] = 1.0  # like a normal join: it starts at the group's volume
            self._want.pop(guest, None)
            self._heard.discard(guest)
            self._save()
            log.info("%s plays along with %s now (other Sonos system, through SonosPulse)",
                     self.sonos.speakers[guest].name, self.sonos.speakers[coord].name)
            await self._tick()
        self.notify()

    async def unlink(self, uid: str) -> bool:
        guest = self.guest_for(uid)
        if guest is None:
            return False
        async with self._lock:
            lead = self._lead(guest)
            want = self._want.get(guest)
            self._forget(guest)
            if want:
                await self._stop(guest, lead, want)
            elif guest in self._we_muted:
                self._we_muted.discard(guest)
                await self._set_mute(lead, False)
        log.info("%s no longer plays along", guest)
        self.notify()
        return True

    async def unlink_group(self, coord: str) -> None:
        for guest in self.guests_of(coord):
            await self.unlink(guest)

    def _forget(self, guest: str) -> None:
        self.links.pop(guest, None)
        for d in (self._want, self._lost, self._quiet, self._last_play, self._sent, self.status):
            d.pop(guest, None)
        self._heard.discard(guest)
        self._save()

    async def set_offset(self, uid: str, offset_ms: int) -> dict:
        guest = self.guest_for(uid) or uid
        if guest not in self.sonos.speakers:
            raise KeyError(f"unknown room {uid}")
        hg = self._group(self.links[guest]) if guest in self.links else None
        before = self.host_delay(hg.id) if hg else 0
        self.offsets[guest] = max(-MAX_OFFSET_MS, min(MAX_OFFSET_MS, int(offset_ms)))
        self._save()
        if hg:
            after = self.host_delay(hg.id)
            stream = self._stream(hg)
            if after != before and stream:  # the group itself has to wait for a lagging guest
                with contextlib.suppress(Exception):
                    await self.sonos.restream(hg.id, stream[1], max(after, self.sonos.stream_delay(hg.id)))
        await self.tick()
        return {"uid": guest, "offset_ms": self.offsets[guest]}

    # ------------------------------------------------------------------ state
    def snapshot(self) -> list[dict]:
        out = []
        for guest, host in self.links.items():
            hg = self._group(host)
            gg = self._group(guest)
            out.append({"guest": guest, "host": host, "group": hg.id if hg else None,
                        "rooms": list(gg.members) if gg else [guest],
                        "status": self.status.get(guest, "waiting"),
                        "offset_ms": self.offsets.get(guest, 0), "ratio": self.ratios.get(guest, 1.0)})
        return out

    def augment(self, data: dict) -> None:
        """Every group lists the rooms that play along with it from the other Sonos system (`linked`)."""
        snap = self.snapshot()
        data["links"] = snap
        for g in data.get("groups") or []:
            g["linked"] = [u for item in snap if item["group"] == g.get("id") for u in item["rooms"]]
