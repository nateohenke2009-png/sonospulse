import { useEffect, useRef, useState } from 'react';

// Elements inside a swipe area that keep their own pointer handling (buttons, sliders, seek bar).
const INTERACTIVE = 'button, a, input, textarea, select, [data-noswipe]';

/**
 * Swipe with a finger (or the mouse): the content follows the pointer on the locked axis,
 * a release beyond `threshold` px calls onSwipe('left' | 'right' | 'up' | 'down'),
 * a release without movement calls onTap. Too short -> snaps back, nothing happens.
 */
export function useSwipe({ onSwipe, onTap, threshold = 70, axes = 'xy' } = {}) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const s = useRef(null);

  const reset = () => {
    s.current = null;
    setOffset({ x: 0, y: 0 });
  };

  const handlers = {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const own = e.target.closest?.(INTERACTIVE);
      if (own && !own.matches('[data-swipe]')) return; // data-swipe: a button (for keyboards) that is part of the swipe area
      s.current = { x: e.clientX, y: e.clientY, lock: null, id: e.pointerId };
    },
    onPointerMove: (e) => {
      const st = s.current;
      if (!st || st.id !== e.pointerId) return;
      const dx = e.clientX - st.x;
      const dy = e.clientY - st.y;
      if (!st.lock && Math.hypot(dx, dy) > 8) {
        const lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (!axes.includes(lock)) {
          s.current = null; // e.g. vertical scrolling in a horizontal-only area
          return;
        }
        st.lock = lock;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
      if (st.lock) setOffset({ x: st.lock === 'x' ? dx : 0, y: st.lock === 'y' ? dy : 0 });
    },
    onPointerUp: (e) => {
      const st = s.current;
      reset();
      if (!st || st.id !== e.pointerId) return;
      const dx = e.clientX - st.x;
      const dy = e.clientY - st.y;
      if (!st.lock) {
        onTap?.(e);
        return;
      }
      if (st.lock === 'x' && Math.abs(dx) > threshold) onSwipe?.(dx < 0 ? 'left' : 'right');
      else if (st.lock === 'y' && Math.abs(dy) > threshold * 0.7) onSwipe?.(dy < 0 ? 'up' : 'down');
    },
    onPointerCancel: reset,
  };
  const dragging = Boolean(s.current?.lock);
  return { handlers, offset, dragging };
}

/**
 * Long press (touch) or right click (mouse) -> callback. The click that follows a long press
 * is swallowed, so the tile does not also start playing.
 */
export function useLongPress(cb, ms = 480) {
  const timer = useRef(null);
  const start = useRef(null);
  const fired = useRef(false);
  const clear = () => {
    clearTimeout(timer.current);
    timer.current = null;
  };
  const fire = () => {
    if (fired.current) return;
    fired.current = true;
    try { navigator.vibrate?.(12); } catch { /* not supported */ }
    cb();
  };
  return {
    onPointerDown: (e) => {
      fired.current = false;
      start.current = [e.clientX, e.clientY];
      clear();
      if (e.pointerType !== 'mouse') timer.current = setTimeout(fire, ms);
    },
    onPointerMove: (e) => {
      if (start.current && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 10) clear();
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (e) => {
      e.preventDefault();
      clear();
      fire();
    },
    onClickCapture: (e) => {
      if (fired.current) {
        e.stopPropagation();
        e.preventDefault();
        fired.current = false;
      }
    },
  };
}

const VOL_PX = 3.2; // px finger travel per volume point (a whole cover ≈ 100)
const VOL_SEND_MS = 80;

/**
 * 2.21: gestures on the big cover – drag up/down = volume (live, with a light tick every 5 %),
 * drag left/right = next/previous song (no mouse wheel: it would hijack page scrolling).
 * Returns the handlers, the horizontal offset and the volume to show while dragging (null otherwise).
 */
export function useCoverGestures({ volume, onVolume, onSwipe, threshold = 70 }) {
  const [dx, setDx] = useState(0);
  const [shown, setShown] = useState(null);
  const s = useRef(null);
  const sent = useRef(0);
  const trailing = useRef(null);
  const hide = useRef(null);

  const send = (v, phase) => {
    clearTimeout(trailing.current);
    const now = Date.now();
    if (phase || now - sent.current >= VOL_SEND_MS) {
      sent.current = now;
      onVolume?.(v, phase);
    } else {
      trailing.current = setTimeout(() => { sent.current = Date.now(); onVolume?.(v); }, VOL_SEND_MS - (now - sent.current));
    }
  };
  const show = (v) => {
    clearTimeout(hide.current);
    setShown(v);
  };
  const fadeOut = () => {
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setShown(null), 900);
  };

  const handlers = {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest?.(INTERACTIVE.replace(', [data-noswipe]', ''))) return;
      s.current = { x: e.clientX, y: e.clientY, id: e.pointerId, lock: null, start: volume ?? 0, last: volume ?? 0 };
    },
    onPointerMove: (e) => {
      const st = s.current;
      if (!st || st.id !== e.pointerId) return;
      const ddx = e.clientX - st.x;
      const ddy = e.clientY - st.y;
      if (!st.lock && Math.hypot(ddx, ddy) > 8) {
        st.lock = Math.abs(ddx) > Math.abs(ddy) ? 'x' : 'y';
        if (st.lock === 'y' && onVolume == null) { s.current = null; return; }
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        if (st.lock === 'y') { send(st.start, 'start'); show(st.start); }
      }
      if (st.lock === 'x') setDx(ddx);
      if (st.lock === 'y') {
        const v = Math.max(0, Math.min(100, Math.round(st.start - ddy / VOL_PX)));
        if (v !== st.last) {
          if (Math.floor(v / 5) !== Math.floor(st.last / 5) || v === 0 || v === 100) {
            try { navigator.vibrate?.(4); } catch { /* not supported */ }
          }
          st.last = v;
          show(v);
          send(v);
        }
      }
    },
    onPointerUp: (e) => {
      const st = s.current;
      s.current = null;
      setDx(0);
      if (!st || st.id !== e.pointerId || !st.lock) return;
      if (st.lock === 'y') { send(st.last, 'end'); fadeOut(); return; }
      const ddx = e.clientX - st.x;
      if (Math.abs(ddx) > threshold) onSwipe?.(ddx < 0 ? 'left' : 'right');
    },
    onPointerCancel: () => {
      const st = s.current;
      s.current = null;
      setDx(0);
      if (st?.lock === 'y') { send(st.last, 'end'); fadeOut(); }
    },
  };
  return { handlers, dx, shown };
}

/**
 * 2.22: pull down at the very top of the page -> refresh (touch only). Listens on `ref`'s element,
 * so sheets (portals) and the player never trigger it. Returns how far the page is pulled (px).
 * A swipe that is more sideways than down (a row of tiles, a volume slider) never counts.
 */
export const PULL_AT = 70;
export function usePullToRefresh(ref, onRefresh) {
  const [pull, setPull] = useState(0);
  const cb = useRef(onRefresh);
  cb.current = onRefresh;
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let start = null;
    let dist = 0;
    const set = (d) => { dist = d; setPull(d); };
    const down = (e) => {
      start = window.scrollY <= 0 && e.touches.length === 1 && !e.target.closest('input, [data-noswipe]')
        ? [e.touches[0].clientX, e.touches[0].clientY, null] : null;
    };
    const move = (e) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start[0];
      const dy = e.touches[0].clientY - start[1];
      if (start[2] === null && Math.hypot(dx, dy) > 8) start[2] = dy > Math.abs(dx) * 1.3; // decide once
      if (!start[2] || window.scrollY > 0) { if (dist) set(0); if (start[2] === false) start = null; return; }
      set(Math.min(PULL_AT * 1.6, Math.max(0, dy) * 0.5));
    };
    const up = () => {
      if (start && dist >= PULL_AT) cb.current();
      start = null;
      if (dist) set(0);
    };
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
  }, [ref]);
  return pull;
}
