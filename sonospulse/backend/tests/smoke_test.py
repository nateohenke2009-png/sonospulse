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


if __name__ == "__main__":
    test_bond_roles()
    test_scene_store()
    asyncio.run(_volume_scaling())
    asyncio.run(_sleep_timer())
    test_install_integration()
    print("smoke tests OK")
