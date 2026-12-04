"""2.20: switches – sound per room (loudness, night mode, speech, subwoofer) and SonosPulse's feature switches."""
from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .client import SonosPulseClient
from .media_player import hub_device

# key -> (name, icon)
SOUND_SWITCHES = {
    "loudness": ("Loudness", "mdi:volume-plus"),
    "night_mode": ("Nachtmodus", "mdi:weather-night"),
    "dialog_mode": ("Sprachverbesserung", "mdi:account-voice"),
    "sub_enabled": ("Subwoofer", "mdi:speaker-wireless"),
}


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    client: SonosPulseClient = entry.runtime_data
    known: set[str] = set()

    @callback
    def add_new() -> None:
        new: list[SwitchEntity] = []
        for sp in client.state.get("speakers", []):
            uid = sp["uid"]
            for key in SOUND_SWITCHES:
                if key in client.sound.get(uid, {}) and f"{uid}_{key}" not in known:
                    known.add(f"{uid}_{key}")
                    new.append(SoundSwitch(client, entry, uid, key))
        if "party" in client.state and "party_switch" not in known:  # 2.21 (older add-ons have no party)
            known.add("party_switch")
            new.append(PartySwitch(client, entry))
        for fid in client.state.get("features") or {}:
            if f"feature_{fid}" not in known:
                known.add(f"feature_{fid}")
                new.append(FeatureSwitch(client, entry, fid))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(client.add_listener(add_new))


class SoundSwitch(SwitchEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, uid: str, key: str) -> None:
        self.client = client
        self.uid = uid
        self.key = key
        self._label, self._attr_icon = SOUND_SWITCHES[key]
        self._attr_unique_id = f"{uid}_{key}"
        self._attr_device_info = hub_device(entry)

    @property
    def _speaker(self) -> dict[str, Any] | None:
        return next((s for s in self.client.state.get("speakers", []) if s["uid"] == self.uid), None)

    @property
    def name(self) -> str:
        sp = self._speaker
        return f"{sp['name'] if sp else self.uid} {self._label}"

    @property
    def available(self) -> bool:
        sp = self._speaker
        return self.client.available and bool(sp and sp.get("reachable", True)) and self.key in self.client.sound.get(self.uid, {})

    @property
    def is_on(self) -> bool | None:
        v = self.client.sound.get(self.uid, {}).get(self.key)
        return None if v is None else bool(v)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.client.set_sound(self.uid, self.key, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.client.set_sound(self.uid, self.key, False)


class FeatureSwitch(SwitchEntity):
    """A SonosPulse feature (⚙ Einstellungen → Funktionen): off = it disappears in the app on every device."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_entity_category = EntityCategory.CONFIG
    _attr_icon = "mdi:toggle-switch-outline"

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, fid: str) -> None:
        self.client = client
        self.fid = fid
        self._attr_unique_id = f"feature_{fid}"
        self._attr_device_info = hub_device(entry)

    @property
    def name(self) -> str:
        return f"Funktion {self.client.feature_names.get(self.fid, self.fid)}"

    @property
    def available(self) -> bool:
        return self.client.available and self.fid in (self.client.state.get("features") or {})

    @property
    def is_on(self) -> bool:
        return bool((self.client.state.get("features") or {}).get(self.fid, True))

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.client.set_feature(self.fid, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.client.set_feature(self.fid, False)


class PartySwitch(SwitchEntity):
    """2.21: party mode – on = guests can wish songs (QR code in the app). Starts in the room that plays
    in SonosPulse right now; off = the guest link stops working."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_icon = "mdi:party-popper"
    _attr_name = "Party-Modus"

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry) -> None:
        self.client = client
        self._attr_unique_id = "party"
        self._attr_device_info = hub_device(entry)
        self._link: str | None = None
        self._was_on = False

    @property
    def _party(self) -> dict[str, Any]:
        return self.client.state.get("party") or {}

    @property
    def available(self) -> bool:
        return self.client.available and (self.client.state.get("features") or {}).get("party", True)

    @property
    def is_on(self) -> bool:
        return bool(self._party.get("active"))

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        p = self._party
        if not p.get("active"):
            return {}
        sp = next((s for s in self.client.state.get("speakers", []) if s["uid"] == p.get("uid")), None)
        room = p.get("room") or (sp["name"] if sp else None)  # 2.21.1: Verbund / group name from the add-on
        return {"room": room, "waiting_wishes": p.get("pending", 0),
                "approve_wishes": p.get("approve"), "guest_link": self._link}

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self._changed))
        if self.is_on:
            self._was_on = True
            self.hass.async_create_task(self._load_link())

    @callback
    def _changed(self) -> None:
        on = self.is_on
        if on and not self._was_on:
            self.hass.async_create_task(self._load_link())
        if not on:
            self._link = None
        self._was_on = on
        self.async_write_ha_state()

    async def _load_link(self) -> None:
        data = await self.client.get_safe("party", {}) or {}
        self._link = data.get("link")
        self.async_write_ha_state()

    async def async_turn_on(self, **kwargs: Any) -> None:
        st = self.client.state
        await self.client.party_start(st.get("active_speaker") or st.get("active_group"))

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.client.party_stop()
