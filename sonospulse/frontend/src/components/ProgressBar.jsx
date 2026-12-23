import { useRef, useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { clamp, fmtTime } from '../lib/format.js';
import { Digits } from './ui.jsx';

// Position is interpolated client-side from the server anchor (position @ position_ts).
export default function ProgressBar({ np, clockOffset, onSeek }) {
  const [scrub, setScrub] = useState(null);
  const bar = useRef(null);
  const dragging = useRef(false);
  useTicker(np.playing && !!np.duration, 500);

  const duration = np.duration || 0;
  let position = np.position || 0;
  if (np.playing && np.position_ts) position += (Date.now() - clockOffset.current - np.position_ts) / 1000;
  position = clamp(position, 0, duration || position);
  const shown = scrub ?? position;
  const seekable = np.can_seek && duration > 0;

  const at = (x) => {
    const r = bar.current.getBoundingClientRect();
    return clamp((x - r.left) / r.width, 0, 1) * duration;
  };
  const step = (e) => {
    const d = { ArrowRight: 10, ArrowLeft: -10 }[e.key];
    if (d && seekable) { e.preventDefault(); onSeek(clamp(position + d, 0, duration)); }
  };
  const handlers = seekable ? {
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); dragging.current = true; setScrub(at(e.clientX)); },
    onPointerMove: (e) => { if (dragging.current) setScrub(at(e.clientX)); },
    onPointerUp: (e) => {
      if (!dragging.current) return;
      dragging.current = false;
      onSeek(at(e.clientX));
      setTimeout(() => setScrub(null), 900);
    },
    onPointerCancel: () => { dragging.current = false; setScrub(null); },
  } : {};
  if (!duration) return <p className="flex h-11 items-center text-meta font-semibold text-fg-2">{np.playing ? 'Live' : ''}</p>;

  return (
    <div className="w-full select-none">
      <div ref={bar} {...handlers} onKeyDown={step} role="slider" tabIndex={seekable ? 0 : -1} aria-label="Stelle im Song" aria-valuemin={0} aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(shown)} aria-valuetext={fmtTime(shown)} className={`relative -mt-3 flex h-11 touch-none items-end pb-2 ${seekable ? 'cursor-pointer' : ''}`}>
        <div className="relative h-1 w-full overflow-hidden rounded-full bg-fill-2">
          <div className="absolute inset-0 origin-left bg-fg" style={{ transform: `scaleX(${shown / duration})` }} />
        </div>
        {scrub != null && <div className="absolute bottom-[3px] h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-fg" style={{ left: `${(shown / duration) * 100}%` }} />}
      </div>
      <div className="flex justify-between text-meta text-fg-2">
        <span><Digits>{fmtTime(shown)}</Digits></span>
        <span><Digits>{`−${fmtTime(Math.max(0, duration - shown))}`}</Digits></span>
      </div>
    </div>
  );
}
