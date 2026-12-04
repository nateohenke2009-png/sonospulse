"""
SonosPulse API (FastAPI).

All routes are relative to the app root so they work behind Home Assistant ingress
(/api/hassio_ingress/<token>/...) as well as directly on http://<ip>:8077/.
"""
from __future__ import annotations

import asyncio
import json
import random
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
from fastapi import Body, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from soco.exceptions import SoCoException

from .art import ArtProxy
from .bridges import MuxerClient, SpotifyBridge, YouTubeBridge
from .config import load_settings, setup_logging
from .hub import Hub
from .router import PlaybackRouter
from .sonos import SonosManager
from .diagnostics import self_test, tail_log
from .history import History, HouseStore
from .household import Features, Users
from . import updates
from .lyrics import Lyrics
from .music import MusicService
from .players import Players
from .playqueue import PlayQueue
from .zones import ZoneManager

settings = load_settings()
setup_logging(settings.log_level)
log = logging.getLogger("sonospulse.api")


class Ctx:
    sonos: SonosManager
    router: PlaybackRouter
    hub: Hub
    muxer: MuxerClient
    spotify: SpotifyBridge
    youtube: YouTubeBridge
    zones: ZoneManager
    music: MusicService
    lyrics: Lyrics
    history: History
    users: Users
    features: Features
    house: HouseStore
    queue: PlayQueue
    players: Players
    art: ArtProxy


ctx = Ctx()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    def on_sonos_change() -> None:
        ctx.router.on_sonos_change()
        ctx.hub.notify()

    async def on_bridge_event(source: str, event: str) -> None:
        try:
            await ctx.router.on_bridge_event(source, event)
            bridge = ctx.spotify if source == "spotify" else ctx.youtube
            await ctx.queue.on_bridge_event(source, event, bridge.state)
        except Exception:  # noqa: BLE001
            log.exception("bridge event %s/%s failed", source, event)

    async def queue_transport(action: str) -> bool:
        """Next / previous walk the SonosPulse queue while it is in charge."""
        if not ctx.queue.active:
            return False
        if action == "next":
            await ctx.queue.next()
        elif action == "previous":
            cur = ctx.queue.current
            bridge = ctx.spotify if cur and cur["source"] == "spotify" else ctx.youtube
            await ctx.queue.previous(bridge.state.current_position())
        else:
            return False
        return True

    def build_state() -> dict:
        data = {**ctx.zones.augment(ctx.router.snapshot()), "queue": ctx.queue.snapshot()}
        data["views"] = ctx.players.views(data)  # 2.12: every device shows its own room
        data["version"] = updates.current_version()  # 2.12.1: an old page in the app reloads itself after an update
        data["users"] = ctx.users.list()  # 2.18: any number of people, live on every device
        data["features"] = ctx.features.state()  # 2.18: switched-off extras disappear everywhere
        data["accounts"] = {"youtube": ctx.music.profiles.login_states()}  # 2.20: for Home Assistant sensors
        return data

    ctx.hub = Hub(build_state)
    ctx.sonos = SonosManager(settings, on_sonos_change)
    ctx.muxer = MuxerClient(settings)
    ctx.spotify = SpotifyBridge(settings, on_bridge_event)
    ctx.youtube = YouTubeBridge(settings, on_bridge_event)
    ctx.router = PlaybackRouter(settings, ctx.sonos, ctx.muxer, ctx.spotify, ctx.youtube, ctx.hub.notify)
    ctx.zones = ZoneManager(settings, ctx.sonos, ctx.muxer, ctx.router, ctx.hub.notify)
    ctx.router.zone_owner = ctx.zones.owns
    ctx.router.zone_pause = lambda coord: ctx.zones.transport(coord, "pause")
    ctx.router.zone_transport = ctx.zones.transport
    ctx.router.zone_release = ctx.zones.release
    ctx.art = ArtProxy(lambda: {sp.ip for sp in ctx.sonos.speakers.values()})
    ctx.music = MusicService(settings, ctx.router)
    ctx.lyrics = Lyrics()
    ctx.history = History(settings.data_dir)
    ctx.users = Users(settings.data_dir, ctx.music.profiles.list)
    ctx.music.profiles.on_change = lambda: ctx.hub.notify()  # 2.20: login lost/back -> live to Home Assistant
    ctx.features = Features(settings.data_dir)
    ctx.house = HouseStore(settings.data_dir)
    ctx.queue = PlayQueue(
        settings.data_dir,
        start_item=lambda item: ctx.music.start_queue_item(item, ctx.queue.upcoming()),
        pause_source=ctx.router._pause_bridge,
        notify=ctx.hub.notify,
    )
    ctx.router.queue_transport = queue_transport
    ctx.players = Players(settings, ctx.sonos, ctx.router, ctx.zones, ctx.queue, ctx.music, ctx.hub.notify)

    await ctx.muxer.set_state(None, False, force=True)
    ctx.hub.start()
    ctx.sonos.start()
    ctx.spotify.start()
    ctx.youtube.start()
    ctx.router.start()
    ctx.zones.start()
    keepalive = asyncio.create_task(ctx.music.profiles.keepalive_loop(ctx.music.http))  # 2.5
    log.info("SonosPulse API ready on :%d", settings.http_port)
    yield
    keepalive.cancel()
    await ctx.zones.stop()
    await ctx.sonos.stop()


app = FastAPI(title="SonosPulse", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")


# ---------------------------------------------------------------------- errors
@app.exception_handler(KeyError)
async def _key_error(_req: Request, exc: KeyError):
    return JSONResponse({"error": str(exc).strip("'\"")}, status_code=404)


@app.exception_handler(ValueError)
async def _value_error(_req: Request, exc: ValueError):
    return JSONResponse({"error": str(exc)}, status_code=400)


@app.exception_handler(SoCoException)
async def _soco_error(_req: Request, exc: SoCoException):
    log.warning("Sonos error: %s", exc)
    return JSONResponse({"error": f"Sonos: {exc}"}, status_code=502)


@app.exception_handler(httpx.HTTPError)
async def _bridge_http_error(_req: Request, exc: httpx.HTTPError):
    return JSONResponse({"error": f"bridge unreachable: {exc}"}, status_code=503)


@app.exception_handler(RuntimeError)
async def _runtime_error(_req: Request, exc: RuntimeError):
    return JSONResponse({"error": str(exc)}, status_code=502)


@app.exception_handler(Exception)
async def _unexpected_error(_req: Request, exc: Exception):
    """2.10.1: never a bare "HTTP 500" in the app – name the cause so a screenshot is enough."""
    log.exception("unexpected error")
    return JSONResponse({"error": f"Interner Fehler – {type(exc).__name__}: {str(exc)[:200]}"}, status_code=500)


def _local_only(request: Request) -> None:
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "internal endpoint")


# ---------------------------------------------------------------------- state
@app.get("/api/state")
async def get_state():
    return ctx.hub.state_message()["data"]


@app.get("/api/health")
async def health():
    mux = await ctx.muxer.status()
    return {
        "ok": bool(ctx.sonos.speakers) and mux is not None,
        "speakers": len(ctx.sonos.speakers),
        "sonos_error": ctx.sonos.last_error,
        "muxer": mux,
        "spotify_online": ctx.spotify.state.online,
        "youtube_online": ctx.youtube.state.online,
    }


# ---------------------------------------------------------------------- 2.14: first-start assistant
# Data an existing installation already has – then the assistant is not shown (it was set up before 2.14).
_SETUP_LEGACY = ("scenes.json", "house.json", "history.json", "ytmusic", "spotify_app.json")


APK_URL = f"https://github.com/{updates.REPO}/releases/download/android-latest/SonosPulse.apk"


def setup_done() -> bool:
    data = Path(settings.data_dir)
    try:
        return bool(json.loads((data / "setup.json").read_text(encoding="utf-8")).get("done"))
    except (OSError, ValueError):
        return any((data / name).exists() for name in _SETUP_LEGACY)


@app.get("/api/setup")
async def api_setup():
    return {"done": setup_done(), "app_url": f"http://{ctx.router.lan_ip}:{settings.http_port}",
            "apk_url": APK_URL}


@app.post("/api/setup/done")
async def api_setup_done(body: dict = Body(default={})):
    done = bool(body.get("done", True))  # False = "Einrichtung erneut zeigen"
    path = Path(settings.data_dir) / "setup.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"done": done}), encoding="utf-8")
    return _ok({"done": done})


# ---------------------------------------------------------------------- commands
async def _dispatch(action: str, args: dict[str, Any]) -> Any:
    r = ctx.router
    if action == "transport":
        # 2.12: next / previous for a room walk the queue of the player playing there
        if await ctx.players.transport(args["action"], args.get("position"), args.get("uid")):
            ctx.hub.notify()
            return None
        return await r.transport(args["action"], args.get("position"), args.get("uid"))
    if action == "speaker_volume":
        return await r.speaker_volume(args["uid"], int(args["volume"]))
    if action == "speaker_mute":
        return await r.speaker_mute(args["uid"], args.get("mute"))
    if action == "group_volume":
        return await r.group_volume(args["coordinator"], int(args["volume"]), args.get("phase"))
    if action == "group_mute":
        return await r.group_mute(args["coordinator"], args.get("mute"))
    if action == "set_member":
        return await r.set_member(args["coordinator"], args["uid"], args.get("member"))
    if action == "activate_group":
        return await r.activate_group(args["uid"])
    if action == "group_all":
        return await r.group_all(args.get("uid"))
    if action == "ungroup_all":
        return await r.ungroup_all()
    if action == "play_favorite":
        result = await r.play_favorite(args.get("id"), args.get("uid"), args.get("title"), bool(args.get("solo")))
        if r.main_on() is None:
            ctx.queue.active = False  # the favorite replaced the default device – its queue steps aside
        fav = next((f for f in ctx.sonos.favorites if f["id"] == args.get("id") or f["title"] == args.get("title")), None)
        if fav:
            ctx.history.add({"service": "sonos", "kind": "favorite", "id": fav["id"], "title": fav["title"],
                             "subtitle": "Sonos-Favorit", "cover": fav.get("cover")})
        return result
    # sleep timer (1.2.0)
    if action == "sleep_start":
        return await r.sleep_start(float(args["minutes"]), float(args.get("fade_minutes", 3)), args.get("uid"))
    if action == "sleep_cancel":
        return await r.sleep_cancel(args.get("uid"))
    # multiroom zones (2.0)
    if action == "set_zone_enabled":
        return await ctx.zones.set_enabled(args["id"], bool(args["enabled"]))
    if action == "end_zone":
        zone = ctx.zones.zones.get(args["id"])
        if not zone:
            raise KeyError(f"unknown zone {args['id']}")
        return await ctx.zones.end(zone, "ended from the dashboard")
    # rooms: names & sound (1.1.0)
    if action == "rename_speaker":
        return await r.rename_speaker(args["uid"], args["name"])
    if action == "speaker_settings":
        return await r.speaker_settings(args["uid"])
    if action == "set_speaker_setting":
        return await r.set_speaker_setting(args["uid"], args["key"], args["value"])
    # scenes & Verbünde (1.1.0)
    if action == "save_scene":
        return await r.save_scene(args.get("data") or {})
    if action == "update_scene":
        return await r.update_scene(args["id"], args.get("data") or {})
    if action == "delete_scene":
        return await r.delete_scene(args["id"])
    if action == "apply_scene":
        return await r.apply_scene(args["id"])
    if action == "scene_volume":
        return await r.scene_volume(args["id"], int(args["volume"]), args.get("phase"))
    if action == "attach_scene":
        return await r.attach_scene(args["id"], args.get("uid"))
    if action == "detach_scene":
        return await r.detach_scene(args["id"])
    raise ValueError(f"unknown command {action}")


def _ok(result: Any = None) -> dict:
    return {"ok": True, "result": result}


@app.post("/api/transport/{action}")
async def api_transport(action: str, body: dict | None = Body(default=None)):
    b = body or {}
    return _ok(await _dispatch("transport", {"action": action, "position": b.get("position"), "uid": b.get("uid")}))


@app.post("/api/sleep")
async def api_sleep_start(body: dict = Body(...)):
    """{"minutes": 13, "fade_minutes": 3, "uid": "RINCON_..." (optional, default = active group)}"""
    return _ok(await _dispatch("sleep_start", body))


@app.post("/api/sleep/cancel")
async def api_sleep_cancel(body: dict | None = Body(default=None)):
    return _ok(await _dispatch("sleep_cancel", body or {}))


# ---------------------------------------------------------------------- 2.2: search, queue, profiles, lyrics, diagnose
@app.get("/api/music/search")
async def api_music_search(q: str):
    f = ctx.features
    return await ctx.music.search_all(q, ctx.sonos.favorites, spotify=f.enabled("spotify"), youtube=f.enabled("youtube"))


@app.get("/api/history")
async def api_history():
    return ctx.history.list()


@app.get("/api/house")
async def api_house():
    """2.4 (prepared): floors with image and room positions for the planned house view."""
    return ctx.house.get()


@app.post("/api/house/image")
async def api_house_image(request: Request, floor: str):
    """2.5: upload the picture of one floor (raw body: PNG/JPG/WebP)."""
    return _ok({"image": ctx.house.save_image(floor, await request.body())})


@app.get("/api/house/img/{name}")
async def api_house_img(name: str):
    return FileResponse(ctx.house.image_path(name), headers={"cache-control": "public, max-age=31536000"})


@app.put("/api/house")
async def api_house_put(body: dict = Body(...)):
    return _ok(ctx.house.put(body))


@app.post("/api/music/open")
async def api_music_open(body: dict = Body(...)):
    """2.3: songs of a playlist / album / artist, for the detail view."""
    return {"tracks": await ctx.music.expand(body["item"], with_radio=False)}


@app.post("/api/queue/{action}")
async def api_queue(action: str, body: dict | None = Body(default=None)):
    b = body or {}
    uid = b.get("uid")  # 2.12: the room of the device that sends this
    solo = bool(b.get("solo"))  # 2.12.1: "Nur hier" – the Chef leaves its group
    if action == "play":
        q = await ctx.players.prepare(uid, solo)
    elif action in ("next", "add"):
        q = ctx.players.view_queue(uid) or await ctx.players.prepare(uid, solo)
    else:
        q = ctx.players.view_queue(uid) or ctx.queue
    if action in ("play", "next", "add"):
        if b.get("tracks"):
            # 2.3: already expanded songs, e.g. "play this playlist from song 5 on"
            items = [t for t in b["tracks"] if isinstance(t, dict)]
        else:
            item = b["item"]
            radio = (action == "play" and item.get("service") == "youtube" and item.get("kind") == "song"
                     and not q.active)
            items = await ctx.music.expand(item, with_radio=radio)
        if b.get("shuffle"):
            random.shuffle(items)
        await {"play": q.play_now, "next": q.play_next, "add": q.add}[action](items)
        if action == "play":
            ctx.history.add(b.get("from") or b.get("item"))  # 2.4: "Weiterhören"
        return _ok(len(items))
    if action == "remove":
        q.remove(b["qid"])
    elif action == "move":
        q.move(b["qid"], int(b["to"]))
    elif action == "clear":
        q.clear()
    elif action == "jump":
        await q.jump(b["qid"])
    elif action == "repeat":
        q.set_repeat(b["mode"])
    elif action == "shuffle":
        q.set_shuffle(bool(b.get("on")))
    else:
        raise ValueError(f"unknown queue action {action}")
    return _ok(q.snapshot())


@app.post("/api/playmode")
async def api_playmode(body: dict = Body(...)):
    """2.20: shuffle / repeat for a room (Home Assistant). The SonosPulse queue when it plays there,
    otherwise Sonos' own queue (playlists, albums from favorites). Radio has neither."""
    uid = body.get("uid")
    shuffle, repeat = body.get("shuffle"), body.get("repeat")
    if repeat is not None and repeat not in ("off", "all", "one"):
        raise ValueError("Wiederholen: off, all oder one")
    sp = ctx.sonos.speakers.get(uid or "")
    if sp is None:
        raise KeyError(f"unknown speaker {uid}")
    q = ctx.players.view_queue(uid)
    if q is not None and q.active:
        if shuffle is not None:
            q.set_shuffle(bool(shuffle))
        if repeat is not None:
            q.set_repeat(repeat)
        return _ok({"queue": True, "shuffle": q.shuffle, "repeat": q.repeat})
    g = ctx.sonos.groups.get(sp.group)
    if not g or not g.play_mode:
        raise ValueError("Zufall und Wiederholen gehen nur bei Playlists, Alben und Songs – nicht bei Radio")
    return _ok({"queue": False, "play_mode": await ctx.sonos.set_play_mode(sp.group, shuffle, repeat)})


@app.get("/api/music/youtube/profiles")
async def api_yt_profiles():
    return ctx.music.profiles.list()


@app.post("/api/music/youtube/profiles")
async def api_yt_profile_save(body: dict = Body(...)):
    entry = await ctx.music.profiles.save(body.get("name", ""), body.get("headers", ""), body.get("id"))
    ctx.users.ensure_for_profile(entry)  # 2.18: a new YouTube profile is also a person
    ctx.hub.notify()
    # 2.10.3: the copied cookie is never renewed (renewing signed the session out, see YtProfiles)
    return _ok(entry)


@app.patch("/api/music/youtube/profiles/{pid}")
async def api_yt_profile_patch(pid: str, body: dict = Body(...)):
    return _ok(ctx.music.profiles.set_greet(pid, body.get("greet", "")))


@app.delete("/api/music/youtube/profiles/{pid}")
async def api_yt_profile_delete(pid: str):
    ctx.music.profiles.delete(pid)
    ctx.hub.notify()
    return _ok()


# ---------------------------------------------------------------------- 2.18: users + feature switches
@app.get("/api/users")
async def api_users():
    return ctx.users.list()


@app.post("/api/users")
async def api_user_add(body: dict = Body(...)):
    entry = ctx.users.add(body.get("name", ""), body.get("yt"))
    ctx.hub.notify()
    return _ok(entry)


@app.patch("/api/users/{uid}")
async def api_user_update(uid: str, body: dict = Body(...)):
    entry = ctx.users.update(uid, {k: v for k, v in body.items() if k in ("name", "yt")})
    ctx.hub.notify()
    return _ok(entry)


@app.delete("/api/users/{uid}")
async def api_user_delete(uid: str):
    ctx.users.delete(uid)
    ctx.hub.notify()
    return _ok()


@app.get("/api/features")
async def api_features():
    return ctx.features.catalog()


@app.post("/api/features/{fid}")
async def api_feature_set(fid: str, body: dict = Body(...)):
    state = ctx.features.set(fid, bool(body.get("on")))
    ctx.hub.notify()
    return _ok(state)


# ---------------------------------------------------------------------- 2.9: own Google app
@app.get("/api/youtube/google")
async def api_yt_google():
    return ctx.music.profiles.google.status()


@app.post("/api/youtube/google/client")
async def api_yt_google_client(body: dict = Body(...)):
    return _ok(ctx.music.profiles.google.set_client(body.get("client_id", ""), body.get("client_secret", "")))


@app.delete("/api/youtube/google/client")
async def api_yt_google_client_delete():
    ctx.music.profiles.google.clear()
    return _ok()


@app.post("/api/youtube/google/begin")
async def api_yt_google_begin(body: dict = Body(...)):
    return _ok(await ctx.music.profiles.google.begin(body.get("name", ""), body.get("id")))


@app.post("/api/youtube/google/poll")
async def api_yt_google_poll(body: dict = Body(...)):
    r = await ctx.music.profiles.google.poll(body.get("flow", ""))
    if r["status"] != "done":
        return _ok(r)
    entry = await ctx.music.profiles.save_google(r["name"], r["pid"], r["token"], r.get("test_mode_days"))
    return _ok({"status": "done", "profile": entry, "test_mode_days": r.get("test_mode_days")})


@app.get("/api/music/youtube/home")
async def api_yt_home(profile: str):
    return await ctx.music.youtube_home(profile)


@app.get("/api/lyrics")
async def api_lyrics(title: str, artist: str = "", album: str = "", duration: float | None = None):
    return await ctx.lyrics.get(title, artist, album, duration)


# ---------------------------------------------------------------------- 2.7: own Spotify app
@app.get("/api/spotify/app")
async def api_spotify_app():
    return ctx.music.sp_app.status()


@app.post("/api/spotify/app/begin")
async def api_spotify_app_begin(body: dict = Body(...)):
    return _ok(ctx.music.sp_app.begin(body.get("client_id", "")))


@app.post("/api/spotify/app/finish")
async def api_spotify_app_finish(body: dict = Body(...)):
    status = await ctx.music.sp_app.finish(body.get("url", ""))
    ctx.music._sp_blocked_until = 0.0  # fresh limits with the own app
    ctx.music._sp_cache.clear()
    return _ok(status)


@app.delete("/api/spotify/app")
async def api_spotify_app_delete():
    ctx.music.sp_app.disconnect()
    ctx.music._sp_cache.clear()
    return _ok()


@app.get("/api/spotify/callback")
async def api_spotify_callback(request: Request):
    """Only reached when the login happens on the Home Assistant machine itself (127.0.0.1)."""
    from fastapi.responses import HTMLResponse
    try:
        await ctx.music.sp_app.finish(str(request.url))
        ctx.music._sp_blocked_until = 0.0
        ctx.music._sp_cache.clear()
        msg = "Spotify ist verbunden – du kannst dieses Fenster schließen."
    except ValueError as exc:
        msg = f"Spotify-Verbindung fehlgeschlagen: {exc}"
    return HTMLResponse(f"<!doctype html><meta charset=utf-8><body style='font-family:sans-serif;padding:2rem'>{msg}</body>")


@app.get("/api/update-check")
async def api_update_check(force: bool = False):
    """2.6.3: newer SonosPulse on GitHub? (cached 5 min, a tap refreshes)"""
    return await updates.check(ctx.music.http, force=force)


@app.get("/api/diagnostics")
async def api_diagnostics():
    return {"checks": await self_test(ctx), "log": "\n".join(tail_log(300))}


# ---------------------------------------------------------------------- music browser (2.1)
@app.get("/api/music/status")
async def api_music_status():
    return await ctx.music.status()


@app.get("/api/music/spotify/search")
async def api_spotify_search(q: str):
    if not ctx.features.enabled("spotify"):
        return []
    return await ctx.music.spotify_search(q)


@app.get("/api/music/spotify/library")
async def api_spotify_library():
    return await ctx.music.spotify_library()


@app.post("/api/music/spotify/play")
async def api_spotify_play(body: dict = Body(...)):
    return _ok(await ctx.music.spotify_play(body["uri"], body.get("context"), body.get("uid")))


@app.get("/api/music/youtube/search")
async def api_youtube_search(q: str):
    if not ctx.features.enabled("youtube"):
        return []
    return await ctx.music.youtube_search(q)


@app.get("/api/music/suggest")
async def api_music_suggest(q: str):
    """2.19: suggestions while typing – never an error, at worst no suggestions."""
    if not q.strip() or not ctx.features.enabled("youtube"):
        return []
    try:
        return await ctx.music.youtube_suggest(q.strip()[:80])
    except Exception as exc:  # noqa: BLE001
        log.info("search suggestions failed: %s", exc)
        return []


@app.post("/api/music/artist")
async def api_music_artist(body: dict = Body(...)):
    return await ctx.music.artist_page(body["item"])


@app.post("/api/music/artist/mix")
async def api_music_artist_mix(body: dict = Body(...)):
    return {"tracks": await ctx.music.artist_mix(body["item"])}


@app.post("/api/music/youtube/play")
async def api_youtube_play(body: dict = Body(...)):
    # 2.8: same way as the dashboard (queue, radio, free version of Premium-only songs) – the old
    # direct start failed with "Internal Server Error" on songs YouTube locks for this account
    if body.get("uid"):
        await _dispatch("activate_group", {"uid": body["uid"]})
    item = {"service": "youtube", "kind": body["kind"], "id": body["id"]}
    items = await ctx.music.expand(item, with_radio=body["kind"] == "song")
    if not items:
        raise RuntimeError("Nichts zum Abspielen gefunden")
    await ctx.queue.play_now(items)
    return _ok(len(items))


@app.get("/api/zones")
async def api_zones():
    return ctx.zones.snapshot()


@app.post("/api/zones/{zone_id}/enabled")
async def api_zone_enabled(zone_id: str, body: dict = Body(...)):
    return _ok(await _dispatch("set_zone_enabled", {"id": zone_id, "enabled": body["enabled"]}))


@app.post("/api/zones/{zone_id}/end")
async def api_zone_end(zone_id: str):
    return _ok(await _dispatch("end_zone", {"id": zone_id}))


@app.post("/api/speakers/{uid}/volume")
async def api_speaker_volume(uid: str, body: dict = Body(...)):
    return _ok(await _dispatch("speaker_volume", {"uid": uid, "volume": body["volume"]}))


@app.post("/api/speakers/{uid}/mute")
async def api_speaker_mute(uid: str, body: dict | None = Body(default=None)):
    return _ok(await _dispatch("speaker_mute", {"uid": uid, "mute": (body or {}).get("mute")}))


@app.post("/api/groups/all")
async def api_group_all(body: dict | None = Body(default=None)):
    return _ok(await _dispatch("group_all", {"uid": (body or {}).get("uid")}))


@app.post("/api/groups/none")
async def api_ungroup_all():
    return _ok(await _dispatch("ungroup_all", {}))


@app.post("/api/groups/active")
async def api_activate(body: dict = Body(...)):
    return _ok(await _dispatch("activate_group", {"uid": body["uid"]}))


@app.post("/api/groups/{coordinator_uid}/volume")
async def api_group_volume(coordinator_uid: str, body: dict = Body(...)):
    return _ok(await _dispatch("group_volume", {"coordinator": coordinator_uid, "volume": body["volume"],
                                                "phase": (body or {}).get("phase")}))


@app.post("/api/groups/{coordinator_uid}/mute")
async def api_group_mute(coordinator_uid: str, body: dict | None = Body(default=None)):
    return _ok(await _dispatch("group_mute", {"coordinator": coordinator_uid, "mute": (body or {}).get("mute")}))


@app.post("/api/groups/{coordinator_uid}/members/{uid}")
async def api_set_member(coordinator_uid: str, uid: str, body: dict | None = Body(default=None)):
    return _ok(await _dispatch("set_member", {"coordinator": coordinator_uid, "uid": uid,
                                              "member": (body or {}).get("member")}))


@app.post("/api/speakers/{uid}/name")
async def api_rename(uid: str, body: dict = Body(...)):
    return _ok(await _dispatch("rename_speaker", {"uid": uid, "name": body["name"]}))


@app.get("/api/speakers/{uid}/settings")
async def api_get_settings(uid: str):
    return await _dispatch("speaker_settings", {"uid": uid})


@app.post("/api/speakers/{uid}/settings")
async def api_set_setting(uid: str, body: dict = Body(...)):
    return _ok(await _dispatch("set_speaker_setting", {"uid": uid, "key": body["key"], "value": body["value"]}))


@app.get("/api/scenes")
async def api_scenes():
    return ctx.router.scenes.list()


@app.post("/api/scenes")
async def api_create_scene(body: dict | None = Body(default=None)):
    return _ok(await _dispatch("save_scene", {"data": body or {}}))


@app.put("/api/scenes/{scene_id}")
async def api_update_scene(scene_id: str, body: dict = Body(...)):
    return _ok(await _dispatch("update_scene", {"id": scene_id, "data": body}))


@app.delete("/api/scenes/{scene_id}")
async def api_delete_scene(scene_id: str):
    return _ok(await _dispatch("delete_scene", {"id": scene_id}))


@app.post("/api/scenes/{scene_id}/{action}")
async def api_scene_action(scene_id: str, action: str, body: dict | None = Body(default=None)):
    b = body or {}
    if action == "volume":
        return _ok(await _dispatch("scene_volume", {"id": scene_id, "volume": b["volume"], "phase": b.get("phase")}))
    if action in ("apply", "attach", "detach"):
        return _ok(await _dispatch(f"{action}_scene", {"id": scene_id, "uid": b.get("uid")}))
    raise ValueError(f"unknown scene action {action}")


@app.get("/api/favorites")
async def api_favorites():
    return ctx.sonos.favorites


@app.post("/api/favorites/play")
async def api_play_favorite(body: dict = Body(...)):
    """{"id": "FV:2/3"} or {"title": "Hey You"}; optional "uid" = room to play in."""
    return _ok(await _dispatch("play_favorite", {"id": body.get("id"), "title": body.get("title"),
                                                 "uid": body.get("uid"), "solo": body.get("solo")}))


@app.get("/api/art")
async def api_art(url: str):
    return await ctx.art.fetch(url)


# ---------------------------------------------------------------------- internal webhooks
@app.post("/internal/youtube")
async def internal_youtube(request: Request):
    _local_only(request)
    payload = await request.json()
    zone_id = payload.get("zone") or "default"
    if zone_id == "default":
        asyncio.create_task(ctx.youtube.handle_webhook(payload))
    elif (zone := ctx.zones.zones.get(zone_id)) and zone.youtube:
        asyncio.create_task(zone.youtube.handle_webhook(payload))
    return {"ok": True}


# ---------------------------------------------------------------------- websocket
async def _ws_command(ws: WebSocket, msg: dict) -> None:
    req_id = msg.get("id")
    try:
        result = await _dispatch(msg.get("action", ""), msg.get("args") or {})
        reply = {"type": "ack", "id": req_id, "ok": True, "result": result}
    except Exception as exc:  # noqa: BLE001
        log.info("ws command %s failed: %s", msg.get("action"), exc)
        reply = {"type": "ack", "id": req_id, "ok": False, "error": str(exc)}
    if req_id is not None:
        try:
            await ctx.hub.send(ws, reply)
        except Exception:  # noqa: BLE001
            pass


@app.websocket("/ws")
async def websocket(ws: WebSocket):
    await ws.accept()
    ctx.hub.clients.add(ws)
    try:
        await ctx.hub.send(ws, ctx.hub.state_message())
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if msg.get("type") == "ping":
                await ctx.hub.send(ws, {"type": "pong"})
            elif msg.get("type") == "command":
                # run concurrently: a slow SOAP call (join) must not block volume drags.
                # Volume commands apply their optimistic state synchronously, so order is kept.
                asyncio.create_task(_ws_command(ws, msg))
    except WebSocketDisconnect:
        pass
    except Exception as exc:  # noqa: BLE001
        log.debug("websocket closed: %s", exc)
    finally:
        ctx.hub.clients.discard(ws)


# ---------------------------------------------------------------------- frontend
FRONTEND = Path(settings.frontend_dir)
NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate"}

if FRONTEND.is_dir():
    @app.get("/", include_in_schema=False)
    async def index():
        return FileResponse(FRONTEND / "index.html", headers=NO_CACHE)

    @app.get("/sw.js", include_in_schema=False)
    async def service_worker():
        return FileResponse(FRONTEND / "sw.js", media_type="application/javascript", headers=NO_CACHE)

    app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
else:
    log.warning("frontend directory %s missing – API only", FRONTEND)
