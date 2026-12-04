"""SonosPulse media players: one per Sonos room and one per Verbund."""
from __future__ import annotations

from datetime import datetime
from typing import Any

import voluptuous as vol

from homeassistant.components.media_player import (
    BrowseMedia,
    MediaPlayerEntity,
    MediaPlayerEntityFeature,
    MediaPlayerState,
    MediaType,
    RepeatMode,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv, entity_platform, entity_registry as er
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .browse import FAVORITE, ITEM, browse, decode_item
from .client import SonosPulseClient
from .const import (
    ATTR_FADE_MINUTES,
    ATTR_FAVORITE,
    ATTR_KIND,
    ATTR_MINUTES,
    ATTR_QUERY,
    ATTR_SHUFFLE,
    DOMAIN,
    SEARCH_KINDS,
    SERVICE_CANCEL_SLEEP_TIMER,
    SERVICE_PLAY_FAVORITE,
    SERVICE_PLAY_SEARCH,
    SERVICE_SLEEP_TIMER,
)

BASE_FEATURES = (
    MediaPlayerEntityFeature.PLAY
    | MediaPlayerEntityFeature.PAUSE
    | MediaPlayerEntityFeature.STOP
    | MediaPlayerEntityFeature.NEXT_TRACK
    | MediaPlayerEntityFeature.PREVIOUS_TRACK
    | MediaPlayerEntityFeature.SEEK
    | MediaPlayerEntityFeature.VOLUME_SET
    | MediaPlayerEntityFeature.VOLUME_STEP
    | MediaPlayerEntityFeature.VOLUME_MUTE
    | MediaPlayerEntityFeature.SELECT_SOURCE
    | MediaPlayerEntityFeature.PLAY_MEDIA
    | MediaPlayerEntityFeature.SHUFFLE_SET  # 2.20
    | MediaPlayerEntityFeature.REPEAT_SET
    | MediaPlayerEntityFeature.BROWSE_MEDIA  # 2.21
)
# Sonos' own play modes -> (shuffle, repeat)
PLAY_MODES = {
    "NORMAL": (False, RepeatMode.OFF), "SHUFFLE_NOREPEAT": (True, RepeatMode.OFF), "SHUFFLE": (True, RepeatMode.ALL),
    "REPEAT_ALL": (False, RepeatMode.ALL), "SHUFFLE_REPEAT_ONE": (True, RepeatMode.ONE), "REPEAT_ONE": (False, RepeatMode.ONE),
}
BRIDGES = ("spotify", "youtube")


def hub_device(entry: ConfigEntry) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, entry.entry_id)},
        name="SonosPulse",
        manufacturer="SonosPulse",
        model="Sonos S1 Bridge",
        configuration_url="https://github.com/nateohenke2009-png/sonospulse",
    )


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    client: SonosPulseClient = entry.runtime_data
    known: set[str] = set()

    @callback
    def add_new() -> None:
        new: list[MediaPlayerEntity] = []
        for sp in client.state.get("speakers", []):
            if sp["uid"] not in known:
                known.add(sp["uid"])
                new.append(RoomPlayer(client, entry, sp["uid"]))
        for sc in client.state.get("scenes", []):
            key = f"verbund_{sc['id']}"
            if sc.get("verbund") and key not in known:
                known.add(key)
                new.append(VerbundPlayer(client, entry, sc["id"]))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(client.add_listener(add_new))

    platform = entity_platform.async_get_current_platform()
    platform.async_register_entity_service(
        SERVICE_SLEEP_TIMER,
        {
            vol.Required(ATTR_MINUTES): vol.All(vol.Coerce(float), vol.Range(min=1, max=1440)),
            vol.Optional(ATTR_FADE_MINUTES, default=3): vol.All(vol.Coerce(float), vol.Range(min=0, max=60)),
        },
        "async_sleep_timer",
    )
    platform.async_register_entity_service(SERVICE_CANCEL_SLEEP_TIMER, {}, "async_cancel_sleep_timer")
    platform.async_register_entity_service(
        SERVICE_PLAY_FAVORITE, {vol.Required(ATTR_FAVORITE): cv.string}, "async_play_favorite"
    )
    platform.async_register_entity_service(  # 2.21: "spiel Mein Heroin im Bad"
        SERVICE_PLAY_SEARCH,
        {
            vol.Required(ATTR_QUERY): cv.string,
            vol.Optional(ATTR_KIND): vol.In(SEARCH_KINDS),
            vol.Optional(ATTR_SHUFFLE, default=False): cv.boolean,
        },
        "async_play_search",
    )


class _Base(MediaPlayerEntity):
    """Common logic: everything is derived from the client's latest state."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_media_content_type = MediaType.MUSIC

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry) -> None:
        self.client = client
        self._attr_device_info = hub_device(entry)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))

    # ---------------------------------------------------------------- state helpers
    @property
    def _state(self) -> dict[str, Any]:
        return self.client.state

    def _speaker(self, uid: str) -> dict[str, Any] | None:
        return next((s for s in self._state.get("speakers", []) if s["uid"] == uid), None)

    def _group(self, coord: str | None) -> dict[str, Any] | None:
        return next((g for g in self._state.get("groups", []) if g["id"] == coord), None)

    @property
    def _coordinator(self) -> str | None:
        raise NotImplementedError

    @property
    def _target_uid(self) -> str | None:
        """Speaker uid used to address commands for this player."""
        raise NotImplementedError

    @property
    def _media(self) -> dict[str, Any]:
        """Now-playing info for the group this player belongs to."""
        st = self._state
        coord = self._coordinator
        g = self._group(coord) or {}
        # 2.0: this group plays a multiroom zone (own Spotify/YouTube device of a room/scene)
        zone = next((z for z in st.get("zones", []) if z.get("active") and z.get("group") == coord), None)
        if zone and zone.get("now_playing"):
            return {**zone["now_playing"], "transport": None}
        np = st.get("now_playing") or {}
        streaming_on = (st.get("server") or {}).get("streaming_on")
        uses_np = (st.get("source") in BRIDGES and streaming_on == coord) or (
            coord == st.get("active_group") and np.get("source")
        )
        if uses_np and np.get("title"):
            return {**np, "transport": None}
        tr = g.get("track") or {}
        return {
            "title": tr.get("title"), "artist": tr.get("artist"), "album": tr.get("album"),
            "cover": tr.get("cover"), "duration": tr.get("duration"), "position": tr.get("position"),
            "position_ts": st.get("server_time"), "playing": g.get("transport") == "PLAYING",
            "loading": g.get("transport") == "TRANSITIONING", "transport": g.get("transport"),
            "source_label": tr.get("station") or "Sonos",
        }

    @property
    def _play_mode(self) -> tuple[bool, RepeatMode] | None:
        """2.20: shuffle/repeat – of the SonosPulse queue when it plays here, else of the Sonos queue."""
        coord = self._coordinator
        q = ((self._state.get("views") or {}).get(coord) or {}).get("queue")
        if q and q.get("active"):
            return bool(q.get("shuffle")), RepeatMode(q.get("repeat") or "off")
        g = self._group(coord) or {}
        return PLAY_MODES.get(g.get("play_mode") or "")

    @property
    def shuffle(self) -> bool | None:
        m = self._play_mode
        return m[0] if m else None

    @property
    def repeat(self) -> RepeatMode | None:
        m = self._play_mode
        return m[1] if m else None

    async def async_set_shuffle(self, shuffle: bool) -> None:
        await self.client.set_play_mode(self._target_uid, shuffle=shuffle)

    async def async_set_repeat(self, repeat: RepeatMode) -> None:
        await self.client.set_play_mode(self._target_uid, repeat=RepeatMode(repeat).value)

    @property
    def _sleep(self) -> dict[str, Any] | None:
        coord = self._coordinator
        g = self._group(coord) or {}
        members = set(g.get("members", []))
        return next((t for t in self._state.get("sleep_timers", [])
                     if t["group"] == coord or t["group"] in members), None)

    # ---------------------------------------------------------------- HA properties
    @property
    def available(self) -> bool:
        return self.client.available and self._group(self._coordinator) is not None

    @property
    def state(self) -> MediaPlayerState:
        m = self._media
        if m.get("playing"):
            return MediaPlayerState.PLAYING
        if m.get("loading"):
            return MediaPlayerState.BUFFERING
        if m.get("title") and m.get("transport") != "STOPPED":
            return MediaPlayerState.PAUSED
        return MediaPlayerState.IDLE

    @property
    def media_title(self) -> str | None:
        return self._media.get("title") or None

    @property
    def media_artist(self) -> str | None:
        return self._media.get("artist") or None

    @property
    def media_album_name(self) -> str | None:
        return self._media.get("album") or None

    @property
    def media_image_url(self) -> str | None:
        return self.client.art_url(self._media.get("cover"))

    @property
    def media_duration(self) -> int | None:
        d = self._media.get("duration")
        return int(d) if d else None

    @property
    def media_position(self) -> int | None:
        p = self._media.get("position")
        return int(p) if p is not None and self.media_duration else None

    @property
    def media_position_updated_at(self) -> datetime | None:
        ts = self._media.get("position_ts")
        return dt_util.utc_from_timestamp(ts / 1000) if ts else None

    @property
    def source_list(self) -> list[str]:
        return [f["title"] for f in self._state.get("favorites", [])]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        attrs: dict[str, Any] = {"source_label": self._media.get("source_label")}
        t = self._sleep
        if t:
            attrs["sleep_timer_ends_at"] = dt_util.utc_from_timestamp(t["ends_at"] / 1000).isoformat()
            attrs["sleep_timer_phase"] = t["phase"]
        return attrs

    # ---------------------------------------------------------------- commands
    async def async_media_play(self) -> None:
        await self.client.transport("play", self._target_uid)

    async def async_media_pause(self) -> None:
        await self.client.transport("pause", self._target_uid)

    async def async_media_stop(self) -> None:
        await self.client.transport("pause", self._target_uid)

    async def async_media_next_track(self) -> None:
        await self.client.transport("next", self._target_uid)

    async def async_media_previous_track(self) -> None:
        await self.client.transport("previous", self._target_uid)

    async def async_media_seek(self, position: float) -> None:
        await self.client.transport("seek", self._target_uid, position)

    async def async_select_source(self, source: str) -> None:
        await self.async_play_favorite(source)

    async def async_play_media(self, media_type: str, media_id: str, **kwargs: Any) -> None:
        """media_id = an entry of the media browser (2.21), else title (or id) of a Sonos favorite."""
        await self._prepare()
        if media_id.startswith(ITEM):
            await self.client.play_item(decode_item(media_id), self._target_uid)
        elif media_id.startswith(FAVORITE):
            await self.client.play_favorite(media_id[len(FAVORITE):], self._target_uid)
        else:
            await self.client.play_favorite(media_id, self._target_uid)

    async def async_browse_media(self, media_content_type: str | None = None,
                                 media_content_id: str | None = None) -> BrowseMedia:
        return await browse(self.client, media_content_id)

    async def async_play_search(self, query: str, kind: str | None = None, shuffle: bool = False) -> None:
        await self._prepare()
        await self.client.play_search(query, self._target_uid, kind, shuffle)

    async def _prepare(self) -> None:
        """A Verbund joins its rooms first; a single room needs nothing."""

    async def async_play_favorite(self, favorite: str) -> None:
        await self.client.play_favorite(favorite, self._target_uid)

    async def async_sleep_timer(self, minutes: float, fade_minutes: float = 3) -> None:
        await self.client.sleep_start(minutes, fade_minutes, self._target_uid)

    async def async_cancel_sleep_timer(self) -> None:
        await self.client.sleep_cancel(self._target_uid)


class RoomPlayer(_Base):
    """One Sonos room (a stereo pair or a room with sub counts as one room)."""

    _attr_supported_features = BASE_FEATURES | MediaPlayerEntityFeature.GROUPING

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, uid: str) -> None:
        super().__init__(client, entry)
        self.uid = uid
        self._attr_unique_id = uid

    @property
    def name(self) -> str:
        sp = self._speaker(self.uid)
        return sp["name"] if sp else self.uid

    @property
    def _coordinator(self) -> str | None:
        sp = self._speaker(self.uid)
        return sp["group"] if sp else None

    @property
    def _target_uid(self) -> str | None:
        return self.uid

    @property
    def available(self) -> bool:
        sp = self._speaker(self.uid)
        return super().available and bool(sp and sp.get("reachable", True))

    @property
    def volume_level(self) -> float | None:
        sp = self._speaker(self.uid)
        return sp["volume"] / 100 if sp else None

    @property
    def is_volume_muted(self) -> bool | None:
        sp = self._speaker(self.uid)
        return sp["muted"] if sp else None

    @property
    def group_members(self) -> list[str]:
        g = self._group(self._coordinator)
        if not g or not self.hass:
            return []
        reg = er.async_get(self.hass)
        ids = [reg.async_get_entity_id("media_player", DOMAIN, uid) for uid in g["members"]]
        return [i for i in ids if i]

    async def async_set_volume_level(self, volume: float) -> None:
        await self.client.set_volume(self.uid, round(volume * 100))

    async def async_mute_volume(self, mute: bool) -> None:
        await self.client.set_mute(self.uid, mute)

    async def async_join_players(self, group_members: list[str]) -> None:
        coord = self._coordinator
        if not coord:
            raise HomeAssistantError("Raum ist in keiner Gruppe")
        reg = er.async_get(self.hass)
        for entity_id in group_members:
            ent = reg.async_get(entity_id)
            if not ent or ent.platform != DOMAIN or ent.unique_id.startswith("verbund_"):
                raise HomeAssistantError(f"{entity_id} ist kein SonosPulse-Raum")
            if ent.unique_id != self.uid:
                await self.client.set_member(coord, ent.unique_id, True)

    async def async_unjoin_player(self) -> None:
        coord = self._coordinator
        g = self._group(coord)
        if coord and g and len(g["members"]) > 1:
            await self.client.set_member(coord, self.uid, False)


class VerbundPlayer(_Base):
    """A Verbund (several rooms as one fixed room) – one volume for all of them."""

    _attr_supported_features = BASE_FEATURES

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, scene_id: str) -> None:
        super().__init__(client, entry)
        self.scene_id = scene_id
        self._attr_unique_id = f"verbund_{scene_id}"

    @property
    def _scene(self) -> dict[str, Any] | None:
        return next((s for s in self._state.get("scenes", []) if s["id"] == self.scene_id), None)

    @property
    def name(self) -> str:
        sc = self._scene
        return sc["name"] if sc else "Verbund"

    @property
    def _target_uid(self) -> str | None:
        sc = self._scene
        return sc["coordinator"] if sc else None

    @property
    def _coordinator(self) -> str | None:
        sp = self._speaker(self._target_uid or "")
        return sp["group"] if sp else None

    @property
    def available(self) -> bool:
        return super().available and self._scene is not None

    @property
    def volume_level(self) -> float | None:
        sc = self._scene
        return sc["volume"] / 100 if sc else None

    @property
    def is_volume_muted(self) -> bool | None:
        sc = self._scene
        if not sc:
            return None
        members = [self._speaker(u) for u in sc["members"]]
        return all(m["muted"] for m in members if m)

    async def async_set_volume_level(self, volume: float) -> None:
        await self.client.scene_volume(self.scene_id, round(volume * 100))

    async def async_mute_volume(self, mute: bool) -> None:
        sc = self._scene
        for uid in sc["members"] if sc else []:
            await self.client.set_mute(uid, mute)

    async def async_play_favorite(self, favorite: str) -> None:
        # assemble the Verbund first, then start the favorite on its coordinator
        await self.client.apply_scene(self.scene_id)
        await super().async_play_favorite(favorite)

    async def _prepare(self) -> None:
        await self.client.apply_scene(self.scene_id)
