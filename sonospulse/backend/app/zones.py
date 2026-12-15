"""
Multi-room zones (2.0): different music in different rooms at the same time.

Every room (not part of a Verbund), every Verbund and every scene becomes its own
Spotify Connect device (own go-librespot) and its own YouTube cast receiver, each
feeding its own muxer zone (/zone/<id>.mp3).

    Dad picks "Party" in Spotify   -> Wohnzimmer + Küche + Bad are grouped, his stream plays
    Nate picks "Bad" (own account) -> Bad is BORROWED: taken out of Dad's group (Dad's
                                      music keeps playing in the other rooms), Nate's stream plays
    Nate stops / disconnects       -> Bad RETURNS to Dad's group if that is still playing

The 1.x default device (device_name, follows the dashboard's active group) is untouched;
this module only adds extra zones next to it.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import signal
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from .bridges import MuxerClient, SpotifyBridge, YouTubeBridge
from .config import BAD_SPOTIFY_LOGIN, Settings, forget_librespot_credentials

log = logging.getLogger("sonospulse.zones")

MAX_ZONES = 16
API_PORT_BASE = 3700
DIAL_PORT_BASE = 8110
RETURN_AFTER_IDLE_S = 600.0  # paused this long -> the zone ends and borrowed rooms go back
SYNC_INTERVAL_S = 15.0
BRIDGES = ("spotify", "youtube")
# 2.19: ports a zone must never take – Home Assistant itself (8123 = DIAL_PORT_BASE + 13: the 14th zone,
# e.g. a Verbund "Küche", could not start its cast receiver: "Failed to start DIAL server")
RESERVED_PORTS = {8123, 8099}


def _port_free(port: int) -> bool:
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("0.0.0.0", port))
        except OSError:
            return False
    return True


def pick_port_index(used: set[int], reserved: set[int], free=_port_free) -> int:
    """First zone index whose Spotify API port and DIAL port are neither reserved nor taken on the host."""
    for i in range(1000):
        ports = (API_PORT_BASE + i, DIAL_PORT_BASE + i)
        if i in used or any(p in reserved for p in ports):
            continue
        if all(free(p) for p in ports):
            return i
    raise RuntimeError("kein freier Port für einen weiteren Raum")


_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})


def slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower().translate(_UMLAUTS)).strip("-")
    return s[:30] or "zone"


@dataclass
class ZoneDef:
    id: str
    name: str
    kind: str  # room | verbund | scene | virtual
    rooms: list[str]
    coordinator: str | None


@dataclass
class ExtraZone:
    zdef: ZoneDef
    index: int
    spotify: Any = None
    youtube: Any = None
    proc: Any = None
    active: bool = False
    source: str | None = None
    coordinator: str | None = None  # speaker uid that received the stream
    borrowed: dict[str, str] = field(default_factory=dict)  # room -> a room that stayed in its old group
    idle_since: float | None = None
    # 2.12: started from the dashboard by the group's Chef -> play to the whole group as it is
    # (no borrowing); the zone's own play queue (players.py)
    keep_group: bool = False
    queue: Any = None

    @property
    def id(self) -> str:
        return self.zdef.id

    @property
    def path(self) -> str:
        return f"/zone/{self.zdef.id}.mp3"

    @property
    def api_port(self) -> int:
        return API_PORT_BASE + self.index

    @property
    def dial_port(self) -> int:
        return DIAL_PORT_BASE + self.index

    def bridge(self, source: str | None):
        return {"spotify": self.spotify, "youtube": self.youtube}.get(source or "")


class LibrespotProcess:
    """One go-librespot per zone, restarted with backoff. Same process group as the API,
    so it dies together with it when the supervisor restarts the API."""

    def __init__(self, settings: Settings, zone_id: str, name: str, port: int, fifo: str) -> None:
        self.settings = settings
        self.zone_id = zone_id
        self.name = name
        self.port = port
        self.fifo = fifo
        self.dir = Path(settings.data_dir) / "zones" / zone_id / "librespot"
        self.proc: asyncio.subprocess.Process | None = None
        self.task: asyncio.Task | None = None
        self.stopping = False

    def write_config(self) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        cfg = {
            "device_name": self.name,
            "device_type": "speaker",
            "audio_backend": "pipe",
            "audio_output_pipe": self.fifo,
            "audio_output_pipe_format": "s16le",
            "bitrate": self.settings.spotify_bitrate,
            "volume_steps": 100,
            "initial_volume": 100,
            "external_volume": True,
            "zeroconf_enabled": True,
            "credentials": {"type": "zeroconf", "zeroconf": {"persist_credentials": True}},
            "server": {"enabled": True, "address": "127.0.0.1", "port": self.port},
        }
        (self.dir / "config.yml").write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    def start(self) -> None:
        self.write_config()
        self.task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        backoff = 1.0
        while not self.stopping:
            started = time.monotonic()
            try:
                self.proc = await asyncio.create_subprocess_exec(
                    "go-librespot", "--config_dir", str(self.dir),
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
                )
            except FileNotFoundError:
                log.error("go-librespot not found – zone %s has no Spotify device", self.zone_id)
                return
            assert self.proc.stdout
            while True:
                line = await self.proc.stdout.readline()
                if not line:
                    break
                text = line.decode(errors='replace').rstrip()
                print(f"[spotify:{self.zone_id}] {text}", flush=True)
                if any(k in text for k in BAD_SPOTIFY_LOGIN) and forget_librespot_credentials(self.dir):
                    log.warning("[spotify:%s] Spotify rejected the stored login – forgotten", self.zone_id)
            code = await self.proc.wait()
            if self.stopping:
                return
            if time.monotonic() - started > 60:
                backoff = 1.0
            log.warning("[spotify:%s] exited with %s – restart in %.0fs", self.zone_id, code, backoff)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 60.0)

    async def stop(self) -> None:
        self.stopping = True
        proc = self.proc
        if proc and proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), 5)
            except asyncio.TimeoutError:
                with contextlib.suppress(ProcessLookupError):
                    proc.kill()
        if self.task:
            self.task.cancel()


def kill_stale_zone_processes() -> None:
    """go-librespot zone processes left behind by a crashed API would block their ports."""
    me = os.getpid()
    for pid_dir in Path("/proc").glob("[0-9]*"):
        try:
            pid = int(pid_dir.name)
            if pid == me:
                continue
            cmd = (pid_dir / "cmdline").read_bytes().replace(b"\0", b" ")
        except (OSError, ValueError):
            continue
        if b"go-librespot" in cmd and b"/zones/" in cmd:
            with contextlib.suppress(OSError):
                os.kill(pid, signal.SIGKILL)
                log.info("killed stale zone process %s", pid)


class ZoneManager:
    def __init__(self, settings: Settings, sonos, muxer: MuxerClient, router, notify, spawn: bool = True) -> None:
        self.settings = settings
        self.sonos = sonos
        self.muxer = muxer
        self.router = router
        self.notify = notify
        self.spawn = spawn  # False in tests: no processes, no HTTP to helpers
        self.zones: dict[str, ExtraZone] = {}
        self.cfg_path = Path(settings.data_dir) / "zones.json"
        self.cfg: dict[str, Any] = self._load()
        self._lock = asyncio.Lock()
        self._sync_lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self.http = httpx.AsyncClient(timeout=10.0)
        self.yt_base = f"http://127.0.0.1:{settings.yt_control_port}"

    # ------------------------------------------------------------------ config
    def _load(self) -> dict:
        try:
            data = json.loads(self.cfg_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        data.setdefault("enabled", {})
        data.setdefault("ports", {})
        return data

    def _save(self) -> None:
        self.cfg_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.cfg_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.cfg, indent=2), encoding="utf-8")
        os.replace(tmp, self.cfg_path)

    def _reserved_ports(self) -> set[int]:
        st = self.settings
        own = {getattr(st, name, None) for name in ("http_port", "stream_port", "yt_control_port", "librespot_api_port", "dial_port")}
        return RESERVED_PORTS | {p for p in own if isinstance(p, int)}

    def _port_index(self, zone_id: str) -> int:
        ports: dict[str, int] = self.cfg["ports"]
        reserved = self._reserved_ports()
        idx = ports.get(zone_id)
        if idx is None or API_PORT_BASE + idx in reserved or DIAL_PORT_BASE + idx in reserved:
            if idx is not None:
                log.warning("zone %s: port index %d collides with a reserved port – moving it", zone_id, idx)
            used = {v for k, v in ports.items() if k != zone_id}
            ports[zone_id] = pick_port_index(used, reserved)
            self._save()
        return ports[zone_id]

    # ------------------------------------------------------------------ definitions
    def definitions(self) -> list[ZoneDef]:
        speakers = self.sonos.speakers
        scenes = self.router.scenes
        defs: list[ZoneDef] = []
        verbuende = scenes.verbuende()
        in_verbund = {u for v in verbuende for u in v["members"]}
        for v in verbuende:
            defs.append(ZoneDef(f"v-{v['id']}", v["name"], "verbund", list(v["members"]), v["coordinator"]))
        for sp in sorted(speakers.values(), key=lambda s: s.name.lower()):
            if sp.uid not in in_verbund:
                uid_slug = re.sub(r"[^a-z0-9]", "", sp.uid.lower().replace("rincon_", ""))[:20]
                defs.append(ZoneDef(f"r-{uid_slug}", sp.name, "room", [sp.uid], sp.uid))
        for sc in scenes.list():
            if not sc["verbund"]:
                defs.append(ZoneDef(f"s-{sc['id']}", sc["name"], "scene", list(sc["members"]), sc["coordinator"]))
        for name in self.settings.virtual_zones:
            defs.append(ZoneDef(f"t-{slug(name)}", name, "virtual", [], None))
        # unique device names (Spotify shows duplicates otherwise)
        seen = {self.settings.device_name.lower()}
        for d in defs:
            base, n = d.name, 2
            while d.name.lower() in seen:
                d.name = f"{base} ({n})"
                n += 1
            seen.add(d.name.lower())
        return defs

    def is_enabled(self, zdef: ZoneDef) -> bool:
        return bool(self.cfg["enabled"].get(zdef.id, True))

    async def set_enabled(self, zone_id: str, enabled: bool) -> None:
        if zone_id not in {d.id for d in self.definitions()}:
            raise KeyError(f"unknown zone {zone_id}")
        self.cfg["enabled"][zone_id] = bool(enabled)
        self._save()
        await self.sync()
        self.notify()

    # ------------------------------------------------------------------ lifecycle
    def start(self) -> None:
        if not self.settings.multiroom:
            log.info("multiroom disabled – only the default device is offered")
            return
        if self.spawn:
            kill_stale_zone_processes()
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
        for zone in list(self.zones.values()):
            await self._teardown(zone)

    async def _loop(self) -> None:
        await asyncio.sleep(5)  # let discovery fill the speaker list first
        last_sync = 0.0
        while True:
            try:
                now = time.monotonic()
                if now - last_sync > SYNC_INTERVAL_S:
                    last_sync = now
                    await self.sync()
                await self._end_idle_zones()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                log.exception("zone loop error")
            await asyncio.sleep(5)

    async def sync(self) -> None:
        """Create / rename / remove zones so they match rooms, Verbünde and scenes."""
        if not self.settings.multiroom:
            return
        async with self._sync_lock:
            desired = {d.id: d for d in self.definitions() if self.is_enabled(d)}
            desired = dict(list(desired.items())[:MAX_ZONES])
            have_speakers = bool(self.sonos.speakers)
            for zid in list(self.zones):
                zone = self.zones[zid]
                # never drop room zones while Sonos is briefly unreachable
                if zid not in desired and (have_speakers or zone.zdef.kind == "virtual"):
                    await self._remove(zone)
            for zid, d in desired.items():
                zone = self.zones.get(zid)
                if zone is None:
                    await self._create(d)
                elif zone.zdef.name != d.name:
                    await self._remove(zone)
                    await self._create(d)
                else:
                    zone.zdef.rooms, zone.zdef.coordinator = d.rooms, d.coordinator
                    if self.spawn:
                        with contextlib.suppress(Exception):
                            await self.muxer.add_zone(zid)  # idempotent; re-creates after a muxer restart

    async def _create(self, d: ZoneDef) -> None:
        zone = ExtraZone(zdef=d, index=self._port_index(d.id))
        self.zones[d.id] = zone
        if not self.spawn:
            return
        try:
            info = await self.muxer.add_zone(d.id)
        except Exception as exc:  # noqa: BLE001
            log.error("zone %s: muxer refused: %s", d.id, exc)
            self.zones.pop(d.id, None)
            return
        fifos = info["fifos"]

        async def spotify_event(_source: str, event: str) -> None:
            await self.on_event(zone, "spotify", event)

        async def youtube_event(_source: str, event: str) -> None:
            await self.on_event(zone, "youtube", event)

        zone.spotify = SpotifyBridge(self.settings, spotify_event, port=zone.api_port, device_name=d.name)
        zone.youtube = YouTubeBridge(self.settings, youtube_event, zone=d.id,
                                     on_missing=lambda: self._register_yt(zone, fifos["youtube"]))
        zone.proc = LibrespotProcess(self.settings, d.id, d.name, zone.api_port, fifos["spotify"])
        zone.proc.start()
        await self._register_yt(zone, fifos["youtube"])
        zone.spotify.start()
        zone.youtube.start()
        log.info("zone %s ready: \"%s\" (%s, %d room(s))", d.id, d.name, d.kind, len(d.rooms))

    async def _register_yt(self, zone: ExtraZone, fifo: str) -> None:
        try:
            r = await self.http.post(f"{self.yt_base}/zones", json={
                "id": zone.id, "name": zone.zdef.name, "dialPort": zone.dial_port, "fifo": fifo})
            if r.status_code >= 400:
                log.warning("zone %s: yt-bridge refused: %s", zone.id, r.text[:200])
        except httpx.HTTPError as exc:
            log.debug("zone %s: yt-bridge not reachable yet: %s", zone.id, exc)

    async def _remove(self, zone: ExtraZone) -> None:
        await self.end(zone, "removed")
        await self._teardown(zone)
        self.zones.pop(zone.id, None)
        log.info("zone %s removed", zone.id)

    async def _teardown(self, zone: ExtraZone) -> None:
        if not self.spawn:
            return
        for b in (zone.spotify, zone.youtube):
            if b:
                b.stop()
        if zone.proc:
            await zone.proc.stop()
        with contextlib.suppress(httpx.HTTPError):
            await self.http.post(f"{self.yt_base}/zones/{zone.id}/remove")
        await self.muxer.remove_zone(zone.id)

    # ------------------------------------------------------------------ playback
    def stream_uri(self, zone: ExtraZone) -> str:
        return f"x-rincon-mp3radio://{self.router.lan_ip}:{self.settings.stream_port}{zone.path}"

    async def on_event(self, zone: ExtraZone, source: str, event: str) -> None:
        bridge = zone.bridge(source)
        st = bridge.state
        try:
            if st.playing or st.loading:
                if not zone.active or zone.source != source or event in ("playing", "loading", "will_play"):
                    await self.activate(zone, source)
                await self.muxer.set_zone_state(zone.id, source, True)
                zone.idle_since = None
            elif zone.source == source:
                await self.muxer.set_zone_state(zone.id, source, False)
                if zone.idle_since is None:
                    zone.idle_since = time.monotonic()
                gone = event == "inactive" or (event == "senderDisconnect" and not getattr(bridge, "senders", []))
                if gone:
                    await self.end(zone, "disconnected")
        except Exception:  # noqa: BLE001
            log.exception("zone %s: event %s/%s failed", zone.id, source, event)
        if zone.queue is not None:  # 2.12: the zone's own queue moves on when a song ends
            try:
                await zone.queue.on_bridge_event(source, event, st)
            except Exception:  # noqa: BLE001
                log.exception("zone %s: queue event %s/%s failed", zone.id, source, event)
        self.notify()

    async def activate(self, zone: ExtraZone, source: str) -> None:
        async with self._lock:
            if zone.source and zone.source != source:
                other = zone.bridge(zone.source)
                if other and other.state.playing:
                    with contextlib.suppress(Exception):
                        await other.command("pause")
                        other.state.playing = False
            zone.source = source
            rooms = [u for u in zone.zdef.rooms if u in self.sonos.speakers]
            if not rooms:  # virtual test zone
                zone.active = True
                return
            coord = zone.zdef.coordinator if zone.zdef.coordinator in rooms else rooms[0]
            if zone.keep_group:
                await self._play_to_group(zone, source, rooms, coord)
                return
            g = self.sonos.groups.get(self.sonos.speakers[coord].group)
            on_target = bool(
                zone.active and g and g.id == coord and set(g.members) == set(rooms)
                and zone.path in (g.uri or "") and g.transport == "PLAYING"
            )
            if not on_target:
                log.info("zone %s: %s starts in %s", zone.id, source,
                         ", ".join(self.sonos.speakers[u].name for u in rooms))
                await self._borrow(zone, rooms, coord)
                await self.sonos.play_stream(coord, self.stream_uri(zone), zone.path)
            zone.active, zone.coordinator = True, coord
            zone.idle_since = None

    async def _play_to_group(self, zone: ExtraZone, source: str, rooms: list[str], coord: str) -> None:
        """2.12: the room leads its group (Chef) -> the whole group plays this zone, nobody is borrowed."""
        lead = self.sonos.groups.get(self.sonos.speakers[coord].group)
        if lead is None:
            return
        if zone.zdef.kind == "verbund" and any(self.sonos.speakers[u].group != lead.id for u in rooms):
            await self.sonos.set_group_members(lead.id, rooms, exact=False)  # complete the Verbund
            await self.sonos.poll()
            lead = self.sonos.groups.get(self.sonos.speakers[coord].group) or lead
        on_target = bool(zone.active and zone.path in (lead.uri or "") and lead.transport == "PLAYING")
        if not on_target:
            log.info("zone %s: %s starts in the whole group of %s", zone.id, source, lead.id)
            await self.sonos.play_stream(lead.id, self.stream_uri(zone), zone.path)
        zone.active, zone.coordinator = True, lead.id
        zone.idle_since = None

    def zone_for_unit(self, rooms: list[str]) -> ExtraZone | None:
        """2.12: the zone of exactly this room (or Verbund)."""
        want = set(rooms)
        for zone in self.zones.values():
            if zone.zdef.kind in ("room", "verbund") and set(zone.zdef.rooms) == want:
                return zone
        return None

    async def release(self, coord: str) -> None:
        """2.12: something else (a Sonos favorite) takes over this group – end the zone, keep the rooms here."""
        zone = self.zone_for_group(coord)
        if zone:
            zone.borrowed.clear()
            await self.end(zone, "Sonos favorite took over")

    async def room_joins(self, uid: str, coord: str) -> None:
        """2.21.3: a room that leads its own zone is switched into another group (Dazuschalten) – its zone ends.
        Before, the zone's player went on playing to nobody: the room showed „läuft“ while Sonos was stopped,
        counted as listening, and the zone could be taken for the group it had joined."""
        for zone in list(self.zones.values()):
            if zone.active and zone.coordinator == uid and zone.coordinator != coord:
                await self.end(zone, f"room joined {coord}")

    def rechef(self, old: str, new: str) -> None:
        """2.26: the group a zone plays in got a new Chef (👑 moved or the Chef left) – the zone follows it."""
        for zone in self.zones.values():
            if zone.active and zone.coordinator == old:
                zone.coordinator = new

    async def _borrow(self, zone: ExtraZone, rooms: list[str], coord: str) -> None:
        sonos, router = self.sonos, self.router
        # 1) remember the group every room came from (a room that stays there identifies it)
        for u in rooms:
            g = sonos.groups.get(sonos.speakers[u].group)
            if g and len(g.members) > 1 and u not in zone.borrowed:
                stay = [m for m in g.members if m not in rooms]
                if stay:
                    zone.borrowed[u] = stay[0]
        # 2) a room that coordinates others: hand coordination over, their music keeps playing
        for u in rooms:
            g = sonos.groups.get(u)
            if g and any(m not in rooms for m in g.members):
                new = await sonos.unjoin(u, avoid=rooms)
                if new:
                    if router.active_speaker == u:
                        router.active_speaker = new
                    if router._streaming_on == u:
                        router._streaming_on = new
        await sonos.poll()
        # 3) the dashboard's default device must not follow us into the borrowed rooms
        if router.active_speaker in rooms and zone.borrowed.get(router.active_speaker):
            router.active_speaker = zone.borrowed[router.active_speaker]
        # 4) build exactly this zone's group
        await sonos.set_group_members(coord, rooms, exact=True)
        await sonos.poll()

    async def end(self, zone: ExtraZone, reason: str) -> None:
        async with self._lock:
            if not zone.active:
                return
            log.info("zone %s ends (%s)", zone.id, reason)
            # 2.21.2: stop the zone's player too – it kept playing, its next event started the zone again
            # ("Zone beenden" -> a few seconds later the rooms played again, the Verbund grouped itself anew)
            for b in (zone.spotify, zone.youtube):
                if b is not None and (b.state.playing or getattr(b.state, "loading", False)):
                    with contextlib.suppress(Exception):
                        await b.command("pause")
            coord_sp = self.sonos.speakers.get(zone.coordinator or "")
            if coord_sp and coord_sp.group in self.sonos.groups:
                with contextlib.suppress(Exception):
                    await self.sonos.stop_if_uri(coord_sp.group, zone.path)
            if self.spawn:
                await self.muxer.set_zone_state(zone.id, None, False)
            await self._return_rooms(zone)
            zone.active, zone.source, zone.coordinator, zone.idle_since = False, None, None, None
            zone.keep_group = False
            if zone.queue is not None:
                zone.queue.active = False
        self.notify()

    async def _return_rooms(self, zone: ExtraZone) -> None:
        for room, stay in list(zone.borrowed.items()):
            stay_sp = self.sonos.speakers.get(stay)
            if not stay_sp or room not in self.sonos.speakers:
                continue
            g = self.sonos.groups.get(stay_sp.group)
            if g and g.transport == "PLAYING" and self.sonos.speakers[room].group != g.id:
                try:
                    await self.sonos.join(room, g.id)
                    log.info("zone %s: %s returns to %s", zone.id, self.sonos.speakers[room].name, g.id)
                except Exception as exc:  # noqa: BLE001
                    log.warning("return of %s failed: %s", room, exc)
        zone.borrowed.clear()

    async def _end_idle_zones(self) -> None:
        now = time.monotonic()
        for zone in list(self.zones.values()):
            if zone.active and zone.idle_since and now - zone.idle_since > RETURN_AFTER_IDLE_S:
                await self.end(zone, "paused for 10 min")

    # ------------------------------------------------------------------ queries for router / UI
    def zone_for_group(self, coord: str | None) -> ExtraZone | None:
        if not coord:
            return None
        for zone in self.zones.values():
            sp = self.sonos.speakers.get(zone.coordinator or "")
            if zone.active and sp and sp.group == coord:
                return zone
        # rooms that kept playing a running zone after its Chef left the group. 2.21.1: not for a stopped group –
        # Sonos keeps the zone's address there for ever, and "Dining Room + 9" was taken for Bedroom Nate's zone:
        # music started in Dining Room went to the wrong player and took other rooms along.
        g = self.sonos.groups.get(coord)
        if g and "/zone/" in (g.uri or "") and g.transport not in ("STOPPED", ""):
            for zone in self.zones.values():
                if zone.active and zone.path in g.uri:
                    return zone
        return None

    def owns(self, coord: str | None) -> bool:
        return self.zone_for_group(coord) is not None

    async def transport(self, coord: str, action: str, position: float | None = None) -> None:
        zone = self.zone_for_group(coord)
        bridge = zone.bridge(zone.source) if zone else None
        if not bridge:
            raise KeyError("diese Gruppe spielt keine Zone")
        if action == "toggle":
            action = "pause" if bridge.state.playing else "play"
        if action == "play":
            action = "resume" if zone.source == "spotify" else "play"
        await bridge.command(action, position)
        if action in ("pause", "stop"):
            bridge.state.playing = False
            if self.spawn:
                await self.muxer.set_zone_state(zone.id, zone.source, False)
            zone.idle_since = zone.idle_since or time.monotonic()
        self.notify()

    def zone_now_playing(self, zone: ExtraZone) -> dict:
        bridge = zone.bridge(zone.source)
        st = bridge.state if bridge else None
        if not st:
            return {}
        d = st.track_dict()
        label = "Spotify" if zone.source == "spotify" else (
            "YouTube Music" if (st.extra or {}).get("client") == "YTMUSIC" else "YouTube")
        d.update(source=zone.source, source_label=f"{label} · {zone.zdef.name}",
                 can_seek=bool(st.duration), can_skip=True, zone=zone.id)
        return d

    def snapshot(self) -> list[dict]:
        out = []
        for d in self.definitions():
            zone = self.zones.get(d.id)
            coord_sp = self.sonos.speakers.get(zone.coordinator or "") if zone else None
            out.append({
                "id": d.id, "name": d.name, "kind": d.kind, "rooms": d.rooms,
                "enabled": self.is_enabled(d), "running": zone is not None,
                "active": bool(zone and zone.active), "source": zone.source if zone else None,
                "group": coord_sp.group if (zone and zone.active and coord_sp) else None,
                "spotify_online": bool(zone and zone.spotify and zone.spotify.state.online),
                "youtube_online": bool(zone and zone.youtube and zone.youtube.state.online),
                # 2.29.3: casting from a phone to this room works (YouTube from SonosPulse may work without it)
                "youtube_cast": bool(zone and zone.youtube and zone.youtube.state.online
                                     and getattr(zone.youtube, "cast_ok", True)),
                "now_playing": self.zone_now_playing(zone) if (zone and zone.active) else None,
            })
        return out

    def augment(self, state: dict) -> dict:
        """Add zones to the dashboard state; the active group shows its zone's track."""
        state["zones"] = self.snapshot() if self.settings.multiroom else []
        zone = self.zone_for_group(state.get("active_group"))
        if zone and zone.source:
            state["now_playing"] = self.zone_now_playing(zone)
            state["source"] = zone.source
        return state
