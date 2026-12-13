"""
SonosPulse API (FastAPI).

All routes are relative to the app root so they work behind Home Assistant ingress
(/api/hassio_ingress/<token>/...) as well as directly on http://<ip>:8077/.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import random
import re
import logging
import time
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
from .cast import CastSpeakers
from .config import load_settings, setup_logging
from .hub import Hub
from .router import PlaybackRouter
from .sonos import SonosManager
from .diagnostics import self_test, tail_log
from .cleanup import remove_live_test
from .diary import Diary, default_month, group_listening
from .party import Party
from .history import History, HouseStore
from .household import Features, Users
from . import updates
from .links import SystemLinks
from .lyrics import Lyrics
from .music import MusicService
from .players import MAIN, Players
from .playqueue import PlayQueue
from .video import VideoLibrary, VideoStore, queue_item as video_queue_item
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
    diary: Diary
    party: Party
    videos: VideoLibrary
    vstore: VideoStore
    casts: CastSpeakers
    links: SystemLinks


ctx = Ctx()


def video_progress() -> None:
    """2.23: the position of every video that plays for somebody -> their "Weiterhören"."""
    pairs = [(ctx.queue, ctx.youtube)]
    pairs += [(z.queue, z.youtube) for z in ctx.zones.zones.values() if getattr(z, "queue", None) and getattr(z, "youtube", None)]
    for q, bridge in pairs:
        cur = q.current
        if not q.active or not cur or cur.get("client") != "YT" or not cur.get("who"):
            continue
        st = bridge.state
        if (getattr(st, "extra", {}) or {}).get("videoId") != cur["ref"] or st.loading:
            continue
        pos = st.current_position()
        if pos > 3:
            ctx.vstore.progress(cur["who"], cur["ref"], pos, st.duration or cur.get("duration"))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    def on_sonos_change() -> None:
        ctx.router.on_sonos_change()
        ctx.casts.kick()  # 2.24: a Cast speaker in a Verbund follows its Sonos right away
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
        cur = ctx.queue.current
        bridge = ctx.spotify if cur and cur["source"] == "spotify" else ctx.youtube
        if not ctx.queue.active and not (action == "previous" and ctx.queue.still_loaded(bridge.state)):
            return False
        if action == "next":
            await ctx.queue.next()
        elif action == "previous":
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
        data["casts"] = ctx.casts.snapshot()  # 2.24: Google Cast speakers (Nest Mini) for Verbünde
        ctx.links.augment(data)  # 2.29: rooms of the other Sonos system playing along (groups[].linked, links)
        data["listening"] = group_listening(data)  # 2.21: what really plays per group (HA event, diary)
        p = ctx.party.snapshot(host=True)  # 2.21: no token in the broadcast – the QR comes from GET /api/party
        data["party"] = {k: p[k] for k in ("active", "uid", "approve", "max_wishes", "pending") if k in p}
        if p.get("active"):
            data["party"]["room"] = room_label(p["uid"])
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
    ctx.router.zone_joins = ctx.zones.room_joins
    ctx.router.zone_rechef = ctx.zones.rechef  # 2.26: 👑 moved -> the zone follows
    ctx.casts = CastSpeakers(settings, ctx.sonos, ctx.router, ctx.hub.notify)  # 2.24
    ctx.casts.muxer = ctx.muxer  # 2.26: echo test without music
    # 2.29: rooms of the other Sonos system (S2 home theater next to S1) play along through SonosPulse
    ctx.links = SystemLinks(settings, ctx.sonos, ctx.router, ctx.hub.notify)
    ctx.router.links = ctx.links
    ctx.sonos.stream_delay = lambda coord: max(ctx.casts.sonos_delay(coord), ctx.links.host_delay(coord))
    # 2.24.2: real music in the group (not the silent stream SonosPulse holds after a pause)
    ctx.casts.music_on = lambda coord: any(p["coord"] == coord for p in build_state()["listening"])
    ctx.links.music_on = ctx.casts.music_on
    ctx.art = ArtProxy(lambda: {sp.ip for sp in ctx.sonos.speakers.values()})
    ctx.music = MusicService(settings, ctx.router)
    ctx.lyrics = Lyrics()
    remove_live_test(settings.data_dir)  # 2.21.2: once – test songs of the muted live test out of history / recap
    ctx.history = History(settings.data_dir)
    ctx.diary = Diary(settings.data_dir)  # 2.21: monthly recap
    ctx.party = Party()  # 2.21: guests wish songs
    ctx.users = Users(settings.data_dir, ctx.music.profiles.list)
    ctx.music.profiles.on_change = lambda: ctx.hub.notify()  # 2.20: login lost/back -> live to Home Assistant
    ctx.features = Features(settings.data_dir)
    ctx.videos = VideoLibrary()  # 2.23: normal YouTube (search, channels, playlists)
    ctx.vstore = VideoStore(settings.data_dir)  # 2.23: per person "Weiterhören" + saved channels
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
    ctx.casts.start()
    ctx.links.start()
    keepalive = asyncio.create_task(ctx.music.profiles.keepalive_loop(ctx.music.http))  # 2.5

    async def diary_loop() -> None:
        """2.21: every 10 s note what plays where (only while the recap is switched on)."""
        while True:
            await asyncio.sleep(10)
            try:
                if ctx.features.enabled("recap"):
                    # 2.21.2: muted / volume 0 is not listening (live tests, a forgotten stream)
                    ctx.diary.observe([p for p in build_state()["listening"] if not p.get("silent")])
                elif ctx.diary.current:
                    ctx.diary.current.clear()
            except Exception:  # noqa: BLE001
                log.exception("diary tick failed")

    diary_task = asyncio.create_task(diary_loop())

    async def video_loop() -> None:
        """2.23: every 10 s note where each person is in the video that plays for them (stories continue there)."""
        while True:
            await asyncio.sleep(10)
            try:
                video_progress()
            except Exception:  # noqa: BLE001
                log.exception("video progress tick failed")

    video_task = asyncio.create_task(video_loop())
    log.info("SonosPulse API ready on :%d", settings.http_port)
    yield
    keepalive.cancel()
    diary_task.cancel()
    video_task.cancel()
    try:
        video_progress()  # the last position before a restart / update
    except Exception:  # noqa: BLE001
        pass
    ctx.diary.flush_all()
    with contextlib.suppress(Exception):
        await ctx.casts.echo_stop()  # 2.26: an echo test cut off by an update -> rooms unmuted, music back
    await ctx.casts.stop()
    await ctx.links.stop()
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


@app.exception_handler(PermissionError)
async def _permission_error(_req: Request, exc: PermissionError):
    return JSONResponse({"error": str(exc)}, status_code=403)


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


USER_HEADER = "x-sonospulse-user"


def _claim(request: Request | None, uid: str | None = None) -> None:
    """2.21: the user of the device that just started music "owns" what plays in that group (recap)."""
    if request is None:
        return
    sp = ctx.sonos.speakers.get(uid) if uid else None
    coord = (sp.group if sp else None) or ctx.router.active_group
    ctx.diary.claim(coord, request.headers.get(USER_HEADER) or None)


# ---------------------------------------------------------------------- 2.23: normal YouTube (videos)
def _listener(request: Request | None, body: dict | None = None) -> str | None:
    """Who listens: picked in the video tab (shared tablet), else the owner of the device."""
    who = str((body or {}).get("user") or "").strip() or (request.headers.get(USER_HEADER) if request else None) or None
    if who:
        try:
            ctx.users.get(who)
        except KeyError:
            return None
    return who


def _video_items(videos: list[dict], who: str | None, resume: bool) -> list[dict]:
    out = []
    for i, v in enumerate(videos):
        if v.get("service") != "video" or v.get("kind", "video") != "video" or not v.get("id"):
            continue
        start = ctx.vstore.position(who, v["id"]) if resume and i == 0 else 0.0
        if resume and i == 0 and not start and v.get("yt_pct") and v.get("duration") and 0 < v["yt_pct"] < 95                 and not ctx.vstore.known(who, v["id"]):
            start = v["duration"] * v["yt_pct"] / 100  # 2.23.3: from the YouTube history -> where the app stopped
        out.append(video_queue_item(v, who, start))
    return out


async def _expand_video(item: dict, who: str | None, resume: bool) -> list[dict]:
    if not ctx.features.enabled("video"):
        raise ValueError("YouTube-Videos sind ausgeschaltet (⚙ → Funktionen)")
    kind = item.get("kind")
    if kind == "video":
        return _video_items([item], who, resume)
    if kind == "playlist":
        return _video_items((await ctx.videos.playlist(item["id"], await _ytm_of(who)))["videos"], who, resume)
    if kind == "channel":
        return _video_items((await ctx.videos.channel(item["id"]))["videos"], who, resume)
    raise ValueError("Das kann nicht abgespielt werden")


def _video_on() -> None:
    if not ctx.features.enabled("video"):
        raise ValueError("YouTube-Videos sind ausgeschaltet (⚙ → Funktionen)")


@app.get("/api/video/search")
async def api_video_search(q: str):
    _video_on()
    return await ctx.videos.search(q)


@app.get("/api/video/channel/{cid}")
async def api_video_channel(cid: str):
    _video_on()
    return await ctx.videos.channel(cid)


@app.get("/api/video/playlist/{pid}")
async def api_video_playlist(request: Request, pid: str, user: str = ""):
    _video_on()
    return await ctx.videos.playlist(pid, await _ytm_of(_listener(request, {"user": user})))


async def _ytm_of(who: str | None):
    """2.23.1: the listener's logged-in YouTube (Music) client – None without a linked, valid profile."""
    if not who:
        return None
    yt = next((u.get("yt") for u in ctx.users.list() if u["id"] == who), None)
    if not yt:
        return None
    try:
        return await ctx.music.profiles.client(yt)
    except (KeyError, ValueError):
        return None


def _video_now(who: str) -> list[dict]:
    """2.23.1: which rooms play a video for this person right now ("Läuft gerade" – take it over here)."""
    out = []
    for coord in list(ctx.sonos.groups):
        player = ctx.players.player_of_group(coord)
        if player is None:
            continue
        q = ctx.players.queue_of(player)
        cur = q.current if q else None
        if not q or not q.active or not cur or cur.get("client") != "YT" or cur.get("who") != who:
            continue
        bridge = ctx.youtube if player == MAIN else getattr(player, "youtube", None)
        st = bridge.state if bridge else None
        here = st is not None and (getattr(st, "extra", {}) or {}).get("videoId") == cur["ref"]
        playing = bool(here and (st.playing or st.loading))
        if not playing and not ctx.vstore.paused_recently(who, cur["ref"]):
            continue  # 2.23.2: paused long ago / removed from the list -> not "Läuft gerade" any more
        out.append({"coord": coord, "room": room_label(coord),
                    "item": {"service": "video", "kind": "video", "id": cur["ref"], "title": cur.get("title", ""),
                             "subtitle": cur.get("subtitle", ""), "cover": cur.get("cover", ""),
                             "duration": cur.get("duration"), "channel_id": cur.get("channel_id")},
                    "pos": round(st.current_position(), 1) if here else None,
                    "playing": playing})
    # 2.23.2: after "Hier weiterhören" the same video stands paused in the old room – show it only once
    on = {n["item"]["id"] for n in out if n["playing"]}
    return [n for n in out if n["playing"] or n["item"]["id"] not in on]


async def _take_video(coord: str, uid: str | None) -> None:
    """2.23.1: "Hier weiterhören" – note where it is, pause it in the other room (not when it IS this room)."""
    if coord not in ctx.sonos.groups:
        return
    if uid and ctx.router.group_of(uid) == coord:
        return
    try:
        video_progress()
    except Exception:  # noqa: BLE001
        log.exception("video progress before take-over failed")
    try:
        await _dispatch("transport", {"action": "pause", "uid": coord, "position": None})
    except Exception as exc:  # noqa: BLE001
        log.info("take-over: pausing %s failed: %s", coord, exc)


@app.get("/api/video/history")
async def api_video_history(request: Request, user: str = ""):
    """2.23.3: the person's YouTube watch history, as in the YouTube app (needs a linked YouTube Music profile)."""
    _video_on()
    who = _listener(request, {"user": user})
    ytm = await _ytm_of(who)
    if ytm is None:
        return {"linked": False, "sections": []}
    try:
        out = await ctx.videos.account_history(ytm)
    except Exception as exc:  # noqa: BLE001 – the tab must not break because of it
        log.info("youtube history for %s failed: %s", who, exc)
        msg = str(exc) if isinstance(exc, RuntimeError) else "YouTube-Verlauf gerade nicht ladbar"
        return {"linked": True, "sections": [], "error": msg}
    if out.get("signed_out"):
        return {"linked": True, "sections": [],
                    "error": "YouTube hat die Anmeldung nicht angenommen – Profil unter ⚙ neu anmelden"}
    return {"linked": True, **out}


@app.get("/api/video/library")
async def api_video_library(request: Request, user: str = ""):
    """2.23.1: playlists of the person's own YouTube account (needs a linked YouTube Music profile)."""
    _video_on()
    who = _listener(request, {"user": user})
    ytm = await _ytm_of(who)
    if ytm is None:
        return {"linked": False, "playlists": []}
    try:
        return {"linked": True, "playlists": await ctx.videos.account_playlists(ytm)}
    except Exception as exc:  # noqa: BLE001
        log.info("video library failed: %s", exc)
        return {"linked": True, "playlists": [], "error": "Deine YouTube-Anmeldung ist abgelaufen – unter YouTube Music neu anmelden"}


@app.get("/api/video/me")
async def api_video_me(request: Request, user: str = ""):
    who = _listener(request, {"user": user})
    if not who:
        return {"user": None, "resume": [], "saved": [], "now": []}
    return {"user": who, **ctx.vstore.view(who), "now": _video_now(who)}


@app.post("/api/video/saved")
async def api_video_saved(request: Request, body: dict = Body(...)):
    who = _listener(request, body)
    if not who:
        raise ValueError("Wähle zuerst, wer zuhört")
    kept = ctx.vstore.toggle_saved(who, body.get("item") or {})
    return _ok({"kept": kept, **ctx.vstore.view(who)})


@app.post("/api/video/forget")
async def api_video_forget(request: Request, body: dict = Body(...)):
    who = _listener(request, body)
    if not who:
        raise ValueError("Wähle zuerst, wer zuhört")
    ctx.vstore.forget(who, str(body.get("id") or ""))
    return _ok(ctx.vstore.view(who))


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
    # 2.26: 👑 moves to another room / a room (also the Chef, also a Verbund) leaves its group
    if action == "make_chef":
        return await r.make_chef(args["uid"])
    if action == "link_offset":  # 2.29: Gleichlauf of a room playing along from the other Sonos system
        return await ctx.links.set_offset(args["uid"], int(args["offset_ms"]))
    if action == "leave_group":
        return await r.detach_unit(args["uid"])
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
    # 2.24: Google Cast speakers (Nest Mini) in a Verbund
    if action == "cast_volume":
        return await ctx.casts.set_volume(args["entity"], int(args["volume"]))
    if action == "cast_offset":
        return await ctx.casts.set_offset(args["entity"], int(args["offset_ms"]))
    if action == "cast_test":  # 2.26: also without music; seconds = 0 stops it
        return await ctx.casts.echo_test(r.scenes.get(args["id"]), float(args.get("seconds", 30)))
    if action == "cast_refresh":
        return await ctx.casts.refresh()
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
async def api_queue(action: str, request: Request, body: dict | None = Body(default=None)):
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
        who = _listener(request, b)
        if b.get("tracks"):
            # 2.3: already expanded songs, e.g. "play this playlist from song 5 on"
            items = [t for t in b["tracks"] if isinstance(t, dict)]
            if any(t.get("service") == "video" for t in items):
                items = _video_items(items, who, resume=action == "play" and not b.get("from_start"))
        elif (b.get("item") or {}).get("service") == "video":
            if action == "play" and b.get("take_from"):
                await _take_video(b["take_from"], uid)  # 2.23.1: "Hier weiterhören" – stop it in the other room
            items = await _expand_video(b["item"], who, resume=action == "play" and not b.get("from_start"))
        else:
            item = b["item"]
            radio = (action == "play" and item.get("service") == "youtube" and item.get("kind") == "song"
                     and not q.active)
            items = await ctx.music.expand(item, with_radio=radio)
        if b.get("shuffle"):
            random.shuffle(items)
        other = ctx.players.other_music(uid, q) if action in ("next", "add") else None
        if other is not None:
            # 2.26: a Sonos favorite / the Spotify app / a phone plays here – the songs wait until it ends
            # (⏭ starts them right away) instead of cutting it off like before
            q.wait_behind(items, front=action == "next", playing_now=other.get("title") or "")
            ctx.players.wait(uid, q, other)
            ctx.hub.notify()
            return _ok(len(items))
        await {"play": q.play_now, "next": q.play_next, "add": q.add}[action](items)
        if action == "play":
            src = b.get("from") or b.get("item")
            if (src or {}).get("service") == "video" or (items and items[0].get("client") == "YT"):
                # 2.23: videos only go into THIS person's own list – never the household's "Weiterhören"
                if who and items and items[0].get("client") == "YT":
                    ctx.vstore.started(who, {**items[0], "id": items[0]["ref"]})
            else:
                ctx.history.add(src)  # 2.4: "Weiterhören"
            _claim(request, uid)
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
    ctx.vstore.drop_user(uid)  # 2.23: their YouTube list goes with them
    ctx.hub.notify()
    return _ok()


@app.get("/api/features")
async def api_features():
    return ctx.features.catalog()


@app.post("/api/features/{fid}")
async def api_feature_set(fid: str, body: dict = Body(...)):
    state = ctx.features.set(fid, bool(body.get("on")))
    if fid == "party" and not state["party"]:
        ctx.party.stop()  # 2.21: switched off = the guest link dies at once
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
async def api_spotify_play(request: Request, body: dict = Body(...)):
    res = await ctx.music.spotify_play(body["uri"], body.get("context"), body.get("uid"))
    _claim(request, body.get("uid"))
    return _ok(res)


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
async def api_youtube_play(request: Request, body: dict = Body(...)):
    # 2.8: same way as the dashboard (queue, radio, free version of Premium-only songs) – the old
    # direct start failed with "Internal Server Error" on songs YouTube locks for this account
    if body.get("uid"):
        await _dispatch("activate_group", {"uid": body["uid"]})
    item = {"service": "youtube", "kind": body["kind"], "id": body["id"]}
    items = await ctx.music.expand(item, with_radio=body["kind"] == "song")
    if not items:
        raise RuntimeError("Nichts zum Abspielen gefunden")
    await ctx.queue.play_now(items)
    _claim(request, body.get("uid"))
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


@app.post("/api/links/{uid}/offset")
async def api_link_offset(uid: str, body: dict | None = Body(default=None)):
    """2.29: ms later (+) or earlier (-) than its group for a room playing along from the other Sonos system."""
    return _ok(await _dispatch("link_offset", {"uid": uid, "offset_ms": (body or {}).get("offset_ms", 0)}))


@app.post("/api/speakers/{uid}/chef")
async def api_make_chef(uid: str):
    """2.26: this room (its Verbund) leads its group from now on – the music keeps playing."""
    return _ok(await _dispatch("make_chef", {"uid": uid}))


@app.post("/api/speakers/{uid}/leave")
async def api_leave_group(uid: str):
    """2.26: this room (its Verbund) leaves its group – if it was the Chef, the next room leads."""
    return _ok(await _dispatch("leave_group", {"uid": uid}))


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
async def api_play_favorite(request: Request, body: dict = Body(...)):
    """{"id": "FV:2/3"} or {"title": "Hey You"}; optional "uid" = room to play in."""
    res = await _dispatch("play_favorite", {"id": body.get("id"), "title": body.get("title"),
                                            "uid": body.get("uid"), "solo": body.get("solo")})
    _claim(request, body.get("uid"))
    return _ok(res)


# ---------------------------------------------------------------------- 2.21 play the best search hit (HA service)
_KINDS = {"song": ("track", "song"), "album": ("album",), "playlist": ("playlist",), "artist": ("artist",)}


def _norm(text: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFKD", (text or "").lower().replace("ß", "ss"))
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"\s+-\s+.*$|\(.*?\)|\[.*?\]", " ", t)
    return " ".join(re.sub(r"[^\w\s]", " ", t).split())


def best_hit(q: str, items: list[dict], kind: str = "") -> dict | None:
    """The item a person most likely means – same idea as the app's search (frontend lib/search.js)."""
    want = _KINDS.get(kind)
    nq = _norm(q)
    best, best_score = None, -1e9
    for pos, it in enumerate(items):
        if want and it.get("kind") not in want:
            continue
        if it.get("kind") not in ("track", "song", "album", "playlist", "artist"):
            continue
        nt = _norm(it.get("title", ""))
        full = _norm(f"{it.get('title', '')} {it.get('subtitle', '')}")
        score = 100 if nt == nq else 78 if nt.startswith(nq) else 60 if nq in nt else 0
        score += 45 * sum(1 for w in nq.split() if w in full.split()) / max(1, len(nq.split()))
        if score <= 0:
            continue  # 2.21.2: no word of the search in it – never play "something" (gibberish -> nothing found)
        if it.get("kind") == "artist" and nt == nq:
            score += 30
        if it.get("top"):
            score += 12
        score -= pos * 1.2
        if score > best_score:
            best, best_score = it, score
    return best


@app.post("/api/music/play_search")
async def api_play_search(request: Request, body: dict = Body(...)):
    """{"query": "Mein Heroin", "kind"?: song|album|playlist|artist, "uid"?, "shuffle"?} – search and play the best hit."""
    q = str(body.get("query") or "").strip()[:120]
    kind = str(body.get("kind") or "")
    if not q:
        raise ValueError("Bitte einen Suchbegriff angeben")
    if kind and kind not in _KINDS:
        raise ValueError("kind: song, album, playlist oder artist")
    found: list[dict] = []
    if ctx.features.enabled("spotify"):
        try:
            found += await ctx.music.spotify_search(q)
        except Exception as exc:  # noqa: BLE001 – rate limit / not connected: YouTube still works
            log.info("play_search spotify: %s", exc)
    if ctx.features.enabled("youtube"):
        try:
            found += await ctx.music.youtube_search(q)
        except Exception as exc:  # noqa: BLE001
            log.info("play_search youtube: %s", exc)
    item = best_hit(q, found, kind)
    if not item:
        raise KeyError(f"Nichts gefunden für „{q}“")
    uid = body.get("uid")
    queue = await ctx.players.prepare(uid, False)
    radio = item["service"] == "youtube" and item["kind"] == "song" and not queue.active
    items = await ctx.music.expand(item, with_radio=radio)
    if not items:
        raise RuntimeError(f"„{item.get('title')}“ lässt sich nicht abspielen")
    if body.get("shuffle"):
        random.shuffle(items)
    await queue.play_now(items)
    ctx.history.add(item)
    _claim(request, uid)
    return _ok({k: item.get(k) for k in ("service", "kind", "id", "title", "subtitle")})


# ---------------------------------------------------------------------- 2.21 monthly recap
@app.get("/api/recap")
async def api_recap(month: str | None = None, user: str | None = None):
    """Listening stats of a month (default: the month that just ended during the first week, else this one)."""
    if not ctx.features.enabled("recap"):
        raise ValueError("Der Monatsrückblick ist ausgeschaltet (⚙ Einstellungen → Funktionen)")
    m = month or default_month()
    data = ctx.diary.recap(m, user or None)
    if not month and not data["plays"] and m != _this_month():  # nothing last month yet (new install)
        data = ctx.diary.recap(_this_month(), user or None)
    data["months"] = ctx.diary.months()
    return data


def _this_month() -> str:
    return time.strftime("%Y-%m")


# ---------------------------------------------------------------------- 2.21 party / guest mode
def _party_on() -> None:
    if not ctx.features.enabled("party"):
        raise ValueError("Der Party-Modus ist ausgeschaltet (⚙ Einstellungen → Funktionen)")


def _party_queue():
    return ctx.players.view_queue(ctx.party.uid)


def _party_refresh() -> None:
    q = _party_queue()
    if q is not None:
        ctx.party.forget_played(q.items, q.index if q.active else len(q.items))


async def _party_enqueue(w: dict) -> None:
    """2.21.1: a wish plays right after the current song – behind the wishes that wait already (first come,
    first served), not behind a whole album. Nothing of ours plays there -> the wish starts the music."""
    q = _party_queue() or await ctx.players.prepare(ctx.party.uid, False)
    items = await ctx.music.expand(w["item"], with_radio=False)
    if not items:
        raise RuntimeError("Song nicht gefunden")
    before = {it["qid"] for it in q.items}
    waiting = {qid for x in ctx.party.wishes if x["status"] == "queued" for qid in x.get("qids", [])}
    await q.insert_after(items[:1], waiting)
    ctx.party.mark_queued(w["id"], [it["qid"] for it in q.items if it["qid"] not in before])


def _party_host() -> dict:
    _party_refresh()
    data = ctx.party.snapshot(host=True)
    if data["active"]:
        data["link"] = f"http://{ctx.router.lan_ip}:{settings.http_port}/?party={data['token']}"
        data["room"] = room_label(ctx.party.uid)
    return data


@app.get("/api/party")
async def api_party():
    return _party_host()


@app.post("/api/party/start")
async def api_party_start(body: dict = Body(...)):
    _party_on()
    uid = body.get("uid")
    if uid not in ctx.sonos.speakers:
        raise KeyError("Raum nicht gefunden")
    ctx.party.start(uid, bool(body.get("approve")), int(body.get("max_wishes", 3)))
    ctx.hub.notify()
    return _ok(_party_host())


@app.post("/api/party/settings")
async def api_party_settings(body: dict = Body(...)):
    if not ctx.party.active:
        raise ValueError("Keine Party aktiv")
    uid = body.get("uid")
    if uid is not None and uid not in ctx.sonos.speakers:
        raise KeyError("Raum nicht gefunden")
    ctx.party.configure(body.get("approve"), body.get("max_wishes"), uid)
    if body.get("approve") is False:
        # 2.21.2: approval switched off -> the wishes that were waiting for a ✓ go into the list now
        for w in [w for w in ctx.party.wishes if w["status"] == "pending"]:
            ctx.party.decide(w["id"], True)
            try:
                await _party_enqueue(w)
            except Exception as exc:  # noqa: BLE001 – one broken song must not block the others
                log.info("party: wish %s not queued: %s", w["item"].get("title"), exc)
                w["status"] = "rejected"
    ctx.hub.notify()
    return _ok(_party_host())


@app.post("/api/party/stop")
async def api_party_stop():
    ctx.party.stop()
    ctx.hub.notify()
    return _ok(_party_host())


@app.post("/api/party/wishes/{wid}/{decision}")
async def api_party_decide(wid: str, decision: str):
    if decision not in ("approve", "reject"):
        raise ValueError("approve oder reject")
    w = ctx.party.decide(wid, decision == "approve")
    if w["status"] == "approved":
        await _party_enqueue(w)
    ctx.hub.notify()
    return _ok(_party_host())


@app.get("/api/party/guest")
async def api_party_guest(token: str, guest: str = ""):
    """Everything the guest page shows: the room, what plays, what comes next, the guest's own wishes."""
    ctx.party.check(token)
    _party_refresh()
    view = (ctx.hub.build_state().get("views") or {}).get(_party_coord()) or {}
    np = view.get("now_playing") or {}
    q = _party_queue()
    upcoming = q.items[q.index + 1:q.index + 6] if q is not None and q.active else []
    return {
        **ctx.party.snapshot(guest=guest),
        "room": room_label(ctx.party.uid),
        "now": {k: np.get(k) for k in ("title", "artist", "cover", "playing")},
        "next": [{k: it.get(k) for k in ("title", "subtitle", "cover")} for it in upcoming],
        "services": [s for s in ("spotify", "youtube") if ctx.features.enabled(s)],
    }


def room_label(uid: str | None) -> str:
    """2.21.1: a room as people know it – the Verbund name instead of one speaker, plus the rooms playing along
    („Wohnzimmer + Küche“, „Dining Room + 3“). Same rules as frontend lib/myroom.js groupLabel()."""
    sp = ctx.sonos.speakers.get(uid or "")
    if not sp:
        return ""
    g = ctx.sonos.groups.get(sp.group)
    members = list(g.members) if g else [sp.uid]
    verbuende = [v for v in ctx.router.scenes.list() if v.get("verbund") and v.get("coordinator") in members]
    names: list[str] = []
    for u in [sp.uid] + [m for m in members if m != sp.uid]:
        v = next((v for v in verbuende if u in v.get("members", [])), None)
        name = v["name"] if v else (ctx.sonos.speakers[u].name if u in ctx.sonos.speakers else u)
        if name not in names:
            names.append(name)
    if len(names) <= 2:
        return " + ".join(names)
    return f"{names[0]} + {len(names) - 1}"


def _party_coord() -> str | None:
    sp = ctx.sonos.speakers.get(ctx.party.uid or "")
    return sp.group if sp else None


@app.get("/api/party/search")
async def api_party_search(token: str, q: str):
    """Songs only, Spotify first (if it is on and not rate-limited), then YouTube Music."""
    ctx.party.check(token)
    q = q.strip()[:80]
    if not q:
        return []
    out: list[dict] = []
    if ctx.features.enabled("spotify"):
        try:
            out += [i for i in await ctx.music.spotify_search(q) if i["kind"] == "track"][:8]
        except Exception as exc:  # noqa: BLE001
            log.info("party search spotify: %s", exc)
    if ctx.features.enabled("youtube"):
        try:
            out += [i for i in await ctx.music.youtube_search(q) if i["kind"] == "song"][:12]
        except Exception as exc:  # noqa: BLE001
            log.info("party search youtube: %s", exc)
    return out[:20]


@app.post("/api/party/wish")
async def api_party_wish(body: dict = Body(...)):
    _party_on()
    w = ctx.party.wish(body.get("token"), body.get("guest"), body.get("name"), body.get("item") or {})
    if w["status"] == "approved":
        try:
            await _party_enqueue(w)
        except Exception:
            ctx.party.wishes.remove(w)  # did not work – the guest may try again
            raise
    ctx.hub.notify()
    return _ok(ctx.party.snapshot(guest=body.get("guest")))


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
