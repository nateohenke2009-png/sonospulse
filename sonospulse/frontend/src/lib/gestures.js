import { useRef, useState } from 'react';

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
      if (e.target.closest?.(INTERACTIVE)) return;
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
