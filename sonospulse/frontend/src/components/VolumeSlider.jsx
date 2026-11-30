import { useEffect, useRef, useState } from 'react';
import { clamp } from '../lib/format.js';

const SEND_EVERY_MS = 70; // client throttle; the backend additionally coalesces to 120 ms per speaker
const HOLD_MS = 1500; // keep the local value after release until the speaker confirms

/**
 * Touch-friendly slider (pointer events, full-width hit area).
 * onChange(value, phase) – phase: 'start' | undefined (move) | 'end'
 */
export default function VolumeSlider({ value, onChange, disabled = false, large = false, label = 'Lautstärke' }) {
  const [local, setLocal] = useState(null);
  const track = useRef(null);
  const dragging = useRef(false);
  const lastSent = useRef(0);
  const trailing = useRef(null);
  const holdTimer = useRef(null);

  useEffect(() => () => { clearTimeout(trailing.current); clearTimeout(holdTimer.current); }, []);

  const shown = local ?? value ?? 0;

  const valueFrom = (clientX) => {
    const r = track.current.getBoundingClientRect();
    return Math.round(clamp((clientX - r.left) / r.width, 0, 1) * 100);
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

  const onPointerDown = (e) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = true;
    clearTimeout(holdTimer.current);
    const v = valueFrom(e.clientX);
    setLocal(v);
    send(v, 'start');
  };
  const onPointerMove = (e) => {
    if (!dragging.current) return;
    const v = valueFrom(e.clientX);
    setLocal(v);
    send(v);
  };
  const onPointerUp = (e) => {
    if (!dragging.current) return;
    dragging.current = false;
    const v = valueFrom(e.clientX);
    setLocal(v);
    send(v, 'end');
    holdTimer.current = setTimeout(() => setLocal(null), HOLD_MS);
  };
  const onKeyDown = (e) => {
    const step = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2 }[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    const v = clamp(shown + step, 0, 100);
    setLocal(v);
    send(v, 'end');
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setLocal(null), HOLD_MS);
  };

  const h = large ? 'h-3' : 'h-2';
  const thumb = large ? 'h-7 w-7' : 'h-5 w-5';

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
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      className={`group relative flex w-full cursor-pointer touch-none items-center py-3 outline-none ${disabled ? 'opacity-40' : ''}`}
    >
      <div className={`relative w-full overflow-hidden rounded-full bg-white/15 ${h}`}>
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-white/80 to-white"
          style={{ width: `${shown}%`, transition: dragging.current ? 'none' : 'width 180ms ease-out' }}
        />
      </div>
      <div
        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-lg shadow-black/40 ring-4 ring-black/10 transition-transform group-active:scale-110 ${thumb}`}
        style={{ left: `${shown}%`, transition: dragging.current ? 'none' : 'left 180ms ease-out' }}
      />
    </div>
  );
}
