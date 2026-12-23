import { useEffect, useRef, useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { apiGet } from '../lib/api.js';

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

/** Lyrics, left-aligned like a page; the current line is bright and stays in the middle. */
export function LyricsBody({ np, lyrics, clockOffset, active = true, wide = false }) {
  const pos = usePosition(np, clockOffset, active);
  const synced = lyrics?.synced;
  const idx = lineIndex(synced, pos);
  const box = useRef(null);
  useEffect(() => {
    box.current?.querySelector(`[data-l="${idx}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [idx, active]);
  if (!lyrics) return <p className="py-8 text-row text-fg-2">Suche den Songtext …</p>;
  if (lyrics.instrumental) return <p className="py-8 text-row text-fg-2">Instrumental</p>;
  if (!synced?.length && !lyrics.plain) return <p className="py-8 text-row text-fg-2">Für diesen Song gibt es keinen Text.</p>;
  return (
    <>
      {synced?.length ? (
        <div ref={box} className={`space-y-3 ${wide ? 'py-[24vh]' : 'pb-[30vh] pt-2'}`}>
          {synced.map(([t, line], i) => (
            <p key={`${t}-${i}`} data-l={i} className={`text-head font-bold leading-snug transition-opacity duration-300 ${i === idx ? '' : 'opacity-60'}`}>{line || '♪'}</p>
          ))}
        </div>
      ) : <p className="whitespace-pre-line py-2 text-row leading-relaxed">{lyrics.plain}</p>}
      <p className="mt-4 text-meta text-fg-2">Songtexte von LRCLIB</p>
    </>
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
      <div key={idx} className="animate-in text-head font-semibold">{cur || '♪'}</div>
      {next && <div className="mt-1 text-row text-fg-2">{next}</div>}
    </div>
  );
}
