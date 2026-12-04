"""
2.12: several devices, several rooms – every phone / laptop controls the room it has marked.

A "player" is whatever feeds a Sonos group with SonosPulse music:
  * "main" – the default device (router + the main play queue). It follows router.active_group.
  * a zone – a room's / Verbund's own player from 2.0 (zones.py), now with its own play queue.

Playing from the dashboard (uid = the room this device has marked):
  * the group already plays SonosPulse music          -> that player plays the new music
  * the room leads its group (Chef) or is alone:
      - the default device is free                     -> it comes here (as before 2.12)
      - the default device plays in another room       -> the room's own zone plays to the whole group
  * the room only plays along in a group              -> just this room (its Verbund) leaves the group
                                                          via its zone; it goes back when it stops
"""
from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from .playqueue import PlayQueue

log = logging.getLogger("sonospulse.players")

MAIN = "main"
STREAM_TITLE = "SonosPulse"


class Players:
    def __init__(self, settings, sonos, router, zones, main_queue: PlayQueue, music, notify) -> None:
        self.settings = settings
        self.sonos = sonos
        self.router = router
        self.zones = zones
        self.main_queue = main_queue
        self.music = music
        self.notify = notify
        self.yt_base = f"http://127.0.0.1:{settings.yt_control_port}"

    # ------------------------------------------------------------------ who plays where
    def player_of_group(self, coord: str | None) -> Any:
        """MAIN, a zone, or None (nothing of SonosPulse plays in this group)."""
        if not coord:
            return None
        zone = self.zones.zone_for_group(coord)
        if zone is not None:
            return zone
        if self.router.main_on() == coord:
            return MAIN
        return None

    def queue_of(self, player: Any) -> PlayQueue | None:
        if player is None:
            return None
        if player == MAIN:
            return self.main_queue
        return self.zone_queue(player)

    def zone_queue(self, zone) -> PlayQueue:
        if zone.queue is None:
            q: PlayQueue

            async def start(item: dict) -> None:
                await self.music.start_queue_item(
                    item, q.upcoming(), yt=f"{self.yt_base}/zones/{zone.id}",
                    librespot=f"http://127.0.0.1:{zone.api_port}", room=zone.zdef.name)

            async def pause(source: str) -> None:
                bridge = zone.bridge(source)
                if bridge and (bridge.state.playing or bridge.state.loading):
                    await bridge.command("pause")
                    bridge.state.playing = bridge.state.loading = False

            q = PlayQueue(str(Path(self.settings.data_dir) / "zones" / zone.id), start, pause, self.notify)
            zone.queue = q
        return zone.queue

    def view_player(self, uid: str | None) -> Any:
        """The player whose music this device sees for its room (no side effects)."""
        if not uid:
            return MAIN
        coord = self.router.group_of(uid)
        player = self.player_of_group(coord)
        if player is None and coord == self.router.active_group:
            player = MAIN  # the default device rests here – its queue can be resumed
        return player

    def view_queue(self, uid: str | None) -> PlayQueue | None:
        return self.queue_of(self.view_player(uid))

    # ------------------------------------------------------------------ start playing in a room
    async def prepare(self, uid: str | None, solo: bool = False) -> PlayQueue:
        """Pick (and prepare) the player that plays new music for the room `uid` (Chef rule).
        2.12.1: solo = "Nur hier" – the Chef leaves its group like a room that plays along."""
        r = self.router
        if not uid:
            return self.main_queue
        if uid not in self.sonos.speakers:
            raise KeyError(f"unknown speaker {uid}")
        unit = r.unit_of(uid)
        zone = self.zones.zone_for_unit(unit)
        if solo and r.leads_group(uid) and r.has_others(uid):
            name = self.sonos.speakers[uid].name
            if zone is None:
                raise ValueError(f"„Nur {name}“ geht nur, wenn Mehrraum eingeschaltet ist.")
            if self.player_of_group(r.group_of(uid)) is zone:
                raise ValueError(f"„Nur {name}“ geht gerade nicht: Die ganze Gruppe hört die Musik von {name}.")
            zone.keep_group = False  # like a room that plays along: the Chef role moves on, the group keeps its music
            log.info("room %s (Chef) plays alone, its group keeps playing", uid)
            return self.zone_queue(zone)
        if r.leads_group(uid):
            coord = r.group_of(uid)
            player = self.player_of_group(coord)
            if player == MAIN:
                return self.main_queue
            if player is not None:
                return self.zone_queue(player)
            if r.main_on() is None or zone is None:
                await r.activate_group(uid)  # the default device is free (or no zone) -> it comes here
                return self.main_queue
            zone.keep_group = True  # the whole group gets this room's music
            log.info("room %s: own player for its whole group (default device busy in %s)", uid, r.main_on())
            return self.zone_queue(zone)
        # the room only plays along -> just this room leaves the group when its music starts
        if zone is not None:
            zone.keep_group = False
            log.info("room %s plays along in %s: its own music, the group keeps playing", uid, r.group_of(uid))
            return self.zone_queue(zone)
        # multiroom switched off: take the room out by hand, then like a Chef
        await r.detach_unit(uid)
        if r.main_on() is None:
            await r.activate_group(uid)
            return self.main_queue
        raise RuntimeError("Hier läuft schon Musik in einem anderen Raum, und Mehrraum ist ausgeschaltet.")

    async def transport(self, action: str, position: float | None, uid: str | None) -> bool:
        """Next / previous for a room walk the queue of the player playing there. True = handled."""
        if not uid or action not in ("next", "previous"):
            return False
        player = self.player_of_group(self.router.group_of(uid))
        q = self.queue_of(player)
        if q is None:
            return False
        cur = q.current
        src = cur["source"] if cur else "youtube"
        bridge = self.router.bridges[src] if player == MAIN else player.bridge(src)
        if not q.active and not (action == "previous" and q.still_loaded(bridge.state if bridge else None)):
            return False
        if action == "next":
            await q.next()
            return True
        await q.previous(bridge.state.current_position() if bridge else 0.0)
        return True

    # ------------------------------------------------------------------ state for every device
    def _native(self, g) -> dict:
        tr = g.track or {}
        stale = tr.get("title") == STREAM_TITLE  # our old stream, nothing plays here any more
        dur = None if stale else (tr.get("duration") or None)
        return {
            "source": None if stale else "sonos", "source_label": "" if stale else (tr.get("station") or "Sonos"),
            "title": "" if stale else tr.get("title", ""), "artist": "" if stale else tr.get("artist", ""),
            "album": "" if stale else tr.get("album", ""), "cover": "" if stale else tr.get("cover", ""),
            "duration": dur, "position": float(tr.get("position") or 0) if not stale else 0,
            "position_ts": int(time.time() * 1000),
            "playing": g.transport == "PLAYING" and not stale, "loading": g.transport == "TRANSITIONING",
            "can_seek": bool(dur), "can_skip": bool(dur),
        }

    def views(self, state: dict) -> dict:
        """Per group: what plays there and which queue belongs to it (each device shows its own room)."""
        out: dict[str, dict] = {}
        main_q = state.get("queue")
        for coord, g in self.sonos.groups.items():
            player = self.player_of_group(coord)
            if player is None and coord == state.get("active_group"):
                player = MAIN
            if player == MAIN:
                np, q, pid = state.get("now_playing") if coord == state.get("active_group") \
                    else self.router.now_playing(), main_q, MAIN
            elif player is not None:
                np = self.zones.zone_now_playing(player) if player.active else self._native(g)
                q = player.queue.snapshot() if player.queue is not None else None
                pid = player.id
            else:
                np, q, pid = self._native(g), None, None
            out[coord] = {"player": pid, "now_playing": np, "queue": q}
        return out
