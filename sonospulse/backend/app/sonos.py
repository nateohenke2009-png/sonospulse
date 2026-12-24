"""
Sonos S1 controller on top of SoCo.

* Discovery via SSDP (own search: every answering speaker, per Sonos system) + static IPs, expanded with `visible_zones`.
* Poll loop (1.5 s): topology, per-speaker volume/mute, per-coordinator transport & track.
* Favorites refreshed every 60 s.
* All SoCo calls are blocking -> run in a dedicated thread pool.
* SetVolume coalescing: max. one SOAP call per speaker every 120 ms, only the latest
  target is sent (old S1 firmware answers bursts with UPnP 500).
* Proportional group volume with a base-ratio snapshot kept for the duration of a drag.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import select
import socket
import struct
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from functools import partial
from typing import Any, Callable
from urllib.parse import urlparse

import requests
import soco
import soco.config
import soco.discovery
from soco.exceptions import SoCoException, SoCoUPnPException

from .config import Settings

log = logging.getLogger("sonospulse.sonos")

soco.config.REQUEST_TIMEOUT = 4.0

POLL_INTERVAL = 1.5
DISCOVERY_INTERVAL = 60.0
FAVORITES_INTERVAL = 60.0
VOLUME_MIN_INTERVAL = 0.12
VOLUME_HOLD_S = 2.0  # ignore polled volume this long after we wrote one
GROUP_DRAG_TIMEOUT = 1.5

BONDS_INTERVAL = 60.0

# per-speaker sound settings exposed in the UI: key -> (type, min, max)
SETTINGS = {
    "bass": (int, -10, 10),
    "treble": (int, -10, 10),
    "loudness": (bool, None, None),
    "sub_enabled": (bool, None, None),
    "sub_gain": (int, -15, 15),
    "night_mode": (bool, None, None),
    "dialog_mode": (bool, None, None),
}


def _bond_role(channels: str) -> str | None:
    ch = channels.split(",")
    if "SW" in ch:
        return "sub"
    if "LR" in ch:
        return "surround_left"
    if "RR" in ch:
        return "surround_right"
    if "RF" in ch:
        return "pair_right"
    if "LF" in ch:
        return "pair_left"
    return None


QUEUE_PREFIXES = (
    "x-rincon-cpcontainer:",
    "x-rincon-playlist:",
    "file:///jffs/settings/savedqueues",
    "x-rincon-container:",
)


FOLDER_HINT = ("„{title}“ ist ein Ordner (z. B. eine Künstler-Seite) – den kann Sonos nur öffnen, nicht "
               "abspielen. Speichere in der Sonos-App ein Album oder eine Playlist daraus als Favorit.")


def _didl(obj) -> str:
    try:
        from soco.data_structures import to_didl_string
        return to_didl_string(obj)
    except Exception:  # noqa: BLE001
        return ""


def _safe_uri(obj) -> str:
    """DidlObject.get_uri() raises IndexError when there is no resource."""
    try:
        return (obj.get_uri() or "") if obj is not None else ""
    except (IndexError, AttributeError):
        return ""


def _is_container(fav, uri: str) -> bool:
    """Playlist / album / saved queue (goes into the queue) vs. stream or single track."""
    if uri.startswith(QUEUE_PREFIXES):
        return True
    ref = getattr(fav, "reference", None)
    item_class = str(getattr(ref, "item_class", "") or "")
    return "container" in item_class


_SERVICE_HINTS = {
    "x-sonos-spotify": "Spotify-Inhalt über die Sonos-Spotify-Anbindung",
    "x-sonosapi-hls-static": "Inhalt eines Musikdienstes",
    "x-sonosapi-hls": "Inhalt eines Musikdienstes",
    "x-sonosapi-radio": "Dienst-Radio",
    "x-sonosapi-stream": "Radiosender",
    "x-sonos-http": "Song eines Musikdienstes",
    "x-rincon-cpcontainer": "Playlist/Album eines Musikdienstes",
}


def _service_hint(scheme: str) -> str:
    return _SERVICE_HINTS.get(scheme, f"Typ {scheme}")


def hms_to_seconds(value: str | None) -> float | None:
    if not value or value in ("NOT_IMPLEMENTED", ""):
        return None
    try:
        parts = [float(p) for p in value.split(":")]
    except ValueError:
        return None
    total = 0.0
    for p in parts:
        total = total * 60 + p
    return total


def seconds_to_hms(sec: float) -> str:
    sec = max(0, int(sec))
    return f"{sec // 3600}:{(sec % 3600) // 60:02d}:{sec % 60:02d}"


@dataclass
class SpeakerState:
    uid: str
    name: str
    ip: str
    model: str = ""
    volume: int = 0
    muted: bool = False
    group: str = ""  # coordinator uid
    is_coordinator: bool = False
    reachable: bool = True
    is_soundbar: bool = False
    bonded: list = field(default_factory=list)  # [{"uid", "role", "model"}] sub / surrounds / pair partner
    # 2.29: the Sonos system the room belongs to; `separate` = not the main system (e.g. an S2 home theater next
    # to S1) -> its own room, never grouped with the main system's rooms
    household: str = ""
    system: str = ""  # "S1" / "S2"
    separate: bool = False

    @property
    def has_sub(self) -> bool:
        return any(b["role"] == "sub" for b in self.bonded)

    def as_dict(self) -> dict:
        return {
            "uid": self.uid, "name": self.name, "ip": self.ip, "model": self.model,
            "volume": self.volume, "muted": self.muted, "group": self.group,
            "is_coordinator": self.is_coordinator, "reachable": self.reachable,
            "is_soundbar": self.is_soundbar, "has_sub": self.has_sub, "bonded": self.bonded,
            "household": self.household, "system": self.system, "separate": self.separate,
        }


@dataclass
class GroupState:
    id: str  # coordinator uid
    members: list[str] = field(default_factory=list)
    transport: str = "STOPPED"
    track: dict = field(default_factory=dict)
    uri: str = ""
    play_mode: str = ""  # 2.20: Sonos' own shuffle/repeat – only known while the Sonos queue plays


@dataclass
class ForeignSpeaker:
    """2.27.4: a Sonos of ANOTHER Sonos system in the same network (e.g. a One SL on S2). It is never a room
    of ours and never asked for groups – S1 and S2 cannot be grouped. 2.28 lets it play along in a Verbund."""
    uid: str
    name: str
    ip: str
    model: str = ""
    household: str = ""
    system: str = ""  # "S1" / "S2" from the firmware version (11.x = S1, 12+ = S2)

    def as_dict(self) -> dict:
        return {"uid": self.uid, "name": self.name, "ip": self.ip, "model": self.model, "system": self.system}


def system_of(display_version: str) -> str:
    """'11.16.2' -> 'S1', '16.4' -> 'S2', anything unreadable -> ''."""
    try:
        return "S1" if int(str(display_version).split(".", 1)[0]) < 12 else "S2"
    except ValueError:
        return ""


def is_tv_uri(uri: str) -> bool:
    """2.29: a soundbar plays its TV input (Playbase / Beam / Arc: x-sonos-htastream:RINCON_…:spdif)."""
    return (uri or "").lower().startswith("x-sonos-htastream")


# 3.0.2: what a soundbar hears at its TV input (HTAudioIn). Seen on the Playbase over ten days: 0 / 21 = no signal at
# all, the TV is off (the Sonos leaves the TV input about ten minutes later). "No audio" (22, 33554454) is not enough:
# a film on pause was silent for seven minutes and went on – so that still counts as the TV.
TV_NO_SIGNAL = (0, 21)
TV_OFF_AFTER_S = 30.0  # right after the TV is switched on the signal may still be missing for some seconds


class TvPlaying(ValueError):
    """2.29: the room's TV plays – SonosPulse sends it nothing (no music, no pause, no next)."""


SSDP_SEARCH = (b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\n"
               b"ST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n")


def ssdp_search(timeout: float = 1.5, interface_addr: str | None = None) -> dict[str, str]:
    """2.28.1: every Sonos speaker that answers within `timeout` -> its system ('ip' -> 'Sonos_…', '' if unsaid).
    SoCo's discover() stops at the FIRST answer and returns only that speaker's system: with a second Sonos
    system in the network (S2 next to S1) SonosPulse saw a random one of the two, every minute anew."""
    if interface_addr:
        addresses = [interface_addr]
    else:  # like SoCo: search on every network the machine is in
        find = getattr(soco.discovery, "_find_ipv4_addresses", None)
        addresses = sorted(find()) if find else []
    socks: list[socket.socket] = []
    try:
        for address in addresses or [None]:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            socks.append(sock)
            try:
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, struct.pack("B", 4))
                if address:
                    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(address))
                for _ in range(3):  # UDP may lose a packet
                    sock.sendto(SSDP_SEARCH, ("239.255.255.250", 1900))
            except OSError as exc:
                log.debug("SSDP search on %s failed: %s", address, exc)
                socks.remove(sock)
                sock.close()
        found: dict[str, str] = {}
        end = time.monotonic() + timeout
        while socks and (left := end - time.monotonic()) > 0:
            ready, _, _ = select.select(socks, [], [], min(left, 0.2))
            for sock in ready:
                data, addr = sock.recvfrom(2048)
                text = data.decode("utf-8", "replace")
                if "Sonos" not in text:
                    continue
                household = ""
                for line in text.splitlines():
                    key, _, value = line.partition(":")
                    if key.strip().upper() == "X-RINCON-HOUSEHOLD":
                        household = value.strip()
                found[addr[0]] = household or found.get(addr[0], "")
        return found
    finally:
        for sock in socks:
            sock.close()


def main_household(households: dict[str, str], previous: str = "") -> str:
    """2.27.4: the Sonos system SonosPulse works with = the one with the most speakers (a tie keeps the
    previous one). Speakers whose household could not be read ('') do not vote."""
    counts: dict[str, int] = {}
    for hh in households.values():
        if hh:
            counts[hh] = counts.get(hh, 0) + 1
    if not counts:
        return previous
    best = max(counts.values())
    if counts.get(previous) == best:
        return previous
    return sorted(h for h, n in counts.items() if n == best)[0]


@dataclass
class _GroupDrag:
    base: dict[str, int]
    base_master: int
    last: float


class VolumeCoalescer:
    def __init__(self, sender: Callable[[str, int], Any], interval: float = VOLUME_MIN_INTERVAL) -> None:
        self._sender = sender
        self._interval = interval
        self._pending: dict[str, int] = {}
        self._tasks: dict[str, asyncio.Task] = {}
        self.last_write: dict[str, float] = {}

    def submit(self, uid: str, value: int) -> None:
        self._pending[uid] = max(0, min(100, int(value)))
        self.last_write[uid] = time.monotonic()
        task = self._tasks.get(uid)
        if task is None or task.done():
            self._tasks[uid] = asyncio.create_task(self._run(uid))

    def busy(self, uid: str) -> bool:
        return uid in self._pending or (time.monotonic() - self.last_write.get(uid, 0)) < VOLUME_HOLD_S

    async def _run(self, uid: str) -> None:
        loop = asyncio.get_running_loop()
        retried: int | None = None
        while uid in self._pending:
            value = self._pending.pop(uid)
            started = loop.time()
            try:
                await self._sender(uid, value)
                retried = None
            except (SoCoUPnPException, SoCoException, OSError) as exc:
                log.warning("SetVolume %s=%s failed: %s", uid, value, exc)
                if retried != value and uid not in self._pending:
                    retried = value
                    self._pending[uid] = value  # one retry with the same target
                    await asyncio.sleep(0.25)
            self.last_write[uid] = time.monotonic()
            await asyncio.sleep(max(0.0, self._interval - (loop.time() - started)))


class SonosManager:
    def __init__(self, settings: Settings, on_change: Callable[[], None]) -> None:
        self.settings = settings
        self.on_change = on_change
        self.executor = ThreadPoolExecutor(max_workers=16, thread_name_prefix="soco")
        self.zones: dict[str, soco.SoCo] = {}
        self.speakers: dict[str, SpeakerState] = {}
        # 2.27.4: the main Sonos system (most speakers). 2.29: speakers of another system are rooms too
        # (household_of says which system), polled per system, never grouped across systems.
        # `foreign` (2.28 Mitspieler) stays empty since then.
        self.household = ""
        self.household_of: dict[str, str] = {}
        self.foreign: dict[str, ForeignSpeaker] = {}
        self.foreign_zones: dict[str, soco.SoCo] = {}
        self.groups: dict[str, GroupState] = {}
        self.favorites: list[dict] = []
        self._fav_objects: dict[str, Any] = {}
        self._last_discovery = 0.0
        self._last_favorites = 0.0
        self._last_bonds = 0.0
        self._bonds_dirty = True
        self._models: dict[str, str] = {}
        self._drags: dict[str, _GroupDrag] = {}
        self._tv_silent: dict[str, float] = {}  # 3.0.2: soundbar on its TV input -> without any signal since
        self.volume = VolumeCoalescer(self._send_volume)
        self.last_error: str | None = None
        self.last_poll_ok = 0.0
        self._poll_now = asyncio.Event()
        self._task: asyncio.Task | None = None
        # 2.24: extra delay (ms) for a group's SonosPulse stream – a Google Cast speaker in its Verbund
        # that lags behind needs the Sonos side later (set by CastSpeakers)
        self.stream_delay: Callable[[str], int] = lambda _coord: 0

    # ------------------------------------------------------------------ helpers
    @staticmethod
    def with_delay(stream_uri: str, delay_ms: int) -> str:
        base = stream_uri.split("?", 1)[0]
        return f"{base}?delay={int(delay_ms)}" if delay_ms > 0 else base
    async def call(self, fn: Callable, *args, **kwargs):
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self.executor, partial(fn, *args, **kwargs))

    def zone(self, uid: str) -> soco.SoCo:
        z = self.zones.get(uid)
        if z is None:
            raise KeyError(f"unknown speaker {uid}")
        return z

    def group_of(self, uid: str) -> GroupState | None:
        sp = self.speakers.get(uid)
        return self.groups.get(sp.group) if sp else None

    def any_ip(self) -> str | None:
        for sp in self.speakers.values():
            return sp.ip
        return self.settings.static_speaker_ips[0] if self.settings.static_speaker_ips else None

    def resolve_speaker(self, ref: str) -> str | None:
        """Room name, IP or uid -> uid."""
        if not ref:
            return None
        ref_l = ref.strip().lower()
        for sp in self.speakers.values():
            if ref_l in (sp.uid.lower(), sp.ip, sp.name.lower()):
                return sp.uid
        return None

    def request_poll(self) -> None:
        self._poll_now.set()

    # ------------------------------------------------------------------ lifecycle
    def start(self) -> None:
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
        self.executor.shutdown(wait=False, cancel_futures=True)

    async def _loop(self) -> None:
        while True:
            try:
                now = time.monotonic()
                if not self.zones or now - self._last_discovery > DISCOVERY_INTERVAL:
                    await self.discover()
                if self.zones:
                    await self.poll()
                    if self._bonds_dirty or now - self._last_bonds > BONDS_INTERVAL:
                        await self.refresh_bonds()
                    if now - self._last_favorites > FAVORITES_INTERVAL:
                        await self.refresh_favorites()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 – the loop must survive anything
                self.last_error = str(exc)
                log.exception("poll loop error")
            self._poll_now.clear()
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._poll_now.wait(), POLL_INTERVAL)

    # ------------------------------------------------------------------ discovery
    async def discover(self) -> None:
        self._last_discovery = time.monotonic()
        found: dict[str, soco.SoCo] = {}
        answers: dict[str, str] = {}
        try:
            answers = await self.call(ssdp_search, 1.5, self.settings.lan_ip or None)
        except Exception as exc:  # noqa: BLE001
            log.warning("SSDP search failed: %s", exc)
        # one answering speaker per Sonos system tells us all speakers of that system
        systems: dict[str, list[str]] = {}
        for ip, household in answers.items():
            systems.setdefault(household, []).append(ip)
        for ips in systems.values():
            for ip in sorted(ips):
                try:
                    for z in await self.call(lambda ip=ip: soco.SoCo(ip).visible_zones) or ():
                        found[z.ip_address] = z
                    break
                except Exception as exc:  # noqa: BLE001 – try the next speaker of that system
                    log.debug("speakers of %s unreadable: %s", ip, exc)
        # a known system did not answer this round (UDP lost) -> ask one of its known speakers directly, so
        # a second Sonos system never takes over the rooms (and a Mitspieler never vanishes) for one lost answer
        known: dict[str, list[soco.SoCo]] = {}
        for uid, z in self.zones.items():
            known.setdefault(self.household_of.get(uid, self.household), []).append(z)
        for household, zs in known.items():
            if household in systems:
                continue
            for z in zs:
                try:
                    for v in await self.call(lambda z=z: z.visible_zones) or ():
                        found[v.ip_address] = v
                    break
                except Exception:  # noqa: BLE001 – gone: try the next one
                    continue
        if not answers and not found:
            try:  # fallback: SoCo's own discovery (first answering system only)
                disc = await self.call(
                    soco.discover, timeout=5, allow_network_scan=False,
                    interface_addr=self.settings.lan_ip or None,
                )
                for z in disc or ():
                    found[z.ip_address] = z
            except Exception as exc:  # noqa: BLE001
                log.warning("SSDP discovery failed: %s", exc)
        for ip in self.settings.static_speaker_ips:
            if ip not in found:
                found[ip] = soco.SoCo(ip)

        zones: dict[str, soco.SoCo] = {}
        for z in list(found.values()):
            try:
                uid = await self.call(lambda z=z: z.uid)
                zones[uid] = z
            except Exception as exc:  # noqa: BLE001
                log.warning("speaker %s unreachable: %s", z.ip_address, exc)
        zones = await self._split_households(zones)
        # complete the list with every visible zone known to the household
        if zones:
            any_zone = next(iter(zones.values()))
            try:
                visible = await self.call(lambda: any_zone.visible_zones)
                for z in visible or ():
                    if z.uid not in zones:
                        zones[z.uid] = z
                        self.household_of.setdefault(z.uid, self.household)
            except Exception as exc:  # noqa: BLE001
                log.debug("visible_zones failed: %s", exc)
        if set(zones) != set(self.zones):
            log.info("speakers: %s", ", ".join(sorted(z.ip_address for z in zones.values())) or "none")
        self.zones = zones
        for uid, z in zones.items():
            if uid not in self.speakers:
                try:
                    name = await self.call(lambda z=z: z.player_name)
                    info = await self.call(lambda z=z: z.get_speaker_info())
                    model, system = info.get("model_name", ""), system_of(info.get("display_version", ""))
                except Exception:  # noqa: BLE001
                    name, model, system = z.ip_address, "", ""
                try:
                    soundbar = bool(await self.call(lambda z=z: z.is_soundbar))
                except Exception:  # noqa: BLE001
                    soundbar = False
                self._models[uid] = model
                self.speakers[uid] = SpeakerState(uid=uid, name=name, ip=z.ip_address, model=model,
                                                  is_soundbar=soundbar, system=system)
                self._bonds_dirty = True
        for uid in list(self.speakers):
            if uid not in zones:
                del self.speakers[uid]
        for uid, sp in self.speakers.items():
            household = self.household_of.get(uid, self.household)
            if sp.household and household != sp.household:  # moved to another system (downgrade / upgrade)
                with contextlib.suppress(Exception):
                    info = await self.call(lambda z=zones[uid]: z.get_speaker_info(refresh=True))
                    sp.system = system_of(info.get("display_version", ""))
                self._bonds_dirty = True
            sp.household = household
            sp.separate = bool(household and self.household and household != self.household)
        self.on_change()

    async def _read_household(self, z: soco.SoCo) -> str:
        # read fresh every time (SoCo caches household_id forever – a downgraded speaker moves system)
        try:
            out = await self.call(lambda: z.deviceProperties.GetHouseholdID())
            return str(out.get("CurrentHouseholdID") or "")
        except Exception as exc:  # noqa: BLE001
            log.debug("household of %s unreadable: %s", z.ip_address, exc)
            return ""

    async def _split_households(self, zones: dict[str, soco.SoCo]) -> dict[str, soco.SoCo]:
        """Which Sonos system each speaker belongs to (2.27.4). The main system (most speakers) comes first:
        favorites are read from the first speaker. 2.29: speakers of another system (an S2 home theater next to
        S1) are rooms of their own – their groups are read from their own system, they never join ours."""
        households = {uid: await self._read_household(z) for uid, z in zones.items()}
        main = main_household(households, self.household)
        self.household = main
        for uid, household in households.items():
            # unreadable this round: keep what we knew, else the main system
            self.household_of[uid] = household or self.household_of.get(uid) or main
        for uid in [u for u in self.household_of if u not in zones]:
            del self.household_of[uid]
        ours = {uid: z for uid, z in zones.items() if self.household_of[uid] == main}
        others = {uid: z for uid, z in zones.items() if uid not in ours}
        for uid, z in others.items():
            sp = self.speakers.get(uid)
            if sp is None or not sp.separate:
                log.info("%s belongs to another Sonos system %s – its own room, never grouped with the main system",
                         sp.name if sp else z.ip_address, self.household_of[uid])
        return {**ours, **others}

    def same_system(self, a: str, b: str) -> bool:
        """2.29: can these two rooms be grouped? (S1 and S2 cannot – Sonos itself refuses)"""
        return self.household_of.get(a, self.household) == self.household_of.get(b, self.household)

    def require_same_system(self, uid: str, coord_uid: str) -> None:
        if self.same_system(uid, coord_uid):
            return
        sp, chef = self.speakers.get(uid), self.speakers.get(coord_uid)
        name, other = (sp.name if sp else uid), (chef.name if chef else coord_uid)
        raise ValueError(f"„{name}“ gehört zu einem anderen Sonos-System als „{other}“ (S1 und S2) – "
                         "die beiden lassen sich nicht zusammen gruppieren.")

    def tv_on(self, uid: str) -> bool:
        """2.29: the TV plays in this room's group (as last polled)."""
        sp = self.speakers.get(uid)
        g = self.groups.get(sp.group) if sp else None
        return bool(g and is_tv_uri(g.uri) and g.transport in ("PLAYING", "TRANSITIONING"))

    def _tv_plays(self, uid: str, z, uri: str, state: str | None) -> bool:
        """3.0.2 (blocking – runs in the executor): the soundbar `uid` plays its TV. The TV input alone is not enough:
        without a signal for a while the TV is off and the room is free. Unreadable -> the TV plays (careful)."""
        if not is_tv_uri(uri) or state not in ("PLAYING", "TRANSITIONING"):
            self._tv_silent.pop(uid, None)
            return False
        try:
            code = int(z.deviceProperties.GetZoneInfo()["HTAudioIn"])
        except Exception as exc:  # noqa: BLE001
            log.debug("TV signal of %s unreadable: %s", uid, exc)
            code = None
        if code not in TV_NO_SIGNAL:
            self._tv_silent.pop(uid, None)
            return True
        now = time.monotonic()
        return now - self._tv_silent.setdefault(uid, now) < TV_OFF_AFTER_S

    async def tv_now(self, uid: str) -> bool:
        """3.0.2: does the TV play in this room's group right now? Asked before anything changes there, so it is read
        fresh – the last poll may be some seconds old. Only soundbars are asked, other rooms cost nothing."""
        if self.tv_on(uid):
            return True
        sp = self.speakers.get(uid)
        lead = (sp.group or uid) if sp else uid
        g = self.groups.get(lead)
        members = g.members if g else [uid]
        if lead not in self.zones or not any(u in self.speakers and self.speakers[u].is_soundbar for u in members):
            return False
        z = self.zones[lead]

        def _do() -> bool:
            uri = z.get_current_track_info().get("uri") or z.get_current_media_info().get("uri") or ""
            return self._tv_plays(lead, z, uri, z.get_current_transport_info().get("current_transport_state"))

        try:
            return await self.call(_do)
        except Exception as exc:  # noqa: BLE001 – not reachable: the last poll counts
            log.debug("TV check of %s failed: %s", uid, exc)
            return False

    async def refuse_tv(self, uid: str) -> None:
        """3.0.2: the TV plays in this room -> it stays exactly as it is."""
        if await self.tv_now(uid):
            raise self._tv_error(uid)

    def _tv_error(self, uid: str) -> TvPlaying:
        sp = self.speakers.get(uid)
        return TvPlaying(f"In „{sp.name if sp else uid}“ läuft gerade der Fernseher – SonosPulse schickt dort "
                         "nichts hin, solange er an ist.")

    def _system_leads(self) -> dict[str, soco.SoCo]:
        """2.29: one speaker per Sonos system (the first known one), the main system first."""
        leads: dict[str, soco.SoCo] = {}
        for uid, z in self.zones.items():
            leads.setdefault(self.household_of.get(uid, self.household), z)
        return leads

    # ------------------------------------------------------------------ polling
    async def poll(self) -> None:
        leads = self._system_leads()
        any_zone = leads.pop(self.household, None) or next(iter(self.zones.values()))
        groups_raw = await self.call(lambda: list(any_zone.all_groups))
        groups: dict[str, GroupState] = {}
        for household, lead in leads.items():  # 2.29: another Sonos system has its own groups
            try:
                groups_raw += await self.call(lambda z=lead: list(z.all_groups))
            except Exception as exc:  # noqa: BLE001 – keep that system's last groups, the main one is fine
                log.debug("groups of the other Sonos system %s unreadable: %s", household, exc)
                for old in self.groups.values():
                    if self.household_of.get(old.id) == household:
                        groups[old.id] = GroupState(id=old.id, members=list(old.members))
        for g in groups_raw:
            coord = g.coordinator
            if coord is None or coord.uid not in self.zones:
                continue
            members = [m.uid for m in g.members if m.uid in self.zones]
            if not members:
                continue
            members.sort(key=lambda u: (u != coord.uid, self.speakers.get(u, SpeakerState(u, u, "")).name.lower()))
            groups[coord.uid] = GroupState(id=coord.uid, members=members)
            for uid in members:
                sp = self.speakers.get(uid)
                if sp:
                    sp.group = coord.uid
                    sp.is_coordinator = uid == coord.uid

        async def read_speaker(uid: str) -> None:
            z = self.zones[uid]
            sp = self.speakers[uid]
            try:
                vol, mute = await self.call(lambda: (z.volume, z.mute))
                if not self.volume.busy(uid):
                    sp.volume = int(vol)
                sp.muted = bool(mute)
                sp.reachable = True
            except Exception as exc:  # noqa: BLE001
                sp.reachable = False
                log.debug("poll %s failed: %s", sp.name, exc)

        async def read_group(gs: GroupState) -> None:
            z = self.zones[gs.id]
            try:
                tr, ti, mi = await self.call(
                    lambda: (z.get_current_transport_info(), z.get_current_track_info(), z.get_current_media_info())
                )
            except Exception as exc:  # noqa: BLE001
                log.debug("transport poll %s failed: %s", gs.id, exc)
                old = self.groups.get(gs.id)
                if old:
                    gs.transport, gs.track, gs.uri, gs.play_mode = old.transport, old.track, old.uri, old.play_mode
                return
            gs.transport = tr.get("current_transport_state", "STOPPED")
            gs.uri = ti.get("uri") or mi.get("uri") or ""
            if (mi.get("uri") or "").startswith("x-rincon-queue:"):
                # 2.20: shuffle/repeat only exist for the Sonos queue (playlists, albums) – not for radio
                try:
                    gs.play_mode = await self.call(lambda: z.play_mode)
                except Exception:  # noqa: BLE001
                    old = self.groups.get(gs.id)
                    gs.play_mode = old.play_mode if old else ""
            art = ti.get("album_art") or ""
            if art.startswith("/"):
                art = f"http://{z.ip_address}:1400{art}"
            title = ti.get("title") or ""
            artist = ti.get("artist") or ""
            channel = mi.get("channel") or ""
            # radio: "Artist - Title" in the stream content, station name in media info
            if not artist and " - " in title and channel:
                artist, title = title.split(" - ", 1)
            gs.track = {
                "title": title or channel,
                "artist": artist,
                "album": ti.get("album") or channel,
                "cover": art,
                "position": hms_to_seconds(ti.get("position")),
                "duration": hms_to_seconds(ti.get("duration")),
                "station": channel,
            }
            if is_tv_uri(gs.uri):  # 2.29.1: the TV input reports the soundbar's id as title – it is the TV
                tv = await self.call(self._tv_plays, gs.id, z, gs.uri, gs.transport)
                if not tv:  # 3.0.2: only the input is selected, the TV is off -> nothing plays here
                    gs.transport = "STOPPED"
                gs.track = {"title": "Fernseher" if tv else "", "artist": "", "album": "", "cover": "", "position": 0,
                            "duration": 0, "station": "", "tv": tv}

        await asyncio.gather(
            *(read_speaker(uid) for uid in self.zones if uid in self.speakers),
            *(read_group(gs) for gs in groups.values()),
        )
        self.groups = groups
        self.last_poll_ok = time.time()
        self.last_error = None
        self.on_change()

    async def refresh_favorites(self) -> None:
        self._last_favorites = time.monotonic()
        z = next(iter(self.zones.values()))
        try:
            favs = await self.call(lambda: list(z.music_library.get_sonos_favorites(complete_result=True)))
        except Exception as exc:  # noqa: BLE001
            log.warning("favorites failed: %s", exc)
            return
        out, objs = [], {}
        for fav in favs:
            fid = getattr(fav, "item_id", None) or fav.title
            try:
                uri = fav.get_uri() or ""
            except Exception:  # noqa: BLE001
                uri = ""
            cover = getattr(fav, "album_art_uri", "") or ""
            if cover.startswith("/"):
                cover = f"http://{z.ip_address}:1400{cover}"
            out.append({
                "id": fid,
                "title": fav.title,
                "cover": cover,
                "kind": "queue" if _is_container(fav, uri) else "radio",
                # 2.4: no address of its own nor on its reference -> a folder (artist page, list of
                # playlists) that Sonos S1 can only browse, not play
                "folder": not uri and not _safe_uri(getattr(fav, "reference", None)),
            })
            objs[fid] = fav
        self.favorites, self._fav_objects = out, objs
        self.on_change()

    # ------------------------------------------------------------------ bonded devices
    async def refresh_bonds(self) -> None:
        """Parse the raw ZoneGroupState: which invisible devices (sub, surrounds,
        stereo-pair partner) belong to which visible room."""
        self._last_bonds = time.monotonic()
        self._bonds_dirty = False
        roots = []
        for z in self._system_leads().values():  # 2.29: every Sonos system has its own topology
            try:
                raw = await self.call(lambda z=z: z.zoneGroupTopology.GetZoneGroupState([])["ZoneGroupState"])
                roots.append(ET.fromstring(raw))
            except Exception as exc:  # noqa: BLE001
                log.debug("ZoneGroupState failed: %s", exc)
        if not roots:
            return
        ips: dict[str, str] = {}
        members = [m for root in roots for m in root.iter("ZoneGroupMember")]
        for el in members + [m for root in roots for m in root.iter("Satellite")]:
            host = urlparse(el.get("Location", "")).hostname
            if el.get("UUID") and host:
                ips[el.get("UUID")] = host

        async def model_of(uid: str) -> str:
            if uid not in self._models and uid in ips:
                try:
                    info = await self.call(lambda: soco.SoCo(ips[uid]).get_speaker_info())
                    self._models[uid] = info.get("model_name", "")
                except Exception:  # noqa: BLE001
                    self._models[uid] = ""
            return self._models.get(uid, "")

        for member in members:
            uid = member.get("UUID")
            sp = self.speakers.get(uid or "")
            if not sp:
                continue
            bonded = []
            for attr in ("HTSatChanMapSet", "ChannelMapSet"):
                for part in (member.get(attr) or "").split(";"):
                    if ":" not in part:
                        continue
                    other, channels = part.split(":", 1)
                    role = _bond_role(channels)
                    if other == uid or not role or any(b["uid"] == other for b in bonded):
                        continue
                    bonded.append({"uid": other, "role": role, "model": await model_of(other)})
            sp.bonded = bonded
        self.on_change()

    # ------------------------------------------------------------------ settings & names
    async def get_settings(self, uid: str) -> dict:
        z = self.zone(uid)
        sp = self.speakers[uid]
        keys = ["bass", "treble", "loudness"]
        if sp.has_sub:
            keys += ["sub_enabled", "sub_gain"]
        if sp.is_soundbar:
            keys += ["night_mode", "dialog_mode"]

        def _do() -> dict:
            out = {}
            for key in keys:
                try:
                    out[key] = getattr(z, key)
                except Exception as exc:  # noqa: BLE001 – unsupported on this model/firmware
                    log.debug("%s.%s unsupported: %s", sp.name, key, exc)
            return out

        return await self.call(_do)

    async def set_setting(self, uid: str, key: str, value) -> Any:
        if key not in SETTINGS:
            raise ValueError(f"unknown setting {key}")
        typ, lo, hi = SETTINGS[key]
        if typ is bool:
            value = bool(value)
        else:
            value = max(lo, min(hi, int(value)))
        await self.call(setattr, self.zone(uid), key, value)
        return value

    async def rename(self, uid: str, name: str) -> str:
        name = (name or "").strip()
        if not 1 <= len(name) <= 40:
            raise ValueError("Name muss 1–40 Zeichen lang sein")
        z = self.zone(uid)

        def _do() -> None:
            # keep the current icon/configuration, only change the name
            cur = z.deviceProperties.GetZoneAttributes()
            z.deviceProperties.SetZoneAttributes([
                ("DesiredZoneName", name),
                ("DesiredIcon", cur.get("CurrentIcon", "")),
                ("DesiredConfiguration", cur.get("CurrentConfiguration", "")),
            ])

        await self.call(_do)
        self.speakers[uid].name = name
        self.on_change()
        return name

    # ------------------------------------------------------------------ transport
    async def transport(self, coord_uid: str, action: str, position: float | None = None) -> None:
        z = self.zone(coord_uid)
        if self.tv_on(coord_uid):  # 2.29: the TV comes first – no pause / next from SonosPulse
            raise self._tv_error(coord_uid)
        if action == "play":
            await self.call(z.play)
        elif action == "pause":
            try:
                await self.call(z.pause)
            except SoCoUPnPException:
                await self.call(z.stop)  # radio streams cannot pause on S1
        elif action == "stop":
            await self.call(z.stop)
        elif action in ("next", "previous", "seek") and (action != "seek" or position is not None):
            try:
                if action == "seek":
                    await self.call(z.seek, seconds_to_hms(position))
                else:
                    await self.call(z.next if action == "next" else z.previous)
            except SoCoUPnPException as exc:
                # 2.21.2: radio / a single stream has no songs to skip ("UPnP Error 711 Illegal seek target")
                log.info("transport %s on %s refused: %s", action, coord_uid, exc)
                what = {"next": "Weiter", "previous": "Zurück", "seek": "Spulen"}[action]
                raise ValueError(f"{what} geht hier nicht – bei Radio oder einem einzelnen Stream "
                                 "gibt es keine Liste zum Springen") from exc
        else:
            raise ValueError(f"unsupported action {action}")
        self.request_poll()

    async def play_stream(self, coord_uid: str, stream_uri: str, marker: str) -> str:
        """Start our MP3 stream on the coordinator unless it is already playing it."""
        z = self.zone(coord_uid)
        try:
            stream_uri = self.with_delay(stream_uri, self.stream_delay(coord_uid))
        except Exception as exc:  # noqa: BLE001 – a delay hook must never stop the music
            log.debug("stream delay hook failed: %s", exc)

        def _do() -> str:
            ti = z.get_current_track_info()
            uri = ti.get("uri") or z.get_current_media_info().get("uri") or ""
            state = z.get_current_transport_info().get("current_transport_state")
            if self._tv_plays(coord_uid, z, uri, state):
                raise self._tv_error(coord_uid)  # 2.29: read fresh – never cut into the TV
            if marker in uri:
                if state != "PLAYING":
                    z.play()
                    return "resumed"
                return "already"
            z.play_uri(stream_uri, title="SonosPulse")
            return "started"

        result = await self.call(_do)
        log.info("stream on %s: %s", self.speakers.get(coord_uid, SpeakerState(coord_uid, coord_uid, "")).name, result)
        self.request_poll()
        return result

    async def play_guest(self, coord_uid: str, uri: str) -> str:
        """2.29: a room of the other Sonos system plays the group's stream (exactly this uri, with its delay).
        Never while its TV plays."""
        z = self.zone(coord_uid)

        def _do() -> str:
            cur = z.get_current_track_info().get("uri") or z.get_current_media_info().get("uri") or ""
            state = z.get_current_transport_info().get("current_transport_state")
            if self._tv_plays(coord_uid, z, cur, state):
                raise self._tv_error(coord_uid)
            if cur == uri and state == "PLAYING":
                return "already"
            z.play_uri(uri, title="SonosPulse")
            return "started"

        result = await self.call(_do)
        self.request_poll()
        return result

    async def restream(self, coord_uid: str, marker: str, delay_ms: int) -> bool:
        """2.24: the group plays our stream with another delay than it should -> start it again with the
        right one (a short gap). Nothing happens if it plays something else or the delay is right."""
        if coord_uid not in self.zones:
            return False
        z = self.zone(coord_uid)

        def _do() -> bool:
            uri = z.get_current_track_info().get("uri") or z.get_current_media_info().get("uri") or ""
            if marker not in uri:
                return False
            want = self.with_delay(uri, delay_ms)
            if want == uri:
                return False
            z.play_uri(want, title="SonosPulse")
            return True

        changed = await self.call(_do)
        if changed:
            log.info("stream on %s restarted with %d ms delay", coord_uid, delay_ms)
            self.request_poll()
        return changed

    async def stop_if_uri(self, coord_uid: str, marker: str) -> bool:
        z = self.zone(coord_uid)

        def _do() -> bool:
            uri = z.get_current_track_info().get("uri") or ""
            if marker in uri:
                z.stop()
                return True
            return False

        stopped = await self.call(_do)
        self.request_poll()
        return stopped

    async def play_favorite(self, coord_uid: str, fav_id: str) -> None:
        fav = self._fav_objects.get(fav_id)
        if fav is None:
            raise KeyError(f"unknown favorite {fav_id}")
        if self.tv_on(coord_uid):  # 2.29
            raise self._tv_error(coord_uid)
        z = self.zone(coord_uid)

        def _do() -> str:
            ref = getattr(fav, "reference", None)
            uri = _safe_uri(fav) or _safe_uri(ref)  # some favorites carry no resource of their own
            meta = getattr(fav, "resource_meta_data", "") or ""

            def via_queue() -> None:
                z.clear_queue()
                z.add_to_queue(ref)
                z.play_from_queue(0)

            def via_container() -> None:
                # 2.3.2: music-service containers whose favorite carries no resource at all –
                # the Sonos app enqueues them as x-rincon-cpcontainer:<item id> with the DIDL
                # (incl. the service account <desc>) as metadata
                item_id = getattr(ref, "item_id", "") or ""
                if not item_id:
                    raise RuntimeError("keine Inhalts-ID")
                didl = meta or _didl(ref)
                z.clear_queue()
                z.avTransport.AddURIToQueue([
                    ("InstanceID", 0), ("EnqueuedURI", f"x-rincon-cpcontainer:{item_id}"),
                    ("EnqueuedURIMetaData", didl), ("DesiredFirstTrackNumberEnqueued", 0),
                    ("EnqueueAsNext", 0),
                ])
                z.play_from_queue(0)

            # Sonos favorites can be radio streams, single tracks, playlists or albums of a
            # music service. Each needs a different start; try the likely one first, then the
            # others (like the Sonos app does) before giving up.
            attempts: list[tuple[str, Callable[[], Any]]] = []
            container = _is_container(fav, uri)
            if container and ref is not None:
                attempts.append(("queue", via_queue))
            if meta and uri:
                attempts.append(("uri+meta", lambda: z.play_uri(uri, meta=meta)))
            if uri:
                attempts.append(("uri", lambda: z.play_uri(uri, title=fav.title)))
            if not container and ref is not None:
                attempts.append(("queue", via_queue))
            if ref is not None and not uri:
                attempts.append(("container", via_container))
            errors = []
            for name, fn in attempts:
                try:
                    fn()
                    return name
                except Exception as exc:  # noqa: BLE001
                    errors.append(f"{name}: {exc}")
                    log.info("favorite %r via %s failed: %s", fav.title, name, exc)
            scheme = uri.split(":", 1)[0] or "?"
            log.warning("favorite %r (%s) cannot be started: %s", fav.title, uri[:120], " | ".join(errors))
            if not uri:
                raise RuntimeError(FOLDER_HINT.format(title=fav.title))
            raise RuntimeError(
                f"„{fav.title}“ lässt sich auf Sonos S1 nicht starten ({_service_hint(scheme)}). "
                f"Sonos meldet: {errors[-1] if errors else 'keine Adresse'}"
            )

        how = await self.call(_do)
        log.info("favorite %r started via %s", fav.title, how)
        self.request_poll()

    # ------------------------------------------------------------------ volume
    async def _send_volume(self, uid: str, value: int) -> None:
        z = self.zone(uid)
        await self.call(setattr, z, "volume", value)

    def set_volume(self, uid: str, value: int) -> None:
        self.zone(uid)
        sp = self.speakers[uid]
        sp.volume = max(0, min(100, int(value)))
        self.volume.submit(uid, sp.volume)
        self.on_change()

    async def set_mute(self, uid: str, mute: bool | None = None) -> bool:
        z = self.zone(uid)
        sp = self.speakers[uid]
        target = (not sp.muted) if mute is None else bool(mute)
        await self.call(setattr, z, "mute", target)
        sp.muted = target
        self.on_change()
        return target

    async def set_play_mode(self, coord_uid: str, shuffle: bool | None = None, repeat: str | None = None) -> str:
        """2.20: Sonos' own shuffle / repeat (off | all | one) for a group playing its Sonos queue."""
        z = self.zone(coord_uid)
        cur_shuffle, cur_repeat = soco.core.PLAY_MODES.get(self.groups.get(coord_uid, GroupState(coord_uid)).play_mode
                                                           or "NORMAL", (False, False))
        new_shuffle = cur_shuffle if shuffle is None else bool(shuffle)
        if repeat is not None and repeat not in ("off", "all", "one"):
            raise ValueError("Wiederholen: off, all oder one")
        new_repeat = cur_repeat if repeat is None else {"off": False, "all": True, "one": "ONE"}[repeat]
        mode = next(m for m, v in soco.core.PLAY_MODES.items() if v == (new_shuffle, new_repeat))
        await self.call(setattr, z, "play_mode", mode)
        if coord_uid in self.groups:
            self.groups[coord_uid].play_mode = mode
        self.on_change()
        return mode

    def group_volume(self, coord_uid: str) -> int:
        g = self.groups.get(coord_uid)
        if not g:
            return 0
        vols = [self.speakers[u].volume for u in g.members if u in self.speakers]
        return max(vols) if vols else 0

    def set_group_volume(self, coord_uid: str, master: int, phase: str | None = None) -> dict[str, int]:
        """Scale every member proportionally to its share of the loudest member.

        The base ratios are snapshotted when a drag starts and reused for every move
        until the drag ends (phase="end") or 1.5 s pass without movement – so dragging
        down to 0 and back up restores the original balance.
        """
        g = self.groups.get(coord_uid)
        if not g:
            raise KeyError(f"unknown group {coord_uid}")
        return self.scale_volume(f"group:{coord_uid}", g.members, master, phase)

    def members_volume(self, members) -> int:
        vols = [self.speakers[u].volume for u in members if u in self.speakers]
        return max(vols) if vols else 0

    def scale_volume(self, key: str, members, master: int, phase: str | None = None) -> dict[str, int]:
        """Proportional volume for an arbitrary set of speakers (group or Verbund)."""
        master = max(0, min(100, int(master)))
        now = time.monotonic()
        drag = self._drags.get(key)
        members = [u for u in members if u in self.speakers]
        if not members:
            raise KeyError("no reachable speakers")
        if (
            phase == "start" or drag is None or now - drag.last > GROUP_DRAG_TIMEOUT
            or set(drag.base) != set(members)
        ):
            base = {u: self.speakers[u].volume for u in members}
            drag = _GroupDrag(base=base, base_master=max(base.values(), default=0), last=now)
            self._drags[key] = drag
        drag.last = now
        if drag.base_master <= 0:
            targets = {u: master for u in members}
        else:
            factor = master / drag.base_master
            targets = {u: max(0, min(100, round(v * factor))) for u, v in drag.base.items()}
        for uid, vol in targets.items():
            if self.speakers[uid].volume != vol or phase == "end":
                self.speakers[uid].volume = vol
                self.volume.submit(uid, vol)
        if phase == "end":
            self._drags.pop(key, None)
        self.on_change()
        return targets

    async def set_group_mute(self, coord_uid: str, mute: bool | None = None) -> bool:
        g = self.groups.get(coord_uid)
        if not g:
            raise KeyError(coord_uid)
        if mute is None:
            mute = not all(self.speakers[u].muted for u in g.members if u in self.speakers)
        await asyncio.gather(*(self.set_mute(u, mute) for u in g.members), return_exceptions=True)
        return mute

    # ------------------------------------------------------------------ grouping
    def _invalidate_topology(self) -> None:
        for z in self._system_leads().values():  # SoCo shares the cache per Sonos system
            zgs = getattr(z, "zone_group_state", None)
            clear = getattr(zgs, "clear_cache", None)
            if callable(clear):
                with contextlib.suppress(Exception):
                    clear()

    async def join(self, uid: str, coord_uid: str) -> None:
        if uid == coord_uid:
            return
        self.require_same_system(uid, coord_uid)
        if self.speakers[uid].group != coord_uid:
            await self.refuse_tv(uid)
        await self.call(self.zone(uid).join, self.zone(coord_uid))
        await self._after_topology_change()

    async def unjoin(self, uid: str, avoid=()) -> str | None:
        """Remove a speaker from its group. Returns the group's new coordinator if `uid` was it.
        2.12.1: `avoid` = rooms that leave too (a Verbund) – the Chef role goes to a room that stays.
        2.12.2: S1 does not answer DelegateGroupCoordinationTo (the speaker hangs ~4 s). A plain unjoin is
        enough there: Sonos picks the new Chef itself and the music keeps playing (tested live). We read
        which room it picked; if that room leaves too (`avoid`), it leaves as well until a staying room leads.
        3.0.1: rooms leaving one right after the other ("Musik mitnehmen"): we only return once the topology
        shows it, and look again before the Chef goes. Before, a room that had left a second ago still counted
        as a member and was taken for the new Chef – the music moved into the wrong room."""
        g = self.group_of(uid)
        if g and g.id == uid and len(g.members) > 1:
            self._invalidate_topology()
            with contextlib.suppress(Exception):
                await self.poll()
            g = self.group_of(uid)
        if not (g and g.id == uid and len(g.members) > 1):
            old = g.id if g and g.id != uid else None
            await self.call(self.zone(uid).unjoin)
            await self._after_topology_change()
            if old:
                await self._gone_from(old, [uid])
            return None
        others = [u for u in g.members if u != uid]
        stay = [u for u in others if u not in avoid]
        probe = (stay or others)[0]
        leaving, new_coord = uid, probe
        for _ in range(len(others)):
            slow = await self._step_out(leaving)
            await self._after_topology_change()
            new_coord = await self._coordinator_after(probe, leaving, tries=20 if slow else 6)
            if not stay or new_coord not in avoid:
                break
            log.info("Sonos made %s the Chef, but it leaves too – it steps out as well", new_coord)
            leaving = new_coord
        return new_coord

    async def _step_out(self, uid: str) -> bool:
        """The Chef steps out of its group. S1 first hands the group over and may answer later than our
        4 s SOAP timeout – that is no failure (2.26.3: live it ended in an error 500 although the music had
        moved, and the sleep timer / players stayed with the old Chef). The topology tells what happened.
        True = it did not answer in time."""
        try:
            await self.call(self.zone(uid).unjoin)
            return False
        except requests.exceptions.ReadTimeout:
            log.info("%s takes a while to hand over its group – watching the topology",
                     self.speakers.get(uid, SpeakerState(uid, uid, "")).name)
            return True

    async def _gone_from(self, old: str, uids, tries: int = 6) -> bool:
        """3.0.1: wait until the topology shows that these rooms left the group led by `old`."""
        for _ in range(tries):
            self._invalidate_topology()
            with contextlib.suppress(Exception):
                await self.poll()
            if all(self.speakers[u].group != old for u in uids if u in self.speakers):
                return True
            await asyncio.sleep(0.3)
        return False

    async def _coordinator_after(self, probe: str, left: str, tries: int = 6) -> str:
        """Coordinator of `probe` once the topology shows that `left` is gone (the speakers need a moment)."""
        for _ in range(tries):
            self._invalidate_topology()  # 3.0.1: SoCo keeps the topology for 5 s – without this we asked the memory
            await self.poll()
            sp = self.speakers.get(probe)
            if sp and sp.group and sp.group != left:
                return sp.group
            await asyncio.sleep(0.3)
        return probe  # topology not updated in time – best guess

    # ------------------------------------------------------------------ 2.26: what plays, and moving it
    async def capture(self, coord_uid: str) -> dict:
        """What this group has loaded right now – enough to load it again here or on another speaker."""
        z = self.zone(coord_uid)

        def _do() -> dict:
            media = z.avTransport.GetMediaInfo([("InstanceID", 0)])
            pos = z.avTransport.GetPositionInfo([("InstanceID", 0)])
            state = z.get_current_transport_info().get("current_transport_state") or ""
            try:
                track = int(pos.get("Track") or 0)
            except (TypeError, ValueError):
                track = 0
            return {"uri": media.get("CurrentURI") or "", "meta": media.get("CurrentURIMetaData") or "",
                    "track": track, "rel": pos.get("RelTime") or "", "duration": pos.get("TrackDuration") or "",
                    "state": state, "owner": coord_uid}

        return await self.call(_do)

    @staticmethod
    def _seekable(snap: dict) -> bool:
        bad = ("", "0:00:00", "NOT_IMPLEMENTED")
        return snap.get("rel") not in bad and snap.get("duration") not in bad

    async def restore(self, coord_uid: str, snap: dict | None, play: bool = False) -> bool:
        """Load what `capture` saw (on the same or another coordinator), at the same song and second.
        Returns False when there was nothing to load."""
        if not snap or not snap.get("uri"):
            return False
        z = self.zone(coord_uid)

        def _do() -> None:
            uri = snap["uri"]
            if uri.startswith("x-rincon-queue:"):
                z.play_from_queue(max(0, int(snap.get("track") or 1) - 1), start=False)
            else:
                z.avTransport.SetAVTransportURI([("InstanceID", 0), ("CurrentURI", uri),
                                                 ("CurrentURIMetaData", snap.get("meta") or "")])
            if self._seekable(snap):
                with contextlib.suppress(Exception):
                    z.seek(snap["rel"])
            if play:
                z.play()

        await self.call(_do)
        self.request_poll()
        return True

    async def take_over(self, old: str, new: str) -> dict:
        """2.26 👑 "Zum Chef machen": `new` (a room of old's group) leads the group from now on.
        S1 has no working DelegateGroupCoordinationTo, so: `new` steps out, gets what the group plays
        (same song, same second – a Sonos queue is copied), then every other room joins it. Each room is
        quiet for about a second. If the music cannot move (e.g. TV sound), `new` goes back, nothing is lost."""
        g = self.groups.get(old)
        if not g or new not in g.members:
            raise KeyError("Dieser Raum ist nicht in der Gruppe")
        if new == old:
            return {}
        snap = await self.capture(old)
        zo, zn = self.zone(old), self.zone(new)
        others = [u for u in g.members if u != new and u in self.zones]

        def _queue() -> list:
            items: list = []
            while len(items) < 1000:
                batch = list(zo.get_queue(start=len(items), max_items=100))
                # copied as Sonos lists them – 2.26.1 added a music-service account <desc> here and S1
                # refused the whole queue with UPnP error 800 (2.26.2: back to the plain copy)
                items.extend(batch)
                if len(batch) < 100:
                    break
            return items

        items = await self.call(_queue) if snap["uri"].startswith("x-rincon-queue:") else None
        await self.call(zn.unjoin)
        try:
            if items is not None:
                def _fill() -> None:
                    zn.clear_queue()
                    if items:
                        zn.add_multiple_to_queue(items)
                await self.call(_fill)
            await self.restore(new, snap, play=snap["state"] in ("PLAYING", "TRANSITIONING"))
        except Exception as exc:
            log.warning("Chef change %s -> %s: the music could not move (%s) – back to the old group", old, new, exc)
            with contextlib.suppress(Exception):
                await self.call(zn.join, zo)
            await self._after_topology_change()
            raise RuntimeError("Die Musik lässt sich nicht auf diesen Raum übertragen (z. B. TV-Ton) – "
                               "der Chef bleibt, wie er war.") from exc
        results = await asyncio.gather(*(self.call(self.zone(u).join, zn) for u in others), return_exceptions=True)
        for r in results:
            if isinstance(r, Exception):
                log.warning("Chef change: a room did not follow: %s", r)
        await self._after_topology_change()
        log.info("Chef change: %s leads the group now (was %s)",
                 self.speakers.get(new, SpeakerState(new, new, "")).name, old)
        return snap

    async def _tv_rooms(self, uids) -> set[str]:
        uids = list(uids)
        return {u for u, tv in zip(uids, await asyncio.gather(*(self.tv_now(u) for u in uids))) if tv}

    async def group_all(self, coord_uid: str) -> set[str]:
        """Returns the rooms that stay as they are because their TV plays (3.0.2)."""
        coord = self.zone(coord_uid)
        # 2.29: "alle Räume" = all rooms of that Sonos system
        rooms = [u for u in self.zones if u != coord_uid and self.speakers.get(u)
                 and self.speakers[u].group != coord_uid and self.same_system(u, coord_uid)]
        tv = await self._tv_rooms(rooms)
        results = await asyncio.gather(*(self.call(self.zones[u].join, coord) for u in rooms if u not in tv),
                                       return_exceptions=True)
        for r in results:
            if isinstance(r, Exception):
                log.warning("group all: %s", r)
        await self._after_topology_change()
        return tv

    async def ungroup_all(self) -> None:
        tasks = []
        for g in self.groups.values():
            for uid in g.members:
                if uid != g.id:
                    tasks.append(self.call(self.zone(uid).unjoin))
        for r in await asyncio.gather(*tasks, return_exceptions=True):
            if isinstance(r, Exception):
                log.warning("ungroup all: %s", r)
        await self._after_topology_change()

    async def set_group_members(self, coord_uid: str, members, exact: bool = True) -> list[str]:
        """Make `coord_uid` the coordinator of a group containing `members`.

        exact=True  -> rooms currently in that group but not in `members` are removed (scenes)
        exact=False -> only missing rooms are added (Verbund: keep rooms the user added on top)
        3.0.2: a room of another group whose TV plays is left out – it stays as it is.
        Returns the uids that were newly joined.
        """
        coord = self.zone(coord_uid)
        wanted = {u for u in members if u in self.zones and self.same_system(u, coord_uid)} | {coord_uid}
        sp = self.speakers[coord_uid]
        wanted -= await self._tv_rooms(u for u in wanted if u in self.speakers
                                       and self.speakers[u].group != (sp.group or coord_uid))
        left = sp.group if sp.group and sp.group != coord_uid else None
        if left:
            await self.call(coord.unjoin)  # leave a foreign group first, become standalone
            current: list[str] = []
        else:
            g = self.groups.get(coord_uid)
            current = list(g.members) if g else []
        errors = []
        if exact:
            extras = [u for u in current if u not in wanted]
            errors += await asyncio.gather(*(self.call(self.zone(u).unjoin) for u in extras),
                                           return_exceptions=True)
        to_join = [u for u in wanted if u != coord_uid and u not in current]
        joined = await asyncio.gather(*(self.call(self.zone(u).join, coord) for u in to_join),
                                      return_exceptions=True)
        for err in errors + joined:
            if isinstance(err, Exception):
                log.warning("regroup: %s", err)
        failed = [u for u, err in zip(to_join, joined) if isinstance(err, Exception)]
        if failed:
            await self._rejoin_missing(coord_uid, failed)
        await self._after_topology_change()
        if left:
            await self._gone_from(left, wanted)  # 3.0.1: the next command must see the group without them
        return to_join

    REJOIN_WAIT = 2.0

    async def _rejoin_missing(self, coord_uid: str, uids: list[str]) -> None:
        """2.27.1: several S1 rooms joining at once answer slowly (4 s timeout). Most join anyway, one can get
        lost (live 09.12.: Kitchen 3 stayed out of the Verbund Küche) -> look again, join the missing ones one by one."""
        await asyncio.sleep(self.REJOIN_WAIT)
        self._invalidate_topology()
        with contextlib.suppress(Exception):
            await self.poll()
        coord = self.zone(coord_uid)
        for uid in uids:
            if self.speakers[uid].group == coord_uid:
                continue
            try:
                await self.call(self.zone(uid).join, coord)
                log.info("regroup: %s joined on the second try", self.speakers[uid].name)
            except Exception as exc:  # noqa: BLE001
                log.warning("regroup (second try): %s", exc)

    async def _after_topology_change(self) -> None:
        self._invalidate_topology()
        self._bonds_dirty = True
        self._drags.clear()
        await asyncio.sleep(0.4)
        self.request_poll()

    # ------------------------------------------------------------------ state
    def snapshot(self) -> dict:
        speakers = sorted((sp.as_dict() for sp in self.speakers.values()), key=lambda s: s["name"].lower())
        groups = []
        for g in self.groups.values():
            names = [self.speakers[u].name for u in g.members if u in self.speakers]
            label = names[0] if names else g.id
            if len(names) > 1:
                label += f" + {len(names) - 1}"
            groups.append({
                "id": g.id,
                "name": label,
                "members": g.members,
                "volume": self.group_volume(g.id),
                "muted": all(self.speakers[u].muted for u in g.members if u in self.speakers),
                "transport": g.transport,
                "uri": g.uri,
                "track": g.track,
                "play_mode": g.play_mode,
            })
        groups.sort(key=lambda x: x["name"].lower())
        return {"speakers": speakers, "groups": groups, "favorites": self.favorites}
