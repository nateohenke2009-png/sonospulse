import { useEffect, useRef, useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { apiGet } from '../lib/api.js';
import { Sheet } from './Controls.jsx';

/** Fetches lyrics (LRCLIB) whenever the track changes. */
export function useLyrics(np) {
  const [lyrics, setLyrics] = useState(null);
  const key = np?.title ? `${np.title}|${np.artist ?? ''}` : '';
  useEffect(() => {
    setLyrics(null);
    if (!key) return undefined;
    let alive = true;
    const p = new URLSearchParams({ title: np.title, artist: np.artist ?? '', album: np.album ?? '' });
    if (np.duration) p.set('duration', String(Math.round(np.duration)));
    const t = setTimeout(() => {
      apiGet(`lyrics?${p}`).then((r) => { if (alive) setLyrics(r); }).catch(() => { if (alive) setLyrics({ found: false }); });
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return lyrics;
}

/** Current playback position, interpolated from the server anchor. */
export function usePosition(np, clockOffset, active) {
  useTicker(active && !!np?.playing, 250);
  let pos = np?.position || 0;
  if (np?.playing && np?.position_ts) pos += (Date.now() - (clockOffset?.current ?? 0) - np.position_ts) / 1000;
  return pos;
}

export function lineIndex(synced, pos) {
  if (!synced?.length) return -1;
  let i = -1;
  for (let n = 0; n < synced.length; n += 1) {
    if (synced[n][0] <= pos + 0.3) i = n;
    else break;
  }
  return i;
}

/** Lyrics with the current line highlighted and scrolled to the middle (sheet + big player). */
export function LyricsBody({ np, lyrics, clockOffset, active = true, height = 'max-h-[65vh]' }) {
  const pos = usePosition(np, clockOffset, active);
  const synced = lyrics?.synced;
  const idx = lineIndex(synced, pos);
  const box = useRef(null);
  useEffect(() => {
    const el = box.current?.querySelector(`[data-l="${idx}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [idx, active]);

  let body;
  if (!lyrics) body = <p className="py-8 text-center text-white/50">Suche Songtext …</p>;
  else if (lyrics.instrumental) body = <p className="py-8 text-center text-white/50">♪ Instrumental</p>;
  else if (synced?.length) {
    body = (
      <div ref={box} className="space-y-3 py-[30vh] text-center">
        {synced.map(([t, line], i) => (
          <p key={`${t}-${i}`} data-l={i}
            className={`text-xl font-semibold transition-all duration-300 ${i === idx ? 'scale-105 text-white' : i < idx ? 'text-white/30' : 'text-white/45'}`}>
            {line || '♪'}
          </p>
        ))}
      </div>
    );
  } else if (lyrics.plain) body = <p className="whitespace-pre-line py-2 text-center text-lg leading-relaxed text-white/80">{lyrics.plain}</p>;
  else body = <p className="py-8 text-center text-white/50">Kein Songtext gefunden.</p>;

  return (
    <>
      <div className={`-mx-2 overflow-y-auto overflow-x-hidden px-2 scroll-thin ${height}`}>{body}</div>
      <p className="mt-3 text-center text-[11px] text-white/30">Songtexte von LRCLIB</p>
    </>
  );
}

export default function LyricsSheet({ open, onClose, np, lyrics, clockOffset }) {
  return (
    <Sheet open={open} onClose={onClose} title={np?.title ? `Songtext · ${np.title}` : 'Songtext'}>
      <LyricsBody np={np} lyrics={lyrics} clockOffset={clockOffset} active={open} />
    </Sheet>
  );
}

/** Two lines (current + next) for the screensaver. */
export function LyricsLines({ np, lyrics, clockOffset }) {
  const pos = usePosition(np, clockOffset, true);
  const idx = lineIndex(lyrics?.synced, pos);
  if (idx < 0) return null;
  const cur = lyrics.synced[idx]?.[1];
  const next = lyrics.synced[idx + 1]?.[1];
  return (
    <div className="mt-6 max-w-md">
      <div key={idx} className="animate-in text-2xl font-semibold text-white/90">{cur || '♪'}</div>
      {next && <div className="mt-2 text-lg text-white/40">{next}</div>}
    </div>
  );
}
