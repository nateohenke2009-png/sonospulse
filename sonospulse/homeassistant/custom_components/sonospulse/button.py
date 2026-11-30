"""One button per SonosPulse scene / Verbund – press = apply it."""
from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .client import SonosPulseClient
from .media_player import hub_device


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    client: SonosPulseClient = entry.runtime_data
    known: set[str] = set()

    @callback
    def add_new() -> None:
        new = []
        for sc in client.state.get("scenes", []):
            if sc["id"] not in known:
                known.add(sc["id"])
                new.append(SceneButton(client, entry, sc["id"]))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(client.add_listener(add_new))


class SceneButton(ButtonEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_icon = "mdi:speaker-multiple"

    def __init__(self, client: SonosPulseClient, entry: ConfigEntry, scene_id: str) -> None:
        self.client = client
        self.scene_id = scene_id
        self._attr_unique_id = f"scene_{scene_id}"
        self._attr_device_info = hub_device(entry)

    @property
    def _scene(self) -> dict | None:
        return next((s for s in self.client.state.get("scenes", []) if s["id"] == self.scene_id), None)

    @property
    def name(self) -> str:
        sc = self._scene
        if not sc:
            return "Szene"
        return f"{sc['name']} zusammenschalten" if sc.get("verbund") else f"Szene {sc['name']}"

    @property
    def available(self) -> bool:
        return self.client.available and self._scene is not None

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.client.add_listener(self.async_write_ha_state))

    async def async_press(self) -> None:
        await self.client.apply_scene(self.scene_id)
