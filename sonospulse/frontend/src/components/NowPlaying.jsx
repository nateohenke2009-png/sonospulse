import { useRef, useState } from 'react';
import { artUrl } from '../lib/api.js';
import { useCoverGestures } from '../lib/gestures.js';
import { Muted, Next, Pause, Play, Prev, Volume } from './Icons.jsx';
import ProgressBar from './ProgressBar.jsx';
import { Spinner } from './ui.jsx';
import VolumeSlider from './VolumeSlider.jsx';

/** Cover, title, position, transport, volume – the left half of the big player (all of it on a phone). */
export default function NowPlaying({ np, group, clockOffset, command, onError, onVolume, wide = false }) {
  const has = Boolean(np?.title);
  const cover = artUrl(np?.cover);
  const volume = group?.volume;
  const [brokenCover, setBrokenCover] = useState(null); // remembers a cover URL that failed to load
  const dir = useRef(0); // 2.21: the next cover comes in from the side we skipped to
  const run = (action, extra = {}) => {
    if (action === 'next') dir.current = 1;
    else if (action === 'previous') dir.current = -1;
    return command('transport', { action, ...extra }).catch(onError);
  };
  // 2.21: up/down on the cover = volume of the room, left/right = next/previous song
  const gesture = useCoverGestures({
    volume,
    onVolume: onVolume && has ? onVolume : null,
    onSwipe: (d) => np?.can_skip && run(d === 'left' ? 'next' : 'previous'),
  });
  const artist = [np?.artist, np?.album].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ');

  return (
    <section className={`mx-auto flex h-full w-full flex-col justify-center ${wide ? 'max-w-[min(520px,58vh)]' : 'max-w-md'}`}>
      <div {...gesture.handlers} data-noswipe
        className={`relative mx-auto aspect-square w-full select-none overflow-hidden rounded-md bg-fill ${wide ? '' : 'max-w-[min(100%,44dvh)]'}`}
        style={{
          touchAction: 'none',
          transform: gesture.dx ? `translateX(${gesture.dx}px)` : undefined,
          opacity: gesture.dx ? Math.max(0.45, 1 - Math.abs(gesture.dx) / 320) : undefined,
          transition: gesture.dx ? 'none' : 'transform .28s cubic-bezier(.2,.7,.2,1), opacity .28s',
        }}>
        {cover && cover !== brokenCover ? (
          <img key={cover} src={cover} alt="" className="cover-in h-full w-full object-cover" draggable={false}
            style={{ '--fly': `${dir.current * 46}px` }} onError={() => setBrokenCover(cover)} />
        ) : <span className="line-clamp-5 absolute inset-x-6 bottom-6 text-title font-bold leading-tight tracking-tight">{np?.title}</span>}
        {gesture.shown != null && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-pure-black/60 text-pure-white" role="status" aria-live="polite">
            {gesture.shown === 0 ? <Muted size={32} /> : <Volume size={32} />}
            <span className="text-[4rem] font-bold leading-none tabular-nums">{gesture.shown}</span>
          </div>
        )}
      </div>

      <div className={`${wide ? 'mt-7' : 'mt-6'} min-h-[64px]`}>
        <h1 className="line-clamp-2 text-title font-bold tracking-tight">{np?.title}</h1>
        <p className="mt-0.5 truncate text-row text-fg-2">{artist}</p>
      </div>

      <div className="mt-2" data-noswipe>
        <ProgressBar np={np} clockOffset={clockOffset} onSeek={(position) => run('seek', { position })} />
      </div>

      <div className="mt-3 flex items-center justify-center gap-7">
        <button type="button" aria-label="Zurück" className="btn-icon h-16 w-16" disabled={!np?.can_skip} onClick={() => run('previous')}><Prev size={34} /></button>
        <button type="button" aria-label={np?.playing ? 'Pause' : 'Wiedergabe'} disabled={!np?.source} onClick={() => run(np?.playing ? 'pause' : 'play')}
          className="btn-icon h-[76px] w-[76px] bg-fg text-page hover:bg-fg/90 active:bg-fg/80">
          {np?.loading ? <Spinner size={30} /> : np?.playing ? <Pause size={36} /> : <Play size={36} />}
        </button>
        <button type="button" aria-label="Weiter" className="btn-icon h-16 w-16" disabled={!np?.can_skip} onClick={() => run('next')}><Next size={34} /></button>
      </div>

      {onVolume && volume != null && (
        <div className="mt-3 flex items-center gap-3" data-noswipe>
          <Volume size={20} className="shrink-0 text-fg-2" />
          <VolumeSlider value={volume} label={`Lautstärke ${group.name}`} onChange={onVolume} />
          <span className="w-7 shrink-0 text-right text-body font-semibold tabular-nums text-fg-2">{volume}</span>
        </div>
      )}
    </section>
  );
}
