import { useRef, useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { clamp, fmtTime } from '../lib/format.js';

// Position is interpolated client-side from the server anchor (position @ position_ts).
export default function ProgressBar({ np, clockOffset, onSeek }) {
  const [scrub, setScrub] = useState(null);
  const bar = useRef(null);
  const dragging = useRef(false);
  useTicker(np.playing && !!np.duration, 250);

  const duration = np.duration || 0;
  let position = np.position || 0;
  if (np.playing && np.position_ts) {
    position += (Date.now() - clockOffset.current - np.position_ts) / 1000;
  }
  position = clamp(position, 0, duration || position);
  const shown = scrub ?? position;
  const pct = duration ? (shown / duration) * 100 : 0;
  const seekable = np.can_seek && duration > 0;

  const at = (x) => {
    const r = bar.current.getBoundingClientRect();
    return clamp((x - r.left) / r.width, 0, 1) * duration;
  };

  const handlers = seekable ? {
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); dragging.current = true; setScrub(at(e.clientX)); },
    onPointerMove: (e) => { if (dragging.current) setScrub(at(e.clientX)); },
    onPointerUp: (e) => {
      if (!dragging.current) return;
      dragging.current = false;
      const target = at(e.clientX);
      onSeek(target);
      setTimeout(() => setScrub(null), 900);
    },
    onPointerCancel: () => { dragging.current = false; setScrub(null); },
  } : {};

  return (
    <div className="w-full select-none">
      <div
        ref={bar}
        {...handlers}
        className={`group relative flex h-6 items-center touch-none ${seekable ? 'cursor-pointer' : ''}`}
      >
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/15 transition-all group-active:h-2.5">
          <div className="absolute inset-y-0 left-0 rounded-full bg-white" style={{ width: `${pct}%` }} />
        </div>
        {seekable && (
          <div
            className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow transition-opacity group-hover:opacity-100 group-active:opacity-100"
            style={{ left: `${pct}%` }}
          />
        )}
      </div>
      <div className="mt-1 flex justify-between text-xs font-medium tabular-nums text-white/55">
        <span>{duration ? fmtTime(shown) : (np.playing ? 'LIVE' : '')}</span>
        <span>{duration ? `-${fmtTime(Math.max(0, duration - shown))}` : ''}</span>
      </div>
    </div>
  );
}
