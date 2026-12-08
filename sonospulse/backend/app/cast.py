"""
2.24: Google Cast speakers (e.g. a Nest Mini) as members of a Verbund.

    Verbund "Bedroom Nate" = Play:5 (Sonos, the anchor) + Nest Mini (Google Cast, via Home Assistant)

* The Sonos side works exactly as before. Whenever the anchor's group plays a SonosPulse stream
  (x-rincon-mp3radio://<ip>:8090/stream.mp3 or /zone/<id>.mp3), the Cast speaker gets the SAME stream
  over plain HTTP through Home Assistant (media_player.play_media). Our stream gone -> it stops too.
* Sonos and Google buffer differently, so in one room you would hear an echo. Every Cast member has an
  offset (ms): > 0 -> the Cast speaker gets the stream that much later (?delay=…, the muxer hands it an
  older start point); < 0 -> the Sonos group gets it later instead. Tuned once by ear (echo test).
* Volume: the Cast speaker keeps a ratio to the anchor's volume, so the Verbund slider, the sleep timer
  fade, Home Assistant and the Sonos buttons all move it along. Turning the Nest itself up or down
  (its touch buttons, the Google Home app) becomes the new ratio. Anchor muted -> Cast speaker muted.
* Someone casts something else to the speaker on purpose (Spotify, "Hey Google, play …") -> left alone
  until the Verbund starts playing again.
* Only inside Home Assistant (needs SUPERVISOR_TOKEN); elsewhere the feature is simply not offered.
* 2.26: the echo test works without music too – SonosPulse then plays a short tick-only stream on the
  Verbund (other rooms of its group are muted meanwhile) and puts everything back afterwards.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import re
import time
from dataclasses import dataclass
from typing import Any, Callable

import httpx

log = logging.getLogger("sonospulse.cast")

HA_API = "http://supervisor/core/api"
POLL_S = 2.0
MIN_RECONCILE_GAP_S = 0.4
LIST_EVERY_S = 300.0
STOP_AFTER_S = 5.0  # our stream gone from the Sonos this long -> the Cast speaker stops too
# 2.24.2: after pause/stop the Sonos keeps a silent stream for minutes (instant resume) – the Cast
# speaker leaves after this much quiet and comes back when the music does
QUIET_STOP_S = 30.0
RETRY_S = 20.0  # the Cast speaker did not take the stream -> try again after
OWN_VOLUME_GRACE_S = 4.0  # Home Assistant may still report the old volume right after we set it
MAX_OFFSET_MS = 8000
MAX_RATIO = 4.0
PLAYING = ("playing", "buffering")
BUSY = ("playing", "buffering", "paused")
ZONE_RE = re.compile(r"/zone/([a-z0-9_-]+)\.mp3")
ECHO_ZONE = "echo"  # 2.26: muxer zone of the echo test when nothing plays (silence + ticks)
ECHO_PATH = f"/zone/{ECHO_ZONE}.mp3"
ECHO_MAX_S = 60.0


def ratio_of(entry: dict | None) -> float:
    """The Cast speaker's volume balance to the Sonos; 0 is a real value (silent), only a missing one means 1."""
    ratio = (entry or {}).get("ratio")
    return 1.0 if ratio is None else float(ratio)


class HomeAssistant:
    """The few Home Assistant REST calls we need (through the Supervisor proxy)."""

    def __init__(self, token: str | None = None, base: str = HA_API, http: httpx.AsyncClient | None = None) -> None:
        self.token = token if token is not None else os.environ.get("SUPERVISOR_TOKEN", "")
        self.base = base
        self.http = http or httpx.AsyncClient(timeout=8.0)

    @property
    def available(self) -> bool:
        return bool(self.token)

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"}

    async def states(self) -> list[dict]:
        r = await self.http.get(f"{self.base}/states", headers=self._headers())
        r.raise_for_status()
        return r.json()

    async def state(self, entity_id: str) -> dict | None:
        r = await self.http.get(f"{self.base}/states/{entity_id}", headers=self._headers())
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()

    async def call(self, domain: str, service: str, data: dict) -> None:
        r = await self.http.post(f"{self.base}/services/{domain}/{service}", headers=self._headers(), json=data)
        r.raise_for_status()

    async def template(self, tpl: str) -> str:
        r = await self.http.post(f"{self.base}/template", headers=self._headers(), json={"template": tpl})
        r.raise_for_status()
        return r.text


@dataclass
class CastDevice:
    entity: str
    name: str
    state: str = "unavailable"
    volume: int | None = None  # 0–100
    muted: bool = False
    content_id: str = ""

    @classmethod
    def from_state(cls, st: dict) -> "CastDevice":
        attrs = st.get("attributes") or {}
        vol = attrs.get("volume_level")
        return cls(
            entity=st["entity_id"],
            name=str(attrs.get("friendly_name") or st["entity_id"]),
            state=str(st.get("state") or "unavailable"),
            volume=round(float(vol) * 100) if isinstance(vol, (int, float)) else None,
            muted=bool(attrs.get("is_volume_muted")),
            content_id=str(attrs.get("media_content_id") or ""),
        )

    @property
    def available(self) -> bool:
        return self.state not in ("unavailable", "unknown")


class CastSpeakers:
    def __init__(self, settings, sonos, router, notify, ha: HomeAssistant | None = None) -> None:
        self.settings = settings
        self.sonos = sonos
        self.router = router
        self.notify = notify
        self.ha = ha or HomeAssistant()
        self.devices: dict[str, CastDevice] = {}  # every Cast speaker Home Assistant knows
        self._listed = 0.0
        self._want: dict[str, str | None] = {}  # stream URL each Cast member should play right now
        self._lost_since: dict[str, float] = {}
        self._last_play: dict[str, float] = {}
        self._sent_volume: dict[str, tuple[int, float]] = {}
        self._we_muted: set[str] = set()
        # does music really play in this Sonos group (not just the silent stream)? main.py wires it up
        self.music_on: Callable[[str], bool] = lambda _coord: True
        self._heard: set[str] = set()  # music was on since the stream started (only then quiet counts)
        self._quiet_since: dict[str, float] = {}
        self.muxer = None  # main.py wires the MuxerClient in (echo test)
        self._echo: dict | None = None  # 2.26: the running echo test (verbund, until, own stream, what to restore)
        self._echo_task: asyncio.Task | None = None
        self._kick = asyncio.Event()
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._last_run = 0.0
        self.last_error: str | None = None

    # ------------------------------------------------------------------ lifecycle
    @property
    def available(self) -> bool:
        return self.ha.available

    def start(self) -> None:
        if self.available:
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    def kick(self) -> None:
        """Something changed on the Sonos side – look again right away."""
        self._kick.set()

    async def _loop(self) -> None:
        while True:
            try:
                await self.tick()
                self.last_error = None
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 – the loop must survive anything
                self.last_error = str(exc)
                log.warning("cast tick failed: %s", exc)
            self._kick.clear()
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._kick.wait(), POLL_S)
            gap = MIN_RECONCILE_GAP_S - (time.monotonic() - self._last_run)
            if gap > 0:
                await asyncio.sleep(gap)

    async def tick(self) -> None:
        async with self._lock:
            self._last_run = time.monotonic()
            if time.monotonic() - self._listed > LIST_EVERY_S or not self._listed:
                await self.refresh_list()
            await self.refresh_members()
            await self.reconcile()

    # ------------------------------------------------------------------ Home Assistant
    async def refresh_list(self) -> None:
        """All Cast speakers (the Google Cast integration's media players) – for the Verbund editor."""
        self._listed = time.monotonic()
        try:
            states = await self.ha.states()
        except Exception:
            self._listed = time.monotonic() - LIST_EVERY_S + 30  # Home Assistant restarting -> again in 30 s
            raise
        players = {s["entity_id"]: s for s in states if str(s.get("entity_id", "")).startswith("media_player.")}
        try:
            raw = await self.ha.template("{{ integration_entities('cast') | join(',') }}")
            cast_ids = {e.strip() for e in raw.split(",") if e.strip().startswith("media_player.")}
        except Exception as exc:  # noqa: BLE001 – older HA / no admin: every non-Sonos player is offered
            log.debug("cast entity list via template failed: %s", exc)
            cast_ids = {e for e, s in players.items()
                        if "sonos" not in e and "sonos" not in str((s.get("attributes") or {}).get("friendly_name", "")).lower()}
        self.devices = {e: CastDevice.from_state(players[e]) for e in sorted(cast_ids) if e in players}
        for entry in self._members():
            if entry["entity"] not in self.devices:
                self.devices[entry["entity"]] = CastDevice(entry["entity"], entry.get("name") or entry["entity"])

    async def refresh_members(self) -> None:
        # members + speakers that just played along (taken out of their Verbund -> they must stop)
        entities = {c["entity"] for c in self._members()} | {e for e, w in self._want.items() if w}
        for entity in sorted(entities):
            st = await self.ha.state(entity)
            if st:
                self.devices[entity] = CastDevice.from_state(st)
            elif entity in self.devices:
                self.devices[entity].state = "unavailable"

    # ------------------------------------------------------------------ Verbund members
    def _members(self) -> list[dict]:
        return [c for v in self.router.scenes.verbuende() for c in v.get("casts") or []]

    def _pairs(self):
        for v in self.router.scenes.verbuende():
            for c in v.get("casts") or []:
                yield v, c

    def verbund_of(self, entity: str) -> tuple[dict, dict]:
        for v, c in self._pairs():
            if c["entity"] == entity:
                return v, c
        raise KeyError(f"„{entity}“ gehört zu keinem Verbund")

    def anchor(self, v: dict):
        """The Sonos speaker the Cast members follow: the Verbund's coordinator (or first reachable member)."""
        speakers = self.sonos.speakers
        if v["coordinator"] in speakers:
            return speakers[v["coordinator"]]
        return next((speakers[u] for u in v["members"] if u in speakers), None)

    def stream_path(self, v: dict) -> str | None:
        """Path of the SonosPulse stream the anchor's group plays right now (None = none of ours)."""
        sp = self.anchor(v)
        g = self.sonos.groups.get(sp.group) if sp else None
        if not g or g.transport != "PLAYING":
            return None
        marker = f":{self.settings.stream_port}/"
        uri = g.uri or ""
        if marker not in uri:
            return None
        path = "/" + uri.split(marker, 1)[1]
        return path.split("?", 1)[0]

    def url_for(self, path: str, entry: dict) -> str:
        delay = max(0, int(entry.get("offset_ms") or 0))
        url = f"http://{self.router.lan_ip}:{self.settings.stream_port}{path}"
        return f"{url}?delay={delay}" if delay else url

    def is_ours(self, content_id: str) -> bool:
        return content_id.startswith(f"http://{self.router.lan_ip}:{self.settings.stream_port}/")

    def sonos_delay(self, coord: str) -> int:
        """Extra delay (ms) for the Sonos stream of this group: a Cast member that lags behind its Sonos
        (negative offset) needs the Sonos side later instead. Called by SonosManager.play_stream."""
        delay = 0
        for v, c in self._pairs():
            sp = self.anchor(v)
            if sp and (sp.group == coord or sp.uid == coord):
                delay = max(delay, -int(c.get("offset_ms") or 0))
        return max(0, min(MAX_OFFSET_MS, delay))

    # ------------------------------------------------------------------ the rules
    async def reconcile(self) -> None:
        now = time.monotonic()
        for v, entry in list(self._pairs()):
            entity = entry["entity"]
            dev = self.devices.get(entity)
            path = self.stream_path(v)
            if path and self._quiet(v, entity, now) and not self.echo_running(v["id"], now):
                path = None  # paused/stopped for a while: only the silent stream is left
            elif not path:
                self._heard.discard(entity)
                self._quiet_since.pop(entity, None)
            want = self.url_for(path, entry) if path else None
            prev = self._want.get(entity)
            if want:
                self._lost_since.pop(entity, None)
                ours_now = bool(dev and dev.content_id == want and dev.state in PLAYING)
                if not ours_now and dev and dev.available:
                    foreign = dev.state in BUSY and dev.content_id and not self.is_ours(dev.content_id)
                    fresh = want != prev  # just started, other zone or a new offset
                    if fresh or (not foreign and now - self._last_play.get(entity, 0) > RETRY_S):
                        await self._play(v, entry, want)
                self._want[entity] = want
                # never touch the volume of music somebody else put on the speaker
                if dev and self.is_ours(dev.content_id):
                    await self._sync_volume(v, entry, dev)
            else:
                if prev:
                    self._lost_since.setdefault(entity, now)
                lost = now - self._lost_since.get(entity, now)
                if dev and dev.state in BUSY and self.is_ours(dev.content_id):
                    if lost >= STOP_AFTER_S or not prev:
                        await self._stop(entity)
                        self._want[entity] = None
                        self._lost_since.pop(entity, None)
                else:
                    self._want[entity] = None
                    self._lost_since.pop(entity, None)
        # taken out of its Verbund while it played along -> it stops
        members = {c["entity"] for c in self._members()}
        for entity in [e for e in self._want if e not in members]:
            dev = self.devices.get(entity)
            if self._want.pop(entity, None) and dev and dev.state in BUSY and self.is_ours(dev.content_id):
                await self._stop(entity)

    def _quiet(self, v: dict, entity: str, now: float) -> bool:
        """True once the Verbund's music is paused/stopped for QUIET_STOP_S. Before music was seen at
        all (e.g. right after a restart) the speaker simply follows the stream, as before."""
        sp = self.anchor(v)
        try:
            on = bool(sp is None or self.music_on(sp.group))
        except Exception:  # noqa: BLE001
            on = True
        if on:
            self._heard.add(entity)
            self._quiet_since.pop(entity, None)
            return False
        if entity not in self._heard:
            return False
        return now - self._quiet_since.setdefault(entity, now) >= QUIET_STOP_S

    async def refresh(self) -> dict:
        """The editor asks for the list again (e.g. a new speaker was just set up in Home Assistant)."""
        if self.available:
            async with self._lock:
                await self.refresh_list()
        self.notify()
        return self.snapshot()

    def _target_volume(self, v: dict, entry: dict) -> int | None:
        sp = self.anchor(v)
        if not sp:
            return None
        return max(0, min(100, round(sp.volume * ratio_of(entry))))

    async def _play(self, v: dict, entry: dict, url: str) -> None:
        entity = entry["entity"]
        self._last_play[entity] = time.monotonic()
        target = self._target_volume(v, entry)
        sp = self.anchor(v)
        try:
            if target is not None:
                await self._set_volume(entity, target)
            if sp is not None and sp.muted:
                # a muted Verbund: mute the Nest before it starts, not a moment after
                await self.ha.call("media_player", "volume_mute", {"entity_id": entity, "is_volume_muted": True})
                self._we_muted.add(entity)
            await self.ha.call("media_player", "play_media", {
                "entity_id": entity,
                "media_content_id": url,
                "media_content_type": "audio/mpeg",
                "extra": {"stream_type": "LIVE", "title": f"SonosPulse · {v['name']}"},
            })
            log.info("%s plays along in %s (%s)", entity, v["name"], url)
        except Exception as exc:  # noqa: BLE001
            log.warning("%s: could not start the stream: %s", entity, exc)
            self.last_error = str(exc)
        self.notify()

    async def _stop(self, entity: str) -> None:
        try:
            await self.ha.call("media_player", "media_stop", {"entity_id": entity})
            log.info("%s stopped (no SonosPulse music in its Verbund any more)", entity)
        except Exception as exc:  # noqa: BLE001
            log.warning("%s: stop failed: %s", entity, exc)
        self._we_muted.discard(entity)
        self.notify()

    async def _set_volume(self, entity: str, value: int) -> None:
        self._sent_volume[entity] = (value, time.monotonic())
        await self.ha.call("media_player", "volume_set", {"entity_id": entity, "volume_level": round(value / 100, 2)})
        dev = self.devices.get(entity)
        if dev:
            dev.volume = value

    async def _sync_volume(self, v: dict, entry: dict, dev: CastDevice) -> None:
        entity = entry["entity"]
        sp = self.anchor(v)
        target = self._target_volume(v, entry)
        if sp is None or target is None or dev.volume is None:
            return
        now = time.monotonic()
        sent = self._sent_volume.get(entity)
        recent = bool(sent and now - sent[1] < OWN_VOLUME_GRACE_S)
        if (sent and not recent and abs(dev.volume - sent[0]) > 1 and sp.volume > 0
                and dev.state in PLAYING and self.is_ours(dev.content_id)):
            # turned up/down on the Nest itself or in the Google Home app -> that is the new balance
            entry["ratio"] = self._save_ratio(v, entity, dev.volume / sp.volume)
            self._sent_volume[entity] = (dev.volume, now)
            log.info("%s: volume changed on the speaker -> ratio %.2f", entity, entry["ratio"])
            self.notify()
            return
        if abs(dev.volume - target) >= 1 and not (recent and sent and sent[0] == target):
            await self._set_volume(entity, target)
        if sp.muted and not dev.muted:
            await self.ha.call("media_player", "volume_mute", {"entity_id": entity, "is_volume_muted": True})
            self._we_muted.add(entity)
        elif not sp.muted and dev.muted and entity in self._we_muted:
            await self.ha.call("media_player", "volume_mute", {"entity_id": entity, "is_volume_muted": False})
            self._we_muted.discard(entity)

    def _save_ratio(self, v: dict, entity: str, ratio: float) -> float:
        ratio = round(max(0.0, min(MAX_RATIO, ratio)), 3)
        casts = [{**c, "ratio": ratio} if c["entity"] == entity else c for c in v.get("casts") or []]
        self.router.scenes.update(v["id"], {"casts": casts})
        return ratio

    # ------------------------------------------------------------------ commands
    async def set_volume(self, entity: str, volume: int) -> dict:
        """The Cast speaker's own slider (0–100): sets it now and keeps the new balance to the Sonos."""
        v, entry = self.verbund_of(entity)
        volume = max(0, min(100, int(volume)))
        sp = self.anchor(v)
        if sp and sp.volume > 0:
            entry["ratio"] = self._save_ratio(v, entity, volume / sp.volume)
        if self.available:
            await self._set_volume(entity, volume)
        self.notify()
        return {"volume": volume, "ratio": entry.get("ratio", 1.0)}

    async def set_offset(self, entity: str, offset_ms: int) -> dict:
        """Echo tuning. The Cast speaker restarts its stream with the new delay (a short gap on it);
        a negative offset also restarts the Sonos stream later."""
        v, entry = self.verbund_of(entity)
        offset_ms = max(-MAX_OFFSET_MS, min(MAX_OFFSET_MS, int(offset_ms)))
        casts = [{**c, "offset_ms": offset_ms} if c["entity"] == entity else c for c in v.get("casts") or []]
        self.router.scenes.update(v["id"], {"casts": casts})
        sp = self.anchor(v)
        if sp and self.stream_path(v):
            await self.sonos.restream(sp.group, f":{self.settings.stream_port}/", self.sonos_delay(sp.group))
        self.kick()
        self.notify()
        return {"offset_ms": offset_ms}

    def test_zone(self, v: dict) -> str:
        """Muxer zone the Verbund plays right now (for the echo test)."""
        path = self.stream_path(v)
        if not path:
            raise ValueError("Starte zuerst Musik in diesem Verbund (ganz leise reicht), dann den Hall-Test.")
        m = ZONE_RE.search(path)
        return m.group(1) if m else "default"

    # ------------------------------------------------------------------ 2.26: echo test, with or without music
    def echo_running(self, verbund_id: str, now: float | None = None) -> bool:
        e = self._echo
        return bool(e and e["verbund"] == verbund_id and (now or time.monotonic()) < e["until"])

    def echo_left(self, verbund_id: str) -> float:
        e = self._echo
        if not e or e["verbund"] != verbund_id:
            return 0.0
        return max(0.0, round(e["until"] - time.monotonic(), 1))

    async def echo_test(self, v: dict, seconds: float = 30) -> dict:
        """Ticks once a second on the Sonos AND the Cast speaker, so the offset can be tuned by ear.
        * SonosPulse music plays in the Verbund -> the ticks go on top of it (as before); the Cast speaker
          comes back for the test even if it had left after a long pause.
        * Nothing plays (or only paused music) -> a tick-only stream on the Verbund's group; rooms of the group
          outside the Verbund are muted meanwhile. Afterwards the old music is loaded again (paused).
        * Other music plays (a Sonos favorite) -> a clear message; it is not cut off.
        seconds = 0 stops a running test."""
        seconds = max(0.0, min(ECHO_MAX_S, float(seconds)))
        if seconds <= 0:
            await self.echo_stop()
            return {"mode": "off", "seconds": 0}
        if self._echo and self._echo["verbund"] != v["id"]:
            await self.echo_stop()
        sp = self.anchor(v)
        g = self.sonos.groups.get(sp.group) if sp else None
        if sp is None or g is None:
            raise KeyError(f"Der Sonos von „{v['name']}“ ist gerade nicht erreichbar")
        path = self.stream_path(v)
        if path and path != ECHO_PATH:
            # our music (or our silent stream after a pause) – the ticks go on top of it
            m = ZONE_RE.search(path)
            zone = m.group(1) if m else "default"
            await self.muxer.clicks(zone, seconds)
            self._echo = {"verbund": v["id"], "until": time.monotonic() + seconds, "own": False, "zone": zone}
            mode = "music"
        elif self._echo and self._echo.get("own"):
            await self.muxer.clicks(ECHO_ZONE, seconds + 3)  # already running: just longer
            self._echo["until"] = time.monotonic() + seconds
            mode = "own"
        else:
            stale = path == ECHO_PATH  # a test stream left over (e.g. after a restart) – nothing to put back
            if g.transport == "PLAYING" and not stale:
                raise ValueError(
                    f"In „{v['name']}“ läuft gerade Musik, bei der der Google-Lautsprecher nicht mitspielen kann "
                    "(z. B. ein Sonos-Favorit). Pausiere sie kurz – dann geht der Hall-Test auch ohne Musik.")
            await self.muxer.add_zone(ECHO_ZONE)
            await self.muxer.clicks(ECHO_ZONE, seconds + 3)
            snap = None if stale else await self.sonos.capture(g.id)
            members = set(v["members"])
            muted = [u for u in g.members if u not in members and u in self.sonos.speakers
                     and not self.sonos.speakers[u].muted]
            for u in muted:
                with contextlib.suppress(Exception):
                    await self.sonos.set_mute(u, True)
            url = f"x-rincon-mp3radio://{self.router.lan_ip}:{self.settings.stream_port}{ECHO_PATH}"
            await self.sonos.play_stream(g.id, url, ECHO_PATH)
            self._echo = {"verbund": v["id"], "until": time.monotonic() + seconds, "own": True,
                          "zone": ECHO_ZONE, "coord": g.id, "snap": snap, "muted": muted}
            mode = "own"
            log.info("echo test in %s without music (%d s)", v["name"], seconds)
        if self._echo_task and not self._echo_task.done():
            self._echo_task.cancel()
        self._echo_task = asyncio.create_task(self._echo_end_later(seconds))
        self.kick()
        self.notify()
        return {"mode": mode, "seconds": seconds}

    async def _echo_end_later(self, seconds: float) -> None:
        await asyncio.sleep(seconds)
        await self.echo_stop(from_timer=True)

    async def echo_stop(self, from_timer: bool = False) -> None:
        e, self._echo = self._echo, None
        task, self._echo_task = self._echo_task, None
        if task and not from_timer and not task.done():
            task.cancel()
        if not e:
            return
        with contextlib.suppress(Exception):
            await self.muxer.clicks(e["zone"], 0)
        if e.get("own"):
            sp = self.sonos.speakers.get(e["coord"])
            lead = sp.group if sp else e["coord"]
            try:
                if lead in self.sonos.groups and await self.sonos.stop_if_uri(lead, ECHO_PATH):
                    # nobody started other music meanwhile -> what was loaded before comes back (paused)
                    await self.sonos.restore(lead, e.get("snap"), play=False)
            except Exception as exc:  # noqa: BLE001
                log.warning("echo test: could not put the old music back: %s", exc)
            for u in e.get("muted") or []:
                if u in self.sonos.speakers and self.sonos.speakers[u].muted:
                    with contextlib.suppress(Exception):
                        await self.sonos.set_mute(u, False)
            log.info("echo test ended, everything put back")
        self.kick()
        self.notify()

    # ------------------------------------------------------------------ state for the dashboard
    def status_of(self, entity: str) -> str:
        dev = self.devices.get(entity)
        if not dev or not dev.available:
            return "offline"
        want = self._want.get(entity)
        if want and dev.content_id == want and dev.state in PLAYING:
            return "playing"
        if want:
            return "connecting" if dev.state not in BUSY or self.is_ours(dev.content_id) else "busy"
        if dev.state in BUSY and dev.content_id and not self.is_ours(dev.content_id):
            return "busy"
        return "ready"

    def snapshot(self) -> dict:
        members = {c["entity"]: (v, c) for v, c in self._pairs()}
        out = []
        for entity, dev in sorted(self.devices.items(), key=lambda kv: kv[1].name.lower()):
            v, c = members.get(entity, (None, None))
            out.append({
                "entity": entity, "name": dev.name, "state": dev.state, "available": dev.available,
                "volume": dev.volume, "muted": dev.muted,
                "verbund": v["id"] if v else None,
                "offset_ms": int(c.get("offset_ms") or 0) if c else 0,
                "ratio": ratio_of(c),
                "status": self.status_of(entity) if v else ("offline" if not dev.available else "ready"),
                "echo": self.echo_left(v["id"]) if v else 0,  # 2.26: seconds the echo test still runs
            })
        return {"available": self.available, "devices": out, "error": self.last_error}

    def summary(self) -> dict[str, Any]:
        return {"available": self.available, "members": len(self._members()), "error": self.last_error}
