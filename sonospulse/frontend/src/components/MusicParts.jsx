// Everything that shows music is one of two things: a line (SongRow) or a cover (Tile). Start page, search,
// artist, album and playlist pages are all made of these – so a tap, a hold and a swipe mean the same everywhere.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useLongPress } from '../lib/gestures.js';
import { fmtDuration } from '../lib/search.js';
import { Chevron, More, Play, PlayNext } from './Icons.jsx';
import { Cover, SectionHead, Spinner, TextButton } from './ui.jsx';

// 2.4: what plays now + the long-press menu, for every tile without threading props everywhere
export const BrowserCtx = createContext({ np: null, onMenu: () => {}, onAction: () => {}, busy: null, wide: true });
export const KIND = { track: 'Song', song: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Künstler', favorite: 'Sonos-Favorit' };
export const SERVICE = { spotify: 'Spotify', youtube: 'YouTube Music', sonos: 'Sonos' };
const CONTAINERS = new Set(['album', 'playlist', 'artist']);
export const isContainer = (it) => it?.service !== 'sonos' && !it?.tracks && CONTAINERS.has(it?.kind);
export const isPlayingItem = (item, np) => Boolean(
  np?.playing && np?.title && item?.title
  && (item.title === np.title || (item.kind === 'album' && item.title === np.album)),
);
const kindLabel = (it) => (it.video === 'ugc' ? 'Video' : it.video === 'music' ? 'Musikvideo' : KIND[it.kind] ?? it.kind);

/** A line of a list: tap = play / open, hold or the dots = menu, swipe right = play next. `inShelf`: the row lies in a sideways shelf, so no swipe and no dots. */
export function SongRow({ item, n = null, onPlay = null, showKind = false, inShelf = false }) {
  const { np, onMenu, onAction, busy } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const queueable = item.service !== 'sonos' && !inShelf;
  const swipe = useSwipeNext(() => onAction('next', item));
  const playing = isPlayingItem(item, np);
  const container = isContainer(item);
  const mine = busy != null && busy === (item.id ?? item.ref);
  const kind = kindLabel(item);
  const meta = [(showKind || container) && !item.subtitle?.includes(kind) ? kind : item.video === 'ugc' ? 'Video' : null, item.subtitle, fmtDuration(item.duration)].filter(Boolean).join(' · ');
  return (
    <li className="group relative min-w-0 snap-start list-none overflow-hidden">
      {swipe.dx > 0 && (
        <div className={`absolute inset-y-0 left-0 flex items-center gap-2 overflow-hidden whitespace-nowrap rounded-md pl-4 text-body font-semibold ${swipe.armed ? 'bg-fg text-page' : 'bg-fill text-fg-2'}`}
          style={{ width: swipe.dx }}><PlayNext size={20} className="shrink-0" /> Als Nächstes</div>
      )}
      <div className="flex items-center" style={{ transform: swipe.dx ? `translateX(${swipe.dx}px)` : undefined, transition: swipe.dx ? 'none' : 'transform .2s', touchAction: inShelf ? undefined : 'pan-y' }}
        {...mergeHandlers(press, queueable ? swipe.handlers : {})}>
        <button type="button" disabled={mine} onClick={onPlay ?? (() => onAction(container ? 'open' : 'play', item))} className="row min-w-0 flex-1">
          {n != null && <span className="w-6 shrink-0 text-body tabular-nums text-fg-2">{n}</span>}
          {mine ? <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-sm bg-fill"><Spinner /></span>
            : <Cover src={item.cover} round={item.kind === 'artist'} playing={playing} />}
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-row ${playing ? 'font-bold' : 'font-semibold'}`}>{item.title}</span>
            {(meta || showKind) && <span className="flex items-center gap-1.5 text-meta text-fg-2">
              {showKind && <SourceBadge service={item.service} also={item.also} />}<span className="truncate">{meta}</span>
            </span>}
          </span>
        </button>
        {!inShelf && <button type="button" aria-label={`Mehr zu ${item.title}`} onClick={() => onMenu(item)} className="btn-icon -mr-3 h-11 w-11 text-fg-2"><More size={20} /></button>}
      </div>
    </li>
  );
}

/** A cover: tap = play (song, favourite) or open (album, playlist, artist), hold = menu. */
export function Tile({ item, className = 'w-36 sm:w-40' }) {
  const { np, onMenu, onAction, busy } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const round = item.kind === 'artist';
  const container = isContainer(item);
  const mine = busy != null && busy === item.id;
  return (
    <div className={`group relative shrink-0 snap-start ${className}`} {...press}>
      <button type="button" onClick={() => onAction(container ? 'open' : 'play', item)} className="block w-full text-left">
        <span className="relative block">
          <Cover big src={item.cover} title={item.title} round={round} size="aspect-square w-full" playing={isPlayingItem(item, np)} />
          {mine && <span className="absolute inset-0 flex items-center justify-center rounded-md bg-pure-black/55 text-pure-white"><Spinner size={26} /></span>}
        </span>
        <span className={`mt-2 block truncate text-body font-semibold ${round ? 'text-center' : ''}`}>{item.title}</span>
        <span className={`block truncate text-meta text-fg-2 ${round ? 'text-center' : ''}`}>{item.folder ? 'Ordner' : round ? 'Künstler' : item.subtitle || KIND[item.kind] || ''}</span>
      </button>
      {!item.folder && container && (
        // only where a mouse is: play without opening
        <button type="button" aria-label={`${item.title} abspielen`} onClick={() => onAction('play', item)}
          className="absolute right-2 top-2 hidden h-11 w-11 items-center justify-center rounded-full bg-fg text-page opacity-0 transition focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:flex"><Play size={22} /></button>
      )}
    </div>
  );
}

/** A row of covers that runs off the right edge of the page. */
export function Shelf({ title, items, onAll, action }) {
  if (!items?.length) return null;
  return (
    <section className="mb-9">
      <SectionHead title={title} action={action ?? (onAll && <TextButton onClick={onAll}>Alle</TextButton>)} />
      <div className="scroll-row -mx-page flex snap-x gap-3.5 overflow-x-auto px-page">
        {items.map((it, i) => <Tile key={`${it.service}:${it.kind}:${it.id}:${i}`} item={it} />)}
      </div>
    </section>
  );
}

/** Songs are read, not looked at: three lines per column, more columns to the right. */
export function RowShelf({ title, items, action }) {
  if (!items?.length) return null;
  return (
    <section className="mb-9">
      <SectionHead title={title} action={action} />
      <ul className="scroll-row -mx-page -mt-1 grid snap-x auto-cols-[min(84%,330px)] grid-flow-col gap-x-5 overflow-x-auto px-page" style={{ gridTemplateRows: `repeat(${Math.min(3, items.length)}, auto)` }}>
        {items.map((it, i) => <SongRow key={`${it.service}:${it.kind}:${it.id}:${i}`} item={it} inShelf />)}
      </ul>
    </section>
  );
}

export const Grid = ({ items }) => (
  <div className="grid grid-cols-2 gap-x-3.5 gap-y-6 min-[520px]:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
    {items.map((it, i) => <Tile key={`${it.service}:${it.kind}:${it.id}:${i}`} item={it} className="w-full" />)}
  </div>
);

export function SongList({ title, items, onAll, showKind = false, columns = false }) {
  if (!items?.length) return null;
  return (
    <section className="mb-9">
      {title && <SectionHead title={title} action={onAll && <TextButton onClick={onAll}>Alle</TextButton>} />}
      <ul className={columns ? 'md:columns-2 md:gap-10' : ''}>{items.map((it, i) => <SongRow key={`${it.service}:${it.kind}:${it.id}:${i}`} item={it} showKind={showKind} />)}</ul>
    </section>
  );
}

export function BackButton({ onClick }) {
  return (
    <button type="button" onClick={onClick} className="-ml-2 flex h-14 items-center gap-1 pr-4 text-body font-semibold">
      <Chevron size={24} className="rotate-90" /> Zurück
    </button>
  );
}

/** Something is missing or went wrong: what it is, and what to do. */
export function Message({ title, children, action }) {
  return (
    <div className="mb-9 max-w-prose rounded-md bg-fill p-4">
      {title && <p className="text-row font-semibold">{title}</p>}
      {children && <p className="mt-0.5 text-body text-fg-2">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ListSkeleton({ n = 6 }) {
  return (
    <div aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="row"><div className="skeleton h-12 w-12 rounded-sm" />
          <div className="flex-1"><div className="skeleton h-4 w-1/2 rounded-sm" /><div className="skeleton mt-2 h-3 w-1/3 rounded-sm" /></div></div>
      ))}
    </div>
  );
}

export function ShelfSkeleton({ title, rows = false }) {
  return (
    <section className="mb-9" aria-hidden>
      {title ? <SectionHead title={title} /> : <div className="skeleton mb-4 h-5 w-40 rounded-sm" />}
      {rows ? <ListSkeleton n={3} /> : (
      <div className="flex gap-3.5 overflow-hidden">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="w-36 shrink-0 sm:w-40"><div className="skeleton aspect-square rounded-md" /><div className="skeleton mt-2.5 h-3.5 w-3/4 rounded-sm" /></div>
        ))}
      </div>
      )}
    </section>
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
