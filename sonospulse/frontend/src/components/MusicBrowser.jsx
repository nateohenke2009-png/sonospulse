import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, artUrl } from '../lib/api.js';
import { FavoritesGrid } from './Favorites.jsx';
import { Close, Disc, Play, Star } from './Icons.jsx';

/** Slide-over panel on tablets / desktops. */
export function MusicDrawer({ open, onClose, ...props }) {
  return (
    <div className={`fixed inset-0 z-40 ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div onClick={onClose}
        className={`absolute inset-0 bg-black/50 backdrop-blur-sm transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0'}`} />
      <aside className={`glass-strong absolute right-0 top-0 flex h-full w-full max-w-xl flex-col px-4 transition-transform duration-300 ease-soft ${
        open ? 'translate-x-0' : 'translate-x-full'}`}>
        <div className="pt-safe flex items-center justify-between pb-3 pl-1">
          <h2 className="text-xl font-bold">Musik</h2>
          <button type="button" aria-label="Schließen" onClick={onClose} className="btn-icon h-11 w-11"><Close /></button>
        </div>
        {open && <MusicBrowser {...props} onPlayed={onClose} />}
      </aside>
    </div>
  );
}

const TABS = [
  ['spotify', 'Spotify'],
  ['youtube', 'YouTube Music'],
  ['favorites', 'Favoriten'],
];
const KIND = { track: 'Song', song: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Künstler' };

function Tile({ item, onPlay, busy }) {
  const [broken, setBroken] = useState(false);
  return (
    <button type="button" onClick={() => onPlay(item)} disabled={busy}
      className="group flex items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-white/5 active:scale-[.98] disabled:opacity-60">
      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/10">
        {item.cover && !broken ? (
          <img src={artUrl(item.cover)} alt="" loading="lazy" className="h-full w-full object-cover"
            onError={() => setBroken(true)} draggable={false} />
        ) : <div className="flex h-full w-full items-center justify-center text-white/25"><Disc size={24} /></div>}
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition group-hover:opacity-100">
          {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <Play size={20} />}
        </div>
      </div>
      <div className="min-w-0">
        <div className="truncate font-medium">{item.title}</div>
        <div className="truncate text-sm text-white/50">
          {KIND[item.kind] ?? item.kind}{item.subtitle ? ` · ${item.subtitle}` : ''}
        </div>
      </div>
    </button>
  );
}

function Section({ title, items, onPlay, busyId }) {
  if (!items?.length) return null;
  return (
    <section className="mb-5">
      <div className="mb-1 px-2 text-xs font-semibold uppercase tracking-widest text-white/45">{title}</div>
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {items.map((it) => <Tile key={`${it.kind}:${it.id}`} item={it} onPlay={onPlay} busy={busyId === it.id} />)}
      </div>
    </section>
  );
}

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Browse Spotify / YouTube Music / Sonos favorites and play in the active group –
 * made for a living-room tablet, no phone needed.
 */
export default function MusicBrowser({ state, command, onError, onPlayed }) {
  const [tab, setTab] = useState('spotify');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(null);
  const [library, setLibrary] = useState(null);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const q = useDebounced(query.trim(), 450);
  const seq = useRef(0);
  const activeName = state?.groups?.find((g) => g.id === state?.active_group)?.name;

  useEffect(() => {
    apiGet('music/status').then(setStatus).catch(() => setStatus({}));
  }, []);

  useEffect(() => {
    if (tab === 'spotify' && status?.spotify?.available && !library) {
      apiGet('music/spotify/library').then(setLibrary).catch((e) => setLibrary({ error: e.message }));
    }
  }, [tab, status, library]);

  useEffect(() => {
    setResults(null);
    if (!q || tab === 'favorites') return;
    const my = ++seq.current;
    setLoading(true);
    apiGet(`music/${tab}/search?q=${encodeURIComponent(q)}`)
      .then((r) => { if (my === seq.current) setResults(r); })
      .catch((e) => { if (my === seq.current) setResults({ error: e.message }); })
      .finally(() => { if (my === seq.current) setLoading(false); });
  }, [q, tab]);

  const play = async (item) => {
    setBusyId(item.id);
    try {
      if (item.service === 'spotify') {
        await apiPost('music/spotify/play', { uri: item.id, context: item.context });
      } else {
        await apiPost('music/youtube/play', { kind: item.kind, id: item.id });
      }
      onPlayed?.();
    } catch (e) {
      onError(e);
    } finally {
      setBusyId(null);
    }
  };

  const svc = tab === 'favorites' ? null : status?.[tab];
  const unavailable = svc && !svc.available;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-3 flex gap-1 rounded-2xl bg-white/5 p-1">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setTab(id); setResults(null); }}
            className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${
              tab === id ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`}>
            {label}
          </button>
        ))}
      </div>

      {activeName && (
        <div className="mb-3 px-1 text-xs text-white/45">Spielt in: <b className="text-white/70">{activeName}</b> (oben wechseln)</div>
      )}

      {tab !== 'favorites' && (
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tab === 'spotify' ? 'Spotify durchsuchen …' : 'YouTube Music durchsuchen …'}
          className="mb-4 w-full select-text rounded-2xl bg-white/10 px-4 py-3 outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-accent"
        />
      )}

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-6">
        {tab === 'favorites' && (
          <>
            <div className="mb-4 rounded-2xl bg-white/5 p-3 text-xs text-white/50">
              <b className="text-white/70">Apple Music:</b> Playlists und Sender in der Sonos-S1-App als Favorit speichern –
              sie erscheinen dann hier und starten mit einem Tipp.
            </div>
            <FavoritesGrid favorites={state?.favorites} command={command} onError={onError} onPlayed={onPlayed} />
          </>
        )}

        {unavailable && (
          <div className="rounded-2xl bg-white/5 p-5 text-center text-sm text-white/60">
            <Star className="mx-auto mb-2 text-white/30" size={28} />
            {svc.reason}
          </div>
        )}

        {tab !== 'favorites' && !unavailable && (
          <>
            {loading && <div className="py-6 text-center text-white/50">Suche …</div>}
            {results?.error && <div className="py-6 text-center text-red-300">{results.error}</div>}
            {Array.isArray(results) && (
              results.length
                ? <Section title="Ergebnisse" items={results} onPlay={play} busyId={busyId} />
                : <div className="py-6 text-center text-white/50">Nichts gefunden.</div>
            )}
            {!q && tab === 'spotify' && (
              library?.error ? <div className="py-6 text-center text-red-300">{library.error}</div>
                : !library ? <div className="py-6 text-center text-white/50">Lade deine Bibliothek …</div>
                  : (
                    <>
                      <Section title="Zuletzt gehört" items={library.recent} onPlay={play} busyId={busyId} />
                      <Section title="Deine Playlists" items={library.playlists} onPlay={play} busyId={busyId} />
                      <Section title="Lieblingssongs" items={library.liked} onPlay={play} busyId={busyId} />
                    </>
                  )
            )}
            {!q && tab === 'youtube' && (
              <div className="py-6 text-center text-sm text-white/50">
                Suche nach Songs, Alben oder Playlists. Ein Song startet automatisch einen passenden Mix.
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
