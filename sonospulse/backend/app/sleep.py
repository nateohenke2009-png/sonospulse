"""
Sleep timer with a gentle fade-out.

    |<---------------- minutes (total) ---------------->|
    |   normal playback          |<-- fade_minutes -->| pause, then restore volumes

* The fade lowers every member of the group step by step (every ~2 s) from its own
  volume down to 0 – the balance between rooms is kept the whole time.
* At the end the group is paused (Spotify/YouTube bridge or native Sonos) and every
  room gets its original volume back, so the next playback is not silent.
* If someone moves a volume slider during the fade, the timer is cancelled and the
  new volume is respected (no restore).
* Cancelling during the fade restores the original volumes immediately.
"""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field

log = logging.getLogger("sonospulse.sleep")

FADE_STEP_S = 2.0
USER_CHANGE_TOLERANCE = 2


@dataclass
class SleepTimer:
    coordinator: str
    minutes: float
    fade_minutes: float
    started_at: float
    ends_at: float
    fade_start: float
    phase: str = "waiting"  # waiting | fading
    original: dict[str, int] = field(default_factory=dict)
    last_set: dict[str, int] = field(default_factory=dict)
    task: asyncio.Task | None = None

    def as_dict(self) -> dict:
        return {
            "group": self.coordinator,
            "minutes": self.minutes,
            "fade_minutes": self.fade_minutes,
            "ends_at": int(self.ends_at * 1000),
            "fade_start": int(self.fade_start * 1000),
            "phase": self.phase,
        }


class SleepTimers:
    def __init__(self, sonos, pause_group, notify, fade_step: float = FADE_STEP_S) -> None:
        self.sonos = sonos
        self.pause_group = pause_group  # async (coordinator_uid) -> None
        self.notify = notify
        self.fade_step = fade_step
        self.timers: dict[str, SleepTimer] = {}

    def snapshot(self) -> list[dict]:
        return [t.as_dict() for t in self.timers.values()]

    def find(self, uid: str) -> SleepTimer | None:
        """Timer of the group a speaker currently belongs to (coordinators can change)."""
        if uid in self.timers:
            return self.timers[uid]
        sp = self.sonos.speakers.get(uid)
        if sp and sp.group in self.timers:
            return self.timers[sp.group]
        for t in self.timers.values():
            g = self.sonos.groups.get(t.coordinator)
            if g and uid in g.members:
                return t
        return None

    def rechef(self, old: str, new: str) -> None:
        """2.26: the group got a new Chef – its timer follows."""
        t = self.timers.pop(old, None)
        if t is not None:
            t.coordinator = new
            self.timers[new] = t

    def start(self, coordinator: str, minutes: float, fade_minutes: float = 3) -> dict:
        minutes = float(minutes)
        fade_minutes = float(fade_minutes)
        if not 0 < minutes <= 24 * 60:
            raise ValueError("Dauer muss zwischen 1 Minute und 24 Stunden liegen")
        fade_minutes = max(0.0, min(fade_minutes, minutes))
        old = self.timers.get(coordinator)
        if old:
            self.cancel(coordinator, restore=True)
        now = time.time()
        t = SleepTimer(coordinator=coordinator, minutes=minutes, fade_minutes=fade_minutes,
                       started_at=now, ends_at=now + minutes * 60,
                       fade_start=now + (minutes - fade_minutes) * 60)
        self.timers[coordinator] = t
        t.task = asyncio.create_task(self._run(t))
        log.info("sleep timer for %s: %.1f min (fade %.1f min)", coordinator, minutes, fade_minutes)
        self.notify()
        return t.as_dict()

    def cancel(self, coordinator: str, restore: bool = True) -> bool:
        t = self.timers.pop(coordinator, None)
        if not t:
            return False
        if t.task and not t.task.done():
            t.task.cancel()
        if restore and t.original:
            self._restore(t)
        log.info("sleep timer for %s cancelled", coordinator)
        self.notify()
        return True

    def _members(self, t: SleepTimer) -> list[str]:
        g = self.sonos.groups.get(t.coordinator)
        if not g:  # coordinator changed: follow the speaker
            sp = self.sonos.speakers.get(t.coordinator)
            g = self.sonos.groups.get(sp.group) if sp else None
        return [u for u in (g.members if g else [t.coordinator]) if u in self.sonos.speakers]

    def _restore(self, t: SleepTimer) -> None:
        for uid, vol in t.original.items():
            if uid in self.sonos.speakers:
                self.sonos.set_volume(uid, vol)

    def _user_changed_volume(self, t: SleepTimer) -> bool:
        for uid, expected in t.last_set.items():
            sp = self.sonos.speakers.get(uid)
            if sp and abs(sp.volume - expected) > USER_CHANGE_TOLERANCE:
                return True
        return False

    async def _run(self, t: SleepTimer) -> None:
        try:
            await asyncio.sleep(max(0.0, t.fade_start - time.time()))
            t.phase = "fading"
            t.original = {u: self.sonos.speakers[u].volume for u in self._members(t)}
            t.last_set = dict(t.original)
            self.notify()
            duration = max(0.0, t.ends_at - time.time())
            steps = max(1, int(duration / self.fade_step))
            for i in range(1, steps + 1):
                if self._user_changed_volume(t):
                    log.info("volume changed by hand during fade – sleep timer cancelled")
                    t.original = {}  # respect the user's new volume
                    self.timers.pop(t.coordinator, None)
                    self.notify()
                    return
                remaining = 1.0 - i / steps
                for uid, vol in t.original.items():
                    if uid in self.sonos.speakers:
                        target = round(vol * remaining)
                        self.sonos.set_volume(uid, target)
                        t.last_set[uid] = target
                await asyncio.sleep(duration / steps)
            try:
                await self.pause_group(t.coordinator)
            except Exception as exc:  # noqa: BLE001
                log.warning("sleep timer: pause failed: %s", exc)
            await asyncio.sleep(2.0)  # let the pause land before the volume comes back
            self._restore(t)
            log.info("sleep timer for %s finished", t.coordinator)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("sleep timer failed")
            if t.original:
                self._restore(t)
        finally:
            if self.timers.get(t.coordinator) is t:
                self.timers.pop(t.coordinator, None)
                self.notify()
