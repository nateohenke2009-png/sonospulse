"""Smoke tests without real speakers: run with `python tests/smoke_test.py` from sonospulse/backend."""
import asyncio
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import Settings  # noqa: E402
from app.scenes import SceneStore  # noqa: E402
from app.sonos import GroupState, SonosManager, SpeakerState, _bond_role  # noqa: E402


def test_bond_roles():
    assert _bond_role("SW,SW") == "sub"
    assert _bond_role("LR,LR") == "surround_left"
    assert _bond_role("RR,RR") == "surround_right"
    assert _bond_role("RF,RF") == "pair_right"
    assert _bond_role("LF,LF") == "pair_left"
    assert _bond_role("XX") is None


def test_scene_store():
    with tempfile.TemporaryDirectory() as d:
        store = SceneStore(d)
        v = store.create({"name": "Wohnzimmer", "verbund": True, "members": ["A", "B", "C"], "coordinator": "B"})
        assert v["keep_together"] is True and v["coordinator"] == "B"
        try:
            store.create({"name": "Doppelt", "verbund": True, "members": ["C", "D"]})
            raise AssertionError("overlapping Verbund must be rejected")
        except ValueError:
            pass
        sc = store.create({"name": "Party", "members": ["A", "D"], "volumes": {"A": 30}})
        assert store.verbund_of("C")["id"] == v["id"] and store.verbund_of("D") is None
        store.update(sc["id"], {"name": "Party 2"})
        reloaded = SceneStore(d)  # persisted to disk
        assert [x["name"] for x in reloaded.list()] == ["Wohnzimmer", "Party 2"]
        reloaded.delete(sc["id"])
        assert len(SceneStore(d).list()) == 1


async def _volume_scaling():
    sent = []
    mgr = SonosManager(Settings(), on_change=lambda: None)

    async def fake_send(uid, value):
        sent.append((uid, value))

    mgr.volume._sender = fake_send
    mgr.zones = {u: object() for u in "ABC"}
    mgr.speakers = {
        "A": SpeakerState("A", "Paar 1", "1", volume=40),
        "B": SpeakerState("B", "Paar 2", "2", volume=20),
        "C": SpeakerState("C", "Amp", "3", volume=0),
    }
    mgr.groups = {"A": GroupState(id="A", members=["A", "B", "C"])}
    # drag down to 0 and back up – the original balance must come back
    mgr.set_group_volume("A", 40, "start")
    mgr.set_group_volume("A", 0)
    targets = mgr.set_group_volume("A", 40, "end")
    assert targets == {"A": 40, "B": 20, "C": 0}, targets
    t = mgr.scale_volume("verbund:x", ["A", "B"], 80, "start")
    assert t == {"A": 80, "B": 40}, t
    await asyncio.sleep(0.5)  # let the coalescer flush
    # coalescing: A went 40 -> 0 -> 40 -> 80 within one tick, only the final value reaches the speaker
    assert [v for u, v in sent if u == "A"] == [80], sent
    assert ("B", 40) in sent and ("C", 0) in sent, sent
    mgr.executor.shutdown(wait=False)


class FakeSonos:
    """Just enough of SonosManager for the sleep timer."""

    def __init__(self):
        self.speakers = {
            "A": SpeakerState("A", "Bett", "1", volume=40, group="A"),
            "B": SpeakerState("B", "Bad", "2", volume=20, group="A"),
        }
        self.groups = {"A": GroupState(id="A", members=["A", "B"])}
        self.volume_calls = []

    def set_volume(self, uid, value):
        self.speakers[uid].volume = value
        self.volume_calls.append((uid, value))


async def _sleep_timer():
    from app.sleep import SleepTimers

    # 1) full run: fades A 40->0 and B 20->0 in steps, pauses, restores 40/20
    sonos, paused = FakeSonos(), []

    async def pause(coord):
        paused.append(coord)

    timers = SleepTimers(sonos, pause, notify=lambda: None, fade_step=0.05)
    info = timers.start("A", minutes=0.02, fade_minutes=0.02)  # 1.2 s, fading the whole time
    assert info["group"] == "A" and timers.snapshot()
    await asyncio.sleep(0.6)
    mid = sonos.speakers["A"].volume
    assert 0 < mid < 40, f"should be fading, A={mid}"
    assert sonos.speakers["B"].volume <= 20 * mid / 40 + 1, "balance between rooms must be kept"
    await asyncio.sleep(3.2)
    assert paused == ["A"], paused
    assert (sonos.speakers["A"].volume, sonos.speakers["B"].volume) == (40, 20), "volumes restored"
    assert ("A", 0) in sonos.volume_calls, "faded down to 0"
    assert not timers.snapshot(), "timer removed when finished"

    # 2) cancel during the fade restores immediately, no pause
    sonos, paused = FakeSonos(), []
    timers = SleepTimers(sonos, pause, notify=lambda: None, fade_step=0.05)
    timers.start("A", minutes=0.1, fade_minutes=0.1)  # 6 s fade -> visible drop after 0.3 s
    await asyncio.sleep(0.3)
    assert sonos.speakers["A"].volume < 40
    assert timers.cancel("A") is True
    await asyncio.sleep(0.1)
    assert (sonos.speakers["A"].volume, sonos.speakers["B"].volume) == (40, 20) and not paused

    # 3) user moves a slider during the fade -> timer stops, keeps the user's volume
    sonos, paused = FakeSonos(), []
    timers = SleepTimers(sonos, pause, notify=lambda: None, fade_step=0.05)
    timers.start("A", minutes=0.1, fade_minutes=0.1)  # 6 s fade -> visible drop after 0.3 s
    await asyncio.sleep(0.3)
    sonos.speakers["A"].volume = 90
    await asyncio.sleep(0.3)
    assert not timers.snapshot() and not paused and sonos.speakers["A"].volume == 90

    # 4) invalid duration
    try:
        timers.start("A", minutes=0)
        raise AssertionError("0 minutes must be rejected")
    except ValueError:
        pass


def test_install_integration():
    import supervisor

    with tempfile.TemporaryDirectory() as d:
        supervisor.HA_CONFIG_DIR = Path(d)
        supervisor.INTEGRATION_SRC = Path(__file__).resolve().parents[2] / "homeassistant" / "custom_components" / "sonospulse"
        version = supervisor.install_ha_integration()
        assert version, "first start installs the integration"
        assert (Path(d) / "custom_components" / "sonospulse" / "manifest.json").is_file()
        assert supervisor.install_ha_integration() is None, "same version is not copied again"
        supervisor.HA_CONFIG_DIR = Path(d) / "missing"
        assert supervisor.install_ha_integration() is None, "no HA config mapped -> skip"


def test_setup_flag():
    """2.14: first-start assistant – new install shows it, existing data (pre-2.14) or a saved flag hides it."""
    import supervisor
    from app import main

    with tempfile.TemporaryDirectory() as d:
        old = main.settings.data_dir
        main.settings.data_dir = d
        try:
            assert main.setup_done() is False, "fresh install -> assistant"
            (Path(d) / "scenes.json").write_text("[]", encoding="utf-8")
            assert main.setup_done() is True, "existing installation -> no assistant"
            (Path(d) / "setup.json").write_text('{"done": false}', encoding="utf-8")
            assert main.setup_done() is False, "'Einrichtung erneut zeigen' wins over old data"
        finally:
            main.settings.data_dir = old
    assert supervisor.announce_discovery(8077) is False, "no Supervisor token -> no discovery call"
    print("setup flag ok")


class FakeHouse:
    """A tiny simulated Sonos household: groups, join/unjoin with coordinator hand-over."""

    def __init__(self, groups: dict[str, list[str]], playing: dict[str, str]):
        self.speakers, self.groups = {}, {}
        for coord, members in groups.items():
            self.groups[coord] = GroupState(id=coord, members=list(members),
                                            transport="PLAYING" if coord in playing else "STOPPED",
                                            uri=playing.get(coord, ""))
            for u in members:
                self.speakers[u] = SpeakerState(u, u.title(), "ip", group=coord, is_coordinator=u == coord)

    def _detach(self, uid):
        g = self.groups[self.speakers[uid].group]
        g.members.remove(uid)
        if g.id == uid:  # coordinator leaves -> first remaining member takes over, music continues
            del self.groups[uid]
            if g.members:
                new = g.members[0]
                self.groups[new] = GroupState(id=new, members=g.members, transport=g.transport, uri=g.uri)
                for m in g.members:
                    self.speakers[m].group = new
                return new
        return None

    def group_of(self, uid):
        return self.groups.get(self.speakers[uid].group)

    async def unjoin(self, uid, avoid=()):
        g = self.group_of(uid)
        if g.id == uid and avoid:  # like DelegateGroupCoordinationTo: the Chef role goes to a room that stays
            stay = [m for m in g.members if m != uid and m not in avoid]
            if stay:
                g.members.remove(stay[0])
                g.members.insert(0, stay[0])
        new = self._detach(uid)
        self.groups[uid] = GroupState(id=uid, members=[uid])
        self.speakers[uid].group = uid
        return new

    async def join(self, uid, coord):
        self._detach(uid)
        self.groups[coord].members.append(uid)
        self.speakers[uid].group = coord

    async def set_group_members(self, coord, members, exact=True):
        if self.speakers[coord].group != coord:
            await self.unjoin(coord)
        for u in members:
            if u != coord and self.speakers[u].group != coord:
                await self.join(u, coord)
        if exact:
            for u in list(self.groups[coord].members):
                if u not in members:
                    await self.unjoin(u)
        return []

    async def poll(self):
        pass

    async def play_stream(self, coord, uri, marker):
        self.groups[coord].transport, self.groups[coord].uri = "PLAYING", uri

    async def stop_if_uri(self, coord, marker):
        g = self.groups[coord]
        if marker in g.uri:
            g.transport, g.uri = "STOPPED", ""


class FakeMuxer:
    def __init__(self):
        self.calls = []

    async def set_zone_state(self, zone, source, playing):
        self.calls.append((zone, source, playing))


async def _zones():
    from types import SimpleNamespace

    from app.bridges import BridgeState
    from app.zones import ZoneManager

    with tempfile.TemporaryDirectory() as d:
        dad_stream = "x-rincon-mp3radio://10.0.0.1:8090/stream.mp3"
        house = FakeHouse({"KUECHE": ["KUECHE", "WOHN", "BAD"], "NATE": ["NATE"]}, {"KUECHE": dad_stream})
        router = SimpleNamespace(scenes=SceneStore(d), active_speaker="KUECHE", _streaming_on="KUECHE",
                                 lan_ip="10.0.0.1")
        mgr = ZoneManager(Settings(data_dir=d), house, FakeMuxer(), router, notify=lambda: None, spawn=False)
        await mgr.sync()
        names = sorted(z.zdef.name for z in mgr.zones.values())
        assert names == ["Bad", "Kueche", "Nate", "Wohn"], names

        def fake_bridges(zone):
            zone.spotify = SimpleNamespace(state=BridgeState("spotify"), command=lambda *a, **k: asyncio.sleep(0))
            zone.youtube = SimpleNamespace(state=BridgeState("youtube"), command=lambda *a, **k: asyncio.sleep(0),
                                           senders=[])

        bad = next(z for z in mgr.zones.values() if z.zdef.name == "Bad")
        fake_bridges(bad)

        # Nate picks "Bad" in Spotify -> Bad leaves Dad's group, Dad keeps playing in Küche + Wohnzimmer
        bad.spotify.state.playing = True
        await mgr.on_event(bad, "spotify", "playing")
        assert house.groups["KUECHE"].members == ["KUECHE", "WOHN"], house.groups
        assert house.groups["KUECHE"].uri == dad_stream and house.groups["KUECHE"].transport == "PLAYING"
        assert house.groups["BAD"].uri.endswith(bad.path) and house.groups["BAD"].transport == "PLAYING"
        assert bad.borrowed == {"BAD": "KUECHE"}
        assert mgr.owns("BAD") and not mgr.owns("KUECHE")
        assert mgr.augment({"active_group": "BAD"})["now_playing"]["zone"] == bad.id

        # Nate disconnects -> Bad goes back to Dad's (still playing) group
        bad.spotify.state.playing = False
        await mgr.on_event(bad, "spotify", "inactive")
        assert "BAD" in house.groups["KUECHE"].members, house.groups
        assert not bad.active and not bad.borrowed and not mgr.owns("BAD")

        # borrowing the coordinator itself: coordination is handed over, Dad's music continues
        kueche = next(z for z in mgr.zones.values() if z.zdef.name == "Kueche")
        fake_bridges(kueche)
        kueche.youtube.state.playing = True
        await mgr.on_event(kueche, "youtube", "playing")
        dad = house.group_of("WOHN")
        assert dad.id == "WOHN" and set(dad.members) == {"WOHN", "BAD"} and dad.uri == dad_stream, house.groups
        assert router.active_speaker == "WOHN" and router._streaming_on == "WOHN"
        assert house.groups["KUECHE"].uri.endswith(kueche.path)

        # disabling a zone removes its device
        await mgr.set_enabled(bad.id, False)
        assert bad.id not in mgr.zones
        assert any(z["id"] == bad.id and z["enabled"] is False for z in mgr.snapshot())


async def _favorites():
    from types import SimpleNamespace

    class Zone:
        def __init__(self, fail):
            self.fail, self.calls = fail, []

        def _maybe_fail(self, name):
            self.calls.append(name)
            if name in self.fail:
                raise RuntimeError(f"UPnP Error 714 ({name})")

        def play_uri(self, uri, meta="", title=""):
            self._maybe_fail("uri+meta" if meta else "uri")

        def clear_queue(self):
            pass

        def add_to_queue(self, ref):
            self._maybe_fail("queue")

        def play_from_queue(self, i):
            pass

    def fav(uri, item_class="object.item.audioItem.musicTrack"):
        return SimpleNamespace(title="Hey You", get_uri=lambda: uri, resource_meta_data="<DIDL/>",
                               reference=SimpleNamespace(item_class=item_class))

    mgr = SonosManager(Settings(), on_change=lambda: None)
    # single track: meta fails -> plain uri works
    mgr.zones = {"Z": Zone(fail={"uri+meta"})}
    mgr._fav_objects = {"f": fav("x-sonos-spotify:spotify%3atrack%3a1")}
    await mgr.play_favorite("Z", "f")
    assert mgr.zones["Z"].calls == ["uri+meta", "uri"], mgr.zones["Z"].calls
    # playlist container is queued first
    mgr.zones = {"Z": Zone(fail=set())}
    mgr._fav_objects = {"f": fav("x-rincon-cpcontainer:abc", "object.container.playlistContainer")}
    await mgr.play_favorite("Z", "f")
    assert mgr.zones["Z"].calls == ["queue"]
    # 2.2.3: favorite without a resource of its own (get_uri -> IndexError) still starts via its reference
    mgr.zones = {"Z": Zone(fail=set())}

    def no_res():
        raise IndexError("list index out of range")

    mgr._fav_objects = {"f": SimpleNamespace(title="Hey You", get_uri=no_res, resource_meta_data="",
                                             reference=SimpleNamespace(item_class="object.container.album"))}
    await mgr.play_favorite("Z", "f")
    assert mgr.zones["Z"].calls == ["queue"], mgr.zones["Z"].calls
    # 2.3.2: ... and when the reference has no resource either, via x-rincon-cpcontainer:<item id>
    zone = Zone(fail={"queue"})
    enqueued = []
    zone.avTransport = SimpleNamespace(AddURIToQueue=lambda args: enqueued.append(dict(args)))
    mgr.zones = {"Z": zone}
    mgr._fav_objects = {"f": SimpleNamespace(title="AURENZA", get_uri=no_res, resource_meta_data="<DIDL-Lite/>",
                                             reference=SimpleNamespace(item_class="object.container.person.musicArtist",
                                                                       item_id="1006abcartist"))}
    await mgr.play_favorite("Z", "f")
    assert enqueued and enqueued[0]["EnqueuedURI"] == "x-rincon-cpcontainer:1006abcartist", enqueued
    assert enqueued[0]["EnqueuedURIMetaData"] == "<DIDL-Lite/>"
    # 2.4: a folder Sonos refuses -> plain-language hint instead of "UPnP Error 804"
    zone = Zone(fail={"queue"})

    def refuse(_args):
        raise RuntimeError("UPnP Error 804")

    zone.avTransport = SimpleNamespace(AddURIToQueue=refuse)
    mgr.zones = {"Z": zone}
    try:
        await mgr.play_favorite("Z", "f")
        raise AssertionError("must fail")
    except RuntimeError as exc:
        assert "Ordner" in str(exc) and "804" not in str(exc), exc
    # everything fails -> understandable error
    mgr.zones = {"Z": Zone(fail={"uri+meta", "uri", "queue"})}
    mgr._fav_objects = {"f": fav("x-sonos-spotify:spotify%3atrack%3a1")}
    try:
        await mgr.play_favorite("Z", "f")
        raise AssertionError("must fail")
    except RuntimeError as exc:
        assert "Hey You" in str(exc) and "Spotify" in str(exc), exc
    mgr.executor.shutdown(wait=False)


async def _queue():
    from app.bridges import BridgeState
    from app.playqueue import PlayQueue

    with tempfile.TemporaryDirectory() as d:
        started, paused = [], []

        async def start(item):
            started.append(item["ref"])

        async def pause(source):
            paused.append(source)

        q = PlayQueue(d, start, pause, notify=lambda: None)
        yt = lambda ref, dur=200: {"source": "youtube", "ref": ref, "title": ref, "duration": dur}  # noqa: E731
        sp = lambda ref, dur=180: {"source": "spotify", "ref": ref, "title": ref, "duration": dur}  # noqa: E731

        await q.add([yt("A"), sp("spotify:track:B"), yt("C")])
        assert started == ["A"] and q.active and q.index == 0

        # YouTube song ends -> Spotify song starts (mixed queue)
        st = BridgeState("youtube")
        st.extra, st.duration = {"videoId": "A"}, 200
        st.set_position(199)
        await q.on_bridge_event("youtube", "ended", st)
        assert started[-1] == "spotify:track:B" and q.index == 1

        # Spotify plays B to the end, then its autoplay moves on -> SonosPulse plays C instead
        ss = BridgeState("spotify")
        ss.extra, ss.duration = {"uri": "spotify:track:B"}, 180
        ss.set_position(178)
        await q.on_bridge_event("spotify", "metadata", ss)
        q.started_at -= 20
        ss.extra = {"uri": "spotify:track:AUTOPLAY"}
        await q.on_bridge_event("spotify", "metadata", ss)
        assert started[-1] == "C" and q.index == 2, started

        # editing: play next, move, remove, repeat
        await q.play_next([sp("spotify:track:D")])
        assert [i["ref"] for i in q.items] == ["A", "spotify:track:B", "C", "spotify:track:D"]
        d_item = q.items[3]
        q.move(d_item["qid"], 0)
        assert q.items[0]["ref"] == "spotify:track:D" and q.current["ref"] == "C"
        q.remove(d_item["qid"])
        assert q.current["ref"] == "C" and len(q.items) == 3
        try:
            q.remove(q.current["qid"])
            raise AssertionError("the playing song must not be removable")
        except ValueError:
            pass
        q.set_repeat("one")
        await q.next(natural=True)
        assert started[-1] == "C", "repeat one replays the song"
        q.set_repeat("off")

        # end of the queue -> stops and pauses the source (no Spotify autoplay takeover)
        assert await q.next(natural=True) is False
        assert not q.active and paused == ["youtube"]

        # 2.21.3: ⏭ by hand on the last song stops too, and ⏮ may take the still loaded song back
        await q.jump(q.items[-1]["qid"])
        assert await q.next() is False
        assert not q.active and paused == ["youtube", "youtube"]
        loaded = BridgeState("youtube")
        loaded.extra = {"videoId": "C"}
        assert q.still_loaded(loaded) and not q.still_loaded(st) and not q.still_loaded(None)
        await q.previous(0)
        assert q.active and started[-1] == "spotify:track:B" and q.current["ref"] == "spotify:track:B"

        # a phone takes over while the queue plays -> queue steps aside
        await q.jump(q.items[0]["qid"])
        q.started_at -= 20
        await q.on_bridge_event("spotify", "playing", ss)
        assert not q.active

        # clear keeps only the playing song; state survives a restart
        q.clear()
        assert q.items == [] and PlayQueue(d, start, pause, lambda: None).items == []


async def _queue_problems():
    """3.0: a song that breaks off or cannot start by itself is named and skipped – never silence."""
    from app.bridges import BridgeState
    from app.playqueue import PlayQueue

    with tempfile.TemporaryDirectory() as d:
        started, broken = [], {"B", "C"}

        async def start(item):
            started.append(item["ref"])
            if item["ref"] in broken:
                raise RuntimeError(f"„{item['title']}“ lässt sich nicht abspielen: gesperrt")

        async def pause(_source):
            pass

        yt = lambda ref: {"source": "youtube", "ref": ref, "title": f"Song {ref}", "duration": 200}  # noqa: E731

        def at(ref, error=None):
            st = BridgeState("youtube")
            st.extra, st.duration = {"videoId": ref, "error": error}, 200
            return st

        # two locked songs in a row -> skipped, the third one plays
        q = PlayQueue(d, start, pause, notify=lambda: None)
        await q.play_now([yt(x) for x in "ABCD"])
        assert q.snapshot()["problem"] is None
        await q.on_bridge_event("youtube", "ended", at("A"))
        assert started == ["A", "B", "C", "D"] and q.active and q.current["ref"] == "D", started
        assert "Song C" in q.snapshot()["problem"]["text"]

        # the stream breaks off: the bridge says "error", then "ended" (last song -> nothing left)
        await q.on_bridge_event("youtube", "error", at("D", "HTTP 403"))
        assert q.snapshot()["problem"]["text"] == "„Song D“ ist abgebrochen"
        await q.on_bridge_event("youtube", "ended", at("D"))
        assert not q.active
        q.problem["at"] -= 60
        assert q.snapshot()["problem"] is None, "old messages disappear"

        # a whole list of locked songs: gives up after three, "repeat one" does not hammer YouTube
        broken.update("EFGHI")
        await q.play_now([yt(x) for x in "AEFGHI"])
        started.clear()
        await q.on_bridge_event("youtube", "ended", at("A"))
        assert started == ["E", "F", "G"] and not q.active, started
        broken.discard("E")
        await q.play_now([yt("E")])
        broken.add("E")
        q.set_repeat("one")
        started.clear()
        await q.on_bridge_event("youtube", "ended", at("E"))
        assert started == ["E"] and not q.active

        # chosen by hand: the person who tapped gets the error as the answer, no second message
        q.set_repeat("off")
        q.problem = None
        try:
            await q.play_now([yt("B")])
            raise AssertionError("must fail")
        except RuntimeError as exc:
            assert "Song B" in str(exc)
        assert q.snapshot()["problem"] is None


def test_forget_spotify_login():
    """2.21.2: a login Spotify rejects (INVALID_CREDENTIALS) is dropped – the device id stays."""
    import json as _json

    from app.config import forget_librespot_credentials

    with tempfile.TemporaryDirectory() as d:
        st = Path(d) / "state.json"
        st.write_text(_json.dumps({"device_id": "abc", "credentials": {"username": "x", "data": "y"}}))
        (Path(d) / "config.yml").write_text("{}")
        assert forget_librespot_credentials(d)
        assert _json.loads(st.read_text()) == {"device_id": "abc"}
        assert not forget_librespot_credentials(d)
    print("forget spotify login (2.21.2) ok")


def test_best_hit():
    """2.21.2: "search and play" never plays something unrelated – gibberish finds nothing."""
    import os

    os.environ.setdefault("SONOSPULSE_DATA_DIR", tempfile.mkdtemp())
    from app.main import best_hit

    items = [{"kind": "song", "title": "IHR STAAT", "subtitle": "X"}, {"kind": "song", "title": "Numb", "subtitle": "Linkin Park"},
             {"kind": "artist", "title": "Linkin Park"}]
    assert best_hit("xqzzqxqzzq lkjhg", items) is None
    assert best_hit("Numb Linkin Park", items, "song")["title"] == "Numb"
    assert best_hit("linkin park", items)["kind"] == "artist"
    print("best hit (2.21.2) ok")


async def _yt_home_gaps():
    """2.21.4: an empty slot in a YouTube home shelf broke the whole start page (500)."""
    from app.music import MusicService, youtube_home

    class FakeYtm:
        def get_home(self, n):
            return [None, {"title": "Mixes", "contents": [None, {"title": "A", "videoId": "v1"}, {"title": "B"}]}]

        def get_liked_songs(self, n):
            return {"tracks": [None, {"title": "L", "videoId": "v2"}]}

        def get_library_playlists(self, n):
            return [None, {"title": "P", "playlistId": "PL1"}]

    class FakeProfiles:
        async def client(self, pid):
            return FakeYtm()

        def is_google(self, pid):
            return True

    svc = MusicService.__new__(MusicService)
    svc.profiles = FakeProfiles()
    r = await youtube_home(svc, "nate")
    assert [s["title"] for s in r["shelves"]] == ["Mixes", "Lieblingssongs", "Deine Playlists"], r
    assert [i["id"] for i in r["shelves"][0]["items"]] == ["v1"]
    print("yt home with empty slots (2.21.4) ok")


def test_live_test_cleanup():
    """2.21.2: the muted live test's songs leave history + December recap once; everything else stays."""
    import json as _json

    from app.cleanup import remove_live_test

    with tempfile.TemporaryDirectory() as d:
        base = Path(d)
        (base / "history.json").write_text(_json.dumps([
            {"service": "youtube", "id": "t1", "title": "Test", "at": 150},
            {"service": "sonos", "id": "FV:2/5", "title": "Hey You", "at": 160},
            {"service": "youtube", "id": "old", "title": "Before", "at": 50},
        ]))
        (base / "diary").mkdir()
        (base / "diary" / "2026-12.jsonl").write_text(
            _json.dumps({"t": 120, "title": "Test"}) + "\n" + _json.dumps({"t": 300, "title": "Later"}) + "\n")
        assert remove_live_test(d, (100, 200)) == 2
        assert [i["id"] for i in _json.loads((base / "history.json").read_text())] == ["FV:2/5", "old"]
        assert "Later" in (base / "diary" / "2026-12.jsonl").read_text() and "Test" not in (base / "diary" / "2026-12.jsonl").read_text()
        assert remove_live_test(d, (0, 10**12)) == 0  # only once
    print("live test cleanup (2.21.2) ok")


async def _party_queue_order():
    """2.21.1: party wishes play right after the current song, in the order they came – not after an album."""
    from app.playqueue import PlayQueue

    with tempfile.TemporaryDirectory() as d:
        started = []

        async def start(item):
            started.append(item["ref"])

        async def pause(source):
            pass

        q = PlayQueue(d, start, pause, notify=lambda: None)
        yt = lambda ref: {"source": "youtube", "ref": ref, "title": ref}  # noqa: E731
        await q.insert_after([yt("W0")], set())  # nothing plays -> the wish starts the music
        assert started == ["W0"] and q.active
        await q.add([yt("A1"), yt("A2"), yt("A3")])  # an album after it
        await q.insert_after([yt("W1")], set())
        w1 = next(it["qid"] for it in q.items if it["ref"] == "W1")
        await q.insert_after([yt("W2")], {w1})
        assert [it["ref"] for it in q.items] == ["W0", "W1", "W2", "A1", "A2", "A3"], q.items
    print("party queue order (2.21.1) ok")


async def _queue_preempt():
    """2.3.1: choosing another song while one is still loading must not wait for it."""
    from app.playqueue import PlayQueue

    gate = asyncio.Event()
    started = []

    async def start_item(item):
        started.append(item["ref"])
        if item["ref"] == "slow":
            await gate.wait()
            raise RuntimeError("superseded song failed late")

    async def pause_source(_):
        pass

    with tempfile.TemporaryDirectory() as d:
        q = PlayQueue(d, start_item, pause_source, lambda: None)
        yt = lambda ref: {"source": "youtube", "ref": ref, "title": ref}
        slow = asyncio.create_task(q.play_now([yt("slow")]))
        await asyncio.sleep(0.01)
        await asyncio.wait_for(q.play_now([yt("fast")]), 1)  # does not wait for "slow"
        assert q.current["ref"] == "fast" and q.active
        gate.set()
        try:
            await slow
        except RuntimeError:
            pass
        assert q.active and q.current["ref"] == "fast", "a late failure of the old song must not stop the queue"
    print("queue preempt ok")


async def _cookie_keepalive():
    """2.10.3: the login check only reads – the copied cookie is never renewed or rewritten
    (renewing via RotateCookies signed the session out)."""
    import json as _json

    import httpx
    import app.music as music
    from app.music import YtProfiles

    seen = []
    status = {"code": 200}

    def handler(request):
        seen.append((request.method, request.url.host, request.headers.get("cookie")))
        return httpx.Response(status["code"])

    async def fake_login_name(ytm, google=False):
        return ytm.get("acc")

    real_login_name = music.login_name
    music.login_name = fake_login_name
    try:
        with tempfile.TemporaryDirectory() as d:
            p = YtProfiles(d)
            p.dir.mkdir(parents=True)
            p._write([{"id": "nate", "name": "Nate"}, {"id": "dad", "name": "Dad"}])
            cookie = {"cookie": "SAPISID=a; __Secure-1PSIDTS=OLD; __Secure-3PAPISID=b; SIDCC=c", "x-goog-authuser": "0"}
            for pid in ("nate", "dad"):
                p.auth_file(pid).write_text(_json.dumps(cookie), encoding="utf-8")
            before = {pid: p.auth_file(pid).read_text(encoding="utf-8") for pid in ("nate", "dad")}
            p._clients["nate"] = {"acc": "Nate"}
            p._clients["dad"] = {"acc": None}
            changes = []
            p.on_change = lambda: changes.append(1)  # 2.20: live to Home Assistant
            assert [x["ok"] for x in p.login_states()] == [True, True]
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
                await p.check_logins(http)
                assert p.keepalive["nate"]["ok"] is True and "unverändert" in p.keepalive["nate"]["detail"]
                assert p.keepalive["dad"]["ok"] is False
                st = {x["id"]: x for x in p.login_states()}
                assert st["nate"]["ok"] is True and st["dad"]["ok"] is False and st["dad"]["since"], st
                assert changes == [1], "a lost login is pushed once"
                await p.check_logins(http)
                assert changes == [1], "nothing changed -> no push"
                assert p.list()[1].get("login_lost_at"), "YouTube reachable + no account = logged out"
                # only a plain GET without cookie – never accounts.*/RotateCookies
                assert seen and all(m == "GET" and h == "music.youtube.com" and c is None for m, h, c in seen), seen
                for pid in ("nate", "dad"):
                    assert p.auth_file(pid).read_text(encoding="utf-8") == before[pid], "cookie must stay untouched"
                assert "nate" in p._clients, "client is kept (nothing changed)"
                # YouTube down: a failed check must not count as "logged out"
                p._write([{"id": "dad", "name": "Dad"}])
                status["code"] = 503
                await p.check_logins(http)
                assert p.keepalive["dad"]["ok"] is None and "503" in p.keepalive["dad"]["detail"]
                assert not p.list()[0].get("login_lost_at")
            assert not hasattr(p, "refresh_cookie"), "2.10.3: no cookie renewal any more"
    finally:
        music.login_name = real_login_name

    with tempfile.TemporaryDirectory() as d:
        p = YtProfiles(d)
        p.dir.mkdir(parents=True)

        # 2.8: since when a profile is logged out (first failure counts, a login clears it)
        p._write([{"id": "nate", "name": "Nate"}])
        p.note_login("nate", True)
        e = p.list()[0]
        assert e["login_ok_at"] > 0 and "login_lost_at" not in e, e
        p.note_login("nate", False)
        lost = p.list()[0]["login_lost_at"]
        p.note_login("nate", False)
        assert p.list()[0]["login_lost_at"] == lost, "the first failed check counts"
        p.note_login("nate", True)
        assert "login_lost_at" not in p.list()[0]
        p.note_login("unknown", False)  # no such profile: ignored
    print("cookie keep-alive ok")


async def _yt_google():
    """2.9: own Google app – device code login, token file that ytmusicapi loads as OAuth."""
    import json as _json

    import httpx
    from app.music import YtProfiles
    from app.yt_google import TOKEN_KEYS, YtGoogle

    calls = []
    answers = {"poll": [(428, {"error": "authorization_pending"}), (403, {"error": "slow_down"}),
                        (200, {"access_token": "AT", "refresh_token": "RT", "expires_in": 3599,
                               "refresh_token_expires_in": 604799, "scope": "https://www.googleapis.com/auth/youtube",
                               "token_type": "Bearer"})]}

    def handler(request):
        body = dict(x.split("=", 1) for x in request.content.decode().split("&"))
        calls.append((request.url.host, body))
        if request.url.host == "www.youtube.com":
            if body["client_id"].startswith("bad"):
                return httpx.Response(401, json={"error": "invalid_client"})
            return httpx.Response(200, json={"device_code": "DEV", "user_code": "ABCD-EFGH",
                                             "verification_url": "https://www.google.com/device",
                                             "expires_in": 1800, "interval": 5})
        status, js = answers["poll"].pop(0)
        return httpx.Response(status, json=js)

    with tempfile.TemporaryDirectory() as d:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            g = YtGoogle(d, http)
            assert g.status() == {"configured": False, "client_id": None}
            for bad in (("abc", "GOCSPX-123456789"), ("1-a.apps.googleusercontent.com", "x")):
                try:
                    g.set_client(*bad)
                    raise AssertionError(f"must refuse {bad}")
                except ValueError:
                    pass
            g.set_client("bad-1.apps.googleusercontent.com", "GOCSPX-abcdefghij")
            try:
                await g.begin("Nate")
                raise AssertionError("invalid client must fail")
            except ValueError as exc:
                assert "YouTube Data API" in str(exc), exc
            cid = "123456789012-abcdef.apps.googleusercontent.com"
            st = g.set_client(cid, "GOCSPX-abcdefghij")
            assert st["configured"] and "…" in st["client_id"] and "GOCSPX" not in _json.dumps(st)
            assert YtGoogle(d, http).credentials() == (cid, "GOCSPX-abcdefghij"), "saved for the next start"
            b = await g.begin("Nate")
            assert b["user_code"] == "ABCD-EFGH" and b["interval"] == 5 and b["flow"]
            assert calls[-1][1]["scope"].startswith("https%3A%2F%2Fwww.googleapis.com"), calls[-1]
            assert (await g.poll(b["flow"]))["status"] == "pending"
            p2 = await g.poll(b["flow"])
            assert p2 == {"status": "pending", "interval": 10}, p2
            done = await g.poll(b["flow"])
            assert done["status"] == "done" and done["name"] == "Nate" and done["test_mode_days"] == 7, done
            tok = done["token"]
            assert tuple(tok) == TOKEN_KEYS and tok["refresh_token"] == "RT" and tok["expires_at"] > 0, tok
            assert calls[-1][1]["client_secret"] == "GOCSPX-abcdefghij" and calls[-1][1]["code"] == "DEV"
            try:
                await g.poll(b["flow"])
                raise AssertionError("a finished flow is gone")
            except ValueError:
                pass

        # the token file loads in ytmusicapi as an OAuth login (no network: token not expiring)
        p = YtProfiles(d)
        p.google = g
        p._write([{"id": "nate", "name": "Nate", "auth": "google"}])
        p.auth_file("nate").write_text(_json.dumps(tok), encoding="utf-8")
        assert p.is_google("nate")
        from ytmusicapi.auth.types import AuthType
        ytm = await p.client("nate")
        assert ytm.auth_type == AuthType.OAUTH_CUSTOM_CLIENT, ytm.auth_type
        assert ytm._token.access_token == "AT"
        g.clear()
        p._clients.clear()
        try:
            await p.client("nate")
            raise AssertionError("no Google app -> clear error")
        except ValueError as exc:
            assert "Google-App" in str(exc)
    print("youtube google login ok")


def test_greet_name():
    """2.4.1: profile "Dad" greets as "Oli"; resetting to the profile name removes it."""
    import json as _json
    from app.music import YtProfiles

    with tempfile.TemporaryDirectory() as d:
        p = YtProfiles(d)
        p._write([{"id": "dad", "name": "Dad", "account": "x"}])
        assert p.set_greet("dad", " Oli ")["greet"] == "Oli"
        assert _json.loads(p.index.read_text(encoding="utf-8"))[0]["greet"] == "Oli"
        assert "greet" not in p.set_greet("dad", "Dad")
        try:
            p.set_greet("nobody", "X")
            raise AssertionError("unknown profile must fail")
        except KeyError:
            pass
    print("greet name ok")


def test_update_versions():
    """2.6.3: version comparison for "Nach Updates suchen"."""
    from app.updates import is_newer, parse_version

    assert parse_version("2.6.3") == (2, 6, 3) and parse_version("v2.10.0") == (2, 10, 0)
    assert is_newer("2.6.3", "2.6.2") is True
    assert is_newer("2.10.0", "2.9.9") is True, "numeric, not alphabetic"
    assert is_newer("2.6.2", "2.6.2") is False and is_newer("2.6.1", "2.6.2") is False
    assert is_newer("2.6.3", "dev") is None, "dev builds cannot be compared"
    print("update versions ok")


async def _yt_premium_fallback():
    """2.6.4: a Premium-only YouTube song plays its free music-video version instead."""
    from types import SimpleNamespace

    import httpx
    from app import music as m

    played = []

    class Http:
        async def post(self, url, json=None, timeout=None):
            vid = (json or {}).get("videos", [None])[0]
            played.append(vid)
            if vid in ("PREM", "PREM2"):
                return httpx.Response(409, json={"ok": False, "status": {
                    "error": f"ERROR: [youtube] {vid}: This video is only available to Music Premium members"}})
            return httpx.Response(200, json={"ok": True})

    class Ytm:
        def get_watch_playlist(self, videoId, playlistId=None, limit=25):
            if videoId == "PREM3":  # locked song: the list starts with a RELATED song (live: "Meine Haare")
                return {"tracks": [{"videoId": "OTHER", "counterpart": {"videoId": "WRONG", "title": "Meine Haare"}}]}
            return {"tracks": [{"videoId": videoId, "counterpart": {"videoId": "OMV1"} if videoId == "PREM" else None}]}

        def search(self, query, filter=None, scope=None, limit=20):
            if "Lied" in query:
                return [{"videoId": "PREM2", "title": "Lied"}, {"videoId": "NOPE", "title": "Ganz anderes Stück"},
                        {"videoId": "FOUND", "title": "X - Lied (Official Video)", "artists": [{"name": "X"}]}]
            if "Heroin" in query:
                return [{"videoId": "HAARE", "title": "Danger Dan - Meine Haare", "artists": [{"name": "Danger Dan"}]},
                        {"videoId": "HEROIN", "title": "Danger Dan - Mein Heroin (Official Video)",
                         "artists": [{"name": "Danger Dan"}]}]
            return []

    async def ytmusic():
        return Ytm()

    fake = SimpleNamespace(http=Http(), yt="http://yt", _ytmusic=ytmusic)
    item = {"source": "youtube", "ref": "PREM", "title": "Mein Heroin", "subtitle": "Danger Dan"}
    await m.start_queue_item(fake, item)
    assert played == ["PREM", "OMV1"] and item["ref"] == "OMV1" and item["alt_of"] == "PREM", (played, item)

    # no counterpart -> search; the first hit that is not the refused id
    played.clear()
    item = {"source": "youtube", "ref": "PREM2", "title": "Lied", "subtitle": "X"}
    await m.start_queue_item(fake, item)
    assert played == ["PREM2", "FOUND"] and item["ref"] == "FOUND", played

    # locked song whose watch list starts with another song: never take that one's counterpart
    played.clear()
    item = {"source": "youtube", "ref": "PREM3", "title": "Mein Heroin", "subtitle": "Danger Dan"}

    async def locked(_self, ref, _base=None, *_rest):  # PREM3 is refused like the others
        played.append(ref)
        if ref == "PREM3":
            return httpx.Response(409, json={"ok": False, "status": {"error": "only available to Music Premium members"}})
        return httpx.Response(200, json={"ok": True})

    orig_direct = m._yt_direct
    m._yt_direct = locked
    try:
        await m.start_queue_item(fake, item)
    finally:
        m._yt_direct = orig_direct
    assert played == ["PREM3", "HEROIN"] and item["ref"] == "HEROIN", (played, item)
    assert m.same_song("Mein Heroin", "Danger Dan - Mein Heroin (Offizielles Musikvideo)", "Danger Dan")
    assert not m.same_song("Mein Heroin", "Danger Dan - Meine Haare", "Danger Dan")
    assert m.same_song("Hey You", "Pink Floyd - Hey You [Remastered]", "Pink Floyd")
    assert not m.same_song("Hey", "Hey You there", "Pink Floyd"), "a longer, different title is another song"
    assert not m.same_song("Hey You", "Hey You (Cover by Somebody)", "Pink Floyd"), "covers are other songs"
    assert not m.same_song("Hey You", "Pink Floyd - Hey You (Live 1980)", "Pink Floyd")
    assert m.same_song("Hey You (Live)", "Pink Floyd - Hey You (Live)", "Pink Floyd"), "unless the song is live itself"
    assert m.same_song("Keiner so wie du", "Keiner so wie du", "Karina Rose, Ikarus")

    # 3.0: the same short title by somebody else is another song
    class OtherYtm:
        def get_watch_playlist(self, *_a):
            return {"tracks": []}

        def search(self, *_a):
            return [{"videoId": "WRONG", "title": "Mein Heroin (feat. Mach One)", "artists": [{"name": "Akte One"}]},
                    {"videoId": "RIGHT", "title": "Danger Dan - Mein Heroin", "artists": [{"name": "Musikfan"}]}][:self.n]

    other = OtherYtm()
    other.n = 1

    async def other_ytm():
        return other

    locked = {"ref": "PREM", "title": "Mein Heroin", "subtitle": "Danger Dan"}
    assert await m._yt_alternative(SimpleNamespace(_ytmusic=other_ytm), locked) is None
    other.n = 2
    assert await m._yt_alternative(SimpleNamespace(_ytmusic=other_ytm), locked) == "RIGHT"

    # nothing found -> clear German error
    played.clear()
    item = {"source": "youtube", "ref": "PREM2", "title": "Unbekannt", "subtitle": ""}
    try:
        await m.start_queue_item(fake, item)
        raise AssertionError("must fail")
    except RuntimeError as exc:
        assert "Premium" in str(exc) and item["ref"] == "PREM2", exc
    assert m.needs_alternative("This video is only available to Music Premium members")
    assert not m.needs_alternative("HTTP Error 503")

    # 2.8: "play" on a locked song – YouTube has no radio for it ("No content returned"). Before,
    # that failed the whole play with HTTP 500; now the radio of the free version follows the song.
    class LockedYtm(Ytm):
        def get_watch_playlist(self, videoId, playlistId=None, limit=25):
            if videoId == "LOCKED":
                raise RuntimeError("No content returned by the server.")
            return {"tracks": [{"videoId": videoId, "title": "Mein Heroin (Official Video)"},
                               {"videoId": "R1", "title": "Nächster Song", "artists": [{"name": "A"}]},
                               {"videoId": "LOCKED", "title": "Mein Heroin"},
                               {"videoId": "R2", "title": "Noch einer", "artists": [{"name": "B"}]}]}

    async def locked_ytm():
        return LockedYtm()

    async def ytm_for(_item):
        return LockedYtm()

    radio_svc = SimpleNamespace(http=Http(), yt="http://yt", _ytmusic=locked_ytm, _ytm_for=ytm_for)
    song = {"service": "youtube", "kind": "song", "id": "LOCKED", "title": "Mein Heroin", "subtitle": "Danger Dan"}
    items = await m.expand(radio_svc, song, with_radio=True)
    assert [x["ref"] for x in items] == ["LOCKED", "R1", "R2"], items
    assert items[0]["title"] == "Mein Heroin", "the song itself comes first (its free version plays when it starts)"

    class NoRadioYtm(LockedYtm):
        def get_watch_playlist(self, videoId, playlistId=None, limit=25):
            raise RuntimeError("No content returned by the server.")

        def search(self, query, filter=None, scope=None, limit=20):
            return []

    async def no_radio():
        return NoRadioYtm()

    bare = SimpleNamespace(http=Http(), yt="http://yt", _ytmusic=no_radio, _ytm_for=lambda _i: no_radio())
    items = await m.expand(bare, song, with_radio=True)
    assert [x["ref"] for x in items] == ["LOCKED"], "no radio and no free version: the song alone, no error"
    print("youtube premium fallback ok")


async def _spotify_rate_limit():
    """2.6.4: a 429 blocks further Spotify calls for Retry-After seconds; answers are cached."""
    import time as _time
    from types import SimpleNamespace

    import httpx
    from app.music import MusicService

    calls = []

    class Http:
        async def get(self, url, params=None, headers=None):
            calls.append(url)
            if "limited" in url:
                return httpx.Response(429, headers={"retry-after": "7200"}, json={"error": {"status": 429}})
            return httpx.Response(200, json={"items": [1]})

    async def token():
        return "t"

    svc = SimpleNamespace(http=Http(), _sp_blocked_until=0.0, _sp_cache={}, _token=None, _spotify_token=token,
                          _web_token=token, sp_app=SimpleNamespace(connected=False, expire=lambda: None))
    svc._sp_wait_text = lambda: MusicService._sp_wait_text(svc)
    get = lambda path: MusicService._spotify_get(svc, path)
    assert await get("/me/playlists") == {"items": [1]}
    assert await get("/me/playlists") == {"items": [1]} and len(calls) == 1, "second call from the cache"
    try:
        await get("/limited")
        raise AssertionError("must fail")
    except RuntimeError as exc:
        assert "Spotify bremst" in str(exc) and "2 Std." in str(exc), exc
    assert svc._sp_blocked_until > _time.monotonic() + 7000
    try:
        await get("/me/tracks")
        raise AssertionError("blocked")
    except RuntimeError:
        pass
    assert len(calls) == 2, "no request to Spotify while it throttles"
    assert await get("/me/playlists") == {"items": [1]}, "cached answers still work while blocked"
    print("spotify rate limit ok")


async def _spotify_own_app():
    """2.7: own Spotify app – PKCE login via pasted address, token refresh, refused account."""
    import base64 as _b64
    import hashlib as _hl
    import json as _json
    from urllib.parse import parse_qs as _qs, urlparse as _up

    import httpx
    from app.spotify_app import SpotifyApp, parse_redirect, pkce_pair

    v, c = pkce_pair()
    assert c == _b64.urlsafe_b64encode(_hl.sha256(v.encode()).digest()).rstrip(b"=").decode() and 43 <= len(v) <= 128
    assert parse_redirect("http://127.0.0.1:8077/api/spotify/callback?code=ABC123&state=s1")["code"] == "ABC123"
    assert parse_redirect("127.0.0.1:8077/api/spotify/callback?code=X&state=s")["state"] == "s"
    assert parse_redirect("...callback?error=access_denied&state=s")["error"] == "access_denied"
    for bad in ("", "hallo"):
        try:
            parse_redirect(bad)
            raise AssertionError(bad)
        except ValueError:
            pass

    seen = {"refreshes": 0, "me": 200}

    def handler(request):
        if request.url.path == "/api/token":
            form = {k: v[0] for k, v in _qs(request.content.decode()).items()}
            if form["grant_type"] == "authorization_code":
                assert form["code"] == "GOODCODE" and form["code_verifier"] and "client_secret" not in form
                return httpx.Response(200, json={"access_token": "A1", "refresh_token": "R1", "expires_in": 3600})
            seen["refreshes"] += 1
            if form["refresh_token"] == "DEAD":
                return httpx.Response(400, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"access_token": f"A{seen['refreshes'] + 1}", "expires_in": 3600})
        if request.url.path == "/v1/me":
            return httpx.Response(seen["me"], json={"display_name": "Nate"})
        return httpx.Response(404)

    with tempfile.TemporaryDirectory() as d:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            app = SpotifyApp(d, http)
            try:
                app.begin("nicht-gueltig")
                raise AssertionError("client id must be validated")
            except ValueError:
                pass
            begun = app.begin("0123456789abcdef0123456789ABCDEF")
            q = {k: v[0] for k, v in _qs(_up(begun["authorize_url"]).query).items()}
            assert q["code_challenge_method"] == "S256" and q["redirect_uri"].startswith("http://127.0.0.1:8077/")
            try:
                await app.finish(f"http://127.0.0.1:8077/api/spotify/callback?code=GOODCODE&state=OTHER")
                raise AssertionError("stale state must be refused")
            except ValueError:
                pass
            st = await app.finish(f"http://127.0.0.1:8077/api/spotify/callback?code=GOODCODE&state={q['state']}")
            assert st["connected"] and st["user"] == "Nate" and await app.token() == "A1"
            saved = _json.loads(app.path.read_text(encoding="utf-8"))
            assert saved["refresh_token"] == "R1" and "pending" not in saved
            app.expire()
            assert await app.token() == "A2" and seen["refreshes"] == 1, "expired token is refreshed"
            assert SpotifyApp(d, http).connected, "survives a restart"
            app.data["refresh_token"] = "DEAD"
            app.expire()
            try:
                await app.token()
                raise AssertionError("dead refresh token")
            except RuntimeError as exc:
                assert "neu verbinden" in str(exc) and not app.connected
            # an account that is not on the app's user list (development mode) -> not connected
            seen["me"] = 403
            begun = app.begin("0123456789abcdef0123456789abcdef")
            state = _qs(_up(begun["authorize_url"]).query)["state"][0]
            try:
                await app.finish(f"...callback?code=GOODCODE&state={state}")
                raise AssertionError("403 must fail")
            except ValueError as exc:
                assert "User Management" in str(exc) and not app.connected
    print("spotify own app ok")


def test_align_volumes():
    """2.6.4: grouped rooms start at the coordinator's ("Chef") volume."""
    from types import SimpleNamespace

    from app.router import PlaybackRouter

    calls = []
    speakers = {u: SimpleNamespace(volume=v) for u, v in {"CHEF": 35, "A": 10, "B": 60, "C": 35}.items()}

    def set_volume(uid, value):
        calls.append((uid, value))
        speakers[uid].volume = value

    fake = SimpleNamespace(sonos=SimpleNamespace(speakers=speakers, set_volume=set_volume))
    PlaybackRouter._align_volumes(fake, "CHEF", list(speakers))
    assert sorted(calls) == [("A", 35), ("B", 35)], calls  # coordinator and equal rooms untouched
    calls.clear()
    PlaybackRouter._align_volumes(fake, "CHEF", ["GONE"])  # unknown room: ignored
    assert not calls
    print("align volumes ok")


def test_move_paused_stream():
    """2.27.2: choosing another room while our music is paused must not start a silent stream there
    (a Nest Mini in that Verbund played along with the silence for ever); playing music moves as before."""
    import asyncio
    from types import SimpleNamespace

    from app.router import PlaybackRouter

    async def run():
        log = []

        async def stop_if_uri(coord, marker):
            log.append(("stop", coord))

        async def start_stream(coord):
            log.append(("start", coord))
            fake._streaming_on = coord

        state = SimpleNamespace(playing=False, loading=False)
        fake = SimpleNamespace(_lock=asyncio.Lock(), _streaming_on="BAD", source="youtube", stream_marker=":8090/",
                               sonos=SimpleNamespace(groups={"BAD": 1, "NATE": 1}, stop_if_uri=stop_if_uri),
                               bridges={"youtube": SimpleNamespace(state=state)}, _start_stream=start_stream)
        await PlaybackRouter._move_stream(fake, "BAD", "NATE")
        assert log == [("stop", "BAD")] and fake._streaming_on == "NATE", (log, fake._streaming_on)
        log.clear()
        state.playing = True
        await PlaybackRouter._move_stream(fake, "NATE", "BAD")
        assert log == [("stop", "NATE"), ("start", "BAD")] and fake._streaming_on == "BAD", log

    asyncio.run(run())
    print("paused stream moves without a silent stream ok")


def test_stop_orphan_stream():
    """2.27.3: after a restart a Sonos can keep playing our (now silent) stream that nobody owns – it is
    stopped after ORPHAN_STOP_S. Our own paused stream, zone streams and music that plays stay untouched."""
    import asyncio
    from types import SimpleNamespace

    from app.router import ORPHAN_STOP_S, PlaybackRouter

    async def run():
        stopped = []

        async def stop_if_uri(coord, marker):
            stopped.append(coord)
            return True

        def grp(uid, uri, transport="PLAYING"):
            return SimpleNamespace(id=uid, uri=uri, transport=transport)

        ours = "x-rincon-mp3radio://192.168.1.5:8090/stream.mp3"
        groups = {"NATE": grp("NATE", ours), "BAD": grp("BAD", ours + "?delay=200"),
                  "ZONE": grp("ZONE", "x-rincon-mp3radio://192.168.1.5:8090/zone/r-1.mp3"),
                  "KUECHE": grp("KUECHE", "x-sonos-http:fav.mp3"), "DAD": grp("DAD", ours, "STOPPED")}
        st = {n: SimpleNamespace(playing=False, loading=False) for n in ("spotify", "youtube")}
        fake = SimpleNamespace(
            _lock=asyncio.Lock(), _orphan_since={}, source="youtube", _streaming_on="BAD",
            stream_marker=":8090/stream.mp3", zone_owner=lambda c: c == "ZONE",
            bridges={n: SimpleNamespace(state=s) for n, s in st.items()},
            sonos=SimpleNamespace(groups=groups, speakers={}, stop_if_uri=stop_if_uri))
        await PlaybackRouter._stop_orphans(fake)
        assert stopped == [] and set(fake._orphan_since) == {"NATE"}, fake._orphan_since
        fake._orphan_since["NATE"] -= ORPHAN_STOP_S + 1
        st["youtube"].playing = True  # music of ours plays -> nothing is touched, the clock starts over
        await PlaybackRouter._stop_orphans(fake)
        assert stopped == [] and fake._orphan_since == {}
        st["youtube"].playing = False
        await PlaybackRouter._stop_orphans(fake)
        fake._orphan_since["NATE"] -= ORPHAN_STOP_S + 1
        await PlaybackRouter._stop_orphans(fake)
        assert stopped == ["NATE"], "only the stream nobody owns: not BAD (paused, ours), zone, favorite"
        # after a restart nothing is ours: the paused stream left in BAD goes too
        fake.source, fake._streaming_on = None, None
        stopped.clear()
        await PlaybackRouter._stop_orphans(fake)
        fake._orphan_since["BAD"] -= ORPHAN_STOP_S + 1
        await PlaybackRouter._stop_orphans(fake)
        assert "BAD" in stopped and "ZONE" not in stopped and "KUECHE" not in stopped, stopped

    asyncio.run(run())
    print("orphan silent stream stops ok")


def test_history_house():
    """2.4: "Weiterhören" history and the prepared house store."""
    from app.history import History, HouseStore

    with tempfile.TemporaryDirectory() as d:
        h = History(d)
        h.add({"service": "youtube", "kind": "album", "id": "A1", "title": "The Wall", "cover": "c"})
        h.add({"service": "sonos", "kind": "favorite", "id": "FV:2/5", "title": "Hey You"})
        h.add({"service": "youtube", "kind": "album", "id": "A1", "title": "The Wall"})  # again -> moves to the top
        h.add({"service": "spotify", "id": "x"})  # no title -> ignored
        assert [i["id"] for i in h.list()] == ["A1", "FV:2/5"], h.list()
        assert [i["id"] for i in History(d).list()] == ["A1", "FV:2/5"], "persisted"
        for n in range(30):
            h.add({"service": "youtube", "kind": "song", "id": f"s{n}", "title": f"Song {n}"})
        assert len(h.list()) == 24 and h.list()[0]["id"] == "s29"

        house = HouseStore(d)
        assert house.get() == {"floors": []}
        out = house.put({"floors": [{"id": "eg", "name": "Ground floor", "image": "eg.png",
                                     "rooms": {"RINCON_1": [0.4, 1.7], "bad": ["x", 1]}}]})
        assert out["floors"][0]["rooms"] == {"RINCON_1": [0.4, 1.0]}, out
        assert HouseStore(d).get() == out
        assert "areas" not in out["floors"][0] and "ratio" not in out["floors"][0], "old floors stay as they were"
        # 2.13: drawn plan – format, room areas, walls; junk is dropped
        out = house.put({"floors": [{"id": "eg", "name": "EG", "rooms": {}, "ratio": 1.5, "hide_image": 1,
                                     "areas": [{"id": "a1", "uid": "RINCON_1", "name": "Bad",
                                                "pts": [[0, 0], [0.5, 0], [0.5, 2], ["x", 0]]},
                                               {"id": "a2", "pts": [[0, 0], [1, 1]]}, "junk"],
                                     "walls": [[0, 0, 1, 0], [0.3, 0.3, 0.3, 0.3], [0, 0], "x"]}]})
        f = out["floors"][0]
        assert f["ratio"] == 1.5 and f["hide_image"] is True, f
        assert f["areas"] == [{"id": "a1", "uid": "RINCON_1", "name": "Bad", "pts": [[0, 0], [0.5, 0], [0.5, 1]]}], f
        assert f["walls"] == [[0, 0, 1, 0]], f
        assert "ratio" not in house.put({"floors": [{"id": "eg", "ratio": 99}]})["floors"][0]
        # 2.5: floor images – type checked by content, one file per floor, safe names only
        png = b"\x89PNG\r\n\x1a\n" + b"0" * 20
        img = house.save_image("EG!", png)
        assert img.startswith("eg.png?v="), img
        assert house.image_path("eg.png").read_bytes() == png
        house.save_image("eg", b"\xff\xd8\xff" + b"0" * 20)
        assert not (house.img_dir / "eg.png").exists() and (house.img_dir / "eg.jpg").exists()
        for bad in (b"<svg/>", b""):
            try:
                house.save_image("eg", bad)
                raise AssertionError("must reject non-images")
            except ValueError:
                pass
        for name in ("../house.json", "eg.svg", "missing.png"):
            try:
                house.image_path(name)
                raise AssertionError(name)
            except KeyError:
                pass
    print("history + house ok")


def test_yt_cast_down():
    """2.29.3: YouTube refuses the cast receiver -> the bridge stays online, the self-test says what still works."""
    from app.bridges import YouTubeBridge
    from app.diagnostics import youtube_cast_check

    async def _events(*_a):
        return None

    yt = YouTubeBridge(Settings(), _events)
    assert youtube_cast_check(yt, []) == (False, "offline")
    yt.apply_status({"state": "idle", "cast": True, "castError": None})
    assert yt.state.online and yt.cast_ok and youtube_cast_check(yt, []) == (True, "bereit")
    # an older bridge does not send "cast" at all -> counts as working
    yt.apply_status({"state": "idle"})
    assert yt.cast_ok and yt.cast_error is None
    yt.apply_status({"state": "playing", "cast": False, "castError": "Invalid or missing screen id secret"})
    assert yt.state.online and yt.state.playing and not yt.cast_ok  # YouTube from SonosPulse still plays
    ok, detail = youtube_cast_check(yt, [])
    assert ok is False and "YouTube aus SonosPulse geht" in detail and "screen id secret" in detail, detail
    # only a room's receiver is down -> named
    yt.apply_status({"state": "idle", "cast": True})
    zones = [{"name": "Küche", "youtube_online": True, "youtube_cast": False},
             {"name": "Bad", "youtube_online": True, "youtube_cast": True},
             {"name": "Aus", "youtube_online": False, "youtube_cast": False}]
    ok, detail = youtube_cast_check(yt, zones)
    assert ok is False and "(Räume: Küche)" in detail and "Bad" not in detail and "Aus" not in detail, detail
    asyncio.run(yt.http.aclose())
    print("yt cast receiver down, playback still up (2.29.3) ok")


def test_yt_headers():
    from app.music import normalize_yt_headers as _norm

    def normalize_yt_headers(text):
        lines = _norm(text).split("\n")
        assert lines[-1].startswith("authorization: SAPISIDHASH "), lines
        return "\n".join(lines[:-1])

    ck = "YSC=a; SAPISID=b/c; __Secure-3PAPISID=b/c; ST-1b="
    # bare cookie value (also when the textarea paste wrapped inside a cookie name)
    assert normalize_yt_headers("YSC=a; SAPISID=b/c; __Secure-\n3PAPISID=b/c; ST-1b=") == f"cookie: {ck}\nx-goog-authuser: 0"
    out = normalize_yt_headers(ck)
    assert out == f"cookie: {ck}\nx-goog-authuser: 0", out
    # Chrome's newer copy format: name and value on separate lines
    chrome = f":authority\nmusic.youtube.com\naccept\n*/*\ncontent-encoding\ngzip\ncookie\n{ck}\ndnt\n1\nx-goog-authuser\n1\nuser-agent\nMozilla/5.0 (X)"
    out = normalize_yt_headers(chrome)
    assert out == f"cookie: {ck}\nx-goog-authuser: 1\nuser-agent: Mozilla/5.0 (X)", out
    # classic raw headers
    out = normalize_yt_headers(f"accept: */*\r\ncookie: {ck}\r\n")
    assert out.startswith(f"cookie: {ck}\n"), out
    # 2.14: whole cookies.txt file (Netscape format, HttpOnly lines, other domains ignored)
    txt = ("# Netscape HTTP Cookie File\n# comment\n\n"
           ".youtube.com\tTRUE\t/\tTRUE\t0\tYSC\ta\n"
           "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tb/c\n"
           ".google.com\tTRUE\t/\tTRUE\t0\tNID\tgoogle-only\n"
           "music.youtube.com\tFALSE\t/\tTRUE\t0\t__Secure-3PAPISID\tb/c\n")
    out = normalize_yt_headers(txt)
    assert out == "cookie: YSC=a; SAPISID=b/c; __Secure-3PAPISID=b/c\nx-goog-authuser: 0", out
    try:
        _norm("# Netscape HTTP Cookie File\n.google.com\tTRUE\t/\tTRUE\t0\tNID\tx\n")
        raise AssertionError("a file without YouTube cookies must be rejected")
    except ValueError as exc:
        assert "keine YouTube-Cookies" in str(exc)
    for bad in ("", "hallo", "cookie: YSC=a; PREF=x", "cookie: YSC=a; SAPISID=x"):
        try:
            _norm(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    # ytmusicapi must recognise the saved file as a BROWSER login (2.2.1 bug: "oauth JSON provided")
    from ytmusicapi import YTMusic, setup
    from ytmusicapi.auth.types import AuthType
    with tempfile.TemporaryDirectory() as tmp:
        path = f"{tmp}/p.json"
        setup(filepath=path, headers_raw=_norm(ck))
        ytm = YTMusic(path)
        assert ytm.auth_type == AuthType.BROWSER, ytm.auth_type
    print("yt headers ok")


def test_lyrics():
    from app.lyrics import clean, parse_lrc

    assert clean("Kings of Leon - Use Somebody (Official Video)", "Kings of Leon") == ("Use Somebody", "Kings of Leon")
    assert clean("Hey You [Remastered 2011]", "Pink Floyd, x") == ("Hey You", "Pink Floyd")
    assert clean("Song feat. Someone", "A") == ("Song", "A")
    assert parse_lrc("[00:12.50] first\n[01:02.00]second\nnoise") == [[12.5, "first"], [62.0, "second"]]


async def _music():
    from types import SimpleNamespace

    from app.music import MusicService

    sp_track = {"uri": "spotify:track:1", "name": "Use Somebody", "artists": [{"name": "Kings of Leon"}],
                "album": {"uri": "spotify:album:9", "images": [{"url": "s", "width": 64}, {"url": "m", "width": 300}]}}
    item = MusicService._sp_item(sp_track, "track")
    assert item == {"service": "spotify", "kind": "track", "id": "spotify:track:1", "title": "Use Somebody",
                    "subtitle": "Kings of Leon", "cover": "m", "context": "spotify:album:9", "duration": None}, item
    yt = MusicService._yt_item({"resultType": "song", "videoId": "abcdefghijk", "title": "Hey You",
                                "artists": [{"name": "Pink Floyd"}], "thumbnails": [{"url": "t1", "width": 60},
                                                                                    {"url": "t2", "width": 120}]})
    assert yt["kind"] == "song" and yt["subtitle"] == "Pink Floyd" and yt["cover"] == "t2", yt
    assert MusicService._yt_item({"resultType": "episode"}) is None

    # a song from an album starts the album at that song (so playback continues)
    sent = []

    class FakeHttp:
        async def post(self, url, json=None):
            sent.append((url.rsplit("/", 2)[-2:], json))
            return SimpleNamespace(status_code=200, json=lambda: {"token": "t"})

    activated = []
    router = SimpleNamespace(activate_group=lambda uid: asyncio.sleep(0, activated.append(uid)))
    svc = MusicService(Settings(), router)
    svc.http = FakeHttp()
    await svc.spotify_play("spotify:track:1", "spotify:album:9", uid="BAD")
    assert activated == ["BAD"]
    assert sent[-1] == (["player", "play"], {"uri": "spotify:album:9", "skip_to_uri": "spotify:track:1"}), sent


async def _players():
    """2.12: every device its own room – Chef rule, own player per room, the default device stays put."""
    from types import SimpleNamespace

    from app.bridges import BridgeState
    from app.players import MAIN, Players
    from app.playqueue import PlayQueue
    from app.router import PlaybackRouter
    from app.zones import ZoneManager

    with tempfile.TemporaryDirectory() as d:
        settings = Settings(data_dir=d, lan_ip="10.0.0.1")
        main_stream = settings.stream_uri("10.0.0.1")
        # Nate listens in Bad + Küche (Bad is the Chef) via the default device; Wohn + Garten play together
        house = FakeHouse({"BAD": ["BAD", "KUECHE"], "WOHN": ["WOHN", "GARTEN"], "BUERO": ["BUERO"]},
                          {"BAD": main_stream})
        house.set_volume = lambda *_a, **_k: None

        def bridge(name):
            return SimpleNamespace(state=BridgeState(name), command=lambda *a, **k: asyncio.sleep(0), senders=[])

        router = PlaybackRouter(settings, house, FakeMuxer(), bridge("spotify"), bridge("youtube"), lambda: None)
        router.source, router._streaming_on, router.active_speaker = "youtube", "BAD", "BAD"
        router.bridges["youtube"].state.playing = True
        zones = ZoneManager(settings, house, FakeMuxer(), router, notify=lambda: None, spawn=False)
        router.zone_owner = zones.owns
        router.zone_release = zones.release
        await zones.sync()
        for z in zones.zones.values():
            z.spotify, z.youtube = bridge("spotify"), bridge("youtube")
        started = []

        async def start_queue_item(item, upcoming=None, yt=None, librespot=None, room=None):
            started.append((item["ref"], yt, room))

        main_q = PlayQueue(d, lambda item: start_queue_item(item), router._pause_bridge, lambda: None)
        players = Players(settings, house, router, zones, main_q, SimpleNamespace(start_queue_item=start_queue_item),
                          lambda: None)
        song = [{"source": "youtube", "ref": "SONG_B", "title": "B"}]

        # Chef rule: Bad leads its group -> the default device keeps playing there
        assert router.leads_group("BAD") and not router.leads_group("KUECHE")
        assert await players.prepare("BAD") is main_q

        # Dad marks Küche (plays along with Bad) and starts a song -> Küche's own player, only Küche
        kueche = zones.zone_for_unit(["KUECHE"])
        q = await players.prepare("KUECHE")
        assert q is kueche.queue and not kueche.keep_group
        await q.play_now(song)
        assert started[-1] == ("SONG_B", f"http://127.0.0.1:{settings.yt_control_port}/zones/{kueche.id}", "Kueche")
        kueche.youtube.state.playing = True
        await zones.on_event(kueche, "youtube", "playing")
        assert house.groups["BAD"].members == ["BAD"] and house.groups["BAD"].uri == main_stream, house.groups
        assert house.groups["KUECHE"].uri.endswith(kueche.path) and kueche.borrowed == {"KUECHE": "BAD"}
        assert router.active_speaker == "BAD" and router.main_on() == "BAD"
        # what every device sees: Bad -> default device, Küche -> its own player with its own queue
        views = players.views({"active_group": "BAD", "now_playing": {"title": "A"}, "queue": main_q.snapshot()})
        assert views["BAD"]["player"] == MAIN and views["KUECHE"]["player"] == kueche.id
        assert views["KUECHE"]["queue"]["items"][0]["ref"] == "SONG_B"
        assert views["WOHN"]["player"] is None
        # next in Küche walks Küche's queue, not Nate's
        await q.add([{"source": "youtube", "ref": "SONG_C"}])
        assert await players.transport("next", None, "KUECHE") and started[-1][0] == "SONG_C"
        assert not await players.transport("next", None, "WOHN")

        # Wohn leads Wohn + Garten, the default device is busy in Bad -> Wohn's player plays to the whole group
        wohn = zones.zone_for_unit(["WOHN"])
        q = await players.prepare("WOHN")
        assert q is wohn.queue and wohn.keep_group
        wohn.youtube.state.playing = True
        await zones.on_event(wohn, "youtube", "playing")
        assert set(house.groups["WOHN"].members) == {"WOHN", "GARTEN"} and house.groups["WOHN"].uri.endswith(wohn.path)
        assert router.main_on() == "BAD" and players.player_of_group("WOHN") is wohn
        # the same room again -> the same player (no second zone, no regrouping)
        assert await players.prepare("WOHN") is wohn.queue

        # a Sonos favorite in Garten (plays along with Wohn): Garten leaves, Wohn + Bad keep their music
        played = []

        async def fav(coord):
            played.append(coord)

        await router.play_native(fav, "GARTEN")
        assert played == ["GARTEN"] and house.groups["WOHN"].members == ["WOHN"]
        assert router.main_on() == "BAD" and router.active_speaker == "BAD"
        # a favorite in Wohn ends Wohn's player, the default device still plays in Bad
        await router.play_native(fav, "WOHN")
        assert played[-1] == "WOHN" and not wohn.active and router.main_on() == "BAD"

        # zone ends -> its queue stops, Küche goes back to Bad
        cmds = []

        async def record(action, *a, **k):
            cmds.append(action)

        kueche.youtube.command = record
        kueche.youtube.state.playing = True
        await zones.end(kueche, "test")
        assert not kueche.queue.active and "KUECHE" in house.groups["BAD"].members
        # 2.21.2: its player is paused too – otherwise its next event starts the zone again
        assert cmds == ["pause"], cmds
        kueche.youtube.state.playing = False

        # default device free -> it simply comes to the room (as before 2.12)
        router.source, router._streaming_on = None, None
        assert await players.prepare("BUERO") is main_q and router.active_speaker == "BUERO"

        # a scene does not pull the default device away from somebody else's room
        router.source, router._streaming_on, router.active_speaker = "youtube", "BAD", "BAD"
        sc = router.scenes.create({"name": "Party", "members": ["WOHN", "GARTEN"], "coordinator": "WOHN"})
        await router.apply_scene(sc["id"])
        assert router.active_speaker == "BAD" and router.main_on() == "BAD"


async def _chef_solo():
    """2.12.1: "Nur hier" – the Chef plays its own music alone, the rest of the group keeps playing."""
    from types import SimpleNamespace

    from app.bridges import BridgeState
    from app.players import Players
    from app.playqueue import PlayQueue
    from app.router import PlaybackRouter
    from app.zones import ZoneManager

    with tempfile.TemporaryDirectory() as d:
        settings = Settings(data_dir=d, lan_ip="10.0.0.1")
        main_stream = settings.stream_uri("10.0.0.1")
        # Nate listens in Bad (Chef) + Küche + Flur + Garten via the default device, Wohn is alone
        house = FakeHouse({"BAD": ["BAD", "KUECHE", "FLUR", "GARTEN"], "WOHN": ["WOHN"]}, {"BAD": main_stream})
        house.set_volume = lambda *_a, **_k: None

        def bridge(name):
            return SimpleNamespace(state=BridgeState(name), command=lambda *a, **k: asyncio.sleep(0), senders=[])

        router = PlaybackRouter(settings, house, FakeMuxer(), bridge("spotify"), bridge("youtube"), lambda: None)
        router.source, router._streaming_on, router.active_speaker = "youtube", "BAD", "BAD"
        router.bridges["youtube"].state.playing = True
        zones = ZoneManager(settings, house, FakeMuxer(), router, notify=lambda: None, spawn=False)
        router.zone_owner = zones.owns
        router.zone_release = zones.release
        await zones.sync()
        for z in zones.zones.values():
            z.spotify, z.youtube = bridge("spotify"), bridge("youtube")
        started = []

        async def start_queue_item(item, upcoming=None, yt=None, librespot=None, room=None):
            started.append((item["ref"], room))

        main_q = PlayQueue(d, lambda item: start_queue_item(item), router._pause_bridge, lambda: None)
        players = Players(settings, house, router, zones, main_q, SimpleNamespace(start_queue_item=start_queue_item),
                          lambda: None)

        # without "Nur hier" the Chef still changes the music of the whole group
        assert await players.prepare("BAD") is main_q
        assert router.has_others("BAD") and not router.has_others("WOHN")

        # "Nur Bad": Bad's own player, Bad leaves, the Chef role and the music stay with the others
        router.source, router._streaming_on, router.active_speaker = "youtube", "BAD", "BAD"
        bad = zones.zone_for_unit(["BAD"])
        q = await players.prepare("BAD", solo=True)
        assert q is bad.queue and not bad.keep_group
        await q.play_now([{"source": "youtube", "ref": "SONG_X", "title": "X"}])
        assert started[-1] == ("SONG_X", "Bad")
        bad.youtube.state.playing = True
        await zones.on_event(bad, "youtube", "playing")
        assert house.groups["BAD"].members == ["BAD"] and house.groups["BAD"].uri.endswith(bad.path), house.groups
        assert house.groups["KUECHE"].members == ["KUECHE", "FLUR", "GARTEN"]
        assert house.groups["KUECHE"].uri == main_stream and router.main_on() == "KUECHE"
        assert bad.borrowed == {"BAD": "KUECHE"}
        # Bad stops -> it goes back to the others (now as a room that plays along)
        await zones.end(bad, "test")
        assert "BAD" in house.groups["KUECHE"].members and router.main_on() == "KUECHE"

        # the whole group hears the Chef's own player -> "Nur hier" would cut them off: clear message
        router.source, router._streaming_on = None, None
        house.groups["WOHN"].members.append("FLUR")
        house.groups["KUECHE"].members.remove("FLUR")
        house.speakers["FLUR"].group = "WOHN"
        router.source, router._streaming_on, router.active_speaker = "youtube", "KUECHE", "KUECHE"
        wohn = zones.zone_for_unit(["WOHN"])
        q = await players.prepare("WOHN")
        assert q is wohn.queue and wohn.keep_group
        wohn.youtube.state.playing = True
        await zones.on_event(wohn, "youtube", "playing")
        try:
            await players.prepare("WOHN", solo=True)
            raise AssertionError("expected a readable error")
        except ValueError as exc:
            assert "Nur Wohn" in str(exc)

        # Sonos favorite with "Nur hier" in the Chef's room: only Küche leaves, the default device stays
        played = []

        async def fav(coord):
            played.append(coord)

        assert router.leads_group("KUECHE") and router.has_others("KUECHE")
        await router.play_native(fav, "KUECHE", solo=True)
        assert played == ["KUECHE"] and house.groups["KUECHE"].members == ["KUECHE"]
        assert set(house.groups["GARTEN"].members) == {"GARTEN", "BAD"} and router.main_on() == "GARTEN"

        # 2.21.1: a stopped group keeps an old zone address – it must not count as that zone's group
        # (live: music for "Dining Room + 9" went to Bedroom Nate's zone and took rooms along)
        house.groups["WOHN"].members.remove("FLUR")
        house.groups["FLUR"] = GroupState(id="FLUR", members=["FLUR"], transport="STOPPED", uri=f"x-rincon-mp3radio://10.0.0.1:8077{wohn.path}")
        house.speakers["FLUR"].group = "FLUR"
        assert zones.zone_for_group("WOHN") is wohn and zones.zone_for_group("FLUR") is None
        house.groups["FLUR"].transport = "PLAYING"  # really plays along after its Chef left
        assert zones.zone_for_group("FLUR") is wohn
        house.groups["FLUR"].transport = "PAUSED_PLAYBACK"
        assert zones.zone_for_group("FLUR") is wohn

        # 2.21.3: Wohn (own zone music) is switched into Küche's group -> its zone ends instead of playing
        # on to nobody (live: Dining Room showed „Bohemian Rhapsody läuft“ while Sonos was stopped)
        calls = []
        wohn.youtube.command = lambda action, *a, **k: calls.append(action) or asyncio.sleep(0)
        router.zone_joins = zones.room_joins
        assert wohn.active and wohn.coordinator == "WOHN"
        await router.set_member("KUECHE", "WOHN", True)
        assert not wohn.active and calls == ["pause"] and "WOHN" in house.groups["KUECHE"].members, calls
        assert zones.zone_for_group("KUECHE") is not wohn


async def _unjoin_s1():
    """2.12.2: S1 has no DelegateGroupCoordinationTo – a plain unjoin, Sonos picks the new Chef itself."""
    topo = {}  # uid -> coordinator

    class Zone:
        def __init__(self, uid):
            self.uid = uid

        def unjoin(self):
            old = topo[self.uid]
            topo[self.uid] = self.uid
            if old == self.uid:  # the Chef leaves: Sonos picks the alphabetically first remaining room
                rest = sorted(u for u, c in topo.items() if c == old and u != self.uid)
                for u in rest:
                    topo[u] = rest[0]

        @property
        def avTransport(self):
            raise AssertionError("2.12.2: DelegateGroupCoordinationTo must not be called (S1 hangs)")

    mgr = SonosManager(Settings(), on_change=lambda: None)
    mgr._after_topology_change = lambda: asyncio.sleep(0)

    async def poll():
        mgr.groups = {}
        for u, c in topo.items():
            mgr.speakers[u].group = c
            mgr.groups.setdefault(c, GroupState(id=c, members=[])).members.append(u)
        for g in mgr.groups.values():  # coordinator first, like the real poll
            g.members.sort(key=lambda u, g=g: u != g.id)

    mgr.poll = poll
    for u in ("KUECHE", "ANBAU", "BAD", "ZIMMER"):
        mgr.zones[u] = Zone(u)
        mgr.speakers[u] = SpeakerState(u, u.title(), "ip")
        topo[u] = "KUECHE"
    await poll()
    # the Chef leaves alone: Sonos picks ANBAU, which stays -> that is the new Chef
    assert await mgr.unjoin("KUECHE") == "ANBAU"
    assert topo == {"KUECHE": "KUECHE", "ANBAU": "ANBAU", "BAD": "ANBAU", "ZIMMER": "ANBAU"}
    # a Verbund (KUECHE + ANBAU) leaves, Sonos would make ANBAU the Chef -> it steps out too, BAD leads
    for u in topo:
        topo[u] = "KUECHE"
    await poll()
    assert await mgr.unjoin("KUECHE", avoid=("KUECHE", "ANBAU")) == "BAD"
    assert topo["BAD"] == "BAD" and topo["ZIMMER"] == "BAD" and topo["ANBAU"] == "ANBAU"
    # a room that only plays along: no Chef change
    assert await mgr.unjoin("ZIMMER") is None
    assert topo["ZIMMER"] == "ZIMMER" and topo["BAD"] == "BAD"
    # 3.0.1 "Musik mitnehmen" (live 24.12.): ANBAU leaves, right after it the Chef – the speakers show the change
    # late. ANBAU (the first room by name) must not be taken for the new Chef: the music stays with BAD.
    for u in topo:
        topo[u] = "KUECHE"
    await poll()
    late = {"polls": 0, "topo": None}
    real_unjoin = mgr.zones["ANBAU"].unjoin

    def unjoin_late():
        late.update(polls=2, topo=dict(topo))
        real_unjoin()

    async def poll_late():
        now = dict(topo)
        if late["polls"] > 0:
            late["polls"] -= 1
            topo.update(late["topo"])
        await poll()
        topo.update(now)

    mgr.zones["ANBAU"].unjoin = unjoin_late
    mgr.poll = poll_late
    assert await mgr.unjoin("ANBAU") is None
    assert mgr.speakers["ANBAU"].group == "ANBAU" and "ANBAU" not in mgr.groups["KUECHE"].members
    assert await mgr.unjoin("KUECHE") == "BAD"
    assert topo == {"KUECHE": "KUECHE", "ANBAU": "ANBAU", "BAD": "BAD", "ZIMMER": "BAD"}
    # somebody took ANBAU out with another app a moment ago: our own list still has it – look again first
    mgr.poll = poll
    for u in topo:
        topo[u] = "KUECHE"
    await poll()
    topo["ANBAU"] = "ANBAU"
    assert await mgr.unjoin("KUECHE") == "BAD"
    # a whole Verbund leaves: the next command already sees the group without it
    mgr.zones["ANBAU"] = Zone("ANBAU")
    mgr.zones["ANBAU"].join = lambda z: topo.update(ANBAU=topo[z.uid])
    mgr.zones["ZIMMER"].join = lambda z: topo.update(ZIMMER=topo[z.uid])
    for u in topo:
        topo[u] = "KUECHE"
    await poll()
    await mgr.set_group_members("ANBAU", ["ANBAU", "ZIMMER"])
    assert mgr.groups["KUECHE"].members == ["KUECHE", "BAD"], mgr.groups
    # 2.26.3: the Chef hands the group over but answers after our 4 s timeout -> no error, the new Chef is read
    import requests

    class SlowZone(Zone):
        def unjoin(self):
            super().unjoin()
            raise requests.exceptions.ReadTimeout("Read timed out. (read timeout=4.0)")

    for u in topo:
        topo[u] = "KUECHE"
    mgr.zones["KUECHE"] = SlowZone("KUECHE")
    await poll()
    assert await mgr.unjoin("KUECHE") == "ANBAU"
    assert topo["BAD"] == "ANBAU" and topo["KUECHE"] == "KUECHE"
    # 2.27.1: three rooms join at once, S1 answers too late for all of them and one never arrives
    # -> only that one is joined again, on its own
    mgr.REJOIN_WAIT = 0
    lost, tries = {"ZIMMER"}, []

    class LateZone(Zone):
        def join(self, master):
            tries.append(self.uid)
            first = tries.count(self.uid) == 1
            if self.uid in lost:
                lost.discard(self.uid)
            else:
                topo[self.uid] = master.uid
            if first:
                raise requests.exceptions.ReadTimeout("Read timed out. (read timeout=4.0)")

    for u in topo:
        topo[u] = u
        mgr.zones[u] = LateZone(u)
    await poll()
    newly = await mgr.set_group_members("KUECHE", ["KUECHE", "ANBAU", "BAD", "ZIMMER"], exact=False)
    assert sorted(newly) == ["ANBAU", "BAD", "ZIMMER"]
    assert all(c == "KUECHE" for c in topo.values()), topo
    assert sorted(tries) == ["ANBAU", "BAD", "ZIMMER", "ZIMMER"], tries


def test_verbund_plan_name_only():
    """2.17: a Verbund can show only its name in the floor plan; scenes never do."""
    with tempfile.TemporaryDirectory() as d:
        st = SceneStore(d)
        v = st.create({"name": "Wohnzimmer", "verbund": True, "members": ["A", "B"], "plan_name_only": True})
        assert v["plan_name_only"] is True
        assert st.update(v["id"], {"plan_name_only": False})["plan_name_only"] is False
        assert SceneStore(d).get(v["id"])["plan_name_only"] is False, "persisted"
        sc = st.create({"name": "Party", "members": ["C"], "plan_name_only": True})
        assert sc["plan_name_only"] is False
        old = st.create({"name": "Alt", "verbund": True, "members": ["D"]})
        assert old["plan_name_only"] is False


def test_household():
    """2.18: YouTube profiles become users (same id), users by name only, YouTube optional; feature switches."""
    import json as _json
    from app.household import Features, Users
    from app.music import YtProfiles

    with tempfile.TemporaryDirectory() as d:
        yt = YtProfiles(d)
        yt._write([{"id": "nate", "name": "Nate", "account": "x"}, {"id": "dad", "name": "Dad", "greet": "Oli", "account": "y"}])
        u = Users(d, yt.list)
        assert [(x["id"], x["name"], x["yt"]) for x in u.list()] == [("nate", "Nate", "nate"), ("dad", "Oli", "dad")], u.list()
        lena = u.add(" Lena ")
        assert lena["name"] == "Lena" and lena["yt"] is None and lena["id"].startswith("lena-")
        for bad in ("", "  ", "lena"):
            try:
                u.add(bad)
                raise AssertionError(f"{bad!r} must fail")
            except ValueError:
                pass
        try:
            u.add("Tim", yt="nope")
            raise AssertionError("unknown YouTube profile must fail")
        except ValueError:
            pass
        assert u.update(lena["id"], {"yt": "nate"})["yt"] == "nate"
        assert u.update(lena["id"], {"name": "Lena M.", "yt": ""}) == {**lena, "name": "Lena M.", "yt": None}
        assert Users(d, yt.list).list()[2]["name"] == "Lena M.", "persisted, no second migration"
        yt._write([p for p in yt.list() if p["id"] != "dad"])
        assert u.list()[1]["yt"] is None, "deleted profile unlinks, the person stays"
        # a profile added later in the YouTube tab becomes a person, an existing name is linked instead
        u.ensure_for_profile({"id": "tim1", "name": "Tim"})
        u.add("Mia")
        u.ensure_for_profile({"id": "mia1", "name": "Mia"})
        names = {x["name"]: x["yt"] for x in u.items}
        assert names["Tim"] == "tim1" and names["Mia"] == "mia1" and len(u.items) == 5, u.items
        u.delete(lena["id"])
        assert all(x["id"] != lena["id"] for x in u.list())
        # no profiles at all -> no users file, the household starts empty
        with tempfile.TemporaryDirectory() as d2:
            assert Users(d2, lambda: []).list() == [] and not (Path(d2) / "users.json").exists()

        f = Features(d)
        assert all(f.state().values()) and f.enabled("youtube")
        assert f.set("youtube", False)["youtube"] is False
        assert _json.loads((Path(d) / "features.json").read_text(encoding="utf-8")) == {"youtube": False}
        assert Features(d).enabled("youtube") is False and Features(d).enabled("spotify")
        assert f.set("youtube", True)["youtube"] is True
        try:
            f.set("nope", False)
            raise AssertionError("unknown feature must fail")
        except KeyError:
            pass
        assert [x["id"] for x in f.catalog()][:2] == ["spotify", "youtube"]
    print("household (2.18) ok")


async def _two_systems():
    """2.27.4 / 2.28.1 / 2.29: a Sonos system next to the main one (S2 home theater next to S1) – found every time,
    its speakers are rooms of their own (groups read from their own system), never grouped with the main system."""
    import app.sonos as sonos_mod
    from app.sonos import main_household, system_of

    assert system_of("11.16.2") == "S1" and system_of("16.4") == "S2" and system_of("") == ""
    assert main_household({"a": "S1", "b": "S1", "c": "S2"}) == "S1"
    assert main_household({"a": "S1", "c": "S2"}, previous="S2") == "S2"  # a tie keeps the old one
    assert main_household({"a": "", "b": ""}, previous="X") == "X"

    class Props:
        def __init__(self, z):
            self.z = z

        def GetHouseholdID(self):
            if self.z.hh is None:
                raise OSError("no answer")
            return {"CurrentHouseholdID": self.z.hh}

    class Group:
        def __init__(self, coordinator):
            self.coordinator, self.members = coordinator, set()

    joins = []

    class Zone:
        def __init__(self, uid, ip, hh, name, model="Sonos Play:5", ver="11.16.2"):
            self.uid, self.ip_address, self.hh, self.player_name = uid, ip, hh, name
            self.model, self.ver = model, ver
            self.deviceProperties = Props(self)
            self.is_soundbar = False
            self.volume, self.mute, self.coord = 10, False, self
            self.broken = False

        def get_speaker_info(self, refresh=False):
            return {"model_name": self.model, "display_version": self.ver}

        @property
        def visible_zones(self):
            return {z for z in net if z.hh == self.hh}

        @property
        def all_groups(self):  # like SoCo: the groups of THIS speaker's Sonos system only
            if self.broken:
                raise OSError("no answer")
            out = {}
            for z in net:
                if z.hh == self.hh:
                    out.setdefault(z.coord.uid, Group(z.coord)).members.add(z)
            return list(out.values())

        def join(self, coord):
            joins.append((self.uid, coord.uid))
            self.coord = coord

        def unjoin(self):
            self.coord = self

        def get_current_transport_info(self):
            return {"current_transport_state": "STOPPED"}

        def get_current_track_info(self):
            return {}

        def get_current_media_info(self):
            return {}

    s1 = [Zone(f"S1_{i}", f"10.0.0.{i}", "Sonos_S1", f"Raum {i}") for i in range(1, 4)]
    one_sl = Zone("SL", "10.0.0.9", "Sonos_S2", "Heimkino", "Sonos Playbase", "17.2")
    ALL = {"S1_1", "S1_2", "S1_3", "SL"}
    net = {one_sl, *s1}
    by_ip = {z.ip_address: z for z in net}
    heard = set(net)  # who answers the SSDP search this round (2.28.1: all of them, not only the first)
    old = (sonos_mod.ssdp_search, sonos_mod.soco.SoCo, sonos_mod.soco.discover)
    sonos_mod.ssdp_search = lambda *_a, **_k: {z.ip_address: z.hh or "" for z in heard if z in net}
    sonos_mod.soco.SoCo = lambda ip: by_ip[ip]

    def first_only(**_kw):
        raise AssertionError("SoCo's discover (first answering system only) is only the fallback")

    sonos_mod.soco.discover = first_only
    try:
        mgr = SonosManager(Settings(), on_change=lambda: None)
        await mgr.discover()
        assert set(mgr.zones) == ALL and set(mgr.speakers) == ALL and not mgr.foreign
        assert next(iter(mgr.zones)) != "SL"  # favorites come from the main system
        assert mgr.household == "Sonos_S1"
        sl = mgr.speakers["SL"]
        assert (sl.separate, sl.system, sl.model, sl.household) == (True, "S2", "Sonos Playbase", "Sonos_S2")
        assert not mgr.speakers["S1_1"].separate and mgr.speakers["S1_1"].system == "S1"
        assert sl.as_dict()["separate"] is True and sl.as_dict()["system"] == "S2"
        # 2.29: the groups of both systems are read, each from its own system
        await mgr.poll()
        assert set(mgr.groups) == ALL and mgr.groups["SL"].members == ["SL"] and sl.group == "SL"
        # grouping: S1 with S1 yes, S1 with S2 never (Sonos itself refuses)
        for a, b in (("SL", "S1_1"), ("S1_1", "SL")):
            try:
                await mgr.join(a, b)
                raise AssertionError("S1 and S2 must not be grouped")
            except ValueError as e:
                assert "anderen Sonos-System" in str(e)
        assert not joins
        await mgr.join("S1_2", "S1_1")
        assert joins == [("S1_2", "S1_1")]
        await mgr.group_all("S1_1")  # "alle Räume" = all rooms of that system
        assert ("SL", "S1_1") not in joins and ("S1_3", "S1_1") in joins
        await mgr.poll()
        assert sorted(mgr.groups["S1_1"].members) == ["S1_1", "S1_2", "S1_3"] and "SL" in mgr.groups
        for z in s1[1:]:
            z.unjoin()
        await mgr.poll()
        joins.clear()
        await mgr.set_group_members("S1_1", ["S1_2", "SL"], exact=True)  # a Verbund never pulls S2 in
        assert joins == [("S1_2", "S1_1")]
        s1[1].unjoin()
        # the other system does not answer the group question -> its last groups stay, the main one is fine
        one_sl.broken = True
        await mgr.poll()
        assert "SL" in mgr.groups and "S1_1" in mgr.groups
        one_sl.broken = False
        # 2.28.1 (live bug): only the S2 speaker's answer arrives -> the S1 rooms must stay (asked directly)
        heard = {one_sl}
        for _ in range(2):
            await mgr.discover()
            assert set(mgr.zones) == ALL and mgr.household == "Sonos_S1", mgr.zones
            assert mgr.speakers["SL"].separate and not mgr.speakers["S1_1"].separate
        # ... and only the S1 answers arrive -> the home theater stays (asked directly)
        heard = set(s1)
        await mgr.discover()
        assert set(mgr.zones) == ALL
        # ... and it is really gone (unplugged) -> its room disappears
        net.discard(one_sl)
        await mgr.discover()
        assert set(mgr.zones) == ALL - {"SL"} and "SL" not in mgr.speakers
        net.add(one_sl)
        heard = set(net)
        await mgr.discover()
        assert mgr.speakers["SL"].separate
        # a speaker that does not answer the household question stays a room of its system
        s1[0].hh = None
        await mgr.discover()
        assert "S1_1" in mgr.zones and not mgr.speakers["S1_1"].separate
        s1[0].hh = "Sonos_S1"
        # the speaker is moved into the S1 system (downgrade) -> a normal room, system read again
        one_sl.hh, one_sl.ver = "Sonos_S1", "11.16.2"
        await mgr.discover()
        sl = mgr.speakers["SL"]
        assert (sl.separate, sl.system, sl.household) == (False, "S1", "Sonos_S1")
        await mgr.join("SL", "S1_1")
        assert joins[-1] == ("SL", "S1_1")
        one_sl.unjoin()
        # only the S2 speaker answers at first -> it is "the" system; once the S1 ones answer, they win
        one_sl.hh, one_sl.ver = "Sonos_S2", "17.2"
        mgr2 = SonosManager(Settings(), on_change=lambda: None)
        net.clear()
        net.add(one_sl)
        await mgr2.discover()
        assert set(mgr2.zones) == {"SL"} and not mgr2.speakers["SL"].separate
        net.update(s1)
        await mgr2.discover()
        assert set(mgr2.zones) == ALL and mgr2.household == "Sonos_S1" and next(iter(mgr2.zones)) != "SL"
        assert mgr2.speakers["SL"].separate and not mgr2.speakers["S1_1"].separate
        # the S2 speaker answers first after a restart -> still the S1 system is the main one (all answers count)
        mgr3 = SonosManager(Settings(), on_change=lambda: None)
        await mgr3.discover()
        assert set(mgr3.zones) == ALL and mgr3.household == "Sonos_S1" and mgr3.speakers["SL"].separate
        mgr2.executor.shutdown(wait=False)
        mgr3.executor.shutdown(wait=False)
    finally:
        sonos_mod.ssdp_search, sonos_mod.soco.SoCo, sonos_mod.soco.discover = old
        mgr.executor.shutdown(wait=False)
    print("two Sonos systems: home theater = own room (2.29) ok")

async def _links():
    """2.29: a room of the other Sonos system plays along through SonosPulse – and the TV always comes first."""
    import time
    from app.links import STOP_AFTER_S, SystemLinks
    from app.sonos import TvPlaying, is_tv_uri

    assert is_tv_uri("x-sonos-htastream:RINCON_X:spdif") and not is_tv_uri("x-rincon-mp3radio://h:8090/a.mp3")
    calls = []

    class FS:
        with_delay = staticmethod(SonosManager.with_delay)

        def __init__(self):
            self.speakers = {"BAD": SpeakerState("BAD", "Bad", "1", volume=30, group="BAD"),
                             "HK": SpeakerState("HK", "Heimkino", "2", volume=10, group="HK")}
            self.groups = {"BAD": GroupState("BAD", ["BAD"]), "HK": GroupState("HK", ["HK"])}
            self.hh = {"BAD": "S1", "HK": "S2"}

        def same_system(self, a, b):
            return self.hh[a] == self.hh[b]

        def tv_on(self, uid):
            g = self.groups[self.speakers[uid].group]
            return is_tv_uri(g.uri) and g.transport == "PLAYING"

        async def tv_now(self, uid):
            return self.tv_on(uid)

        async def refuse_tv(self, uid):
            if self.tv_on(uid):
                raise TvPlaying("tv")

        def group_volume(self, c):
            return max(self.speakers[u].volume for u in self.groups[c].members)

        def set_volume(self, u, v):
            calls.append(("vol", u, v))
            self.speakers[u].volume = v

        def set_group_volume(self, c, v):
            calls.append(("gvol", c, v))

        async def set_mute(self, u, m):
            calls.append(("mute", u, m))
            self.speakers[u].muted = m

        async def play_guest(self, c, uri):
            if self.tv_on(c):
                raise TvPlaying("tv")
            calls.append(("play", c, uri))
            self.groups[c].uri, self.groups[c].transport = uri, "PLAYING"
            return "started"

        async def stop_if_uri(self, c, marker):
            g = self.groups[c]
            if marker in g.uri:
                calls.append(("stop", c))
                g.transport = "STOPPED"
                return True
            return False

        async def restream(self, c, marker, delay):
            calls.append(("restream", c, delay))
            return True

        def stream_delay(self, _c):
            return 0

    with tempfile.TemporaryDirectory() as d:
        st = Settings()
        st.data_dir = d
        son = FS()
        L = SystemLinks(st, son, None, lambda: None)
        URI = f"x-rincon-mp3radio://http://10.0.0.5:{st.stream_port}/zone/r-bad.mp3"
        # linked while nothing plays -> waits, sends nothing
        await L.link("HK", "BAD")
        assert L.linked_to("HK") == "BAD" and L.status["HK"] == "waiting" and not calls
        # the group plays SonosPulse -> the home theater gets the same stream at the group's volume
        son.groups["BAD"].uri, son.groups["BAD"].transport = URI, "PLAYING"
        await L.tick()
        assert ("play", "HK", URI) in calls and son.speakers["HK"].volume == 30, calls
        await L.tick()
        assert L.status["HK"] == "playing"
        # the group gets louder -> the home theater follows
        son.speakers["BAD"].volume = 40
        calls.clear()
        await L.tick()
        assert ("vol", "HK", 40) in calls
        # turned down on its own -> that is the new balance, kept when the group changes
        L._sent["HK"] = (40, time.monotonic() - 10)
        son.speakers["HK"].volume = 20
        await L.tick()
        assert L.ratios["HK"] == 0.5
        son.speakers["BAD"].volume = 60
        L._sent["HK"] = (20, time.monotonic() - 10)
        calls.clear()
        await L.tick()
        assert ("vol", "HK", 30) in calls
        # Gleichlauf: 300 ms later -> the stream starts again with that delay; -200 -> the group waits instead
        calls.clear()
        await L.set_offset("HK", 300)
        assert ("play", "HK", URI + "?delay=300") in calls
        calls.clear()
        await L.set_offset("HK", -200)
        assert ("restream", "BAD", 200) in calls and L.host_delay("BAD") == 200
        await L.set_offset("HK", 300)
        data = {"groups": [{"id": "BAD"}, {"id": "HK"}]}
        L.augment(data)
        assert data["groups"][0]["linked"] == ["HK"] and data["groups"][1]["linked"] == []
        assert data["links"][0]["offset_ms"] == 300 and data["links"][0]["status"] in ("playing", "starting")
        # THE TV PLAYS -> nothing at all from SonosPulse: no music, no stop, no volume – whatever the group does
        son.groups["HK"].uri, son.groups["HK"].transport = "x-sonos-htastream:RINCON_HK:spdif", "PLAYING"
        calls.clear()
        son.speakers["BAD"].volume = 80
        son.groups["BAD"].uri = URI.replace("r-bad", "r-other")
        for _ in range(3):
            await L.tick()
        assert not calls and L.status["HK"] == "tv"
        son.groups["BAD"].transport = "STOPPED"
        L._lost["HK"] = time.monotonic() - 99
        await L.tick()
        assert not calls  # the music ends while the TV plays -> the TV is not stopped
        assert not await L.unlink("NOPE")
        # TV off, the group plays again -> it plays along again by itself
        son.groups["HK"].transport = "STOPPED"
        son.groups["BAD"].transport = "PLAYING"
        await L.tick()
        assert calls and calls[-1][0] == "play"
        # the group's music ends -> the guest stops after a few seconds
        son.groups["BAD"].transport = "STOPPED"
        calls.clear()
        await L.tick()
        assert not calls
        L._lost["HK"] -= STOP_AFTER_S + 1
        await L.tick()
        assert ("stop", "HK") in calls
        # 2.29.4: muted on its own before the muted group starts -> SonosPulse leaves its mute alone at the end
        son.speakers["BAD"].muted = son.speakers["HK"].muted = True
        son.groups["BAD"].transport = "PLAYING"
        L._want.pop("HK", None)
        await L.tick()
        assert "HK" not in L._we_muted
        son.groups["BAD"].transport = "STOPPED"
        await L.tick()
        L._lost["HK"] -= STOP_AFTER_S + 1
        calls.clear()
        await L.tick()
        assert ("stop", "HK") in calls and ("mute", "HK", False) not in calls and son.speakers["HK"].muted
        son.speakers["BAD"].muted = son.speakers["HK"].muted = False
        # taken out: stops our stream, the link is gone; offset and balance are remembered
        son.groups["BAD"].transport = "PLAYING"
        await L.tick()
        calls.clear()
        assert await L.unlink("HK") and ("stop", "HK") in calls and not L.links
        L2 = SystemLinks(st, son, None, lambda: None)
        assert not L2.links and L2.offsets["HK"] == 300 and L2.ratios["HK"] == 0.5
        # taken out while the TV plays -> the TV is never stopped
        await L.link("HK", "BAD")
        await L.tick()
        son.groups["HK"].uri, son.groups["HK"].transport = "x-sonos-htastream:RINCON_HK:spdif", "PLAYING"
        calls.clear()
        await L.unlink("HK")
        assert not [c for c in calls if c[0] == "stop"]
        # the same Sonos system -> normal grouping, no link
        son.hh["HK"] = "S1"
        try:
            await L.link("HK", "BAD")
            raise AssertionError("same system must group normally")
        except ValueError:
            pass
    # the Sonos side itself: while the TV plays, no stream, no favorite, no pause / next from SonosPulse at all
    tv = "x-sonos-htastream:RINCON_HK:spdif"

    class TvZone:
        uid, ip_address = "HK", "2"

        def get_current_track_info(self):
            return {"uri": tv}

        def get_current_media_info(self):
            return {}

        def get_current_transport_info(self):
            return {"current_transport_state": "PLAYING"}

        def _never(self, *_a, **_k):
            raise AssertionError("SonosPulse must never cut into the TV")

        play_uri = play = pause = stop = next = _never

    mgr = SonosManager(Settings(), on_change=lambda: None)
    mgr.zones = {"HK": TvZone()}
    mgr.speakers = {"HK": SpeakerState("HK", "Heimkino", "2", group="HK")}
    mgr.groups = {"HK": GroupState("HK", ["HK"], transport="PLAYING", uri=tv)}
    mgr._fav_objects = {"f": object()}
    try:
        for job in (lambda: mgr.play_stream("HK", "x-rincon-mp3radio://h:8090/s.mp3", "/s.mp3"),
                    lambda: mgr.play_guest("HK", "x-rincon-mp3radio://h:8090/s.mp3"),
                    lambda: mgr.transport("HK", "pause"), lambda: mgr.transport("HK", "next"),
                    lambda: mgr.play_favorite("HK", "f")):
            try:
                await job()
                raise AssertionError("TV must block it")
            except TvPlaying as e:
                assert "Fernseher" in str(e)
        assert mgr.tv_on("HK")
        mgr.groups["HK"].transport = "STOPPED"  # TV off: the Sonos is free again
        assert not mgr.tv_on("HK")
    finally:
        mgr.executor.shutdown(wait=False)
    # 2.29.1: the TV is shown as „Fernseher“ and is no music (recap, playing along)
    from app.diary import group_listening
    st = {"speakers": [{"uid": "HK", "name": "Heimkino", "volume": 20}],
          "groups": [{"id": "HK", "members": ["HK"], "transport": "PLAYING",
                      "track": {"title": "Fernseher", "tv": True}}]}
    assert group_listening(st) == []
    st["groups"][0]["track"] = {"title": "Song"}
    assert group_listening(st)[0]["title"] == "Song"
    print("rooms of two Sonos systems play together, TV first (2.29) ok")


async def _tv_room():
    """3.0.2: a room whose TV plays stays exactly as it is, on every way – without the TV it joins as loud as the rest."""
    import time
    from types import SimpleNamespace

    from app import sonos as sonos_mod
    from app.links import SystemLinks
    from app.router import PlaybackRouter
    from app.sonos import TvPlaying

    TV = "x-sonos-htastream:RINCON_X:spdif"
    PCM, SILENT, SILENT2, NO_INPUT, NOT_CONNECTED = 33554434, 33554454, 22, 21, 0
    topo, wrote = {}, []  # uid -> coordinator; everything SonosPulse changes at a speaker

    class Zone:
        ip_address = "ip"
        play_mode = "NORMAL"

        def __init__(self, uid):
            self.uid, self.uri, self.state, self.code, self.vol = uid, "", "STOPPED", NO_INPUT, 10
            self.deviceProperties = SimpleNamespace(GetZoneInfo=self._info)

        def _info(self):
            if self.code is None:
                raise OSError("timeout")
            return {"HTAudioIn": str(self.code)}

        def join(self, master):
            wrote.append(("join", self.uid, master.uid))
            topo[self.uid] = topo[master.uid]

        def unjoin(self):
            wrote.append(("unjoin", self.uid))
            topo[self.uid] = self.uid

        def get_current_track_info(self):
            return {"uri": self.uri, "title": "RINCON_X" if self.uri == TV else "Song"}

        def get_current_media_info(self):
            return {}

        def get_current_transport_info(self):
            return {"current_transport_state": self.state}

        def play_uri(self, uri, title=""):
            wrote.append(("play", self.uid, uri))
            self.uri, self.state = uri, "PLAYING"

        def stop(self):
            wrote.append(("stop", self.uid))
            self.state = "STOPPED"

        volume = property(lambda self: self.vol)
        mute = False

        @property
        def all_groups(self):
            mine = [u for u in topo if hh[u] == hh[self.uid]]
            return [SimpleNamespace(coordinator=zones[c], members=[zones[u] for u in mine if topo[u] == c])
                    for c in mine if topo[c] == c]

    hh = {"BAD": "S1", "KUECHE": "S1", "BAR": "S1", "HK": "S2"}  # BAR / HK: soundbars with a TV
    zones = {u: Zone(u) for u in hh}
    topo.update({u: u for u in hh})

    with tempfile.TemporaryDirectory() as d:
        st = Settings(data_dir=d, lan_ip="10.0.0.1")
        mgr = SonosManager(st, on_change=lambda: None)
        mgr.zones, mgr.household, mgr.household_of = dict(zones), "S1", dict(hh)
        mgr.speakers = {u: SpeakerState(u, u.title(), "ip", volume=10, group=u, is_soundbar=u in ("BAR", "HK")) for u in hh}
        mgr._after_topology_change = mgr.poll

        def submit(uid, value):
            wrote.append(("vol", uid, value))
            zones[uid].vol = value

        mgr.volume = SimpleNamespace(submit=submit, busy=lambda _u: False)
        links = SystemLinks(st, mgr, None, lambda: None)
        bridge = SimpleNamespace(state=SimpleNamespace(playing=False, loading=False), senders=[])
        router = PlaybackRouter(st, mgr, FakeMuxer(), bridge, bridge, lambda: None)
        router.links, router.active_speaker = links, "BAD"
        ended = []

        async def zone_joins(uid, _coord):
            ended.append(uid)

        router.zone_joins = zone_joins

        def tv(uid, code=PCM):
            zones[uid].uri, zones[uid].state, zones[uid].code = TV, "PLAYING", code

        def touched(uid):
            return [w for w in wrote if w[1] == uid]

        async def refused(job):
            try:
                await job
            except TvPlaying as e:
                assert "Fernseher" in str(e)
                return True
            return False

        def reset():
            wrote.clear()
            ended.clear()

        try:
            await mgr.poll()
            # 1. what counts as "the TV plays": sound and silence (a film on pause) do, unreadable does too
            for code in (PCM, SILENT, SILENT2, 59, None):
                tv("HK", code)
                mgr._tv_silent["HK"] = time.monotonic() - 9999
                await mgr.poll()
                assert mgr.tv_on("HK") and await mgr.tv_now("HK"), code
                assert mgr.groups["HK"].track["tv"] is True and mgr.groups["HK"].track["title"] == "Fernseher"
            # no signal at all: the TV is off – but only after a while (it may just be starting)
            for code in (NO_INPUT, NOT_CONNECTED):
                tv("HK", PCM)
                await mgr.poll()
                zones["HK"].code = code
                await mgr.poll()
                assert mgr.tv_on("HK"), "just now without a signal: still the TV"
                mgr._tv_silent["HK"] -= sonos_mod.TV_OFF_AFTER_S + 1
                await mgr.poll()
                assert not mgr.tv_on("HK") and not await mgr.tv_now("HK")
                g = mgr.groups["HK"]
                assert g.transport == "STOPPED" and g.track["tv"] is False and not g.track["title"], g
                zones["HK"].code = PCM  # the TV goes on again -> at once the TV
                assert await mgr.tv_now("HK")

            # 2. adding a room whose TV plays: nothing happens at all, the other rooms play on
            URI = st.stream_uri("10.0.0.1")
            zones["BAD"].uri, zones["BAD"].state, zones["BAD"].vol = URI, "PLAYING", 30
            for uid in ("HK", "BAR"):  # the other Sonos system / the same one
                tv(uid)
                await mgr.poll()
                reset()
                assert await refused(router.set_member("BAD", uid, True))
                assert not wrote and not ended and topo[uid] == uid and not links.links, (uid, wrote)
                assert await refused(mgr.join("BAR", "BAD")) if uid == "BAR" else True
                # the TV went on after the last poll: read fresh, still nothing happens
                zones[uid].state = "STOPPED"
                await mgr.poll()
                tv(uid)
                assert not mgr.tv_on(uid) and await refused(router.set_member("BAD", uid, True)) and not wrote and not ended
            await mgr.poll()

            # 3. "everywhere": everybody comes, only the two TVs stay as they are
            reset()
            await router.group_all("BAD")
            assert topo == {"BAD": "BAD", "KUECHE": "BAD", "BAR": "BAR", "HK": "HK"} and not links.links, topo
            assert ("vol", "KUECHE", 30) in wrote and not touched("HK") and not touched("BAR"), wrote

            # 4. scenes: a TV room is left out, keeps its volume – and is no leader for others
            sc = router.scenes.create({"name": "Abend", "members": ["BAD", "BAR"], "coordinator": "BAD",
                                       "volumes": {"BAD": 12, "BAR": 12, "HK": 12}})
            reset()
            await router.apply_scene(sc["id"])
            assert ("vol", "BAD", 12) in wrote and not touched("BAR") and not touched("HK") and topo["BAR"] == "BAR", wrote
            await router.scene_volume(sc["id"], 24)
            assert ("vol", "BAD", 24) in wrote and not touched("BAR"), wrote
            led = router.scenes.create({"name": "Kino", "members": ["BAR", "BAD"], "coordinator": "BAR"})
            reset()
            assert await refused(router.apply_scene(led["id"])) and not wrote
            # rooms that hear the TV together may still leave together
            topo["KUECHE"] = "BAR"
            await mgr.poll()
            assert mgr.tv_on("KUECHE")
            await mgr.set_group_members("BAR", ["BAR", "KUECHE"])
            assert topo["KUECHE"] == "BAR"

            # 5. the TV is off, only its input is still selected -> it joins, exactly as loud as the group
            topo["KUECHE"] = "KUECHE"
            links.ratios["HK"] = 0.0  # its old balance: silent
            zones["HK"].code, zones["BAD"].vol = NOT_CONNECTED, 24
            await mgr.poll()
            mgr._tv_silent["HK"] -= sonos_mod.TV_OFF_AFTER_S + 1
            await mgr.poll()
            reset()
            await router.set_member("BAD", "HK", True)
            assert ended == ["HK"] and links.ratios["HK"] == 1.0 and zones["HK"].vol == 24, wrote
            assert ("play", "HK", URI) in wrote
            await mgr.poll()
            await links.tick()
            assert links.status["HK"] == "playing"
            # "everywhere" brings a room back to the group's volume even if it plays along already
            links.ratios["HK"], zones["HK"].vol = 0.0, 0
            links._sent["HK"] = (0, time.monotonic())
            await mgr.poll()
            await router.group_all("BAD")
            assert links.ratios["HK"] == 1.0 and zones["HK"].vol == 24

            # 6. it plays along, then somebody switches the TV on: louder music does not reach it, not even
            # in the seconds before the next poll
            await mgr.poll()
            await links.tick()
            tv("HK")
            zones["BAD"].vol = mgr.speakers["BAD"].volume = 50
            links._sent.pop("HK", None)
            reset()
            await links.tick()
            assert not touched("HK"), wrote
            # 3.0.3: the Playbase fades the TV in (10 -> 0 -> 10) and the poll catches the 0 – that is no new balance
            mgr.speakers["HK"].volume, links._sent["HK"] = 0, (24, time.monotonic() - 60)
            await links.tick()
            assert links.ratios["HK"] == 1.0 and not touched("HK"), links.ratios
            links._want.pop("HK", None)
            mgr.groups["HK"].uri = ""  # our picture is old: it thinks the stream has to be started again
            await links.tick()
            assert not touched("HK"), wrote
            await mgr.poll()
            await links.tick()
            assert links.status["HK"] == "tv"
            assert await refused(router.set_member("BAD", "HK", True))
            await router.group_all("BAD")
            assert not touched("HK") and links.links == {"HK": "BAD"}
            await router.set_member("BAD", "HK", False)  # taking it out is fine – the TV plays on
            assert not touched("HK") and not links.links and zones["HK"].state == "PLAYING"
        finally:
            mgr.executor.shutdown(wait=False)
    print("TV plays: the room stays as it is, else as loud as the rest (3.0.2) ok")


def test_zone_ports():
    """2.19: a zone never gets Home Assistant's port 8123 (DIAL 8110 + 13) or a port taken on the host."""
    from app.zones import DIAL_PORT_BASE, RESERVED_PORTS, pick_port_index

    used = set(range(13))
    assert pick_port_index(used, RESERVED_PORTS, free=lambda p: True) == 14, "13 = 8123 is skipped"
    assert DIAL_PORT_BASE + 14 not in RESERVED_PORTS
    busy = {DIAL_PORT_BASE + 14}
    assert pick_port_index(used, RESERVED_PORTS, free=lambda p: p not in busy) == 15, "taken on the host"
    assert pick_port_index(set(), RESERVED_PORTS, free=lambda p: True) == 0
    print("zone ports (2.19) ok")


def test_play_mode():
    """2.20: Sonos' own shuffle / repeat – keeps the other half, only for the Sonos queue."""
    from app.sonos import GroupState, SonosManager

    class Zone:
        play_mode = "NORMAL"

    z = Zone()
    mgr = SonosManager(Settings(), on_change=lambda: None)
    mgr.zones["K"] = z
    mgr.groups["K"] = GroupState(id="K", members=["K"], play_mode="REPEAT_ALL")
    assert asyncio.run(mgr.set_play_mode("K", shuffle=True)) == "SHUFFLE" and z.play_mode == "SHUFFLE"
    assert asyncio.run(mgr.set_play_mode("K", repeat="one")) == "SHUFFLE_REPEAT_ONE"
    assert asyncio.run(mgr.set_play_mode("K", shuffle=False, repeat="off")) == "NORMAL"
    assert mgr.groups["K"].play_mode == "NORMAL"
    try:
        asyncio.run(mgr.set_play_mode("K", repeat="always"))
        raise AssertionError("unknown repeat mode must fail")
    except ValueError:
        pass
    print("play mode (2.20) ok")


def test_yt_search_items():
    """2.19: YouTube artists (both shapes), song length and upload marker in search results."""
    from app.music import MusicService

    top = MusicService._yt_item({"category": "Top result", "resultType": "artist",
                                 "artists": [{"name": "Danger Dan", "id": "UCx"}], "thumbnails": [{"url": "a", "width": 60}]})
    assert top == {"service": "youtube", "kind": "artist", "id": "UCx", "title": "Danger Dan", "subtitle": "Künstler", "cover": "a"}
    lst = MusicService._yt_item({"resultType": "artist", "artist": "Antilopen Gang", "browseId": "UCy", "thumbnails": []})
    assert lst["id"] == "UCy" and lst["title"] == "Antilopen Gang"
    assert MusicService._yt_item({"resultType": "artist"}) is None
    song = MusicService._yt_item({"resultType": "song", "videoId": "v1", "title": "Keine Angst",
                                  "artists": [{"name": "Danger Dan"}], "duration_seconds": 228})
    assert song["duration"] == 228.0 and "video" not in song
    ugc = MusicService._yt_item({"resultType": "video", "videoId": "v2", "title": "x", "videoType": "MUSIC_VIDEO_TYPE_UGC"})
    assert ugc["video"] == "ugc"
    from app.music import _thumb
    big = _thumb([{"url": "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj", "width": 60},
                  {"url": "https://lh3.googleusercontent.com/abc=w120-h120-l90-rj", "width": 120}])
    assert big == "https://lh3.googleusercontent.com/abc=w544-h544-l90-rj", big
    assert _thumb([{"url": "https://i.ytimg.com/vi/x/hqdefault.jpg", "width": 120}]) == "https://i.ytimg.com/vi/x/hqdefault.jpg"
    assert _thumb([{"url": "https://lh3.googleusercontent.com/abc=w544-h544", "width": 544}]).endswith("=w544-h544")
    print("yt search items (2.19) ok")


def test_diary_recap():
    """2.21: a song counts after 30 s, a short pause does not count it twice, the user who started it owns it."""
    import json
    import tempfile
    from app.diary import Diary, default_month, group_listening
    from datetime import datetime

    with tempfile.TemporaryDirectory() as d:
        di = Diary(d)
        t0 = datetime(2026, 11, 14, 20, 0).timestamp()
        di.claim("G1", "nate", now=t0)
        song = {"coord": "G1", "title": "Song A", "artist": "Band X & Band Y", "cover": "c.jpg", "rooms": ["Wohnzimmer", "Küche"]}
        for i in range(0, 130, 10):  # 2 min of Song A
            di.observe([song], now=t0 + i)
        di.observe([], now=t0 + 140)  # pause …
        di.observe([song], now=t0 + 300)  # … and on again (same listen)
        di.observe([song], now=t0 + 310)
        di.observe([{**song, "title": "Song B"}], now=t0 + 320)  # next song, only 20 s
        di.observe([{**song, "title": "Song C"}], now=t0 + 340)
        di.observe([], now=t0 + 2000)  # long silence -> flush
        r = di.recap("2026-11")
        assert r["plays"] == 1, r  # Song B too short, Song C 0 s
        assert r["top_songs"][0]["title"] == "Song A" and r["top_songs"][0]["plays"] == 1
        assert r["minutes"] == 2 and r["users"] == ["nate"], r
        assert [a["name"] for a in r["top_artists"]] == ["Band X", "Band Y"]
        assert {x["name"] for x in r["rooms"]} == {"Wohnzimmer", "Küche"}
        assert r["hours"][20] == 2 and r["weekdays"][5] == 2  # Saturday evening
        assert di.recap("2026-11", "someone")["plays"] == 0
        assert di.months() == ["2026-11"]
        # 2.29.4: the TV, written before 2.29.1 with the soundbar's device id as title, is no song in the recap
        with open(Path(d) / "diary" / "2026-11.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"t": int(t0), "d": 250, "title": "RINCON_B8E93742116F01400", "artist": "",
                                "rooms": ["Media Room"]}) + "\n")
        assert di.recap("2026-11")["plays"] == 1 and di.recap("2026-11")["minutes"] == 2
        try:
            di.recap("11-2026")
            raise AssertionError("bad month accepted")
        except ValueError:
            pass
    assert default_month(datetime(2026, 12, 3).timestamp()) == "2026-11"
    assert default_month(datetime(2026, 1, 2).timestamp()) == "2025-12"
    assert default_month(datetime(2026, 12, 20).timestamp()) == "2026-12"
    state = {
        "speakers": [{"uid": "A", "name": "Bad", "volume": 20, "muted": False},
                     {"uid": "B", "name": "Flur", "volume": 20, "muted": True}],
        "groups": [
            {"id": "A", "members": ["A"], "transport": "PLAYING", "track": {"title": "Native", "artist": "N"}},
            {"id": "B", "members": ["B"], "transport": "PLAYING", "track": {"title": "SonosPulse"}},
        ],
        "server": {"streaming_on": "B"}, "source": "spotify",
        "now_playing": {"title": "Ours", "artist": "S", "playing": True}, "views": {},
    }
    got = {g["coord"]: g for g in group_listening(state)}
    assert got["A"]["title"] == "Native" and got["A"]["rooms"] == ["Bad"]
    assert got["B"]["title"] == "Ours" and got["B"]["service"] == "spotify"
    assert not got["A"]["silent"] and got["B"]["silent"]  # 2.21.2: muted = nobody listens, not in the recap
    print("diary / recap (2.21) ok")


def test_party():
    """2.21: guests need the token, only songs, limit per guest, approval, stop kills the link."""
    from app.party import Party

    p = Party()
    snap = p.start("RINCON_1", approve=True, max_wishes=2)
    tok = snap["token"]
    song = lambda i: {"service": "youtube", "kind": "song", "id": f"v{i}", "title": f"S{i}", "subtitle": "X"}
    for bad in (None, "wrong"):
        try:
            p.wish(bad, "g1", "Lea", song(1))
            raise AssertionError("wish without token")
        except PermissionError:
            pass
    try:
        p.wish(tok, "g1", "Lea", {**song(1), "kind": "playlist"})
        raise AssertionError("playlist accepted")
    except ValueError:
        pass
    w1 = p.wish(tok, "g1", "Lea", song(1))
    assert w1["status"] == "pending" and w1["name"] == "Lea"
    try:
        p.wish(tok, "g2", "Tom", song(1))
        raise AssertionError("duplicate accepted")
    except ValueError:
        pass
    p.wish(tok, "g1", "Lea", song(2))
    try:
        p.wish(tok, "g1", "Lea", song(3))
        raise AssertionError("limit ignored")
    except ValueError:
        pass
    assert p.decide(w1["id"], True)["status"] == "approved"
    p.mark_queued(w1["id"], ["q1"])
    p.forget_played([{"qid": "q0"}, {"qid": "q1"}], 0)
    assert w1["status"] == "queued"
    p.forget_played([{"qid": "q0"}, {"qid": "q1"}], 1)
    assert w1["status"] == "queued"  # playing now
    p.forget_played([{"qid": "q0"}, {"qid": "q1"}, {"qid": "q2"}], 2)
    assert w1["status"] == "played"
    p.wish(tok, "g1", "Lea", song(3))  # slot free again
    assert p.snapshot(host=True)["pending"] == 2
    assert "token" not in p.snapshot() and len(p.snapshot(guest="g1")["mine"]) == 3
    p.configure(approve=False, max_wishes=0)
    assert p.wish(tok, "g2", "Tom", song(4))["status"] == "approved"
    p.stop()
    try:
        p.check(tok)
        raise AssertionError("old link still works")
    except PermissionError:
        pass
    print("party (2.21) ok")


async def _videos():
    """2.23: normal YouTube – per person "Weiterhören" (position, heard to the end), saved channels,
    played with the "YT" client from where it stopped, never the music "free version" fallback."""
    from types import SimpleNamespace

    import httpx
    from app import music as m
    from app import video as v
    from app.playqueue import PlayQueue

    # yt-dlp flat entries -> items (live: hq720 links expire -> stable mqdefault, lives/shorts tabs skipped)
    e = {"ie_key": "Youtube", "id": "TkzYlmDC3jA", "title": "Benjamin Blümchen", "channel": "BB TV",
         "channel_id": "UCMLzrskqdxJ2Txi13JYw8Lw", "duration": 2349}
    it = v.video_item(e)
    assert it["kind"] == "video" and it["subtitle"] == "BB TV" and it["cover"].endswith("/TkzYlmDC3jA/mqdefault.jpg")
    assert it["duration"] == 2349.0 and it["channel_id"].startswith("UC")
    assert v.video_item({**e, "live_status": "is_live"}) is None
    assert v.video_item({**e, "id": "../etc"}) is None
    ch = v.channel_item({"id": "UCipkyIec7OUCZuh79AJnJiQ", "title": "Krimi Hörspiel",
                         "thumbnails": [{"url": "//yt3.ggpht.com/abc=s88-c-k-c0x00ffffff-no-rj-mo"}]})
    assert ch["kind"] == "channel" and ch["cover"].startswith("https://yt3.ggpht.com/abc=s240")
    pl = v.playlist_item({"ie_key": "YoutubeTab", "id": "PL1SAyTUFBb77wj429cx8827Vpm4vb5Jxe", "title": "Serie",
                          "uploader": "Playlist", "thumbnails": [{"url": "https://i.ytimg.com/vi/USRMcqRTeGU/hqdefault.jpg"}]}, "BB TV")
    assert pl["subtitle"] == "BB TV" and pl["cover"].endswith("/USRMcqRTeGU/mqdefault.jpg")

    with tempfile.TemporaryDirectory() as d:
        st = v.VideoStore(d)
        st.started("dad", it)
        assert st.view("dad")["resume"][0]["id"] == it["id"] and st.view("nate")["resume"] == []  # private
        st.progress("dad", it["id"], 600.0, 2349.0)
        assert v.VideoStore(d).position("dad", it["id"]) == 600.0  # persisted
        assert st.position("nate", it["id"]) == 0.0
        st.started("dad", it)  # started again: keeps the position
        assert st.position("dad", it["id"]) == 600.0
        # 2.23.2: a paused video shows under "Läuft gerade" only for a few hours, never for others / removed ones
        assert st.paused_recently("dad", it["id"]) and not st.paused_recently("nate", it["id"])
        st.data["dad"]["resume"][0]["at"] -= 5 * 3600
        st.progress("dad", it["id"], 600.2, 2349.0)  # paused: hardly moves -> the time stays old
        assert not st.paused_recently("dad", it["id"])
        st.progress("dad", it["id"], 640.0, 2349.0)  # plays again -> fresh
        assert st.paused_recently("dad", it["id"])
        st.progress("dad", it["id"], 600.0, 2349.0)
        st.progress("dad", it["id"], 2330.0, 2349.0)  # < 25 s left -> heard
        assert st.view("dad")["resume"][0]["done"] is True and st.position("dad", it["id"]) == 0.0
        assert st.toggle_saved("dad", ch) is True and st.view("dad")["saved"][0]["id"] == ch["id"]
        assert st.toggle_saved("dad", ch) is False and st.view("dad")["saved"] == []
        try:
            st.toggle_saved("dad", {"kind": "channel", "id": "nope"})
            raise AssertionError("invalid channel id must be refused")
        except ValueError:
            pass
        try:
            st.started("", it) or st.toggle_saved("", ch)
            raise AssertionError("no listener -> refused")
        except ValueError:
            pass
        st.forget("dad", it["id"])
        assert st.view("dad")["resume"] == []
        st.started("dad", it)
        st.drop_user("dad")
        assert v.VideoStore(d).view("dad") == {"resume": [], "saved": []}

        # queue keeps client / listener / start position
        qi = v.queue_item(it, "dad", 600.0)
        assert qi["client"] == "YT" and qi["who"] == "dad" and qi["start"] == 600.0
        assert "start" not in v.queue_item(it, "dad", 2.0)  # a few seconds in -> from the start

        calls = []

        class Http:
            async def post(self, url, json=None, timeout=None):
                calls.append((url, json))
                if (json or {}).get("videos") == ["LOCKEDVIDEO"]:
                    return httpx.Response(409, json={"ok": False, "status": {"error": "Video unavailable"}})
                return httpx.Response(200, json={"ok": True})

        svc = SimpleNamespace(http=Http(), yt="http://yt")

        async def no_alt(*_a, **_k):
            raise AssertionError("videos must not look for a 'free version'")

        orig = m._yt_alternative
        m._yt_alternative = no_alt
        try:
            q = PlayQueue(d, lambda item: m.start_queue_item(svc, item, q.upcoming()), lambda _s: None, lambda: None)
            await q.play_now([qi, v.queue_item({**it, "id": "hVcmwOlJPss"}, "dad")])
            direct = [c for c in calls if c[0].endswith("/control/direct")]
            assert direct[0][1] == {"videos": [it["id"]], "client": "YT", "position": 600.0}, direct
            assert "start" not in q.current and q.current["who"] == "dad"  # only once
            pre = [c for c in calls if c[0].endswith("/control/prefetch")]
            await asyncio.sleep(0)
            pre = [c for c in calls if c[0].endswith("/control/prefetch")]
            assert pre and pre[0][1]["client"] == "YT"
            try:
                await m.start_queue_item(svc, {"source": "youtube", "client": "YT", "ref": "LOCKEDVIDEO", "title": "X"})
                raise AssertionError("a locked video must fail with a readable message")
            except RuntimeError as exc:
                assert "nicht abspielen" in str(exc)
            # music keeps its client
            calls.clear()
            await m.start_queue_item(svc, {"source": "youtube", "ref": "SONGSONGSON", "title": "S"})
            assert calls[0][1] == {"videos": ["SONGSONGSON"], "client": "YTMUSIC"}
        finally:
            m._yt_alternative = orig

    # 2.23.1: the account's own playlists (via the linked YouTube Music profile) and private ones
    class Ytm:
        def get_library_playlists(self, limit=25):
            return [{"playlistId": "LM", "title": "Musik, die ich mag"},
                    {"playlistId": "VLPLaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "title": "Hörbücher", "count": "12",
                     "thumbnails": [{"url": "https://i.ytimg.com/vi/TkzYlmDC3jA/hqdefault.jpg"}]},
                    {"playlistId": "PLbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "title": "Privat", "thumbnails": []}]

        def get_playlist(self, pid, limit=100):
            return {"title": "Privat", "author": {"name": "Oliver"}, "tracks": [
                {"videoId": "hVcmwOlJPss", "title": "Kapitel 1", "artists": [{"name": "Sprecher"}], "duration_seconds": 1800},
                {"videoId": None, "title": "gelöscht"}]}

    lib = v.VideoLibrary()
    own = await lib.account_playlists(Ytm())
    assert [p["id"] for p in own] == ["PLaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "PLbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"], own
    assert own[0]["subtitle"] == "12 Videos" and own[0]["cover"].endswith("/TkzYlmDC3jA/mqdefault.jpg") and own[0]["own"]

    async def private(_url, _limit):
        return {"title": "", "entries": []}  # yt-dlp without login sees an empty / private list

    lib.flat = private
    pl = await lib.playlist("PLbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", Ytm())
    assert [x["id"] for x in pl["videos"]] == ["hVcmwOlJPss"] and pl["videos"][0]["duration"] == 1800.0
    assert pl["playlist"]["subtitle"] == "Oliver"
    assert (await lib.playlist("PLbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"))["videos"] == []  # no login: just empty

    # the household switch exists
    from app.household import FEATURES
    assert "video" in FEATURES


async def _wait_behind():
    """2.26: "Als Nächstes" while a Sonos favorite / the Spotify app plays used to start at once – now the
    songs wait until that music ends (or ⏭)."""
    from types import SimpleNamespace

    import app.players as players_mod
    from app.players import Players
    from app.playqueue import PlayQueue

    with tempfile.TemporaryDirectory() as d:
        started = []

        async def start(item):
            started.append(item["ref"])

        async def pause(_source):
            pass

        yt = lambda ref: {"source": "youtube", "ref": ref, "title": ref, "duration": 200}  # noqa: E731
        q = PlayQueue(d, start, pause, notify=lambda: None)
        # the queue: nothing waits -> "Zur Warteschlange" goes to the end, nothing starts
        q.wait_behind([yt("A")], front=False, playing_now="Radio")
        assert started == [] and not q.active and q.waiting["title"] == "Radio"
        assert [it["ref"] for it in q.items] == ["A"] and q.waiting["qid"] == q.items[0]["qid"]
        # "Als Nächstes" goes before the songs already waiting, "Zur Warteschlange" behind them
        q.wait_behind([yt("B")], front=True, playing_now="Radio")
        q.wait_behind([yt("C")], front=False, playing_now="Radio")
        assert [it["ref"] for it in q.items] == ["B", "A", "C"] and q.waiting["qid"] == q.items[0]["qid"]
        assert q.snapshot()["waiting"] == q.waiting
        # the first waiting song removed -> the next one is first in line
        q.remove(q.items[0]["qid"])
        assert q.waiting["qid"] == q.items[0]["qid"] and q.items[0]["ref"] == "A"
        # the radio ends -> the waiting songs start in order
        assert await q.start_waiting() and started == ["A"] and q.active and q.waiting is None
        await q.next()
        assert started == ["A", "C"]
        # an old list (played earlier, now a favorite runs): "Als Nächstes" goes right after the old song
        q.active = False
        q.wait_behind([yt("D")], front=True, playing_now="Radio")
        assert [it["ref"] for it in q.items] == ["A", "C", "D"] and q.items[q.index + 1]["ref"] == "D"
        q.clear()
        assert q.waiting is None and q.items == []

        # Players watch the room and start the waiting songs at the right moment
        players_mod.WAIT_TICK_S = 0.01
        now = {"np": {}}
        sonos = SimpleNamespace(speakers={"P5": SimpleNamespace(name="Bedroom")}, groups={})
        router = SimpleNamespace(group_of=lambda _uid: "P5", main_on=lambda: None, active_group=None)
        zones = SimpleNamespace(zone_for_group=lambda _coord: None)
        players = Players(Settings(data_dir=d), sonos, router, zones, q, None, lambda: None)
        players.room_now = lambda _uid: now["np"]
        target = {"q": q}

        async def prepare(_uid, solo=False):
            return target["q"]

        players.prepare = prepare
        radio = {"source": "sonos", "title": "Radio Song", "artist": "X", "playing": True, "position": 100,
                 "duration": 180}

        async def queue_next(ref, np):
            other = players.other_music("P5", q)
            assert other is np
            q.wait_behind([yt(ref)], front=True, playing_now=other["title"])
            players.wait("P5", q, other)

        # nothing plays -> no waiting (the normal path starts at once)
        now["np"] = {**radio, "playing": False}
        assert players.other_music("P5", q) is None
        # the song plays on, then is paused -> the new song keeps waiting
        now["np"] = dict(radio)
        await queue_next("E", now["np"])
        await asyncio.sleep(0.05)
        now["np"] = {**radio, "playing": False, "position": 120}
        await asyncio.sleep(0.05)
        assert started == ["A", "C"] and q.waiting and players.waiting_in("P5")
        assert players.view_queue("P5") is q  # the list, "Jetzt starten" and more songs act on the waiting songs
        # ... it runs out (stops near its end) -> ours
        now["np"] = {**radio, "playing": False, "position": 176}
        await asyncio.sleep(0.05)
        assert started[-1] == "E" and q.active and q.waiting is None and not players._waits
        # the next song of the favorite begins -> ours
        q.active = False
        now["np"] = dict(radio)
        await queue_next("F", now["np"])
        await asyncio.sleep(0.03)
        now["np"] = {**radio, "title": "Next Radio Song", "position": 1}
        await asyncio.sleep(0.05)
        assert started[-1] == "F" and not players._waits
        # ⏭ starts them right away
        q.active = False
        now["np"] = dict(radio)
        await queue_next("G", now["np"])
        assert await players.transport("next", None, "P5") and started[-1] == "G" and not players._waits
        # meanwhile another player took the room -> the songs stay in the list, nothing starts
        q.active = False
        now["np"] = dict(radio)
        await queue_next("H", now["np"])
        target["q"] = PlayQueue(d, start, pause, notify=lambda: None)
        now["np"] = {}
        await asyncio.sleep(0.05)
        assert started[-1] == "G" and q.waiting is None and q.items[-1]["ref"] == "H" and not players._waits
        players_mod.WAIT_TICK_S = 1.0


async def _take_over():
    """2.26 👑 "Zum Chef machen" on S1: the new Chef steps out, gets the music (Sonos queue, song, second),
    the others join it. If the music cannot move (TV sound), it goes back – nothing is lost."""
    topo, state, calls = {}, {}, []

    class AV:
        def __init__(self, uid):
            self.uid = uid

        def GetMediaInfo(self, _args):
            s = state[self.uid]
            return {"CurrentURI": s["uri"], "CurrentURIMetaData": s["meta"]}

        def GetPositionInfo(self, _args):
            s = state[self.uid]
            return {"Track": str(s["track"]), "RelTime": s["rel"], "TrackDuration": s["dur"]}

        def SetAVTransportURI(self, args):
            a = dict(args)
            if a["CurrentURI"].startswith("x-sonos-htastream:"):
                raise RuntimeError("UPnP Error 714")
            state[self.uid].update(uri=a["CurrentURI"], meta=a["CurrentURIMetaData"])
            calls.append(("uri", self.uid, a["CurrentURI"]))

    class Zone:
        def __init__(self, uid):
            self.uid, self.avTransport = uid, AV(uid)
            state[uid] = {"uri": "", "meta": "", "track": 0, "rel": "", "dur": "", "state": "STOPPED", "queue": []}

        def get_current_transport_info(self):
            return {"current_transport_state": state[self.uid]["state"]}

        def get_queue(self, start=0, max_items=100):
            return state[self.uid]["queue"][start:start + max_items]

        def clear_queue(self):
            state[self.uid]["queue"] = []

        def add_multiple_to_queue(self, items):
            state[self.uid]["queue"].extend(items)

        def play_from_queue(self, index, start=True):
            state[self.uid].update(uri=f"x-rincon-queue:{self.uid}#0", track=index + 1)
            calls.append(("queue", self.uid, index))

        def seek(self, rel):
            state[self.uid]["rel"] = rel
            calls.append(("seek", self.uid, rel))

        def play(self):
            state[self.uid]["state"] = "PLAYING"
            calls.append(("play", self.uid))

        def unjoin(self):
            assert topo[self.uid] != self.uid, "only a room that plays along steps out here"
            topo[self.uid] = self.uid

        def join(self, master):
            topo[self.uid] = master.uid
            calls.append(("join", self.uid, master.uid))

    mgr = SonosManager(Settings(), on_change=lambda: None)
    mgr._after_topology_change = lambda: asyncio.sleep(0)

    async def poll():
        mgr.groups = {}
        for u, c in topo.items():
            mgr.speakers[u].group = c
            mgr.groups.setdefault(c, GroupState(id=c, members=[])).members.append(u)
        for g in mgr.groups.values():
            g.members.sort(key=lambda u, g=g: u != g.id)

    mgr.poll = poll

    async def reset(**bad):
        calls.clear()
        for u in ("BAD", "KUECHE", "FLUR"):
            topo[u] = "BAD"
            state[u].update(uri="", track=0, rel="", dur="", state="STOPPED", queue=[])
        state["BAD"].update(bad)
        await poll()

    for u in ("BAD", "KUECHE", "FLUR"):
        mgr.zones[u] = Zone(u)
        mgr.speakers[u] = SpeakerState(u, u.title(), "ip")
    songs = [f"song{i}" for i in range(250)]
    # Bad plays its Sonos queue (song 3, 1:10 in) -> Küche gets the whole queue, same song, same second, playing
    await reset(uri="x-rincon-queue:BAD#0", track=3, rel="0:01:10", dur="0:03:00", state="PLAYING", queue=list(songs))
    snap = await mgr.take_over("BAD", "KUECHE")
    assert snap["track"] == 3 and state["KUECHE"]["queue"] == songs  # more than one batch of 100 copied
    assert ("queue", "KUECHE", 2) in calls and ("seek", "KUECHE", "0:01:10") in calls and ("play", "KUECHE") in calls
    assert topo == {"BAD": "KUECHE", "KUECHE": "KUECHE", "FLUR": "KUECHE"}, topo
    # 2.26.2: the songs are copied exactly as Sonos lists them – 2.26.1 added a music-service account (<desc>)
    # and S1 refused the whole queue with UPnP error 800 (tested live)
    from soco.data_structures import DidlMusicTrack, DidlResource

    yt = DidlMusicTrack(title="T1", parent_id="Q:0", item_id="Q:0/1", resources=[DidlResource(
        uri="x-sonosapi-hls-static:ALkSOiGW?sid=284&flags=0&sn=8", protocol_info="sonos.com-http:*:audio/mp4:*")])
    await reset(uri="x-rincon-queue:BAD#0", track=1, rel="0:00:05", dur="0:03:00", state="PLAYING", queue=[yt])
    await mgr.take_over("BAD", "KUECHE")
    assert state["KUECHE"]["queue"] == [yt] and yt.desc == "RINCON_AssociatedZPUDN"
    # a paused radio / SonosPulse stream -> the same URI on the new Chef, not started
    stream = "x-rincon-mp3radio://10.0.0.1:8090/stream.mp3"
    await reset(uri=stream, meta="<DIDL/>", rel="0:00:00", dur="0:00:00", state="PAUSED_PLAYBACK")
    await mgr.take_over("BAD", "FLUR")
    assert ("uri", "FLUR", stream) in calls and state["FLUR"]["meta"] == "<DIDL/>"
    assert not [c for c in calls if c[0] in ("play", "seek")] and topo["BAD"] == "FLUR" and topo["KUECHE"] == "FLUR"
    # TV sound cannot move -> Küche goes back, Bad stays the Chef
    await reset(uri="x-sonos-htastream:BAD:spdif", state="PLAYING")
    try:
        await mgr.take_over("BAD", "KUECHE")
        raise AssertionError("TV sound must not move")
    except RuntimeError as exc:
        assert "Chef bleibt" in str(exc)
    assert topo == {"BAD": "BAD", "KUECHE": "BAD", "FLUR": "BAD"}, topo
    # a room of another group / the Chef itself
    try:
        await mgr.take_over("BAD", "GARAGE")
        raise AssertionError("only rooms of the group")
    except KeyError:
        pass
    assert await mgr.take_over("BAD", "BAD") == {}


async def _make_chef():
    """2.26: 👑 moved / the Chef taken out – the default device's stream, the sleep timer and a zone follow."""
    from types import SimpleNamespace

    from app.bridges import BridgeState
    from app.router import PlaybackRouter
    from app.zones import ZoneManager

    with tempfile.TemporaryDirectory() as d:
        settings = Settings(data_dir=d, lan_ip="10.0.0.1")
        main_stream = settings.stream_uri("10.0.0.1")
        house = FakeHouse({"BAD": ["BAD", "KUECHE", "FLUR", "GARTEN"], "WOHN": ["WOHN"]}, {"BAD": main_stream})
        house.set_volume = lambda *_a, **_k: None
        moved = []

        async def take_over(old, new):
            moved.append((old, new))
            g = house.groups.pop(old)
            house.groups[new] = GroupState(id=new, members=[new] + [m for m in g.members if m != new],
                                           transport=g.transport, uri=g.uri)
            for m in g.members:
                house.speakers[m].group = new
            return {}

        house.take_over = take_over

        def bridge(name):
            return SimpleNamespace(state=BridgeState(name), command=lambda *a, **k: asyncio.sleep(0), senders=[])

        router = PlaybackRouter(settings, house, FakeMuxer(), bridge("spotify"), bridge("youtube"), lambda: None)
        router.source, router._streaming_on, router.active_speaker = "youtube", "BAD", "BAD"
        rechefs = []
        router.zone_rechef = lambda old, new: rechefs.append((old, new))
        router.sleep.start("BAD", 30)
        # Küche becomes the Chef -> the music moves, the stream / sleep timer / zones follow
        assert await router.make_chef("KUECHE") == "KUECHE" and moved == [("BAD", "KUECHE")]
        assert router._streaming_on == "KUECHE" and router.group_of("BAD") == "KUECHE"
        assert "KUECHE" in router.sleep.timers and "BAD" not in router.sleep.timers
        assert router.sleep.timers["KUECHE"].coordinator == "KUECHE" and rechefs == [("BAD", "KUECHE")]
        assert router.active_group == "KUECHE"  # the default device still plays in this group
        # already the Chef -> nothing moves
        assert await router.make_chef("KUECHE") == "KUECHE" and len(moved) == 1
        # a Verbund (Flur + Garten, Garten is its wired Chef) -> Garten leads, whichever of the two was tapped
        router.scenes.create({"name": "Hinten", "verbund": True, "members": ["FLUR", "GARTEN"], "coordinator": "GARTEN"})
        assert await router.make_chef("FLUR") == "GARTEN" and moved[-1] == ("KUECHE", "GARTEN")
        assert router._streaming_on == "GARTEN" and "GARTEN" in router.sleep.timers
        # the Chef taken out of the group -> a room that stays leads, everything follows it
        house.groups["GARTEN"].members = ["GARTEN", "FLUR", "BAD", "KUECHE"]
        rechefs.clear()
        await router.detach_unit("GARTEN")
        new = house.speakers["BAD"].group
        assert new in ("BAD", "KUECHE") and house.speakers["FLUR"].group == "GARTEN", house.groups
        assert set(house.groups["GARTEN"].members) == {"GARTEN", "FLUR"}  # the Verbund stays together
        assert rechefs == [("GARTEN", new)] and router._streaming_on == new and new in router.sleep.timers
        router.sleep.cancel(new)
        # zones follow the new Chef too
        zm = SimpleNamespace(zones={"a": SimpleNamespace(active=True, coordinator="X"),
                                    "b": SimpleNamespace(active=False, coordinator="X")})
        ZoneManager.rechef(zm, "X", "Y")
        assert zm.zones["a"].coordinator == "Y" and zm.zones["b"].coordinator == "X"


if __name__ == "__main__":
    asyncio.run(_take_over())
    print("chef take over (2.26) ok")
    asyncio.run(_make_chef())
    print("make chef / chef leaves (2.26) ok")
    asyncio.run(_wait_behind())
    print("next behind other music (2.26) ok")
    asyncio.run(_unjoin_s1())
    print("unjoin S1 (2.12.2) ok")
    asyncio.run(_players())
    print("players (2.12) ok")
    asyncio.run(_chef_solo())
    print("chef solo (2.12.1) ok")
    asyncio.run(_music())
    asyncio.run(_favorites())
    test_bond_roles()
    test_scene_store()
    test_verbund_plan_name_only()
    test_household()
    asyncio.run(_two_systems())
    asyncio.run(_links())
    asyncio.run(_tv_room())
    test_play_mode()
    test_zone_ports()
    test_yt_search_items()
    test_diary_recap()
    test_party()
    asyncio.run(_party_queue_order())
    test_forget_spotify_login()
    test_best_hit()
    asyncio.run(_yt_home_gaps())
    test_live_test_cleanup()
    asyncio.run(_volume_scaling())
    asyncio.run(_sleep_timer())
    test_install_integration()
    test_setup_flag()
    asyncio.run(_zones())
    asyncio.run(_queue_problems())
    print("queue names and skips broken songs (3.0) ok")
    asyncio.run(_queue())
    test_lyrics()
    test_yt_headers()
    test_yt_cast_down()
    test_history_house()
    test_align_volumes()
    test_move_paused_stream()
    test_stop_orphan_stream()
    asyncio.run(_yt_premium_fallback())
    asyncio.run(_spotify_rate_limit())
    asyncio.run(_spotify_own_app())
    test_update_versions()
    test_greet_name()
    asyncio.run(_cookie_keepalive())
    asyncio.run(_yt_google())
    asyncio.run(_queue_preempt())
    asyncio.run(_videos())
    async def _video_history():
        from app import video as v
        # 2.23.3: the account's YouTube watch history (YouTube's own page, both layouts, day headings)
        def lockup(vid, title, ch, cid, dur, pct=None):
            ov = [{"thumbnailBottomOverlayViewModel": {"badges": [{"thumbnailBadgeViewModel": {"text": dur}}]}}]
            if pct is not None:
                ov.append({"thumbnailBottomOverlayViewModel": {"progressBar": {"thumbnailOverlayProgressBarViewModel": {"startPercent": pct}}}})
            return {"lockupViewModel": {"contentId": vid, "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
                    "contentImage": {"thumbnailViewModel": {"overlays": ov}},
                    "metadata": {"lockupMetadataViewModel": {"title": {"content": title}, "metadata": {"contentMetadataViewModel": {
                        "metadataRows": [{"metadataParts": [{"text": {"content": ch, "commandRuns": [{"onTap": {"innertubeCommand": {
                            "browseEndpoint": {"browseId": cid}}}}]}}]}]}}}}}}
        page = {"contents": {"twoColumnBrowseResultsRenderer": {"tabs": [{"tabRenderer": {"content": {"sectionListRenderer": {"contents": [
            {"itemSectionRenderer": {"header": {"itemSectionHeaderRenderer": {"title": {"runs": [{"text": "Heute"}]}}},
             "contents": [lockup("9JkypvA1LxQ", "Hörbuch 1", "Audio-To-Go", "UCBfZbDe2IqU689v-frx8EEw", "1:02:03", 40),
                          {"lockupViewModel": {"contentId": "PLx", "contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST"}},
                          {"reelShelfRenderer": {"items": []}}]}},
            {"itemSectionRenderer": {"header": {"itemSectionHeaderRenderer": {"title": {"simpleText": "Gestern"}}},
             "contents": [{"videoRenderer": {"videoId": "USRMcqRTeGU", "title": {"runs": [{"text": "Alt"}]},
                           "ownerText": {"runs": [{"text": "BB TV", "navigationEndpoint": {"browseEndpoint": {"browseId": "UCipkyIec7OUCZuh79AJnJiQ"}}}]},
                           "lengthText": {"simpleText": "12:30"},
                           "thumbnailOverlays": [{"thumbnailOverlayResumePlaybackRenderer": {"percentDurationWatched": 100}}]}},
                          lockup("9JkypvA1LxQ", "Hörbuch 1", "Audio-To-Go", "UCBfZbDe2IqU689v-frx8EEw", "1:02:03")]}}]}}}}]}}}
        h = v.history_sections(page)
        assert [x["title"] for x in h["sections"]] == ["Heute", "Gestern"], h
        first = h["sections"][0]["items"]
        assert len(first) == 1 and first[0] == {"service": "video", "kind": "video", "id": "9JkypvA1LxQ", "title": "Hörbuch 1",
            "subtitle": "Audio-To-Go", "cover": v.cover_of("9JkypvA1LxQ"), "channel_id": "UCBfZbDe2IqU689v-frx8EEw",
            "duration": 3723.0, "yt_pct": 40}, first
        old = h["sections"][1]["items"]
        assert [x["id"] for x in old] == ["USRMcqRTeGU"] and old[0]["yt_pct"] == 100 and old[0]["duration"] == 750.0  # no repeat
        assert old[0]["channel_id"] == "UCipkyIec7OUCZuh79AJnJiQ" and old[0]["subtitle"] == "BB TV"
        out = v.history_sections({"contents": [{"messageRenderer": {"text": {"runs": [{"text": "Dein Wiedergabeverlauf"}]},
            "button": {"buttonRenderer": {"icon": {"iconType": "AVATAR_LOGGED_OUT"}}}}}]})
        assert out["sections"] == [] and out["signed_out"] and out["message"] == "Dein Wiedergabeverlauf"
        off = v.history_sections({"contents": [{"messageRenderer": {"text": {"simpleText": "Der Wiedergabeverlauf ist pausiert."}}}]})
        assert off == {"sections": [], "message": "Der Wiedergabeverlauf ist pausiert."}

        class Resp:
            status_code = 200
            def raise_for_status(self): pass
            def json(self): return page
        class Sess:
            def post(self, url, json=None, headers=None, proxies=None, timeout=None):
                Sess.call = (url, json, headers)
                return Resp()
        class Hy:  # a browser-login ytmusicapi client
            base_headers = {"Cookie": "SAPISID=abc; __Secure-3PAPISID=abc", "X-Goog-AuthUser": "1", "origin": "https://music.youtube.com"}
            sapisid = "abc"
            context = {"context": {"user": {"onBehalfOfUser": "123"}}}
            proxies = None
            _session = Sess()
        got = await v.VideoLibrary().account_history(Hy())
        url, body, hdr = Sess.call
        assert url.startswith("https://www.youtube.com/youtubei/v1/browse") and body["browseId"] == "FEhistory"
        assert body["context"]["user"] == {"onBehalfOfUser": "123"} and body["context"]["client"]["clientName"] == "WEB"
        assert hdr["Cookie"].startswith("SAPISID") and hdr["X-Goog-AuthUser"] == "1" and hdr["origin"] == "https://www.youtube.com"
        assert hdr["authorization"].startswith("SAPISIDHASH ")
        assert got["sections"][0]["title"] == "Heute"

    asyncio.run(_video_history())
    print("videos (2.23) ok")

    # ---------------------------------------------------------------- 2.24: Nest Mini (Google Cast) in a Verbund
    import time as _time
    import audio_streamer as mux
    from app.cast import CastSpeakers

    b = mux.Broadcaster(320)
    frame = mux.silent_frame(320)
    assert len(frame) == 1044 and frame[:2] == b"\xff\xfb"
    assert b.start_bytes(0) == b""  # nothing streamed yet: a normal listener gets nothing extra
    assert abs(len(b.start_bytes(2.0)) / b.bytes_per_s - 3.0) < 0.05  # a delayed one: silence up to 1 s + 2 s
    for _ in range(300):  # ~7.8 s of stream
        b.publish(frame)
    normal, later = b.start_bytes(0), b.start_bytes(1.5)
    assert abs(len(normal) / b.bytes_per_s - 1.0) < 0.05
    assert abs((len(later) - len(normal)) / b.bytes_per_s - 1.5) < 0.05
    assert len(b.start_bytes(30)) <= b.history_limit
    assert mux.HttpServer.delay_of("delay=1500&x=1") == 1.5 and mux.HttpServer.delay_of("x=1") == 0.0
    assert mux.HttpServer.delay_of("delay=-5") == 0.0 and mux.HttpServer.delay_of("delay=abc") == 0.0
    assert mux.HttpServer.delay_of("delay=99999") == mux.MAX_DELAY_S
    z = mux.Zone("t", 320, {}, False)
    z.clicks_until = _time.monotonic() + 5
    z.ticks = 0
    assert z.produce(_time.monotonic()) != mux.SILENCE  # a tick on the full second
    z.ticks = 1
    assert z.produce(_time.monotonic()) == mux.SILENCE  # silence stays silence between ticks
    z.clicks_until = 0
    z.ticks = 0
    assert z.produce(_time.monotonic()) == mux.SILENCE  # test over -> no ticks
    assert SonosManager.with_delay("x-rincon-mp3radio://1.2.3.4:8090/stream.mp3", 500) == \
        "x-rincon-mp3radio://1.2.3.4:8090/stream.mp3?delay=500"
    assert SonosManager.with_delay("x-rincon-mp3radio://1.2.3.4:8090/stream.mp3?delay=500", 0) == \
        "x-rincon-mp3radio://1.2.3.4:8090/stream.mp3"

    NEST = "media_player.nest_mini"
    ZONE_URI = "x-rincon-mp3radio://192.168.1.5:8090/zone/v-abc.mp3"

    class FakeHA:
        available = True

        def __init__(self):
            self.calls = []
            self.st = {NEST: {"entity_id": NEST, "state": "idle", "attributes": {"friendly_name": "Nest Mini", "volume_level": 0.5}},
                       "media_player.tv": {"entity_id": "media_player.tv", "state": "off", "attributes": {"friendly_name": "TV"}}}

        async def states(self):
            return list(self.st.values())

        async def state(self, entity):
            return self.st.get(entity)

        async def template(self, _tpl):
            return f"{NEST},media_player.tv"

        async def call(self, _domain, service, data):
            self.calls.append((service, data))
            st = self.st[data["entity_id"]]
            if service == "play_media":
                st["state"] = "playing"
                st["attributes"]["media_content_id"] = data["media_content_id"]
            elif service == "media_stop":
                st["state"] = "idle"
            elif service == "volume_set":
                st["attributes"]["volume_level"] = data["volume_level"]
            elif service == "volume_mute":
                st["attributes"]["is_volume_muted"] = data["is_volume_muted"]

        def took(self, service):
            out = [d for s, d in self.calls if s == service]
            self.calls = [c for c in self.calls if c[0] != service]
            return out

    class CastSonos:
        def __init__(self):
            self.speakers = {"P5": SpeakerState("P5", "Bedroom Nate", "1.2.3.4", volume=30, group="P5")}
            self.groups = {"P5": GroupState("P5", ["P5"], "PLAYING", {}, ZONE_URI)}
            self.restreamed = []

        async def restream(self, coord, marker, delay):
            self.restreamed.append((coord, marker, delay))

    async def _cast():
        with tempfile.TemporaryDirectory() as d:
            class R:
                lan_ip = "192.168.1.5"
                scenes = SceneStore(d)
            ha, son = FakeHA(), CastSonos()
            v = R.scenes.create({"name": "Bedroom Nate", "verbund": True, "members": ["P5"], "casts": [NEST, NEST, "bad"]})
            assert v["casts"] == [{"entity": NEST, "offset_ms": 0, "ratio": 1.0}]  # duplicates / junk dropped
            assert R.scenes.create({"name": "Szene", "members": ["P5"], "casts": [NEST]})["casts"] == []  # only Verbünde
            try:
                R.scenes.create({"name": "Zwei", "verbund": True, "members": ["X"], "casts": [NEST]})
                raise AssertionError("a Cast speaker can only be in one Verbund")
            except ValueError:
                pass
            cs = CastSpeakers(Settings(), son, R, lambda: None, ha)
            await cs.tick()
            assert [x["entity"] for x in cs.snapshot()["devices"]] == [NEST, "media_player.tv"]
            play = ha.took("play_media")
            assert len(play) == 1 and play[0]["media_content_id"] == "http://192.168.1.5:8090/zone/v-abc.mp3", play
            assert play[0]["extra"]["stream_type"] == "LIVE"
            assert ha.took("volume_set")[0]["volume_level"] == 0.3  # started at the Play:5's volume, not 50 %
            await cs.tick()
            assert ha.took("play_media") == [] and cs.status_of(NEST) == "playing"
            # the Verbund gets louder (slider, Home Assistant, sleep timer fade) -> the Nest follows
            son.speakers["P5"].volume = 40
            await cs.tick()
            assert ha.took("volume_set")[-1]["volume_level"] == 0.4
            # turned up on the Nest itself -> new balance 60 / 40
            ha.st[NEST]["attributes"]["volume_level"] = 0.6
            cs._sent_volume[NEST] = (40, _time.monotonic() - 10)
            await cs.tick()
            assert R.scenes.get(v["id"])["casts"][0]["ratio"] == 1.5 and ha.took("volume_set") == []
            son.speakers["P5"].volume = 20
            await cs.tick()
            assert ha.took("volume_set")[-1]["volume_level"] == 0.3
            # own slider: 10 at Play:5 20 -> ratio 0.5
            await cs.set_volume(NEST, 10)
            assert R.scenes.get(v["id"])["casts"][0]["ratio"] == 0.5
            # 2.24.1: slider at 0 -> ratio 0 stays silent (0 used to count as "not set" = as loud as the Sonos)
            await cs.set_volume(NEST, 0)
            entry0 = R.scenes.get(v["id"])["casts"][0]
            assert entry0["ratio"] == 0.0 and cs._target_volume(R.scenes.get(v["id"]), entry0) == 0
            assert [d["ratio"] for d in cs.snapshot()["devices"] if d["entity"] == NEST] == [0.0]
            await cs.set_volume(NEST, 10)
            ha.calls.clear()
            # muted Play:5 -> muted Nest, and back
            son.speakers["P5"].muted = True
            await cs.tick()
            assert ha.took("volume_mute") == [{"entity_id": NEST, "is_volume_muted": True}]
            son.speakers["P5"].muted = False
            await cs.tick()
            assert ha.took("volume_mute") == [{"entity_id": NEST, "is_volume_muted": False}]
            # echo tuning: the Nest is early -> it gets the stream 300 ms later
            await cs.set_offset(NEST, 300)
            await cs.tick()
            assert ha.took("play_media")[0]["media_content_id"] == "http://192.168.1.5:8090/zone/v-abc.mp3?delay=300"
            assert cs.sonos_delay("P5") == 0
            # the Nest is late -> the Sonos side gets the delay instead
            await cs.set_offset(NEST, -450)
            assert cs.sonos_delay("P5") == 450 and son.restreamed[-1] == ("P5", ":8090/", 450)
            await cs.tick()
            assert ha.took("play_media")[0]["media_content_id"] == "http://192.168.1.5:8090/zone/v-abc.mp3"
            # someone casts Spotify to the Nest on purpose -> left alone while the Verbund keeps playing
            ha.calls.clear()
            ha.st[NEST]["attributes"]["media_content_id"] = "spotify:track:1"
            son.speakers["P5"].volume = 35  # ... and its volume is not ours to change then
            await cs.tick()
            await cs.tick()
            assert ha.took("play_media") == [] and cs.status_of(NEST) == "busy"
            assert ha.took("volume_set") == [] and ha.took("volume_mute") == []
            # ... the Verbund starts again (new music) -> the Nest plays along again
            son.groups["P5"].transport = "STOPPED"
            await cs.tick()
            assert ha.took("media_stop") == []  # foreign music is never stopped
            son.groups["P5"].transport = "PLAYING"
            await cs.tick()
            assert len(ha.took("play_media")) == 1
            await cs.tick()  # Home Assistant reports the new state on the next look
            assert ha.took("play_media") == [] and cs.status_of(NEST) == "playing"
            # our music ends on the Sonos -> the Nest stops a few seconds later (not on a short blip)
            son.groups["P5"].transport = "STOPPED"
            await cs.tick()
            assert ha.took("media_stop") == []
            cs._lost_since[NEST] -= 10
            await cs.tick()
            assert len(ha.took("media_stop")) == 1 and cs.status_of(NEST) == "ready"
            # 2.24.1: a muted Verbund starts -> the Nest is muted before the stream starts, never loud for a moment
            son.speakers["P5"].muted = True
            ha.st[NEST]["attributes"]["is_volume_muted"] = False
            cs._we_muted.discard(NEST)
            ha.calls.clear()
            son.groups["P5"].transport = "PLAYING"
            await cs.tick()
            order = [s for s, _d in ha.calls]
            assert "volume_mute" in order and order.index("volume_mute") < order.index("play_media"), order
            son.groups["P5"].transport = "STOPPED"
            cs._lost_since.pop(NEST, None)
            await cs.tick()
            cs._lost_since[NEST] -= 10
            await cs.tick()
            son.speakers["P5"].muted = False
            await cs.tick()
            ha.calls.clear()
            # 2.24.2: pause -> the Sonos keeps a silent stream for minutes; the Nest leaves after 30 s quiet
            from app.cast import QUIET_STOP_S
            music = {"on": True}
            cs.music_on = lambda _coord: music["on"]
            son.groups["P5"].transport = "PLAYING"
            await cs.tick()
            await cs.tick()
            assert cs.status_of(NEST) == "playing" and len(ha.took("play_media")) == 1
            music["on"] = False
            await cs.tick()
            assert ha.took("media_stop") == [], "a short pause or a song change keeps the Nest on"
            cs._quiet_since[NEST] -= QUIET_STOP_S + 1
            await cs.tick()
            cs._lost_since[NEST] -= 10
            await cs.tick()
            assert len(ha.took("media_stop")) == 1 and cs.status_of(NEST) == "ready"
            await cs.tick()
            assert ha.took("play_media") == [], "stays off while only the silent stream runs"
            music["on"] = True  # play again -> the Nest is back
            await cs.tick()
            assert len(ha.took("play_media")) == 1
            # never heard music since the stream started (e.g. after a restart) -> follows the stream as before
            cs._heard.clear()
            music["on"] = False
            await cs.tick()
            cs._quiet_since[NEST] = _time.monotonic() - 100
            await cs.tick()
            assert ha.took("media_stop") == []
            cs.music_on = lambda _coord: True
            son.groups["P5"].transport = "STOPPED"
            await cs.tick()
            cs._lost_since[NEST] -= 10
            await cs.tick()
            assert len(ha.took("media_stop")) == 1
            ha.calls.clear()
            # native Sonos favorite (no SonosPulse stream) -> the Nest stays quiet
            son.groups["P5"].transport, son.groups["P5"].uri = "PLAYING", "x-sonos-http:abc.mp3"
            await cs.tick()
            assert ha.took("play_media") == []
            # taken out of the Verbund while it plays along -> stops
            son.groups["P5"].uri = ZONE_URI
            await cs.tick()
            assert len(ha.took("play_media")) == 1
            R.scenes.update(v["id"], {"casts": []})
            await cs.tick()
            assert len(ha.took("media_stop")) == 1
            # the editor sends entity ids: offset and balance of members that stay are kept
            R.scenes.update(v["id"], {"casts": [{"entity": NEST, "offset_ms": 120, "ratio": 0.8}]})
            R.scenes.update(v["id"], {"casts": [NEST], "name": "Schlafzimmer"})
            assert R.scenes.get(v["id"])["casts"] == [{"entity": NEST, "offset_ms": 120, "ratio": 0.8}]
            # echo test needs our music in the Verbund
            assert cs.test_zone(R.scenes.get(v["id"])) == "v-abc"
            son.groups["P5"].uri = "x-rincon-mp3radio://192.168.1.5:8090/stream.mp3?delay=450"
            assert cs.test_zone(R.scenes.get(v["id"])) == "default"
            son.groups["P5"].transport = "STOPPED"
            try:
                cs.test_zone(R.scenes.get(v["id"]))
                raise AssertionError("echo test without music must explain itself")
            except ValueError:
                pass
            # outside Home Assistant the feature is simply not offered
            class NoHA(FakeHA):
                available = False
            off = CastSpeakers(Settings(), son, R, lambda: None, NoHA())
            assert off.snapshot()["available"] is False
            off.start()
            assert off._task is None

    asyncio.run(_cast())
    print("cast speakers (2.24) ok")

    async def _sonos_member():
        """2.28: a Sonos of another system (One SL on S2) plays along in a Verbund like the Nest – over SoCo."""
        from app.cast import STOP_AFTER_S, SonosOther
        from app.sonos import ForeignSpeaker

        class SLZone:
            def __init__(self):
                self.state, self.uri, self.volume, self.mute = "STOPPED", "", 20, False
                self.log = []

            @property
            def group(self):
                class G:
                    coordinator = self
                return G()

            def get_current_transport_info(self):
                return {"current_transport_state": self.state}

            def get_current_track_info(self):
                return {"uri": self.uri}

            def get_current_media_info(self):
                return {"uri": self.uri}

            def play_uri(self, uri, title=""):
                self.log.append(("play", uri, title))
                self.state, self.uri = "PLAYING", uri

            def stop(self):
                self.log.append(("stop",))
                self.state = "STOPPED"

        SL = "sonos:RINCON_SL"
        assert SonosOther.to_sonos("http://1.2.3.4:8090/x.mp3?delay=5") == "x-rincon-mp3radio://1.2.3.4:8090/x.mp3?delay=5"
        assert SonosOther.from_sonos("x-rincon-mp3radio://1.2.3.4:8090/x.mp3") == "http://1.2.3.4:8090/x.mp3"
        with tempfile.TemporaryDirectory() as d:
            class R:
                lan_ip = "192.168.1.5"
                scenes = SceneStore(d)

            class NoHA(FakeHA):
                available = False

                async def state(self, entity):
                    raise AssertionError("no Home Assistant call for a Sonos member")

            son, zone = CastSonos(), SLZone()
            son.foreign = {"RINCON_SL": ForeignSpeaker("RINCON_SL", "One SL", "1.2.3.9", "Sonos One SL", "HH2", "S2")}
            son.foreign_zones = {"RINCON_SL": zone}
            cs = CastSpeakers(Settings(), son, R, lambda: None, NoHA())
            assert cs.available  # no Home Assistant needed
            await cs.tick()  # 2.28.2: in the network, not a member yet -> "ready" in the editor, not "offline"
            snap = {x["entity"]: x for x in cs.snapshot()["devices"]}[SL]
            assert snap["status"] == "ready" and snap["available"] and not zone.log, snap
            v = R.scenes.create({"name": "Bedroom Nate", "verbund": True, "members": ["P5"], "casts": [SL]})
            assert v["casts"] == [{"entity": SL, "offset_ms": 0, "ratio": 1.0}]
            # the Verbund plays our stream -> the One SL gets the same one, at the Sonos' volume
            await cs.tick()
            assert zone.log[-1] == ("play", "x-rincon-mp3radio://192.168.1.5:8090/zone/v-abc.mp3", "SonosPulse · Bedroom Nate")
            assert zone.volume == 30
            await cs.tick()
            snap = {x["entity"]: x for x in cs.snapshot()["devices"]}[SL]
            assert snap["status"] == "playing" and snap["kind"] == "sonos" and snap["system"] == "S2", snap
            assert len([x for x in zone.log if x[0] == "play"]) == 1  # no restart while it plays along
            # echo tuning: the One SL restarts 200 ms later
            await cs.set_offset(SL, 200)
            await cs.tick()
            assert zone.log[-1][1] == "x-rincon-mp3radio://192.168.1.5:8090/zone/v-abc.mp3?delay=200"
            # turned up on the One SL itself -> new balance
            cs._sent_volume[SL] = (30, _time.monotonic() - 10)
            zone.volume = 45
            await cs.tick()
            assert R.scenes.get(v["id"])["casts"][0]["ratio"] == 1.5
            # the Verbund is muted -> the One SL too, and back
            son.speakers["P5"].muted = True
            await cs.tick()
            assert zone.mute is True
            son.speakers["P5"].muted = False
            await cs.tick()
            assert zone.mute is False
            # somebody plays something else on it with the Sonos app -> left alone
            zone.uri = "x-sonos-spotify:spotify%3atrack%3a1"
            zone.log.clear()
            await cs.tick()
            assert not [x for x in zone.log if x[0] == "play"]
            snap = {x["entity"]: x for x in cs.snapshot()["devices"]}[SL]
            assert snap["status"] == "busy"
            # our stream back on it, then the Verbund stops -> the One SL stops a moment later
            zone.uri = "x-rincon-mp3radio://192.168.1.5:8090/zone/v-abc.mp3?delay=200"
            son.groups["P5"].transport = "STOPPED"
            await cs.tick()
            cs._lost_since[SL] = _time.monotonic() - STOP_AFTER_S - 1
            await cs.tick()
            assert zone.log[-1] == ("stop",)
            # it leaves the network -> still a member, shown offline
            son.foreign, son.foreign_zones = {}, {}
            await cs.tick()
            snap = {x["entity"]: x for x in cs.snapshot()["devices"]}[SL]
            assert snap["status"] == "offline" and snap["name"] == "One SL"
            # a Sonos of another system that is no member disappears from the list with it
            R.scenes.update(v["id"], {"casts": []})
            await cs.tick()
            assert SL not in {x["entity"] for x in cs.snapshot()["devices"]}

    asyncio.run(_sonos_member())
    print("Sonos of another system plays along (2.28) ok")

    async def _echo():
        """2.26: the echo test works without music too and puts everything back afterwards."""
        with tempfile.TemporaryDirectory() as d:
            class R:
                lan_ip = "192.168.1.5"
                scenes = SceneStore(d)

            QUEUE = "x-rincon-queue:RINCON_P5#0"

            class EchoSonos(CastSonos):
                def __init__(self):
                    super().__init__()
                    self.speakers["K1"] = SpeakerState("K1", "Küche", "1.2.3.5", volume=20, group="P5")
                    self.groups["P5"] = GroupState("P5", ["P5", "K1"], "PAUSED_PLAYBACK", {}, QUEUE)
                    self.log = []

                async def capture(self, coord):
                    self.log.append(("capture", coord))
                    g = self.groups[coord]
                    return {"uri": g.uri, "track": 3, "rel": "0:01:10", "duration": "0:03:00", "state": g.transport}

                async def restore(self, coord, snap, play=False):
                    if not snap:
                        return False
                    self.log.append(("restore", coord, snap["uri"], play))
                    self.groups[coord].uri = snap["uri"]
                    return True

                async def set_mute(self, uid, muted):
                    self.log.append(("mute", uid, muted))
                    self.speakers[uid].muted = muted

                async def play_stream(self, coord, uri, marker):
                    self.log.append(("play", coord, uri))
                    self.groups[coord].uri, self.groups[coord].transport = uri, "PLAYING"

                async def stop_if_uri(self, coord, marker):
                    g = self.groups[coord]
                    if marker not in (g.uri or ""):
                        return False
                    g.transport = "STOPPED"
                    self.log.append(("stop", coord))
                    return True

            class Mux:
                def __init__(self):
                    self.calls = []

                async def add_zone(self, zone):
                    self.calls.append(("add", zone))

                async def clicks(self, zone, seconds):
                    self.calls.append(("clicks", zone, seconds))

            ha, son, mux = FakeHA(), EchoSonos(), Mux()
            v = R.scenes.create({"name": "Bedroom Nate", "verbund": True, "members": ["P5"], "casts": [NEST]})
            cs = CastSpeakers(Settings(), son, R, lambda: None, ha)
            cs.muxer = mux
            await cs.tick()
            assert ha.took("play_media") == []  # paused -> the Nest is quiet
            echo_of = lambda: [x["echo"] for x in cs.snapshot()["devices"] if x["entity"] == NEST][0]  # noqa: E731
            # nothing plays -> own tick stream; the kitchen (in the group, not in the Verbund) is muted meanwhile
            out = await cs.echo_test(R.scenes.get(v["id"]), 30)
            assert out == {"mode": "own", "seconds": 30.0}, out
            assert ("add", "echo") in mux.calls and ("clicks", "echo", 33.0) in mux.calls
            assert ("mute", "K1", True) in son.log and ("mute", "P5", True) not in son.log
            assert son.groups["P5"].uri == "x-rincon-mp3radio://192.168.1.5:8090/zone/echo.mp3"
            await cs.tick()
            play = ha.took("play_media")
            assert len(play) == 1 and play[0]["media_content_id"] == "http://192.168.1.5:8090/zone/echo.mp3", play
            assert 29 < echo_of() <= 30
            # only ticks, no real music: the Nest still stays for the test (no 30 s quiet stop)
            cs.music_on = lambda _c: False
            cs._heard.add(NEST)
            cs._quiet_since[NEST] = _time.monotonic() - 100
            await cs.tick()
            assert ha.took("media_stop") == [] and ha.took("play_media") == []
            # pressed again -> just longer, the old music is not captured a second time
            assert (await cs.echo_test(R.scenes.get(v["id"]), 20))["mode"] == "own"
            assert [x for x in son.log if x[0] == "capture"] == [("capture", "P5")]
            # stop -> the old queue is back (paused, same song), the kitchen is unmuted, the Nest leaves
            assert (await cs.echo_test(R.scenes.get(v["id"]), 0))["mode"] == "off"
            assert mux.calls[-1] == ("clicks", "echo", 0)
            assert ("restore", "P5", QUEUE, False) in son.log and son.groups["P5"].uri == QUEUE
            assert son.speakers["K1"].muted is False and cs._echo is None and echo_of() == 0
            await cs.tick()
            cs._lost_since[NEST] -= 10
            await cs.tick()
            assert len(ha.took("media_stop")) == 1
            # someone starts other music during the test -> left alone afterwards
            son.groups["P5"].transport = "PAUSED_PLAYBACK"
            await cs.echo_test(R.scenes.get(v["id"]), 30)
            son.groups["P5"].uri = "x-sonos-http:fav.mp3"
            son.log.clear()
            await cs.echo_stop()
            assert not [x for x in son.log if x[0] in ("restore", "stop")] and son.speakers["K1"].muted is False
            # a Sonos favorite plays -> clear message, nothing is cut off
            try:
                await cs.echo_test(R.scenes.get(v["id"]), 30)
                raise AssertionError("foreign music must not be cut off")
            except ValueError as exc:
                assert "Sonos-Favorit" in str(exc)
            assert cs._echo is None
            # a test stream left over (e.g. after a restart) is not "foreign music"
            son.groups["P5"].uri = "x-rincon-mp3radio://192.168.1.5:8090/zone/echo.mp3"
            son.log.clear()
            assert (await cs.echo_test(R.scenes.get(v["id"]), 30))["mode"] == "own"
            assert not [x for x in son.log if x[0] == "capture"]
            await cs.echo_stop()
            assert not [x for x in son.log if x[0] == "restore"]
            # our music plays -> the ticks go on top of it, and the Nest comes back even after a long pause
            son.groups["P5"].transport, son.groups["P5"].uri = "PLAYING", ZONE_URI
            mux.calls.clear()
            cs._quiet_since[NEST] = _time.monotonic() - 100
            out = await cs.echo_test(R.scenes.get(v["id"]), 30)
            assert out["mode"] == "music" and mux.calls == [("clicks", "v-abc", 30.0)], (out, mux.calls)
            ha.calls.clear()
            await cs.tick()
            assert ha.took("play_media")[-1]["media_content_id"] == "http://192.168.1.5:8090/zone/v-abc.mp3"
            # ... and the timer ends the test by itself
            await cs.echo_test(R.scenes.get(v["id"]), 0.05)
            await asyncio.sleep(0.15)
            assert cs._echo is None and mux.calls[-1] == ("clicks", "v-abc", 0)
            assert not [x for x in son.log if x[0] == "restore"]  # our own music was never touched

    asyncio.run(_echo())
    print("echo test without music (2.26) ok")
    print("smoke tests OK")
