import { useTicker } from '../hooks/useSonosPulse.js';
import { useSwipe } from '../lib/gestures.js';
import { Next, Pause, Play, Prev, Speaker } from './Icons.jsx';
import { Cover, Spinner } from './ui.jsx';
import VolumeSlider from './VolumeSlider.jsx';

function position(np, clockOffset) {
  let pos = np?.position || 0;
  if (np?.playing && np?.position_ts) pos += (Date.now() - (clockOffset?.current ?? 0) - np.position_ts) / 1000;
  return np?.duration ? Math.min(pos, np.duration) : pos;
}

/**
 * The player line at the bottom. Tap or swipe up = big player, swipe left/right = next/previous song,
 * the room button = where the music plays. Silent room: only the room itself, nothing pretends to be a player.
 */
export default function MiniPlayer({ np, group, clockOffset, command, onError, onOpen, onRooms, onVolume, wide = false, ready = true }) {
  useTicker(Boolean(np?.playing && np?.duration), 1000);
  const run = (action) => command('transport', { action }).catch(onError);
  const { handlers, offset } = useSwipe({
    onTap: onOpen,
    onSwipe: (dir) => {
      if (dir === 'up') onOpen();
      else if (np?.can_skip && dir === 'left') run('next');
      else if (np?.can_skip && dir === 'right') run('previous');
    },
  });
  if (!np?.title) {
    return (
      <button type="button" disabled={!group} onClick={onRooms} className="flex h-12 w-full items-center gap-3 px-page text-left">
        <Speaker size={20} className="shrink-0 text-fg-2" />
        {group ? (
          <>
            <span className="min-w-0 flex-1 truncate text-body"><span className="text-fg-2">Spielt in </span><span className="font-semibold">{group.name}</span></span>
            <span className="text-body font-semibold text-fg-2">Ändern</span>
          </>
        ) : <span className="text-body text-fg-2">{ready ? 'Suche Lautsprecher …' : 'Verbinde …'}</span>}
      </button>
    );
  }
  const pct = np.duration ? position(np, clockOffset) / np.duration : 0;
  const dragging = offset.x !== 0 || offset.y !== 0;
  const playing = np.playing;
  return (
    <div className="relative" {...handlers} style={{ touchAction: 'none' }}>
      {np.duration > 0 && <div aria-hidden className="absolute inset-x-0 -top-px h-0.5 origin-left bg-fg" style={{ transform: `scaleX(${pct})`, transition: playing ? 'transform 1s linear' : 'none' }} />}
      <div className={`flex items-center gap-3 px-page ${wide ? 'h-20' : 'h-16'}`}>
        <div className="flex min-w-0 flex-1 cursor-pointer items-center gap-3" style={{
          transform: `translate(${offset.x}px, ${Math.min(0, offset.y / 3)}px)`, opacity: dragging ? Math.max(0.35, 1 - Math.abs(offset.x) / 260) : 1,
          transition: dragging ? 'none' : 'transform .2s cubic-bezier(.2,.7,.2,1), opacity .2s' }}>
          <Cover src={np.cover} size={wide ? 'h-14 w-14' : 'h-11 w-11'} />
          <button type="button" aria-label="Player öffnen" data-swipe className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center text-left" onClick={(e) => { if (e.detail === 0) onOpen(); }}>
            <span className="block w-full truncate text-body font-semibold">{np.title}</span>
            <span className="block w-full truncate text-meta text-fg-2">{[np.artist, wide ? null : group?.name].filter(Boolean).join(' · ')}</span>
          </button>
        </div>
        {wide && <button type="button" aria-label="Zurück" disabled={!np.can_skip} onClick={() => run('previous')} className="btn-icon h-11 w-11"><Prev size={24} /></button>}
        {!wide && <button type="button" aria-label={`Räume: ${group?.name ?? ''}`} onClick={onRooms} className="btn-icon h-11 w-11"><Speaker size={22} /></button>}
        <button type="button" aria-label={playing ? 'Pause' : 'Wiedergabe'} disabled={!np.source} onClick={() => run(playing ? 'pause' : 'play')}
          className={`btn-icon ${wide ? 'h-12 w-12 bg-fg text-page hover:bg-fg/85' : '-mr-2.5 h-11 w-11'}`}>
          {np.loading ? <Spinner size={22} /> : playing ? <Pause size={wide ? 24 : 28} /> : <Play size={wide ? 24 : 28} />}
        </button>
        {wide && (
          <>
            <button type="button" aria-label="Weiter" disabled={!np.can_skip} onClick={() => run('next')} className="btn-icon h-11 w-11"><Next size={24} /></button>
            <div className="flex min-w-0 flex-1 items-center justify-end gap-3" data-noswipe>
              <button type="button" aria-label={`Räume: ${group?.name ?? ''}`} onClick={onRooms} className="flex h-11 min-w-0 items-center gap-2 rounded-md px-3 text-body font-semibold transition hover:bg-fill">
                <Speaker size={20} className="shrink-0" /><span className="truncate">{group?.name}</span>
              </button>
              {onVolume && <div className="w-40 shrink-0"><VolumeSlider value={group.volume} label={`Lautstärke ${group.name}`} onChange={onVolume} /></div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
