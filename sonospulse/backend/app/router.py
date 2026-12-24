"""
Playback router: decides which source is active and where audio goes.

* Spotify / YouTube start  -> muxer switches to that FIFO, the *current* group coordinator
  gets x-rincon-mp3radio://<LAN_IP>:8090/stream.mp3 (only if it is not already on it).
* Bridge paused            -> muxer injects silence, Sonos keeps the TCP stream open.
* Native Sonos playback    -> bridges are paused, muxer idles.
* Idle for N minutes       -> stream is stopped on the Sonos.
* All UI commands (REST + WebSocket) end up here.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from typing import Any

from .bridges import MuxerClient, SpotifyBridge, YouTubeBridge
from .config import Settings, detect_lan_ip
from .scenes import SceneStore
from .sleep import SleepTimers
from .sonos import SonosManager

log = logging.getLogger("sonospulse.router")

BRIDGES = ("spotify", "youtube")
TAKEOVER_GRACE_S = 10.0
SOURCE_VOLUME_GRACE_S = 4.0
HEAL_INTERVAL_S = 5.0
HEAL_RETRY_S = 30.0
MANUAL_REMOVE_RESPECT_S = 600.0  # a room the user removed on purpose is not pulled back for 10 min
ORPHAN_STOP_S = 120.0  # 2.27.3: a silent stream of ours nobody owns any more is stopped after 2 min


class PlaybackRouter:
    def __init__(self, settings: Settings, sonos: SonosManager, muxer: MuxerClient,
                 spotify: SpotifyBridge, youtube: YouTubeBridge, notify) -> None:
        self.settings = settings
        self.sonos = sonos
        self.muxer = muxer
        self.bridges = {"spotify": spotify, "youtube": youtube}
        self.notify = notify
        self.source: str | None = None
        self.active_speaker: str | None = None
        self._streaming_on: str | None = None
        self._stream_started = 0.0
        self._idle_since: float | None = None
        self._activated_at: dict[str, float] = {}
        self._lock = asyncio.Lock()
        self._lan_ip: str | None = None
        self._sonos_anchor: tuple[str, float, float] | None = None  # (track key, pos, ts)
        self._task: asyncio.Task | None = None
        self._takeover_running = False
        # set by the ZoneManager (2.0): True if a group currently plays an extra zone
        self.zone_owner = lambda _coord: False
        self.zone_pause = None  # async (coord) -> None
        self.zone_transport = None  # async (coord, action, position) -> None
        self.zone_release = None  # async (coord) -> None; a Sonos favorite ends the zone (2.12)
        self.zone_joins = None  # async (uid, coord) -> None; a zone's room joins another group (2.21.3)
        self.zone_rechef = None  # (old, new) -> None; a group a zone plays in got a new Chef (2.26)
        self.links = None  # 2.29: SystemLinks – rooms of the other Sonos system play along through SonosPulse
        self.queue_transport = None  # async (action) -> bool; SonosPulse queue (2.2)
        self.scenes = SceneStore(settings.data_dir)
        self.sleep = SleepTimers(sonos, self.pause_group, notify)
        self._manual_removed: dict[str, float] = {}
        self._heal_tried: dict[str, float] = {}
        self._last_heal = 0.0
        self._healing = False
        self._orphan_since: dict[str, float] = {}

    # ------------------------------------------------------------------ basics
    @property
    def lan_ip(self) -> str:
        if self.settings.lan_ip:
            return self.settings.lan_ip
        if not self._lan_ip or self._lan_ip == "127.0.0.1":
            self._lan_ip = detect_lan_ip(self.sonos.any_ip())
        return self._lan_ip

    @property
    def stream_marker(self) -> str:
        return f":{self.settings.stream_port}{self.settings.stream_path}"

    @property
    def stream_uri(self) -> str:
        return self.settings.stream_uri(self.lan_ip)

    @property
    def active_group(self) -> str | None:
        sp = self.sonos.speakers.get(self.active_speaker or "")
        if sp and sp.group in self.sonos.groups:
            return sp.group
        return None

    def start(self) -> None:
        self._task = asyncio.create_task(self._idle_loop())

    # ------------------------------------------------------------------ sonos changes
    def on_sonos_change(self) -> None:
        self._resolve_active_speaker()
        coord = self.active_group
        g = self.sonos.groups.get(coord or "")
        if not g:
            return
        ours = self.stream_marker in (g.uri or "")
        # 2.0: a group playing another SonosPulse zone (/zone/<id>.mp3) is not a "native takeover",
        # and the default device must never move its stream onto it
        zone_owned = self.zone_owner(coord) or "/zone/" in (g.uri or "")
        # someone started native playback (old app, favorite, line-in) while a bridge owned the group
        if zone_owned:
            pass
        elif (
            self.source in BRIDGES and not ours and g.uri and g.transport == "PLAYING"
            and time.monotonic() - self._stream_started > TAKEOVER_GRACE_S
        ):
            log.info("native Sonos playback took over from %s", self.source)
            asyncio.create_task(self._takeover_by_sonos())
        elif self.source is None and not ours and g.transport in ("PLAYING", "PAUSED_PLAYBACK"):
            self.source = "sonos"
        elif self.source == "sonos" and g.transport == "STOPPED" and not g.track.get("title"):
            self.source = None
        # moving the stream when the target group changed under us
        if (self.source in BRIDGES and self._streaming_on and self._streaming_on != coord
                and not zone_owned):
            asyncio.create_task(self._move_stream(self._streaming_on, coord))
        self._update_sonos_anchor(g)
        if not self._healing and time.monotonic() - self._last_heal > HEAL_INTERVAL_S:
            self._last_heal = time.monotonic()
            asyncio.create_task(self._heal_verbuende())

    # ------------------------------------------------------------------ Verbund logic
    def _ratio_volume(self, v: dict, uid: str) -> int | None:
        """Volume for `uid` that restores the saved balance relative to the Verbund coordinator."""
        vols = v.get("volumes") or {}
        vc = v["coordinator"]
        anchor = self.sonos.speakers.get(vc)
        if uid not in vols or not vols.get(vc) or not anchor:
            return None
        return max(0, min(100, round(vols[uid] * anchor.volume / vols[vc])))

    async def _join_verbund_members(self, v: dict, target: str, exact: bool = False) -> None:
        newly = await self.sonos.set_group_members(target, v["members"], exact=exact)
        await self.sonos.poll()  # fresh topology before anything routes audio to the new coordinator
        for uid in newly:
            vol = self._ratio_volume(v, uid)
            if vol is not None:
                self.sonos.set_volume(uid, vol)

    async def _assemble_verbund_for_playback(self) -> None:
        """Called right before a bridge starts streaming: complete the Verbund of the target room."""
        coord = self.active_group
        v = self.scenes.verbund_of(self.active_speaker or "") or self.scenes.verbund_of(coord or "")
        if not v:
            return
        speakers = self.sonos.speakers
        vc = v["coordinator"] if v["coordinator"] in speakers else next(
            (u for u in v["members"] if u in speakers), None)
        if not vc:
            return
        if self._tv_on(coord):
            return  # 3.0.2: the TV plays there – nobody joins it
        g = self.sonos.groups.get(coord or "")
        foreign_rooms = bool(g and any(u not in v["members"] for u in g.members))
        # keep a mixed group's coordinator; otherwise prefer the Verbund's (wired) coordinator
        target = coord if (coord and foreign_rooms) else vc
        missing = [u for u in v["members"] if u in speakers and speakers[u].group != target]
        if not missing and (not g or g.id == target):
            return
        log.info("Verbund %s: assembling for playback", v["name"])
        try:
            await self._join_verbund_members(v, target)
            self.active_speaker = target
        except Exception as exc:  # noqa: BLE001
            log.warning("Verbund %s: assemble failed: %s", v["name"], exc)

    async def _heal_verbuende(self) -> None:
        """Re-join Verbund members that dropped out while the Verbund is playing."""
        self._healing = True
        try:
            now = time.monotonic()
            for v in self.scenes.verbuende():
                if not v["keep_together"]:
                    continue
                anchor = self.sonos.speakers.get(v["coordinator"])
                g = self.sonos.groups.get(anchor.group) if anchor else None
                if not g or g.transport != "PLAYING":
                    continue
                for uid in v["members"]:
                    sp = self.sonos.speakers.get(uid)
                    if not sp or not sp.reachable or sp.group == g.id:
                        continue
                    if now - self._manual_removed.get(uid, 0) < MANUAL_REMOVE_RESPECT_S:
                        continue
                    if now - self._heal_tried.get(uid, 0) < HEAL_RETRY_S:
                        continue
                    own = self.sonos.groups.get(sp.group)
                    if own and (len(own.members) > 1 or own.transport == "PLAYING"):
                        continue  # busy with something else – leave it alone
                    self._heal_tried[uid] = now
                    log.info("Verbund %s: re-joining %s", v["name"], sp.name)
                    try:
                        await self.sonos.join(uid, g.id)
                        vol = self._ratio_volume(v, uid)
                        if vol is not None:
                            self.sonos.set_volume(uid, vol)
                    except Exception as exc:  # noqa: BLE001
                        log.warning("re-join %s failed: %s", sp.name, exc)
        finally:
            self._healing = False

    def _resolve_active_speaker(self) -> None:
        if self.active_speaker in self.sonos.speakers:
            return
        pref = self.sonos.resolve_speaker(self.settings.default_coordinator)
        if pref:
            self.active_speaker = pref
            return
        playing = [g.id for g in self.sonos.groups.values() if g.transport == "PLAYING"]
        if playing:
            self.active_speaker = playing[0]
        elif self.sonos.groups:
            self.active_speaker = sorted(
                self.sonos.groups, key=lambda u: self.sonos.speakers[u].name.lower() if u in self.sonos.speakers else u
            )[0]

    def _update_sonos_anchor(self, g) -> None:
        tr = g.track or {}
        key = f"{tr.get('title')}|{tr.get('artist')}|{g.uri}"
        pos = tr.get("position")
        if pos is None:
            self._sonos_anchor = (key, 0.0, time.time())
            return
        now = time.time()
        if self._sonos_anchor and self._sonos_anchor[0] == key:
            _, apos, ats = self._sonos_anchor
            expected = apos + (now - ats if g.transport == "PLAYING" else 0)
            if abs(expected - pos) < 2.0:
                return
        self._sonos_anchor = (key, float(pos), now)

    async def _pause_bridge(self, name: str) -> None:
        bridge = self.bridges[name]
        if not (bridge.state.playing or bridge.state.loading):
            return
        try:
            await bridge.command("pause")
            # mark locally right away so a late metadata event cannot re-route to it
            bridge.state.playing = bridge.state.loading = False
        except Exception as exc:  # noqa: BLE001
            log.debug("pause %s failed: %s", name, exc)

    async def _takeover_by_sonos(self) -> None:
        if self._takeover_running:
            return
        self._takeover_running = True
        try:
            async with self._lock:
                prev = self.source
                self.source = "sonos"
                self._streaming_on = None
                await self.muxer.set_state(None, False)
                if prev in BRIDGES:
                    await self._pause_bridge(prev)
        finally:
            self._takeover_running = False
        self.notify()

    async def _move_stream(self, old: str, new: str | None) -> None:
        async with self._lock:
            if self._streaming_on != old:
                return
            if old in self.sonos.groups:
                try:
                    await self.sonos.stop_if_uri(old, self.stream_marker)
                except Exception as exc:  # noqa: BLE001
                    log.debug("stop old stream failed: %s", exc)
            self._streaming_on = None
            if new and self.source in BRIDGES:
                st = self.bridges[self.source].state
                if st.playing or getattr(st, "loading", False):
                    await self._start_stream(new)
                else:
                    # 2.27.2: paused music only moves along – no silent stream in a room nobody listens to
                    # (a Nest Mini in that Verbund played along with it for ever); ▶ starts it there
                    self._streaming_on = new

    # ------------------------------------------------------------------ bridges
    async def on_bridge_event(self, source: str, event: str) -> None:
        bridge = self.bridges[source]
        st = bridge.state
        if event in ("active", "senderConnect", "playing", "online"):
            self._activated_at.setdefault(source, time.monotonic())
        if event in ("inactive", "senderDisconnect", "offline"):
            self._activated_at.pop(source, None)

        if st.playing or st.loading:
            await self._route_to_bridge(source, start_event=event in ("playing", "loading", "will_play"))
        elif self.source == source:
            await self.muxer.set_state(source, False)
            if self._idle_since is None:
                self._idle_since = time.monotonic()

        if event == "volume" and self.settings.sync_source_volume and self.source == source and st.volume is not None:
            since = time.monotonic() - self._activated_at.get(source, time.monotonic())
            coord = self.active_group
            if since > SOURCE_VOLUME_GRACE_S and coord and not self._tv_on(coord):
                self.sonos.set_group_volume(coord, st.volume)
        self.notify()

    async def _route_to_bridge(self, source: str, start_event: bool) -> None:
        async with self._lock:
            if self.source != source:
                prev = self.source
                self.source = source
                log.info("source -> %s", source)
                if prev in BRIDGES:
                    await self._pause_bridge(prev)
                start_event = True
            self._idle_since = None
            await self.muxer.set_state(source, True)
            if start_event:
                await self._assemble_verbund_for_playback()
            coord = self.active_group
            if not coord:
                log.warning("no Sonos group available to play %s", source)
                return
            g = self.sonos.groups.get(coord)
            on_stream = bool(g and self.stream_marker in (g.uri or "") and g.transport == "PLAYING")
            if start_event or not on_stream or self._streaming_on != coord:
                await self._start_stream(coord)

    async def _start_stream(self, coord: str) -> None:
        try:
            self._stream_started = time.monotonic()
            await self.sonos.play_stream(coord, self.stream_uri, self.stream_marker)
            self._streaming_on = coord
        except Exception as exc:  # noqa: BLE001
            log.error("could not start stream on %s: %s", coord, exc)

    async def _idle_loop(self) -> None:
        while True:
            await asyncio.sleep(10)
            try:
                await self._stop_orphans()
            except Exception:  # noqa: BLE001 – the idle watch must survive anything
                log.exception("orphan stream check failed")
            limit = self.settings.idle_stop_minutes * 60
            if not limit or self.source not in BRIDGES or self._idle_since is None:
                continue
            if self.bridges[self.source].state.playing:
                self._idle_since = None
                continue
            if time.monotonic() - self._idle_since < limit:
                continue
            log.info("idle for %d min – stopping Sonos stream", self.settings.idle_stop_minutes)
            async with self._lock:
                if self._streaming_on and self._streaming_on in self.sonos.groups:
                    try:
                        await self.sonos.stop_if_uri(self._streaming_on, self.stream_marker)
                    except Exception as exc:  # noqa: BLE001
                        log.warning("idle stop failed: %s", exc)
                self._streaming_on = None
                self.source = None
                self._idle_since = None
                await self.muxer.set_state(None, False)
            self.notify()

    async def _stop_orphans(self) -> None:
        """2.27.3: a group still plays our stream although no bridge plays and it is not the room our paused
        music waits in – left over from before a restart (after an add-on update the Sonos simply reconnects
        to the new muxer and plays silence for ever, a Nest Mini in its Verbund too). Stopped after ORPHAN_STOP_S."""
        if any(b.state.playing or b.state.loading for b in self.bridges.values()):
            self._orphan_since.clear()  # music of ours plays – never touch a stream then
            return
        now = time.monotonic()
        owned = self._streaming_on if self.source in BRIDGES else None
        seen: set[str] = set()
        for g in list(self.sonos.groups.values()):
            if (g.id == owned or g.transport != "PLAYING" or self.stream_marker not in (g.uri or "")
                    or self.zone_owner(g.id)):
                continue
            seen.add(g.id)
            if now - self._orphan_since.setdefault(g.id, now) < ORPHAN_STOP_S:
                continue
            async with self._lock:
                if self.source in BRIDGES and self._streaming_on == g.id:
                    continue  # became ours in the meantime
                sp = self.sonos.speakers.get(g.id)
                log.info("nobody plays on %s any more – stopping the silent stream", sp.name if sp else g.id)
                try:
                    await self.sonos.stop_if_uri(g.id, self.stream_marker)
                except Exception as exc:  # noqa: BLE001
                    log.warning("orphan stream stop failed: %s", exc)
            seen.discard(g.id)
        for k in [k for k in self._orphan_since if k not in seen]:
            del self._orphan_since[k]

    # ------------------------------------------------------------------ commands
    def _require_group(self) -> str:
        coord = self.active_group
        if not coord:
            raise KeyError("no active Sonos group")
        return coord

    # ------------------------------------------------------------------ 2.12: rooms of several devices
    def unit_of(self, uid: str) -> list[str]:
        """The room as the user sees it: a Verbund counts as one room."""
        v = self.scenes.verbund_of(uid)
        members = [u for u in v["members"] if u in self.sonos.speakers] if v else []
        return members or [uid]

    def leads_group(self, uid: str) -> bool:
        """Chef rule: True if this room (or its Verbund) is the coordinator of its group."""
        sp = self.sonos.speakers.get(uid)
        if not sp:
            raise KeyError(f"unknown speaker {uid}")
        return sp.group in self.unit_of(uid) or sp.group not in self.sonos.groups

    def main_on(self) -> str | None:
        """Group the default device streams to right now (None = the default device is free)."""
        on = self._streaming_on
        return on if self.source in BRIDGES and on in self.sonos.groups else None

    def has_others(self, uid: str) -> bool:
        """2.12.1: True if this room's group has rooms besides this room (its Verbund)."""
        g = self.sonos.groups.get(self.group_of(uid))
        unit = self.unit_of(uid)
        return bool(g) and any(m not in unit for m in g.members)

    async def detach_unit(self, uid: str) -> str:
        """Take this room (its Verbund) out of its group – the rest of the group keeps playing.
        2.12.1: also the Chef – the Chef role goes to a room that stays, its music keeps playing there."""
        unit = self.unit_of(uid)
        v = self.scenes.verbund_of(uid)
        coord = v["coordinator"] if v and v["coordinator"] in unit else uid
        now = time.monotonic()
        for u in unit:
            self._manual_removed[u] = now
        lead = self.sonos.speakers[uid].group
        if lead in unit and self.has_others(uid):
            new = await self.sonos.unjoin(lead, avoid=unit)
            if new:
                self._rechef(lead, new)
                if self.active_speaker in unit:
                    self.active_speaker = new
            await self.sonos.poll()
        await self.sonos.set_group_members(coord, unit, exact=True)
        await self.sonos.poll()
        return coord

    def _rechef(self, old: str, new: str) -> None:
        """2.26: the group playing under `old` is led by `new` now – everything that followed `old` follows `new`."""
        if self._streaming_on == old:
            self._streaming_on = new
        self.sleep.rechef(old, new)
        if self.zone_rechef:
            self.zone_rechef(old, new)

    async def make_chef(self, uid: str) -> str:
        """2.26 👑 "Zum Chef machen": this room (its Verbund – with its wired Chef-Gerät) leads its group
        from now on. The music keeps playing (each room is quiet for about a second while it moves)."""
        if uid not in self.sonos.speakers:
            raise KeyError(f"unknown speaker {uid}")
        unit = self.unit_of(uid)
        v = self.scenes.verbund_of(uid)
        new = v["coordinator"] if v and v["coordinator"] in unit else uid
        old = self.group_of(uid)
        if old in unit:
            return old  # already the Chef
        async with self._lock:  # no stream move / bridge routing in between
            await self.sonos.take_over(old, new)
            self._rechef(old, new)
        await self.sonos.poll()
        self.notify()
        return new

    def group_of(self, uid: str | None) -> str:
        """Coordinator of the group `uid` belongs to (uid=None -> active group)."""
        if not uid:
            return self._require_group()
        sp = self.sonos.speakers.get(uid)
        if not sp:
            raise KeyError(f"unknown speaker {uid}")
        if sp.group not in self.sonos.groups:
            raise KeyError(f"{sp.name} is in no group")
        return sp.group

    async def pause_group(self, coord: str) -> None:
        """Pause whatever plays on this group (used by the sleep timer)."""
        if self.zone_pause and self.zone_owner(coord):
            await self.zone_pause(coord)
        elif self.source in BRIDGES and self._streaming_on == coord:
            await self._pause_bridge(self.source)
            await self.muxer.set_state(self.source, False)
            self._idle_since = time.monotonic()
            self.notify()
        else:
            await self.sonos.transport(coord, "pause")

    async def transport(self, action: str, position: float | None = None, uid: str | None = None) -> None:
        if action not in ("play", "pause", "toggle", "next", "previous", "seek", "stop"):
            raise ValueError(f"unknown action {action}")
        src = self.source
        target = self.group_of(uid) if uid else None
        # 2.0: the group plays an extra zone (Spotify/YouTube device of a room/scene) -> its bridge
        # 2.2: next/previous walk the SonosPulse queue while it is playing on the default device
        if (uid is None and action in ("next", "previous") and self.queue_transport
                and not self.zone_owner(self.active_group) and await self.queue_transport(action)):
            self.notify()
            return
        zone_coord = target or self.active_group
        if self.zone_pause and zone_coord and self.zone_owner(zone_coord):
            await self.zone_transport(zone_coord, action, position)
            return
        # a specific room that is NOT playing our bridge stream -> plain Sonos transport
        if target and not (src in BRIDGES and self._streaming_on == target):
            if action == "toggle":
                action = "pause" if self.sonos.groups[target].transport == "PLAYING" else "play"
            await self.sonos.transport(target, action, position)
            return
        if src in BRIDGES and self.bridges[src].state.online:
            bridge = self.bridges[src]
            if action == "toggle":
                action = "pause" if bridge.state.playing else "play"
            if action == "play":
                await self._route_to_bridge(src, start_event=False)
            await bridge.command(action, position)
            if action in ("pause", "stop"):
                await self.muxer.set_state(src, False)
                self._idle_since = time.monotonic()
            self.notify()
            return
        coord = self._require_group()
        if action == "toggle":
            g = self.sonos.groups[coord]
            action = "pause" if g.transport == "PLAYING" else "play"
        await self.sonos.transport(coord, action, position)

    async def speaker_volume(self, uid: str, volume: int) -> None:
        self.sonos.set_volume(uid, volume)

    async def speaker_mute(self, uid: str, mute: bool | None = None) -> bool:
        return await self.sonos.set_mute(uid, mute)

    async def group_volume(self, coord: str, volume: int, phase: str | None = None) -> dict:
        return self.sonos.set_group_volume(coord, volume, phase)

    async def group_mute(self, coord: str, mute: bool | None = None) -> bool:
        return await self.sonos.set_group_mute(coord, mute)

    async def activate_group(self, uid: str) -> None:
        if uid not in self.sonos.speakers:
            raise KeyError(f"unknown speaker {uid}")
        old = self.active_group
        self.active_speaker = uid
        new = self.active_group
        # only switching what the dashboard shows when the new group plays another zone
        if self.source in BRIDGES and old != new and self._streaming_on and not self.zone_owner(new):
            await self._move_stream(self._streaming_on, new)
        self.notify()

    def _tv_on(self, uid: str | None) -> bool:
        check = getattr(self.sonos, "tv_on", None)
        return bool(uid and check and check(uid))

    async def _refuse_tv(self, uid: str) -> None:
        """3.0.2: the TV plays in that room -> say so before anything changes."""
        check = getattr(self.sonos, "refuse_tv", None)
        if check:
            await check(uid)

    async def set_member(self, coord: str, uid: str, member: bool | None = None) -> None:
        g = self.sonos.groups.get(coord)
        if not g:
            raise KeyError(f"unknown group {coord}")
        if await self._set_link(coord, uid, member):
            return
        is_member = uid in g.members
        want = (not is_member) if member is None else bool(member)
        if want == is_member:
            return
        if want:
            same = getattr(self.sonos, "require_same_system", None)  # 2.29: S1 + S2 cannot be grouped
            if same:
                same(uid, coord)  # checked before anything ends
            await self._refuse_tv(uid)
            if self.zone_joins:  # 2.21.3: the room's own zone music ends, it plays along here now
                await self.zone_joins(uid, coord)
            await self.sonos.join(uid, coord)
            self._align_volumes(coord, [uid])  # 2.6.4: the new room starts at the coordinator's volume
            return
        if len(g.members) <= 1:
            raise ValueError("a group needs at least one room")
        self._manual_removed[uid] = time.monotonic()
        new_coord = await self.sonos.unjoin(uid)
        if new_coord:  # 2.26: the Chef left – the next room leads, the music keeps playing there
            self._rechef(coord, new_coord)
            if self.active_speaker == uid:
                self.active_speaker = new_coord

    # ------------------------------------------------------------------ rooms: names & sound
    async def rename_speaker(self, uid: str, name: str) -> str:
        return await self.sonos.rename(uid, name)

    async def speaker_settings(self, uid: str) -> dict:
        return await self.sonos.get_settings(uid)

    async def set_speaker_setting(self, uid: str, key: str, value) -> object:
        return await self.sonos.set_setting(uid, key, value)

    # ------------------------------------------------------------------ scenes & Verbünde
    def _capture_volumes(self, members) -> dict[str, int]:
        return {u: self.sonos.speakers[u].volume for u in members if u in self.sonos.speakers}

    async def save_scene(self, data: dict) -> dict:
        data = dict(data or {})
        if not data.get("members"):
            coord = self._require_group()
            g = self.sonos.groups[coord]
            data["members"] = list(g.members)
            data.setdefault("coordinator", coord)
        if data.pop("with_volumes", True):
            data["volumes"] = self._capture_volumes(data["members"])
        item = self.scenes.create(data)
        self.notify()
        return item

    async def update_scene(self, scene_id: str, data: dict) -> dict:
        data = dict(data or {})
        if data.pop("capture_volumes", False):
            members = data.get("members") or self.scenes.get(scene_id)["members"]
            data["volumes"] = self._capture_volumes(members)
        item = self.scenes.update(scene_id, data)
        self.notify()
        return item

    async def delete_scene(self, scene_id: str) -> None:
        self.scenes.delete(scene_id)
        self.notify()

    async def apply_scene(self, scene_id: str) -> None:
        sc = self.scenes.get(scene_id)
        speakers = self.sonos.speakers
        members = [u for u in sc["members"] if u in speakers]
        if not members:
            raise KeyError("keiner der Räume dieser Szene ist erreichbar")
        coord = sc["coordinator"] if sc["coordinator"] in speakers else members[0]
        if speakers[coord].group == coord:
            await self._refuse_tv(coord)  # 3.0.2: the scene would be built around a running TV
        if sc["verbund"]:
            # Verbund: assemble (rooms added on top stay), then control it
            await self._join_verbund_members(sc, coord, exact=False)
        else:
            await self.sonos.set_group_members(coord, members, exact=True)
            await self.sonos.poll()
            for uid, vol in sc["volumes"].items():
                if uid in speakers and not self._tv_on(uid):
                    self.sonos.set_volume(uid, vol)
        for uid in members:
            self._manual_removed.pop(uid, None)
        # 2.12: the default device only follows when it is free (or already plays in this scene) –
        # music somebody else listens to in another room keeps playing there
        on = self.main_on()
        if on is None or on == coord or on in members:
            await self.activate_group(coord)
        self.notify()

    async def scene_volume(self, scene_id: str, volume: int, phase: str | None = None) -> dict:
        sc = self.scenes.get(scene_id)
        # 3.0.2: a room whose TV plays keeps its volume (alone it is the room somebody is turning right now)
        members = [u for u in sc["members"] if not self._tv_on(u)] or sc["members"]
        return self.sonos.scale_volume(f"scene:{scene_id}", members, volume, phase)

    async def _set_link(self, coord: str, uid: str, member: bool | None) -> bool:
        """2.29: Sonos cannot group rooms of two systems (S1 + S2). Such a room plays along through SonosPulse
        instead (SystemLinks). True = handled here."""
        links, same = self.links, getattr(self.sonos, "same_system", None)
        if links is None or same is None:
            return False
        at = links.linked_to(uid)  # the group it plays along with right now
        cross = not same(uid, coord)
        want = (at != coord) if member is None else bool(member)
        if cross:
            if want:
                await self._refuse_tv(uid)  # 3.0.2: its TV plays -> nothing happens
                if self.zone_joins:  # its own zone music ends, like a real join
                    await self.zone_joins(uid, coord)
                await links.link(uid, coord)
            elif at is not None:
                await links.unlink(uid)
            return True
        if at is not None:  # it played along elsewhere – now it is grouped for real (or taken out)
            await links.unlink(uid)
            return not want
        return False

    async def attach_scene(self, scene_id: str, uid: str | None = None) -> None:
        """Add a whole Verbund to the active group (e.g. Küche plays, add the living room)."""
        sc = self.scenes.get(scene_id)
        target = self.group_of(uid)
        first = next((u for u in sc["members"] if u in self.sonos.speakers), None)
        same = getattr(self.sonos, "same_system", None)
        if first and same and not same(first, target):
            if self.links is None:
                self.sonos.require_same_system(first, target)
            # 2.29: a Verbund of the other Sonos system: together in its own system, playing along through SonosPulse
            vc = sc["coordinator"] if sc["coordinator"] in self.sonos.speakers else first
            await self._refuse_tv(vc)
            await self.sonos.set_group_members(vc, sc["members"], exact=False)
            await self.sonos.poll()
            await self.links.link(vc, target)
            return
        await self._join_verbund_members(sc, target, exact=False)

    async def detach_scene(self, scene_id: str) -> None:
        """Take a Verbund out of a foreign group – it stays together as its own group."""
        sc = self.scenes.get(scene_id)
        if self.links is not None:  # 2.29: it played along from the other Sonos system -> it stops there
            guest = next((u for u in sc["members"] if self.links.guest_for(u)), None)
            if guest:
                await self.links.unlink(guest)
                return
        coord = sc["coordinator"] if sc["coordinator"] in self.sonos.speakers else sc["members"][0]
        was_active = self.active_group
        await self.sonos.set_group_members(coord, sc["members"], exact=True)
        await self.sonos.poll()
        if was_active and was_active in sc["members"]:
            self.active_speaker = coord

    async def group_all(self, uid: str | None = None) -> None:
        coord = self.group_of(uid)
        tv = await self.sonos.group_all(coord) or ()  # 3.0.2: rooms left alone because their TV plays
        same = getattr(self.sonos, "same_system", None)
        # 2.6.4: "calibrate" – every room starts at the coordinator's volume, then free to adjust
        self._align_volumes(coord, [u for u in self.sonos.speakers if (same is None or same(u, coord)) and u not in tv])
        if self.links is not None and same is not None:  # 2.29: the other Sonos system plays along too
            for gid in list(self.sonos.groups):
                # 3.0.2: also a room that plays along already – it starts at the group's volume like all others
                if not same(gid, coord):
                    with contextlib.suppress(Exception):  # e.g. its TV plays: it stays as it is
                        await self.links.link(gid, coord)

    def _align_volumes(self, coord: str, uids: list[str]) -> None:
        """Set rooms that were just grouped to the volume of the group's coordinator ("Chef")."""
        chef = self.sonos.speakers.get(coord)
        if chef is None:
            return
        for uid in uids:
            sp = self.sonos.speakers.get(uid)
            if sp is not None and uid != coord and sp.volume != chef.volume:
                self.sonos.set_volume(uid, chef.volume)
        log.info("grouped rooms set to the coordinator's volume %d", chef.volume)

    async def ungroup_all(self) -> None:
        keep = self._require_group()
        await self.sonos.ungroup_all()
        if self.links is not None:  # 2.29: nothing plays along from the other Sonos system any more
            for guest in list(self.links.links):
                await self.links.unlink(guest)
        self.active_speaker = keep

    def find_favorite(self, ref: str) -> str:
        """Favorite id from an id or a (case-insensitive, partial) title."""
        favs = self.sonos.favorites
        for f in favs:
            if f["id"] == ref:
                return f["id"]
        low = (ref or "").strip().lower()
        for f in favs:
            if f["title"].lower() == low:
                return f["id"]
        for f in favs:
            if low and low in f["title"].lower():
                return f["id"]
        raise KeyError(f"Favorit „{ref}“ nicht gefunden")

    async def play_favorite(self, fav_id: str | None = None, uid: str | None = None, title: str | None = None,
                            solo: bool = False) -> None:
        fav_id = self.find_favorite(fav_id or title or "")
        await self.play_native(lambda coord: self.sonos.play_favorite(coord, fav_id), uid, solo)

    async def play_native(self, start, uid: str | None = None, solo: bool = False) -> Any:
        """The speaker plays by itself (Sonos favorite) – the
        SonosPulse stream and both bridges step aside. `start(coord)` is awaited."""
        if uid:
            if uid not in self.sonos.speakers:
                raise KeyError(f"unknown speaker {uid}")
            # 2.12 Chef rule: a room that only plays along leaves its group – the others keep their music
            # 2.12.1: "Nur hier" – the Chef leaves too
            if not self.leads_group(uid) or (solo and self.has_others(uid)):
                await self.detach_unit(uid)
            coord = self.group_of(uid)
            if self.zone_owner(coord) and self.zone_release:
                await self.zone_release(coord)
            on = self.main_on()
            if on is not None and on != coord:
                # the default device plays for somebody else in another room – leave it alone
                result = await start(coord)
                self.notify()
                return result
            self.active_speaker = uid  # play where the caller asked, and show it in the UI
        coord = self._require_group()
        async with self._lock:
            for name in BRIDGES:
                await self._pause_bridge(name)
            await self.muxer.set_state(None, False)
            self.source = "sonos"
            self._streaming_on = None
            self._stream_started = time.monotonic()
            result = await start(coord)
        self.notify()
        return result

    # ------------------------------------------------------------------ sleep timer
    async def sleep_start(self, minutes: float, fade_minutes: float = 3, uid: str | None = None) -> dict:
        return self.sleep.start(self.group_of(uid), minutes, fade_minutes)

    async def sleep_cancel(self, uid: str | None = None) -> bool:
        t = self.sleep.find(uid or self._require_group())
        return self.sleep.cancel(t.coordinator) if t else False

    # ------------------------------------------------------------------ state
    def now_playing(self) -> dict:
        src = self.source
        if src in BRIDGES:
            st = self.bridges[src].state
            d = st.track_dict()
            d.update(source=src, can_seek=bool(st.duration), can_skip=True)
            if src == "youtube" and (st.extra or {}).get("client") == "YTMUSIC":
                d["source_label"] = "YouTube Music"
            else:
                d["source_label"] = "Spotify" if src == "spotify" else "YouTube"
            return d
        g = self.sonos.groups.get(self.active_group or "")
        if src == "sonos" and g:
            tr = g.track or {}
            anchor = self._sonos_anchor
            dur = tr.get("duration") or None
            return {
                "source": "sonos", "source_label": tr.get("station") or "Sonos",
                "title": tr.get("title", ""), "artist": tr.get("artist", ""), "album": tr.get("album", ""),
                "cover": tr.get("cover", ""), "duration": dur,
                "position": round(anchor[1], 2) if anchor else 0,
                "position_ts": int((anchor[2] if anchor else time.time()) * 1000),
                "playing": g.transport == "PLAYING", "loading": g.transport == "TRANSITIONING",
                "can_seek": bool(dur), "can_skip": bool(dur),
            }
        return {"source": None, "source_label": "", "title": "", "artist": "", "album": "", "cover": "",
                "duration": None, "position": 0, "position_ts": 0, "playing": False, "loading": False,
                "can_seek": False, "can_skip": False}

    def snapshot(self) -> dict:
        sp, yt = self.bridges["spotify"], self.bridges["youtube"]
        data = self.sonos.snapshot()
        data.update(
            active_group=self.active_group,
            active_speaker=self.active_speaker,
            scenes=[
                {**sc, "volume": self.sonos.members_volume(sc["members"])} for sc in self.scenes.list()
            ],
            sleep_timers=self.sleep.snapshot(),
            source=self.source,
            now_playing=self.now_playing(),
            bridges={
                "spotify": {"online": sp.state.online, "active": sp.state.active, "playing": sp.state.playing,
                            "device_name": self.settings.device_name},
                "youtube": {"online": yt.state.online, "active": yt.state.active, "playing": yt.state.playing,
                            "senders": yt.senders, "pairing_code": yt.pairing_code,
                            "device_name": self.settings.device_name},
            },
            server={"lan_ip": self.lan_ip, "stream_url": f"http://{self.lan_ip}:{self.settings.stream_port}"
                                                         f"{self.settings.stream_path}",
                    "streaming_on": self._streaming_on},
            health={"speakers": len(self.sonos.speakers), "sonos_error": self.sonos.last_error,
                    "last_poll": int(self.sonos.last_poll_ok)},
        )
        return data
