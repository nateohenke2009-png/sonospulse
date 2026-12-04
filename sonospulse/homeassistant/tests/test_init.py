"""Runs the integration inside a real (test) Home Assistant against a fake SonosPulse add-on."""
import asyncio

import pytest
from aiohttp import web
from pytest_homeassistant_custom_component.common import MockConfigEntry

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.sonospulse.const import DOMAIN

STATE = {
    "speakers": [
        {"uid": "K2", "name": "Kitchen", "ip": "10.0.0.2", "model": "Play:5", "volume": 40, "muted": False,
         "group": "K2", "is_coordinator": True, "reachable": True, "bonded": []},
        {"uid": "BAD", "name": "Bad", "ip": "10.0.0.3", "model": "Play:5", "volume": 30, "muted": False,
         "group": "K2", "is_coordinator": False, "reachable": True, "bonded": []},
        {"uid": "NATE", "name": "Bedroom Nate", "ip": "10.0.0.4", "model": "Play:5", "volume": 15, "muted": False,
         "group": "NATE", "is_coordinator": True, "reachable": True, "bonded": []},
    ],
    "groups": [
        {"id": "K2", "name": "Kitchen + 1", "members": ["K2", "BAD"], "volume": 40, "muted": False,
         "transport": "PLAYING", "uri": "", "track": {"title": "Radio Song", "artist": "Band", "cover": ""}},
        {"id": "NATE", "name": "Bedroom Nate", "members": ["NATE"], "volume": 15, "muted": False,
         "transport": "STOPPED", "uri": "", "track": {}, "play_mode": "REPEAT_ONE"},
    ],
    "favorites": [{"id": "FV:2/1", "title": "Hey You", "cover": "", "kind": "radio"}],
    "scenes": [
        {"id": "v1", "name": "Wohnzimmer", "verbund": True, "keep_together": True, "coordinator": "NATE",
         "members": ["NATE"], "volumes": {}, "volume": 15},
        {"id": "s1", "name": "Party", "verbund": False, "keep_together": False, "coordinator": "K2",
         "members": ["K2", "BAD", "NATE"], "volumes": {}, "volume": 40},
    ],
    "sleep_timers": [{"group": "K2", "minutes": 13, "fade_minutes": 3, "ends_at": 4102444800000,
                      "fade_start": 4102444620000, "phase": "waiting"}],
    "active_group": "K2", "active_speaker": "K2", "source": "sonos",
    "now_playing": {"source": "sonos", "title": "Radio Song", "artist": "Band", "playing": True,
                    "position": 10, "position_ts": 1_700_000_000_000, "duration": None},
    "bridges": {}, "server": {"streaming_on": None}, "server_time": 1_700_000_000_000,
    # 2.20
    "views": {"K2": {"player": "main", "queue": {"active": True, "shuffle": True, "repeat": "all"}}},
    "features": {"spotify": True, "youtube": True, "lyrics": True, "sleep": True},
    "accounts": {"youtube": [{"id": "nate", "name": "Nate", "account": "Nate H", "ok": True, "since": 1_700_000_000},
                             {"id": "dad", "name": "Dad", "account": "", "ok": False, "since": 1_700_000_500}]},
    # 2.21
    "listening": [{"coord": "K2", "title": "Radio Song", "artist": "Band", "album": "", "cover": "", "service": "",
                   "rooms": ["Kitchen", "Bad"]}],
    "party": {"active": True, "uid": "K2", "approve": True, "max_wishes": 3, "pending": 2},
}
SOUND = {"K2": {"bass": 2, "treble": -1, "loudness": True},
         "NATE": {"bass": 0, "treble": 0, "loudness": False, "night_mode": True, "dialog_mode": False}}
FEATURES = [{"id": "spotify", "name": "Spotify"}, {"id": "youtube", "name": "YouTube Music"},
            {"id": "lyrics", "name": "Songtexte"}, {"id": "sleep", "name": "Schlaf-Timer"}]


@pytest.fixture
async def fake_addon(socket_enabled):
    calls: list[tuple[str, object]] = []
    sockets: list[web.WebSocketResponse] = []

    async def state(_req):
        return web.json_response(STATE)

    async def health(_req):
        return web.json_response({"ok": True})

    async def ws(req):
        resp = web.WebSocketResponse()
        await resp.prepare(req)
        sockets.append(resp)
        await resp.send_json({"type": "state", "data": STATE})
        async for _msg in resp:
            pass
        return resp

    async def settings(req):
        uid = req.match_info["uid"]
        if uid not in SOUND:
            return web.json_response({"error": "unreachable"}, status=502)
        return web.json_response(SOUND[uid])

    async def features(_req):
        return web.json_response(FEATURES)

    async def library(_req):
        return web.json_response({"playlists": [{"service": "spotify", "kind": "playlist", "id": "spotify:playlist:1",
                                                 "title": "Sommer", "cover": ""}]})

    async def profiles(_req):
        return web.json_response([{"id": "nate", "name": "Nate"}])

    async def yt_home(req):
        assert req.query["profile"] == "nate"
        return web.json_response({"shelves": [{"title": "Mixed for you", "items": [
            {"service": "youtube", "kind": "playlist", "id": "RDMIX", "title": "Mein Mix", "profile": "nate"}]}]})

    async def history(_req):
        return web.json_response([{"service": "sonos", "kind": "favorite", "id": "FV:2/1", "title": "Hey You"}])

    async def party(_req):
        return web.json_response({"active": True, "link": "http://10.0.0.9:8077/?party=abc"})

    async def post(req):
        body = await req.json() if req.can_read_body else None
        calls.append((req.path, body))
        return web.json_response({"ok": True, "result": None})

    app = web.Application()
    app.router.add_get("/api/state", state)
    app.router.add_get("/api/health", health)
    app.router.add_get("/ws", ws)
    app.router.add_get("/api/speakers/{uid}/settings", settings)
    app.router.add_get("/api/features", features)
    app.router.add_get("/api/music/spotify/library", library)
    app.router.add_get("/api/music/youtube/profiles", profiles)
    app.router.add_get("/api/music/youtube/home", yt_home)
    app.router.add_get("/api/history", history)
    app.router.add_get("/api/party", party)
    app.router.add_post("/api/{tail:.*}", post)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = runner.addresses[0][1]
    yield port, calls
    for s in sockets:
        await s.close()
    await runner.cleanup()


async def _setup(hass: HomeAssistant, port: int) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, data={"host": "127.0.0.1", "port": port}, unique_id=f"127.0.0.1:{port}")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_entities_and_services(hass: HomeAssistant, fake_addon) -> None:
    port, calls = fake_addon
    entry = await _setup(hass, port)

    bad = hass.states.get("media_player.sonospulse_bad")
    assert bad is not None, sorted(hass.states.async_entity_ids())
    assert bad.state == "playing"
    assert bad.attributes["volume_level"] == 0.3
    assert bad.attributes["media_title"] == "Radio Song"
    assert bad.attributes["source_list"] == ["Hey You"]
    assert "sleep_timer_ends_at" in bad.attributes
    assert set(bad.attributes["group_members"]) == {"media_player.sonospulse_kitchen", "media_player.sonospulse_bad"}
    assert hass.states.get("media_player.sonospulse_bedroom_nate").state == "idle"
    assert hass.states.get("media_player.sonospulse_wohnzimmer") is not None  # Verbund
    assert hass.states.get("button.sonospulse_szene_party") is not None
    assert hass.states.get("button.sonospulse_wohnzimmer_zusammenschalten") is not None

    async def call(domain, service, data):
        calls.clear()
        await hass.services.async_call(domain, service, data, blocking=True)
        return calls

    assert await call("media_player", "volume_set", {"entity_id": "media_player.sonospulse_bad", "volume_level": 0.5}) == [
        ("/api/speakers/BAD/volume", {"volume": 50})]
    assert await call("media_player", "media_pause", {"entity_id": "media_player.sonospulse_bad"}) == [
        ("/api/transport/pause", {"uid": "BAD", "position": None})]
    assert await call("media_player", "select_source", {"entity_id": "media_player.sonospulse_bedroom_nate",
                                                        "source": "Hey You"}) == [
        ("/api/favorites/play", {"title": "Hey You", "uid": "NATE"})]
    assert await call(DOMAIN, "sleep_timer", {"entity_id": "media_player.sonospulse_bedroom_nate",
                                              "minutes": 13, "fade_minutes": 3}) == [
        ("/api/sleep", {"minutes": 13.0, "fade_minutes": 3.0, "uid": "NATE"})]
    assert await call(DOMAIN, "cancel_sleep_timer", {"entity_id": "media_player.sonospulse_bedroom_nate"}) == [
        ("/api/sleep/cancel", {"uid": "NATE"})]
    assert await call(DOMAIN, "play_favorite", {"entity_id": "media_player.sonospulse_bad", "favorite": "Hey You"}) == [
        ("/api/favorites/play", {"title": "Hey You", "uid": "BAD"})]
    assert await call(DOMAIN, "apply_scene", {"scene": "Party"}) == [("/api/scenes/Party/apply", None)]
    assert await call("button", "press", {"entity_id": "button.sonospulse_szene_party"}) == [
        ("/api/scenes/s1/apply", None)]
    assert await call("media_player", "join", {"entity_id": "media_player.sonospulse_kitchen",
                                               "group_members": ["media_player.sonospulse_bedroom_nate"]}) == [
        ("/api/groups/K2/members/NATE", {"member": True})]
    assert await call("media_player", "volume_set", {"entity_id": "media_player.sonospulse_wohnzimmer",
                                                     "volume_level": 0.2}) == [
        ("/api/scenes/v1/volume", {"volume": 20})]

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_ha_part_one(hass: HomeAssistant, fake_addon) -> None:
    """2.20: favorites as buttons, sound per room, shuffle/repeat, sleep timer number, feature switches,
    YouTube login sensors."""
    port, calls = fake_addon
    entry = await _setup(hass, port)

    async def call(domain, service, data):
        calls.clear()
        await hass.services.async_call(domain, service, data, blocking=True)
        return calls

    ids = sorted(hass.states.async_entity_ids())
    fav = hass.states.get("button.sonospulse_favorit_hey_you")
    assert fav is not None, ids
    assert await call("button", "press", {"entity_id": "button.sonospulse_favorit_hey_you"}) == [
        ("/api/favorites/play", {"title": "Hey You", "uid": None})]

    # sound: only what the room has (BAD did not answer -> no entities)
    assert hass.states.get("number.sonospulse_kitchen_bass").state == "2.0"
    assert hass.states.get("switch.sonospulse_kitchen_loudness").state == "on"
    assert hass.states.get("switch.sonospulse_bedroom_nate_nachtmodus").state == "on"
    assert hass.states.get("switch.sonospulse_kitchen_nachtmodus") is None
    assert hass.states.get("number.sonospulse_bad_bass") is None
    assert await call("number", "set_value", {"entity_id": "number.sonospulse_kitchen_bass", "value": 5}) == [
        ("/api/speakers/K2/settings", {"key": "bass", "value": 5})]
    assert await call("switch", "turn_off", {"entity_id": "switch.sonospulse_bedroom_nate_nachtmodus"}) == [
        ("/api/speakers/NATE/settings", {"key": "night_mode", "value": False})]

    # shuffle / repeat: SonosPulse queue in K2 (BAD plays along), Sonos' own mode in NATE
    bad = hass.states.get("media_player.sonospulse_bad")
    assert bad.attributes["shuffle"] is True and bad.attributes["repeat"] == "all"
    nate = hass.states.get("media_player.sonospulse_bedroom_nate")
    assert nate.attributes["shuffle"] is False and nate.attributes["repeat"] == "one"
    assert await call("media_player", "shuffle_set", {"entity_id": "media_player.sonospulse_bad", "shuffle": False}) == [
        ("/api/playmode", {"uid": "BAD", "shuffle": False})]
    assert await call("media_player", "repeat_set", {"entity_id": "media_player.sonospulse_bedroom_nate",
                                                     "repeat": "off"}) == [
        ("/api/playmode", {"uid": "NATE", "repeat": "off"})]

    # sleep timer as a number: K2 has one (BAD plays along), NATE has none
    assert float(hass.states.get("number.sonospulse_bad_schlaf_timer").state) > 0
    assert float(hass.states.get("number.sonospulse_bedroom_nate_schlaf_timer").state) == 0
    assert await call("number", "set_value", {"entity_id": "number.sonospulse_bedroom_nate_schlaf_timer", "value": 30}) == [
        ("/api/sleep", {"minutes": 30.0, "fade_minutes": 3, "uid": "NATE"})]
    assert await call("number", "set_value", {"entity_id": "number.sonospulse_bad_schlaf_timer", "value": 0}) == [
        ("/api/sleep/cancel", {"uid": "BAD"})]

    # feature switches + YouTube logins
    assert hass.states.get("switch.sonospulse_funktion_songtexte").state == "on"
    assert await call("switch", "turn_off", {"entity_id": "switch.sonospulse_funktion_songtexte"}) == [
        ("/api/features/lyrics", {"on": False})]
    assert hass.states.get("binary_sensor.sonospulse_youtube_music_nate_angemeldet").state == "on"
    dad = hass.states.get("binary_sensor.sonospulse_youtube_music_dad_angemeldet")
    assert dad.state == "off" and dad.attributes["since"]

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_ha_part_two(hass: HomeAssistant, fake_addon) -> None:
    """2.21: media library, play_search service, "song changed" event, party switch."""
    from custom_components.sonospulse.browse import decode_item, encode_item

    port, calls = fake_addon
    entry = await _setup(hass, port)
    client = entry.runtime_data

    async def call(domain, service, data):
        calls.clear()
        await hass.services.async_call(domain, service, data, blocking=True)
        return calls

    # media library
    ent = hass.data["media_player"].get_entity("media_player.sonospulse_bad")
    root = await ent.async_browse_media()
    assert [c.title for c in root.children] == ["Sonos-Favoriten", "Spotify-Playlists", "YouTube Music", "Zuletzt gestartet"]
    sp = await ent.async_browse_media("sonospulse", "sonospulse://spotify")
    assert sp.children[0].title == "Sommer" and sp.children[0].can_play
    yt = await ent.async_browse_media("sonospulse", "sonospulse://youtube")
    shelves = await ent.async_browse_media("sonospulse", yt.children[0].media_content_id)
    mixes = await ent.async_browse_media("sonospulse", shelves.children[0].media_content_id)
    mix_id = mixes.children[0].media_content_id
    assert decode_item(mix_id) == {"service": "youtube", "kind": "playlist", "id": "RDMIX", "title": "Mein Mix", "profile": "nate"}
    favs = await ent.async_browse_media("sonospulse", "sonospulse://favorites")
    assert favs.children[0].media_content_id == "favorite:Hey You"

    assert await call("media_player", "play_media", {"entity_id": "media_player.sonospulse_bad",
                                                     "media_content_type": "playlist", "media_content_id": mix_id}) == [
        ("/api/queue/play", {"item": decode_item(mix_id), "uid": "BAD"})]
    assert await call("media_player", "play_media", {"entity_id": "media_player.sonospulse_bad",
                                                     "media_content_type": "music", "media_content_id": "favorite:Hey You"}) == [
        ("/api/favorites/play", {"title": "Hey You", "uid": "BAD"})]
    # a Verbund joins its rooms first
    item = encode_item({"service": "spotify", "kind": "playlist", "id": "spotify:playlist:1", "title": "Sommer"})
    assert await call("media_player", "play_media", {"entity_id": "media_player.sonospulse_wohnzimmer",
                                                     "media_content_type": "playlist", "media_content_id": item}) == [
        ("/api/scenes/v1/apply", None), ("/api/queue/play", {"item": decode_item(item), "uid": "NATE"})]

    # search and play
    assert await call(DOMAIN, "play_search", {"entity_id": "media_player.sonospulse_bad", "query": "Mein Heroin"}) == [
        ("/api/music/play_search", {"query": "Mein Heroin", "uid": "BAD", "shuffle": False})]
    assert await call(DOMAIN, "play_search", {"entity_id": "media_player.sonospulse_bad", "query": "Sommer",
                                              "kind": "playlist", "shuffle": True}) == [
        ("/api/music/play_search", {"query": "Sommer", "uid": "BAD", "shuffle": True, "kind": "playlist"})]

    # party switch: on with the link from GET /api/party
    for _ in range(50):
        party = hass.states.get("switch.sonospulse_party_modus")
        if party and party.attributes.get("guest_link"):
            break
        await asyncio.sleep(0.05)
    assert party.state == "on", sorted(hass.states.async_entity_ids("switch"))
    assert party.attributes["waiting_wishes"] == 2 and party.attributes["room"] == "Kitchen"
    assert party.attributes["guest_link"] == "http://10.0.0.9:8077/?party=abc"
    assert await call("switch", "turn_off", {"entity_id": "switch.sonospulse_party_modus"}) == [("/api/party/stop", None)]
    assert await call("switch", "turn_on", {"entity_id": "switch.sonospulse_party_modus"}) == [
        ("/api/party/start", {"uid": "K2"})]

    # "song changed": not for the first state, then once per new song
    events = []
    hass.bus.async_listen("sonospulse_song_changed", lambda e: events.append(e.data))
    for _ in range(50):
        if client._songs is not None:
            break
        await asyncio.sleep(0.05)
    client.state = {**STATE, "listening": [{**STATE["listening"][0], "title": "Next Song", "artist": "Other"}]}
    client._song_events()
    client._song_events()  # same song again -> no second event
    await hass.async_block_till_done()
    assert events == [{"group": "K2", "rooms": ["Kitchen", "Bad"], "title": "Next Song", "artist": "Other",
                       "album": "", "service": "", "cover": ""}]

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_live_update(hass: HomeAssistant, fake_addon) -> None:
    """A state pushed over the WebSocket updates the entities."""
    port, _calls = fake_addon
    entry = await _setup(hass, port)
    client = entry.runtime_data
    for _ in range(50):  # the background task connects to /ws
        if client.available and client.state.get("speakers"):
            break
        await asyncio.sleep(0.05)
    new = {**STATE, "speakers": [{**STATE["speakers"][1], "volume": 77}, *STATE["speakers"][:1], STATE["speakers"][2]]}
    client.state = new
    client._notify()
    await hass.async_block_till_done()
    assert hass.states.get("media_player.sonospulse_bad").attributes["volume_level"] == 0.77
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_config_flow(hass: HomeAssistant, fake_addon) -> None:
    port, _calls = fake_addon
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    assert result["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"host": "127.0.0.1", "port": port})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {"host": "127.0.0.1", "port": port}
    await hass.async_block_till_done()
    for entry in hass.config_entries.async_entries(DOMAIN):
        await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_config_flow_cannot_connect(hass: HomeAssistant, socket_enabled) -> None:
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"host": "127.0.0.1", "port": 1})
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": "cannot_connect"}


async def test_config_flow_hassio_discovery(hass: HomeAssistant, fake_addon) -> None:
    """2.14: the add-on announces itself -> "Discovered", one click adds it; a second announce is ignored."""
    try:
        from homeassistant.helpers.service_info.hassio import HassioServiceInfo
    except ImportError:
        from homeassistant.components.hassio import HassioServiceInfo
    port, _calls = fake_addon
    info = HassioServiceInfo(config={"host": "127.0.0.1", "port": port}, name="SonosPulse",
                             slug="local_sonospulse", uuid="1234")
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_HASSIO},
                                                       data=info)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "hassio_confirm"
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {"host": "127.0.0.1", "port": port}
    await hass.async_block_till_done()
    again = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_HASSIO},
                                                      data=info)
    assert again["type"] is FlowResultType.ABORT
    for entry in hass.config_entries.async_entries(DOMAIN):
        await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
