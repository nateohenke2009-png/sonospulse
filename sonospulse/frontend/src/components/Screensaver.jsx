import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTicker } from '../hooks/useSonosPulse.js';
import HouseView from './House.jsx';
import { LyricsLines } from './Lyrics.jsx';
import { Cover } from './ui.jsx';

const IDLE_MS = 3 * 60 * 1000;
const KEY = 'sonospulse.tablet';

const HOUSE_KEY = 'sonospulse.ssHouse';

/** 2.5: the photo frame can show the house with the playing rooms instead of the big cover. */
export function useFrameHouse() {
  const [on, setOn] = useState(() => localStorage.getItem(HOUSE_KEY) === '1');
  const set = (v) => {
    localStorage.setItem(HOUSE_KEY, v ? '1' : '0');
    setOn(v);
  };
  return [on, set];
}

export function useTabletMode() {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) === '1');
  const set = (v) => {
    localStorage.setItem(KEY, v ? '1' : '0');
    setOn(v);
  };
  // Android app: keep the display on while tablet mode is active
  useEffect(() => {
    try { window.SonosPulseApp?.keepScreenOn?.(on); } catch { /* not in the app */ }
  }, [on]);
  return [on, set];
}

/** Picture-frame view after a few idle minutes: big cover, title, clock. Tap to wake. */
export default function Screensaver({ enabled, np, lyrics, clockOffset, state, command, onError }) {
  const [frameHouse] = useFrameHouse();
  const [idle, setIdle] = useState(false);
  useTicker(idle, 15000);

  useEffect(() => {
    if (!enabled) {
      setIdle(false);
      return undefined;
    }
    let timer = setTimeout(() => setIdle(true), IDLE_MS);
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), IDLE_MS);
    };
    const events = ['pointerdown', 'keydown', 'wheel'];
    events.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, wake));
    };
  }, [enabled]);

  if (!enabled || !idle) return null;
  const cover = np?.cover;
  const now = new Date();
  const time = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

  // the picture wanders a few pixels every minute – nothing burns into the display of a tablet on the wall
  const m = now.getMinutes();
  const drift = { transform: `translate(${((m % 5) - 2) * 6}px, ${((m % 7) - 3) * 5}px)` };
  return createPortal(
    <div className="dark-scope fixed inset-0 z-[60] flex cursor-pointer items-center justify-center overflow-hidden bg-pure-black p-[6vmin] text-fg" onPointerDown={() => setIdle(false)}>
      <div className="flex w-full max-w-6xl flex-col items-start justify-center gap-[5vmin] landscape:flex-row landscape:items-end landscape:justify-start" style={drift}>
        {frameHouse ? (
          <div className="w-full min-w-0 landscape:w-[54%] landscape:shrink-0"><HouseView state={state} command={command} onError={onError} readOnly maxH="70vh" /></div>
        ) : cover && <Cover big src={np.cover} title={np.title} size="h-[52vmin] w-[52vmin] landscape:h-[66vmin] landscape:w-[66vmin]" />}
        <div className="min-w-0 landscape:flex-1">
          <div className="text-clock flex font-bold tracking-tight"><span>{time.slice(0, 2)}</span><span className="mx-[0.04em] -translate-y-[0.06em]">:</span><span>{time.slice(3)}</span></div>
          <div className="text-head text-fg-2">{date}</div>
          {np?.title && (
            <div className="mt-[5vmin] max-w-md">
              <div className="line-clamp-2 text-title font-bold tracking-tight">{np.title}</div>
              <div className="mt-1 line-clamp-1 text-head text-fg-2">{np.artist}</div>
              {lyrics?.synced?.length > 0 && <LyricsLines np={np} lyrics={lyrics} clockOffset={clockOffset} />}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
