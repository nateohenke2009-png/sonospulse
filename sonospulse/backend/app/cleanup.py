"""
2.21.2: one-time clean-up after the muted live test of 4 Dec 2026 (Nate asked Claude to test everything on the
real system, speakers muted). The test songs landed in "Weiterhören" (history) and in the December recap (diary).
This removes exactly what was recorded in that test window – once; a marker file keeps it from running again.
Sonos favourites are kept (one already was in "Weiterhören" before the test).
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

log = logging.getLogger("sonospulse.cleanup")

TEST_WINDOW = (1796416380, 1796417400)  # 2026-12-04 20:33 – 20:50 UTC
MARKER = ".cleanup-livetest-2026-12-04"


def remove_live_test(data_dir: str, window: tuple[int, int] = TEST_WINDOW) -> int:
    base = Path(data_dir)
    marker = base / MARKER
    if marker.exists():
        return 0
    lo, hi = window
    removed = 0
    hist = base / "history.json"
    try:
        items = json.loads(hist.read_text(encoding="utf-8"))
        keep = [i for i in items if not (lo <= int(i.get("at") or 0) <= hi and i.get("service") != "sonos")]
        if len(keep) != len(items):
            removed += len(items) - len(keep)
            hist.write_text(json.dumps(keep, ensure_ascii=False), encoding="utf-8")
    except (OSError, ValueError, TypeError):
        pass
    diary = base / "diary" / "2026-12.jsonl"
    try:
        lines = diary.read_text(encoding="utf-8").splitlines()
        keep_lines = []
        for line in lines:
            try:
                t = int(json.loads(line).get("t") or 0)
            except (ValueError, AttributeError):
                keep_lines.append(line)
                continue
            if lo <= t <= hi:
                removed += 1
            else:
                keep_lines.append(line)
        if len(keep_lines) != len(lines):
            diary.write_text("".join(f"{x}\n" for x in keep_lines), encoding="utf-8")
    except OSError:
        pass
    try:
        base.mkdir(parents=True, exist_ok=True)
        marker.write_text("done", encoding="utf-8")
    except OSError:
        pass
    if removed:
        log.info("removed %d entries of the muted live test (4 Dec 2026)", removed)
    return removed
