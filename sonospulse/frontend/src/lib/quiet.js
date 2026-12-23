// 3.0 "Ruhe im Haus": pause every room that plays, and later let exactly these rooms play on.
// Remembered on this device; forgotten after 12 hours or as soon as somebody starts one of the rooms again.
import { useCallback, useEffect, useState } from 'react';
import { groupNow } from './groups.js';

const KEY = 'sonospulse.quiet';
const KEEP_MS = 12 * 3600 * 1000;

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return v && Date.now() - v.at < KEEP_MS ? v : null;
  } catch { return null; }
}
function save(v) {
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* private mode */ }
}

export function useQuiet(state, command, onError) {
  const [kept, setKept] = useState(load);
  const [busy, setBusy] = useState(false);
  const groups = state?.groups ?? [];
  const playing = groups.filter((g) => !g.track?.tv && groupNow(g, state).playing);
  const set = useCallback((v) => { save(v); setKept(v); }, []);

  const paused = kept ? groups.filter((g) => kept.rooms.some((u) => g.members.includes(u)) && groupNow(g, state).paused) : [];
  // somebody plays again in one of these rooms -> the quiet is over, nothing to bring back
  const over = Boolean(kept && !busy && Date.now() - kept.at > 6000 && groups.length && !paused.length);
  useEffect(() => { if (over) set(null); }, [over, set]);

  const pauseAll = useCallback(async () => {
    setBusy(true);
    const rooms = playing.map((g) => g.id);
    set({ at: Date.now(), rooms });
    const r = await Promise.allSettled(rooms.map((uid) => command('transport', { action: 'pause', uid })));
    const failed = r.find((x) => x.status === 'rejected');
    if (failed) onError(failed.reason);
    setBusy(false);
  }, [playing, command, onError, set]);

  const resume = useCallback(async () => {
    setBusy(true);
    const r = await Promise.allSettled(paused.map((g) => command('transport', { action: 'play', uid: g.id })));
    const failed = r.find((x) => x.status === 'rejected');
    if (failed) onError(failed.reason);
    set(null);
    setBusy(false);
  }, [paused, command, onError, set]);

  return { playing: playing.length, waiting: playing.length ? 0 : paused.length, busy, pauseAll, resume };
}
