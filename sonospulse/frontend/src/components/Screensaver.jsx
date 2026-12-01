import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTicker } from '../hooks/useSonosPulse.js';
import { artUrl } from '../lib/api.js';
import { Disc } from './Icons.jsx';
import HouseView from './House.jsx';
import { LyricsLines } from './Lyrics.jsx';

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
export default function Screensaver({ enabled, np, groupName, lyrics, clockOffset, state, command, onError }) {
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
  const cover = artUrl(np?.cover);
  const now = new Date();
  const time = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

  return createPortal(
    <div className="dark-scope fixed inset-0 z-[60] flex cursor-pointer items-center justify-center overflow-hidden bg-ink" onPointerDown={() => setIdle(false)}>
      {cover && (
        <div className="absolute inset-[-10%] bg-cover bg-center opacity-50"
          style={{ backgroundImage: `url("${cover}")`, filter: 'blur(70px) saturate(1.4)' }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 to-black/70" />
      <div className="relative flex w-full max-w-5xl flex-col items-center gap-10 px-10 lg:flex-row lg:justify-center">
        {frameHouse ? (
          <div className="w-full max-w-3xl flex-1">
            <HouseView state={state} command={command} onError={onError} readOnly maxH="62vh" />
          </div>
        ) : (
          <div className="aspect-square w-[min(60vw,46vh)] overflow-hidden rounded-[32px] bg-white/5 shadow-cover ring-1 ring-white/10 lg:w-[min(38vw,62vh)]">
            {cover ? <img src={cover} alt="" className="h-full w-full object-cover" />
              : <div className="flex h-full w-full items-center justify-center text-white/20"><Disc size={120} /></div>}
          </div>
        )}
        <div className="text-center lg:text-left">
          <div className="text-7xl font-bold tabular-nums tracking-tight lg:text-8xl">{time}</div>
          <div className="mt-1 text-lg capitalize text-white/60">{date}</div>
          {np?.title && (
            <div className="mt-8 max-w-md">
              <div className="line-clamp-2 text-3xl font-semibold">{np.title}</div>
              <div className="mt-1 line-clamp-1 text-xl text-white/60">{np.artist}</div>
              {groupName && <div className="mt-3 text-sm uppercase tracking-widest text-white/40">{groupName}</div>}
              {lyrics?.synced?.length > 0 && <LyricsLines np={np} lyrics={lyrics} clockOffset={clockOffset} />}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
