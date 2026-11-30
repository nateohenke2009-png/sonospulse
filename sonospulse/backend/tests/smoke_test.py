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


if __name__ == "__main__":
    test_bond_roles()
    test_scene_store()
    asyncio.run(_volume_scaling())
    print("smoke tests OK")
