import { useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { artUrl } from '../lib/api.js';
import { useSwipe } from '../lib/gestures.js';
import { Chevron, Disc, Next, Pause, Play, Prev } from './Icons.jsx';
import VolumeSlider from './VolumeSlider.jsx';

function position(np, clockOffset) {
  let pos = np?.position || 0;
  if (np?.playing && np?.position_ts) pos += (Date.now() - (clockOffset?.current ?? 0) - np.position_ts) / 1000;
  return np?.duration ? Math.min(pos, np.duration) : pos;
}

/**
 * 2.4: always-visible player bar (like YouTube Music). Tap or swipe up = big player,
 * swipe left/right = next/previous song. Tinted with the cover colour.
 */
export default function MiniPlayer({ np, group, clockOffset, command, onError, onOpen, wide = false, children }) {
  useTicker(Boolean(np?.playing && np?.duration), 1000);
  const [brokenCover, setBrokenCover] = useState(null);
  const run = (action) => command('transport', { action }).catch(onError);
  const { handlers, offset } = useSwipe({
    onTap: onOpen,
    onSwipe: (dir) => {
      if (dir === 'up') onOpen();
      else if (np?.can_skip && dir === 'left') run('next');
      else if (np?.can_skip && dir === 'right') run('previous');
    },
  });
  const has = Boolean(np?.title);
  const cover = artUrl(np?.cover);
  const pct = np?.duration ? (position(np, clockOffset) / np.duration) * 100 : 0;
  const dragging = offset.x !== 0 || offset.y !== 0;

  return (
    <div className="glass-strong relative overflow-hidden rounded-[22px]" {...handlers}
      style={{ touchAction: 'pan-y' }}>
      <div className="absolute inset-0 bg-gradient-to-r from-accent/20 via-accent/10 to-transparent transition-colors duration-1000" />
      {has && np?.duration > 0 && <div className="absolute inset-x-0 top-0 h-[3px] bg-white/10" />}
      <div className="absolute left-0 top-0 h-[3px] rounded-r-full bg-accent shadow-[0_0_10px_rgb(var(--accent)/0.9)] transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} />
      <div className="relative flex items-center gap-3 px-3 py-2.5"
        style={{
          transform: `translate(${offset.x}px, ${Math.min(0, offset.y)}px)`,
          opacity: dragging ? Math.max(0.35, 1 - Math.abs(offset.x) / 260) : 1,
          transition: dragging ? 'none' : 'transform .25s cubic-bezier(.22,.61,.36,1), opacity .25s',
        }}>
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white/5 shadow-md shadow-pure-black/30 ring-1 ring-white/10">
          {cover && cover !== brokenCover ? (
            <img key={cover} src={cover} alt="" draggable={false} className="animate-in h-full w-full object-cover"
              onError={() => setBrokenCover(cover)} />
          ) : <div className="flex h-full w-full items-center justify-center text-white/25"><Disc size={20} /></div>}
        </div>
        <div className="min-w-0 flex-1 cursor-pointer select-none">
          <div className="truncate font-semibold">{has ? np.title : 'Nichts läuft gerade'}</div>
          <div className="truncate text-sm text-white/55">
            {has ? [np.artist, group?.name].filter(Boolean).join(' · ') : (group?.name ? `${group.name} · Musik oben auswählen` : 'Musik oben auswählen')}
          </div>
        </div>
        <button type="button" aria-label="Zurück" disabled={!np?.can_skip} onClick={() => run('previous')}
          className="btn-icon hidden h-11 w-11 text-white/85 sm:inline-flex"><Prev size={24} /></button>
        <button type="button" aria-label={np?.playing ? 'Pause' : 'Wiedergabe'} disabled={!np?.source}
          onClick={() => run(np?.playing ? 'pause' : 'play')}
          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent text-black shadow-lg shadow-pure-black/25 transition active:scale-95 disabled:opacity-30">
          {np?.loading ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-black/20 border-t-black" />
            : np?.playing ? <Pause size={24} /> : <Play size={24} className="translate-x-[1px]" />}
        </button>
        <button type="button" aria-label="Weiter" disabled={!np?.can_skip} onClick={() => run('next')}
          className="btn-icon h-11 w-11 text-white/85"><Next size={24} /></button>
        {wide && group && (
          <div className="hidden w-44 items-center lg:flex" data-noswipe>
            <VolumeSlider value={group.volume}
              onChange={(v, phase) => command('group_volume', { coordinator: group.id, volume: v, phase }).catch(onError)} />
          </div>
        )}
        <button type="button" aria-label="Player öffnen" onClick={onOpen}
          className="btn-icon hidden h-10 w-10 text-white/60 sm:inline-flex"><Chevron size={20} className="rotate-180" /></button>
      </div>
      {/* 2.11: phone – the Musik | Haus switch lives in the same island */}
      {children}
    </div>
  );
}
