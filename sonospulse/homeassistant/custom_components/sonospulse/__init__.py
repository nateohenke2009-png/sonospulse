"""SonosPulse – control the SonosPulse add-on (Sonos S1) from Home Assistant."""
from __future__ import annotations

from datetime import timedelta

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import CONF_HOST, CONF_PORT, Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.typing import ConfigType

from .client import SonosPulseClient
from .const import ATTR_SCENE, DOMAIN, SERVICE_APPLY_SCENE

PLATFORMS = [Platform.MEDIA_PLAYER, Platform.BUTTON, Platform.NUMBER, Platform.SWITCH, Platform.BINARY_SENSOR]
SOUND_INTERVAL = timedelta(minutes=15)  # 2.20: bass/treble/loudness change rarely (Sonos app, SonosPulse)
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type SonosPulseConfigEntry = ConfigEntry[SonosPulseClient]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the domain-wide services."""

    async def apply_scene(call: ServiceCall) -> None:
        entries = [e for e in hass.config_entries.async_entries(DOMAIN) if e.state is ConfigEntryState.LOADED]
        if not entries:
            raise HomeAssistantError("SonosPulse ist nicht verbunden")
        await entries[0].runtime_data.apply_scene(call.data[ATTR_SCENE])

    hass.services.async_register(DOMAIN, SERVICE_APPLY_SCENE, apply_scene,
                                 schema=vol.Schema({vol.Required(ATTR_SCENE): cv.string}))
    return True


async def async_setup_entry(hass: HomeAssistant, entry: SonosPulseConfigEntry) -> bool:
    client = SonosPulseClient(hass, entry.data[CONF_HOST], entry.data[CONF_PORT])
    try:
        await client.fetch_state()
    except Exception as err:  # noqa: BLE001
        raise ConfigEntryNotReady(f"SonosPulse nicht erreichbar: {err}") from err
    entry.runtime_data = client
    await client.refresh_features()
    await client.refresh_sound()
    entry.async_create_background_task(hass, client.run(), "sonospulse_live_state")

    async def _refresh_sound(_now) -> None:
        await client.refresh_sound()

    entry.async_on_unload(async_track_time_interval(hass, _refresh_sound, SOUND_INTERVAL))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: SonosPulseConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
