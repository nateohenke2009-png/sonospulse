// Small pieces shared by the music browser and the 2.19 search (own file: no import cycle).
import { createContext, useEffect, useRef, useState } from 'react';
import { artUrl } from '../lib/api.js';
import { Disc } from './Icons.jsx';

// 2.4: what plays now + the long-press menu, for every tile without threading props everywhere
export const BrowserCtx = createContext({ np: null, onMenu: () => {}, wide: true });
export const KIND = { track: 'Song', song: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Künstler', favorite: 'Favorit' };
export const SERVICE = { spotify: 'Spotify', youtube: 'YouTube Music', sonos: 'Sonos' };

export function Cover({ src, size = 'h-14 w-14', round = false, className = '' }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`relative shrink-0 overflow-hidden bg-white/5 ring-1 ring-white/10 ${round ? 'rounded-full' : 'rounded-xl'} ${size} ${className}`}>
      {src && !broken ? (
        <img src={artUrl(src)} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} draggable={false} />
      ) : <div className="flex h-full w-full items-center justify-center text-white/25"><Disc size={22} /></div>}
    </div>
  );
}

export function ListSkeleton({ n = 6, size = 'h-14 w-14' }) {
  return (
    <div className="space-y-1">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-2">
          <div className={`skeleton rounded-xl ${size}`} />
          <div className="flex-1"><div className="skeleton h-3.5 w-1/2 rounded" /><div className="skeleton mt-2 h-3 w-1/3 rounded opacity-60" /></div>
        </div>
      ))}
    </div>
  );
}

/** 2.19: tiny service logo next to a result – the source is a detail now, not a heading */
function Logo({ service }) {
  if (service === 'spotify') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
        <circle cx="12" cy="12" r="12" fill="#1db954" />
        <path d="M6.5 9.3c3.8-1.1 8-.8 11.2 1M7.2 12.6c3-.8 6.3-.5 8.9.9M7.8 15.7c2.4-.6 4.8-.4 6.8.7" stroke="#000" strokeWidth="1.7" strokeLinecap="round" fill="none" />
      </svg>
    );
  }
  if (service === 'youtube') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
        <circle cx="12" cy="12" r="12" fill="#ff0033" />
        <path d="M9.6 7.8v8.4l6.8-4.2z" fill="#fff" />
      </svg>
    );
  }
  return null;
}

export function SourceBadge({ service, also }) {
  const list = [service, ...(also ?? [])].filter((s) => s === 'spotify' || s === 'youtube');
  if (!list.length) return null;
  const label = list.map((s) => SERVICE[s]).join(' + ');
  return <span className="inline-flex shrink-0 items-center gap-0.5" title={label} aria-label={label}>{list.map((s) => <Logo key={s} service={s} />)}</span>;
}

/** several pointer-handler objects on one element */
export function mergeHandlers(...hs) {
  const out = {};
  for (const h of hs) {
    for (const [k, fn] of Object.entries(h)) {
      const prev = out[k];
      out[k] = prev ? (e) => { prev(e); fn(e); } : fn;
    }
  }
  return out;
}

/**
 * 2.19: drag a row to the right = "Als Nächstes" (touch only; the mouse has the buttons).
 * Vertical scrolling stays untouched: the row needs `touch-action: pan-y`.
 */
export function useSwipeNext(onFire, threshold = 88) {
  const [dx, setDx] = useState(0);
  const st = useRef(null);
  const swallow = useRef(false);
  const end = (e) => {
    const s = st.current;
    st.current = null;
    if (s?.lock === 'x') {
      swallow.current = true; // the click after a swipe must not start the song
      if (e && e.clientX - s.x >= threshold) onFire();
    }
    setDx(0);
  };
  return {
    dx,
    armed: dx >= threshold,
    handlers: {
      onPointerDown: (e) => {
        swallow.current = false;
        if (e.pointerType === 'mouse') return;
        st.current = { x: e.clientX, y: e.clientY, lock: null, id: e.pointerId, buzz: false };
      },
      onPointerMove: (e) => {
        const s = st.current;
        if (!s || s.id !== e.pointerId) return;
        const x = e.clientX - s.x;
        const y = e.clientY - s.y;
        if (!s.lock && Math.hypot(x, y) > 10) {
          s.lock = x > 0 && Math.abs(x) > Math.abs(y) * 1.4 ? 'x' : 'no';
          if (s.lock === 'x') { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ } }
        }
        if (s.lock !== 'x') return;
        const v = Math.max(0, Math.min(x, threshold * 1.6));
        if (v >= threshold && !s.buzz) {
          s.buzz = true;
          try { navigator.vibrate?.(10); } catch { /* not supported */ }
        } else if (v < threshold) s.buzz = false;
        setDx(v);
      },
      onPointerUp: end,
      onPointerCancel: () => end(null),
      onClickCapture: (e) => {
        if (swallow.current) {
          e.preventDefault();
          e.stopPropagation();
          swallow.current = false;
        }
      },
    },
  };
}

export function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
