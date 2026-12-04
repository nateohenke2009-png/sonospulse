"""2.20: is each YouTube Music profile still logged in? (Automation: message to the phone when a login ends.)"""
from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .client import SonosPulseClient
from .media_player import hub_device


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    client: SonosPulseClient = entry.runtime_data
    known: set[str] = set()

    @callback
    def add_new() -> None:
        new = []
        for p in (client.state.get("accounts") or {}).get("youtube", []):
            if p["id"] not in known:
                known.add(p["id"])
                new.append(YouTubeLogin(client, entry, p["id"]))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(client.add_listener(add_new))


class YouTubeLogin(BinarySensorEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_icon = "mdi:youtube"

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, pid: str) -> None:
        self.client = client
        self.pid = pid
        self._attr_unique_id = f"youtube_login_{pid}"
        self._attr_device_info = hub_device(entry)

    @property
    def _profile(self) -> dict[str, Any] | None:
        return next((p for p in (self.client.state.get("accounts") or {}).get("youtube", []) if p["id"] == self.pid), None)

    @property
    def name(self) -> str:
        p = self._profile
        return f"YouTube Music {p['name'] if p else self.pid} angemeldet"

    @property
    def available(self) -> bool:
        return self.client.available and self._profile is not None

    @property
    def is_on(self) -> bool | None:
        p = self._profile
        return bool(p["ok"]) if p else None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        p = self._profile or {}
        attrs: dict[str, Any] = {"account": p.get("account") or None}
        for key in ("since", "checked"):
            if p.get(key):
                attrs[key] = dt_util.utc_from_timestamp(p[key]).isoformat()
        return attrs

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))
