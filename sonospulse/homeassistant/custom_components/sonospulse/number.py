"""2.20: numbers – sound per room (bass, treble, subwoofer level) and the sleep timer per room."""
from __future__ import annotations

import math
import time
from datetime import timedelta
from typing import Any

from homeassistant.components.number import NumberEntity, NumberMode
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory, UnitOfTime
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from .client import SonosPulseClient
from .media_player import hub_device

# key -> (name, min, max, icon)
SOUND_NUMBERS = {
    "bass": ("Bass", -10, 10, "mdi:speaker"),
    "treble": ("Höhen", -10, 10, "mdi:music-clef-treble"),
    "sub_gain": ("Subwoofer-Pegel", -15, 15, "mdi:speaker-wireless"),
}


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    client: SonosPulseClient = entry.runtime_data
    known: set[str] = set()

    @callback
    def add_new() -> None:
        new: list[NumberEntity] = []
        for sp in client.state.get("speakers", []):
            uid = sp["uid"]
            if f"sleep_{uid}" not in known:
                known.add(f"sleep_{uid}")
                new.append(SleepNumber(client, entry, uid))
            for key in SOUND_NUMBERS:
                if key in client.sound.get(uid, {}) and f"{uid}_{key}" not in known:
                    known.add(f"{uid}_{key}")
                    new.append(SoundNumber(client, entry, uid, key))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(client.add_listener(add_new))


class _RoomEntity:
    client: SonosPulseClient
    uid: str

    @property
    def _speaker(self) -> dict[str, Any] | None:
        return next((s for s in self.client.state.get("speakers", []) if s["uid"] == self.uid), None)

    @property
    def _room(self) -> str:
        sp = self._speaker
        return sp["name"] if sp else self.uid


class SoundNumber(_RoomEntity, NumberEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_entity_category = EntityCategory.CONFIG
    _attr_mode = NumberMode.SLIDER
    _attr_native_step = 1

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, uid: str, key: str) -> None:
        self.client = client
        self.uid = uid
        self.key = key
        label, lo, hi, icon = SOUND_NUMBERS[key]
        self._label = label
        self._attr_native_min_value = lo
        self._attr_native_max_value = hi
        self._attr_icon = icon
        self._attr_unique_id = f"{uid}_{key}"
        self._attr_device_info = hub_device(entry)

    @property
    def name(self) -> str:
        return f"{self._room} {self._label}"

    @property
    def available(self) -> bool:
        sp = self._speaker
        return self.client.available and bool(sp and sp.get("reachable", True)) and self.key in self.client.sound.get(self.uid, {})

    @property
    def native_value(self) -> float | None:
        v = self.client.sound.get(self.uid, {}).get(self.key)
        return None if v is None else float(v)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))

    async def async_set_native_value(self, value: float) -> None:
        await self.client.set_sound(self.uid, self.key, int(round(value)))


class SleepNumber(_RoomEntity, NumberEntity):
    """Minutes until the music of this room stops – 0 = off. Setting a number starts the timer (3 min fade)."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_icon = "mdi:sleep"
    _attr_mode = NumberMode.BOX
    _attr_native_min_value = 0
    _attr_native_max_value = 720
    _attr_native_step = 1
    _attr_native_unit_of_measurement = UnitOfTime.MINUTES

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, uid: str) -> None:
        self.client = client
        self.uid = uid
        self._attr_unique_id = f"sleep_{uid}"
        self._attr_device_info = hub_device(entry)

    @property
    def name(self) -> str:
        return f"{self._room} Schlaf-Timer"

    @property
    def _timer(self) -> dict[str, Any] | None:
        sp = self._speaker
        if not sp:
            return None
        coord = sp.get("group")
        g = next((g for g in self.client.state.get("groups", []) if g["id"] == coord), None) or {}
        members = set(g.get("members", [])) | {self.uid}
        return next((t for t in self.client.state.get("sleep_timers", [])
                     if t.get("group") == coord or t.get("group") in members), None)

    @property
    def available(self) -> bool:
        on = (self.client.state.get("features") or {}).get("sleep", True)
        return self.client.available and on and self._speaker is not None

    @property
    def native_value(self) -> float:
        t = self._timer
        if not t:
            return 0
        return max(0, math.ceil((t["ends_at"] / 1000 - time.time()) / 60))

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        t = self._timer
        if not t:
            return {}
        return {"ends_at": dt_util.utc_from_timestamp(t["ends_at"] / 1000).isoformat(), "phase": t.get("phase")}

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))

        @callback
        def tick(_now) -> None:
            if self._timer:  # the remaining minutes count down between live updates
                self.async_write_ha_state()

        self.async_on_remove(async_track_time_interval(self.hass, tick, timedelta(seconds=30)))

    async def async_set_native_value(self, value: float) -> None:
        if value <= 0:
            await self.client.sleep_cancel(self.uid)
        else:
            await self.client.sleep_start(float(value), 3, self.uid)
