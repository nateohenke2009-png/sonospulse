import { useRef, useState } from 'react';
import { artUrl } from '../lib/api.js';
import { useCoverGestures } from '../lib/gestures.js';
import { Disc, Mic, Muted, Next, Pause, Play, Prev, QueueIcon, Volume } from './Icons.jsx';
import LyricsSheet from './Lyrics.jsx';
import QueueSheet from './QueueSheet.jsx';
import ProgressBar from './ProgressBar.jsx';
import SleepTimer, { SleepBadge } from './SleepTimer.jsx';
import VolumeSlider from './VolumeSlider.jsx';

const BADGE = {
  spotify: 'bg-[#1db954]/20 text-[#5ef08f] ring-[#1db954]/40',
  youtube: 'bg-[#ff0033]/20 text-[#ff6b84] ring-[#ff0033]/40',
  sonos: 'bg-white/10 text-white/80 ring-white/20',
};

export function SourceBadge({ np }) {
  if (!np?.source) return null;
  return (
    <span className={`chip ring-1 ${BADGE[np.source] ?? BADGE.sonos}`}>
      {np.playing && (
        <span className="flex h-3 items-end gap-[2px]">
          {[0, 0.2, 0.4].map((d) => (
            <span key={d} className="eq-bar block h-3 w-[3px] rounded-sm bg-current" style={{ animationDelay: `${d}s` }} />
          ))}
        </span>
      )}
      {np.source_label || np.source}
    </span>
  );
}

export default function NowPlaying({
  np, groupName, deviceName, clockOffset, command, onError, sleepTimer, compact = false, queue, lyrics, sleepOn = true,
  volume, onVolume,
}) {
  const [sleepOpenTick, setSleepOpenTick] = useState(0);
  const [sheet, setSheet] = useState(null); // 'queue' | 'lyrics'
  const hasLyrics = lyrics?.found && (lyrics.synced?.length || lyrics.plain);
  const items = queue?.items ?? [];
  // 2.26: songs waiting behind other music count too
  const waitAt = queue?.waiting && !queue.active ? items.findIndex((it) => it.qid === queue.waiting.qid) : -1;
  const queued = waitAt >= 0 ? items.length - waitAt
    : queue?.active ? items.length - Math.max(queue?.index ?? -1, -1) - 1 : 0;
  const has = Boolean(np?.title);
  const cover = artUrl(np?.cover);
  const [brokenCover, setBrokenCover] = useState(null); // remembers a cover URL that failed to load
  const dir = useRef(0); // 2.21: the next cover flies in from the side we skipped to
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
  const flyFrom = dir.current;

  return (
    <section className={`flex w-full flex-col items-center ${compact ? 'gap-5' : 'gap-7'}`}>
      <div
        {...gesture.handlers}
        data-noswipe
        title={onVolume && has ? 'Hoch/runter wischen: Lautstärke · seitlich: Song wechseln' : undefined}
        className={`relative aspect-square w-full select-none overflow-hidden rounded-[28px] bg-white/5 shadow-cover ring-1 ring-white/10 ${
          compact ? 'max-w-[min(78vw,360px)]' : 'max-w-[min(42vh,460px)]'
        }`}
        style={{
          touchAction: 'none',
          transform: gesture.dx ? `translateX(${gesture.dx}px) rotate(${gesture.dx / 40}deg)` : undefined,
          opacity: gesture.dx ? Math.max(0.45, 1 - Math.abs(gesture.dx) / 320) : undefined,
          transition: gesture.dx ? 'none' : 'transform .3s cubic-bezier(.22,.61,.36,1), opacity .3s',
        }}
      >
        {cover && cover !== brokenCover ? (
          <img key={cover} src={cover} alt="" className="cover-in h-full w-full object-cover" draggable={false}
            style={{ '--fly': `${flyFrom * 46}px` }}
            onError={() => setBrokenCover(cover)} />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-white/20">
            <Disc size={96} />
          </div>
        )}
        {gesture.shown != null && <VolumeOverlay value={gesture.shown} />}
      </div>

      <div className="flex w-full max-w-xl flex-col items-center gap-2 text-center">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <SourceBadge np={np} />
          {groupName && <span className="chip bg-white/5 text-white/70 ring-1 ring-white/10">{groupName}</span>}
          {sleepOn && <SleepBadge timer={sleepTimer} clockOffset={clockOffset} onClick={() => setSleepOpenTick((t) => t + 1)} />}
          {hasLyrics && (
            <button type="button" onClick={() => setSheet('lyrics')}
              className="chip bg-white/10 text-white/80 ring-1 ring-white/15 transition hover:bg-white/15">
              <Mic size={14} /> Songtext
            </button>
          )}
        </div>
        <h1 className={`line-clamp-2 font-bold tracking-tight ${compact ? 'text-2xl' : 'text-3xl xl:text-4xl'}`}>
          {has ? np.title : 'Nichts läuft gerade'}
        </h1>
        <p className={`text-lg text-white/70 ${has ? 'line-clamp-1' : 'line-clamp-2 max-w-md text-base text-white/55'}`}>
          {has ? [np.artist, np.album].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ')
            : `Wähle „${deviceName || 'SonosPulse'}“ in Spotify oder YouTube Music – oder starte einen Favoriten.`}
        </p>
      </div>

      <div className="w-full max-w-xl" data-noswipe>
        <ProgressBar np={np} clockOffset={clockOffset} onSeek={(position) => run('seek', { position })} />
      </div>

      <div className="flex items-center gap-4 sm:gap-8">
        <button type="button" aria-label="Warteschlange" title="Warteschlange" onClick={() => setSheet('queue')}
          className="btn-icon relative h-12 w-12 text-white/70 hover:text-white">
          <QueueIcon />
          {queued > 0 && (
            <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-accent px-1 text-[11px] font-bold leading-[18px] text-black">{queued}</span>
          )}
        </button>
        <button type="button" aria-label="Zurück" className="btn-icon h-16 w-16 text-white/90"
          disabled={!np?.can_skip} onClick={() => run('previous')}>
          <Prev size={34} />
        </button>
        <button
          type="button"
          aria-label={np?.playing ? 'Pause' : 'Wiedergabe'}
          disabled={!np?.source}
          onClick={() => run(np?.playing ? 'pause' : 'play')}
          className="inline-flex h-[84px] w-[84px] items-center justify-center rounded-full bg-accent text-black shadow-xl shadow-pure-black/30 transition active:scale-95 disabled:opacity-30"
        >
          {np?.loading ? (
            <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-black/20 border-t-black" />
          ) : np?.playing ? <Pause size={38} /> : <Play size={38} className="translate-x-[2px]" />}
        </button>
        <button type="button" aria-label="Weiter" className="btn-icon h-16 w-16 text-white/90"
          disabled={!np?.can_skip} onClick={() => run('next')}>
          <Next size={34} />
        </button>
        {sleepOn ? <SleepTimer key={sleepOpenTick} openInitially={sleepOpenTick > 0} timer={sleepTimer} clockOffset={clockOffset}
          groupName={groupName} command={command} onError={onError} disabled={!groupName} /> : <span className="h-12 w-12" />}
      </div>
      {/* 2.26: the room's volume right under the controls (the phone had an empty area here) */}
      {onVolume && volume != null && (
        <div className="flex w-full max-w-md items-center gap-3 px-2" data-noswipe>
          <Volume size={18} className="shrink-0 text-white/55" />
          <VolumeSlider value={volume} label={groupName ? `Lautstärke ${groupName}` : 'Lautstärke'} onChange={onVolume} />
          <span className="w-8 shrink-0 text-right text-sm font-medium tabular-nums text-white/65">{volume}</span>
        </div>
      )}
      <QueueSheet open={sheet === 'queue'} onClose={() => setSheet(null)} queue={queue} onError={onError} playing={np?.playing} />
      <LyricsSheet open={sheet === 'lyrics'} onClose={() => setSheet(null)} np={np} lyrics={lyrics} clockOffset={clockOffset} />
    </section>
  );
}

/** 2.21: big number while the volume is changed on the cover – the cover darkens from the top down to the level */
function VolumeOverlay({ value }) {
  return (
    <div className="dark-scope pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-pure-white"
      role="status" aria-live="polite">
      <div className="absolute inset-0 bg-pure-black/55" />
      <div className="absolute inset-x-0 bottom-0 bg-accent/35 transition-[height] duration-75" style={{ height: `${value}%` }} />
      <span className="relative">{value === 0 ? <Muted size={34} /> : <Volume size={34} />}</span>
      <span className="relative text-6xl font-bold tabular-nums tracking-tight">{value}</span>
      <span className="relative text-sm font-semibold text-white/80">Lautstärke</span>
    </div>
  );
}
