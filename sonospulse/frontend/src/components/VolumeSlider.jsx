import { useEffect, useRef, useState } from 'react';
import { clamp } from '../lib/format.js';

const SEND_EVERY_MS = 70; // client throttle; the backend additionally coalesces to 120 ms per speaker
const HOLD_MS = 1500; // keep the local value after release until the speaker confirms
const TAP_SLOP = 8; // px a finger may move and still count as a tap

/**
 * Volume slider.
 * onChange(value, phase) – phase: 'start' | undefined (move) | 'end'
 *
 * 2.6.4 – no more accidental changes while scrolling:
 *  - Mouse: click or drag anywhere on the bar (as before).
 *  - Touch: drag the knob (a 44 px grip around it); a tap on the bar jumps there; a swipe that
 *    starts on the bar scrolls the page / the row and leaves the volume alone.
 */
export default function VolumeSlider({ value, onChange, disabled = false, large = false, label = 'Lautstärke' }) {
  const [local, setLocal] = useState(null);
  const track = useRef(null);
  const dragging = useRef(false);
  const grab = useRef(0); // finger offset from the knob centre, so grabbing does not jump
  const tap = useRef(null); // {x, y, id} – touch on the bar: tap or scroll?
  const last = useRef(null);
  const lastSent = useRef(0);
  const trailing = useRef(null);
  const holdTimer = useRef(null);

  useEffect(() => () => { clearTimeout(trailing.current); clearTimeout(holdTimer.current); }, []);

  const shown = local ?? value ?? 0;

  const valueFrom = (clientX) => {
    const r = track.current.getBoundingClientRect();
    return Math.round(clamp((clientX - grab.current - r.left) / r.width, 0, 1) * 100);
  };

  const send = (v, phase) => {
    clearTimeout(trailing.current);
    const now = Date.now();
    if (phase || now - lastSent.current >= SEND_EVERY_MS) {
      lastSent.current = now;
      onChange(v, phase);
    } else {
      trailing.current = setTimeout(() => {
        lastSent.current = Date.now();
        onChange(v);
      }, SEND_EVERY_MS - (now - lastSent.current));
    }
  };

  const set = (v, phase) => {
    last.current = v;
    setLocal(v);
    send(v, phase);
  };

  const release = () => {
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setLocal(null), HOLD_MS);
  };

  const onPointerDown = (e) => {
    if (disabled) return;
    const onGrip = Boolean(e.target.closest?.('[data-grip]'));
    if (e.pointerType !== 'mouse' && !onGrip) {
      // finger on the bar: could be the start of a scroll – decide on release
      tap.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      return;
    }
    const r = track.current.getBoundingClientRect();
    grab.current = onGrip ? e.clientX - (r.left + (r.width * shown) / 100) : 0;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    dragging.current = true;
    clearTimeout(holdTimer.current);
    set(valueFrom(e.clientX), 'start');
  };

  const onPointerMove = (e) => {
    if (dragging.current) {
      set(valueFrom(e.clientX));
      return;
    }
    const t = tap.current;
    if (t && t.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_SLOP) tap.current = null;
  };

  const onPointerUp = (e) => {
    if (dragging.current) {
      dragging.current = false;
      set(valueFrom(e.clientX), 'end');
      grab.current = 0;
      release();
      return;
    }
    const t = tap.current;
    tap.current = null;
    if (t && t.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) <= TAP_SLOP) {
      grab.current = 0;
      set(valueFrom(e.clientX), 'end'); // a tap on the bar jumps there
      release();
    }
  };

  const onPointerCancel = () => {
    // the browser took over (scrolling): finish a drag with the last value, ignore a pending tap
    tap.current = null;
    if (!dragging.current) return;
    dragging.current = false;
    grab.current = 0;
    if (last.current != null) send(last.current, 'end');
    release();
  };

  const onKeyDown = (e) => {
    const step = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2 }[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    set(clamp(shown + step, 0, 100), 'end');
    release();
  };

  const h = large ? 'h-3' : 'h-2';
  const thumb = large ? 'h-7 w-7' : 'h-5 w-5';
  const moving = dragging.current;

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      style={{ touchAction: 'manipulation' }}
      className={`group relative flex w-full cursor-pointer items-center py-3 outline-none ${disabled ? 'opacity-40' : ''}`}
    >
      <div className={`relative w-full overflow-hidden rounded-full bg-white/15 ${h}`}>
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-white/80 to-white"
          style={{ width: `${shown}%`, transition: moving ? 'none' : 'width 180ms ease-out' }}
        />
      </div>
      {/* the knob with a large invisible grip: touching it drags immediately (no scrolling) */}
      <div
        data-grip
        className="absolute top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
        style={{ left: `${shown}%`, touchAction: 'none', transition: moving ? 'none' : 'left 180ms ease-out' }}
      >
        <div className={`rounded-full bg-white shadow-lg shadow-pure-black/40 ring-4 ring-black/10 transition-transform group-active:scale-110 ${thumb}`} />
      </div>
    </div>
  );
}
