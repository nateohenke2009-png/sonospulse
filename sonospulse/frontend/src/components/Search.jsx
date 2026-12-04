// 2.19: the new search – top hit, results by kind (not by service), filters, suggestions while typing,
// recent searches, results as soon as the first service answers, artist pages with "Mix starten".
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { useLongPress } from '../lib/gestures.js';
import { featureOn } from '../lib/features.js';
import { fmtDuration, forgetSearch, mergeResults, norm, recentSearches } from '../lib/search.js';
import { Eq, isContainer, isPlayingItem } from './Home.jsx';
import { BrowserCtx, Cover, KIND, ListSkeleton, SERVICE, SourceBadge, mergeHandlers, useDebounced, useSwipeNext } from './MusicParts.jsx';
import { Chevron, Clock, Close, FillUp, More, Play, PlayNext, Plus, Radio, Search as SearchIcon, Shuffle } from './Icons.jsx';

const SOURCES = ['spotify', 'youtube'];
const EMPTY = { q: '', spotify: [], youtube: [], errors: {} };
export const FILTERS = [['all', 'Alle'], ['song', 'Songs'], ['artist', 'Künstler'], ['album', 'Alben'], ['playlist', 'Playlists'], ['favorite', 'Favoriten']];
const TITLES = { song: 'Songs', artist: 'Künstler', album: 'Alben', playlist: 'Playlists', favorite: 'Sonos-Favoriten' };
const kindLabel = (it) => (it.video === 'ugc' ? 'Video' : it.video === 'music' ? 'Musikvideo' : KIND[it.kind] ?? it.kind);

const Spinner = ({ className = 'h-5 w-5', dark = false }) => (
  <span className={`inline-block animate-spin rounded-full border-2 ${dark ? 'border-black/25 border-t-black' : 'border-white/30 border-t-white'} ${className}`} />
);

// ------------------------------------------------------------------------------------- data
function localFavorites(state, q) {
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  return (state?.favorites ?? [])
    .filter((f) => { const t = norm(f.title); return words.every((w) => t.includes(w)); })
    .map((f) => ({ service: 'sonos', kind: 'favorite', id: f.id, title: f.title, subtitle: f.folder ? 'Ordner' : 'Sonos-Favorit', cover: f.cover, folder: f.folder }));
}

/**
 * Asks Spotify and YouTube Music separately: whatever answers first is shown at once. While a new
 * query runs, the last results stay (dimmed) instead of flashing an empty page on every key.
 */
export function useSearch(q, state, status) {
  const spFeature = featureOn(state, 'spotify');
  const on = { spotify: spFeature && status?.spotify?.available !== false, youtube: featureOn(state, 'youtube') };
  const [res, setRes] = useState(EMPTY);
  const seq = useRef(0);
  const spReason = spFeature && !on.spotify ? status?.spotify?.reason || 'nicht verbunden' : null;

  useEffect(() => {
    const my = ++seq.current;
    if (!q) { setRes(EMPTY); return; }
    const fresh = { q, spotify: on.spotify ? null : [], youtube: on.youtube ? null : [], errors: spReason ? { spotify: spReason } : {} };
    const put = (src, list, err) => {
      if (my !== seq.current) return;
      setRes((prev) => {
        const base = prev.q === q ? prev : fresh;
        return { ...base, [src]: list, errors: err ? { ...base.errors, [src]: err } : base.errors };
      });
    };
    let asked = false;
    for (const src of SOURCES) {
      if (!on[src]) continue;
      asked = true;
      apiGet(`music/${src}/search?q=${encodeURIComponent(q)}`)
        .then((r) => put(src, Array.isArray(r) ? r : []))
        .catch((e) => put(src, [], e.message));
    }
    if (!asked) setRes(fresh);
  }, [q, on.spotify, on.youtube]); // eslint-disable-line react-hooks/exhaustive-deps

  const favs = state?.favorites;
  const merged = useMemo(() => (res.q ? mergeResults({ spotify: res.spotify, youtube: res.youtube, favorites: localFavorites({ favorites: favs }, res.q) }, res.q) : null), [res, favs]);
  const stale = Boolean(q) && res.q !== q;
  const pending = stale ? SOURCES.filter((s) => on[s]) : SOURCES.filter((s) => res[s] === null);
  return { merged, stale, pending, errors: res.errors, q: res.q };
}

// ------------------------------------------------------------------------------------- bar parts
/** Suggestions while typing (YouTube Music's autocomplete). Tap = search for it, ↖ = put it in the field. */
export function SearchSuggestions({ query, onPick, onFill }) {
  const [list, setList] = useState([]);
  const dq = useDebounced(query.trim(), 160);
  useEffect(() => {
    if (!dq) { setList([]); return undefined; }
    let alive = true;
    apiGet(`music/suggest?q=${encodeURIComponent(dq)}`).then((r) => alive && setList(Array.isArray(r) ? r : [])).catch(() => {});
    return () => { alive = false; };
  }, [dq]);
  const typed = query.trim().toLowerCase();
  const shown = list.filter((s) => s.toLowerCase() !== typed).slice(0, 5);
  if (!shown.length) return null;
  return (
    <ul className="mt-1.5 overflow-hidden rounded-2xl bg-white/[0.06] py-1 ring-1 ring-white/10" role="listbox" aria-label="Vorschläge">
      {shown.map((s) => {
        const starts = s.toLowerCase().startsWith(typed);
        return (
          <li key={s} className="flex items-center">
            <button type="button" role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(s)}
              className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left transition hover:bg-white/5">
              <SearchIcon size={16} className="shrink-0 text-white/40" />
              <span className="truncate">
                {starts ? <><span className="text-white/60">{s.slice(0, typed.length)}</span><b className="font-semibold">{s.slice(typed.length)}</b></> : s}
              </span>
            </button>
            <button type="button" aria-label={`„${s}“ ins Suchfeld`} onMouseDown={(e) => e.preventDefault()} onClick={() => onFill(s)}
              className="btn-icon mr-1.5 h-9 w-9 shrink-0 text-white/40 hover:text-white"><FillUp size={16} /></button>
          </li>
        );
      })}
    </ul>
  );
}

/** Empty field: the last searches on this device. */
export function RecentSearches({ onPick }) {
  const [list, setList] = useState(recentSearches);
  if (!list.length) return null;
  const forget = (q) => { forgetSearch(q); setList(recentSearches()); };
  return (
    <div className="mt-1.5 overflow-hidden rounded-2xl bg-white/[0.06] py-1 ring-1 ring-white/10">
      <div className="flex items-center justify-between px-4 pb-0.5 pt-1.5">
        <span className="text-xs font-semibold uppercase tracking-widest text-white/50">Letzte Suchen</span>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => forget(null)}
          className="rounded-full px-2 py-1 text-xs font-semibold text-white/60 hover:text-white">Alle löschen</button>
      </div>
      <ul>
        {list.map((s) => (
          <li key={s} className="flex items-center">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(s)}
              className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left transition hover:bg-white/5">
              <Clock size={16} className="shrink-0 text-white/40" /><span className="truncate">{s}</span>
            </button>
            <button type="button" aria-label={`„${s}“ entfernen`} onMouseDown={(e) => e.preventDefault()} onClick={() => forget(s)}
              className="btn-icon mr-1.5 h-9 w-9 shrink-0 text-white/40 hover:text-white"><Close size={14} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Alle · Songs · Künstler … – only kinds that have results. */
export function SearchFilters({ merged, filter, onFilter, wide }) {
  if (!merged) return null;
  const have = FILTERS.filter(([id]) => id === 'all' || merged[id]?.length || id === filter);
  if (have.length < 3) return null; // "Alle" + one kind: nothing to filter
  return (
    <div className={`flex gap-1.5 ${wide ? 'shrink-0 flex-wrap' : 'scroll-thin -mx-1 overflow-x-auto px-1'}`} role="tablist" aria-label="Ergebnisse filtern">
      {have.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={filter === id} onClick={() => onFilter(id)}
          className={`chip shrink-0 whitespace-nowrap px-3.5 py-2 text-sm transition duration-300 ${filter === id ? 'bg-accent text-black shadow-md shadow-pure-black/25' : 'bg-white/[0.07] text-white/70 ring-1 ring-white/10 hover:text-white'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------- results
/** One result row (songs, favourites): tap = play / open, swipe right = next, ⋯ or hold = menu. */
function Row({ item, onAction, busy, showKind = false }) {
  const { np, onMenu, wide } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const queueable = item.service !== 'sonos';
  const swipe = useSwipeNext(() => onAction('next', item));
  const playing = isPlayingItem(item, np);
  const container = isContainer(item);
  const meta = [showKind ? kindLabel(item) : item.video === 'ugc' ? 'Video' : null, item.subtitle, fmtDuration(item.duration)].filter(Boolean).join(' · ');
  return (
    <div className="relative overflow-hidden rounded-2xl">
      {swipe.dx > 0 && (
        <div className={`absolute inset-y-0 left-0 flex items-center gap-2 overflow-hidden whitespace-nowrap rounded-2xl pl-4 text-sm font-semibold transition-colors ${swipe.armed ? 'bg-accent text-black' : 'bg-white/10 text-white/70'}`}
          style={{ width: swipe.dx + 16 }}>
          <PlayNext size={18} className="shrink-0" /> Als Nächstes
        </div>
      )}
      <div className="group relative flex items-center gap-1 rounded-2xl p-1.5 hover:bg-white/5"
        style={{ transform: swipe.dx ? `translateX(${swipe.dx}px)` : undefined, transition: swipe.dx ? 'none' : 'transform .25s cubic-bezier(.22,.61,.36,1)', touchAction: 'pan-y' }}
        {...mergeHandlers(press, queueable ? swipe.handlers : {})}>
        <button type="button" disabled={!!busy} onClick={() => onAction(container ? 'open' : 'play', item)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <div className="relative">
            <Cover src={item.cover} size="h-12 w-12" round={item.kind === 'artist'} />
            <div className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 transition ${busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
              {busy ? <Spinner /> : <Play size={18} />}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className={`flex items-center gap-2 font-medium ${playing ? 'text-accent' : ''}`}>
              {playing && <Eq className="shrink-0" />}<span className="truncate">{item.title}</span>
            </div>
            <div className="flex items-center gap-1.5 text-sm text-white/55">
              <SourceBadge service={item.service} also={item.also} /><span className="truncate">{meta}</span>
            </div>
          </div>
        </button>
        {queueable && wide && (
          <>
            <button type="button" aria-label="Als Nächstes" title="Als Nächstes" disabled={!!busy} onClick={() => onAction('next', item)}
              className="btn-icon h-10 w-10 shrink-0 text-white/60 hover:text-white"><PlayNext /></button>
            <button type="button" aria-label="Zur Warteschlange" title="Zur Warteschlange" disabled={!!busy} onClick={() => onAction('add', item)}
              className="btn-icon h-10 w-10 shrink-0 text-white/60 hover:text-white"><Plus /></button>
          </>
        )}
        <button type="button" aria-label="Mehr" title="Mehr" onClick={() => onMenu(item)}
          className="btn-icon h-10 w-10 shrink-0 text-white/60 hover:text-white"><More size={18} /></button>
      </div>
    </div>
  );
}

/** Card for artists (round), albums and playlists: tap = open, round button = play, hold = menu. */
function Card({ item, onAction, busy, className = 'w-32 sm:w-36' }) {
  const { onMenu } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const round = item.kind === 'artist';
  const main = () => onAction(isContainer(item) ? 'open' : 'play', item);
  return (
    <div className={`group shrink-0 ${className}`} {...press}>
      <div className="relative">
        <button type="button" onClick={main} aria-label={item.title} className="block w-full transition active:scale-[0.97]">
          <Cover src={item.cover} size="aspect-square w-full" round={round} className={`shadow-tile ${round ? '' : '!rounded-2xl'}`} />
        </button>
        {!item.folder && (
          <button type="button" aria-label={`${item.title} abspielen`} onClick={() => onAction('play', item)}
            className={`absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-accent text-black shadow-lg shadow-pure-black/30 transition ${busy ? 'opacity-100' : 'translate-y-2 opacity-0 focus-visible:translate-y-0 focus-visible:opacity-100 group-hover:translate-y-0 group-hover:opacity-100'}`}>
            {busy ? <Spinner className="h-4 w-4" dark /> : <Play size={18} className="translate-x-[1px]" />}
          </button>
        )}
      </div>
      <button type="button" tabIndex={-1} onClick={main} className={`block w-full ${round ? 'text-center' : 'text-left'}`}>
        <div className="mt-2 truncate text-sm font-semibold">{item.title}</div>
        <div className={`flex items-center gap-1 text-xs text-white/55 ${round ? 'justify-center' : ''}`}>
          <SourceBadge service={item.service} also={item.also} /><span className="truncate">{round ? 'Künstler' : item.subtitle || KIND[item.kind]}</span>
        </div>
      </button>
    </div>
  );
}

function TopHit({ item, onAction, busy }) {
  const { onMenu } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const artist = item.kind === 'artist';
  const container = isContainer(item);
  return (
    <section className="mb-6">
      <h3 className="mb-2 px-1 text-lg font-bold tracking-tight">Top-Treffer</h3>
      <div className="surface relative flex items-center gap-3 rounded-3xl p-4" {...press}>
        <button type="button" onClick={() => onAction(container ? 'open' : 'play', item)} className="flex min-w-0 flex-1 items-center gap-4 text-left">
          <Cover src={item.cover} size="h-24 w-24 sm:h-28 sm:w-28" round={artist} className="shadow-tile" />
          <div className="min-w-0">
            <div className="line-clamp-2 text-2xl font-bold leading-tight tracking-tight">{item.title}</div>
            <div className="mt-1.5 flex items-center gap-1.5 text-sm text-white/60">
              <SourceBadge service={item.service} also={item.also} />
              <span className="truncate">{kindLabel(item)}{item.subtitle && !artist ? ` · ${item.subtitle}` : ''}</span>
            </div>
          </div>
        </button>
        {!item.folder && (
          <button type="button" aria-label={artist ? `${item.title} abspielen` : 'Abspielen'} disabled={!!busy} onClick={() => onAction('play', item)}
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent text-black shadow-lg shadow-pure-black/30 transition active:scale-95">
            {busy ? <Spinner dark /> : <Play size={24} className="translate-x-[1px]" />}
          </button>
        )}
      </div>
    </section>
  );
}

function Head({ title, onAll }) {
  return (
    <div className="mb-2 flex items-baseline justify-between px-1">
      <h3 className="text-lg font-bold tracking-tight">{title}</h3>
      {onAll && <button type="button" onClick={onAll} className="rounded-full px-2 py-1 text-sm font-semibold text-white/60 hover:text-white">Alle anzeigen</button>}
    </div>
  );
}

function Shelf({ title, items, onAll, onAction, busy }) {
  if (!items.length) return null;
  return (
    <section className="mb-6">
      <Head title={title} onAll={items.length > 6 ? onAll : null} />
      <div className="scroll-thin -mx-3 flex gap-4 overflow-x-auto px-3 pb-2 pt-1">
        {items.slice(0, 12).map((it) => <Card key={`${it.service}:${it.id}`} item={it} onAction={onAction} busy={busy === it.id} />)}
      </div>
    </section>
  );
}

function TopSkeleton() {
  return (
    <div className="md:grid md:grid-cols-2 md:gap-6">
      <div className="mb-6">
        <div className="skeleton mb-3 h-5 w-28 rounded" />
        <div className="surface flex items-center gap-4 rounded-3xl p-4">
          <div className="skeleton h-24 w-24 rounded-xl" />
          <div className="flex-1"><div className="skeleton h-6 w-2/3 rounded" /><div className="skeleton mt-3 h-3.5 w-1/3 rounded opacity-60" /></div>
        </div>
      </div>
      <div><div className="skeleton mb-1 h-5 w-20 rounded" /><ListSkeleton n={4} size="h-12 w-12" /></div>
    </div>
  );
}

export function SearchResults({ q, search, filter, onFilter, onAction, busy }) {
  const { merged, stale, pending, errors, q: shownQ } = search;
  if (!merged) return <TopSkeleton />;
  const { top } = merged;
  const empty = !top;
  const notes = Object.entries(errors ?? {})
    .filter(([src]) => !merged.song.some((s) => s.service === src) && !merged.album.some((s) => s.service === src));
  const loadingNote = pending.length > 0 && !stale && (
    <div className="flex items-center justify-center gap-2 py-3 text-sm text-white/55">
      <Spinner className="h-4 w-4" /> {pending.map((s) => SERVICE[s]).join(' und ')} {pending.length > 1 ? 'laden' : 'lädt'} noch …
    </div>
  );

  let body;
  if (empty) {
    body = pending.length ? <TopSkeleton /> : (
      <div className="py-10 text-center">
        <SearchIcon size={30} className="mx-auto mb-3 text-white/30" />
        <div className="font-semibold">Nichts gefunden für „{shownQ || q}“</div>
        <div className="mt-1 text-sm text-white/55">Prüfe die Schreibweise oder versuche es mit weniger Wörtern.</div>
      </div>
    );
  } else if (filter !== 'all') {
    const list = merged[filter] ?? [];
    body = !list.length ? <div className="py-8 text-center text-white/55">Keine {TITLES[filter]} für diese Suche.</div>
      : filter === 'song' || filter === 'favorite' ? (
        <div className="space-y-0.5">{list.map((it) => <Row key={`${it.service}:${it.id}`} item={it} onAction={onAction} busy={busy === it.id && busy} />)}</div>
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-5 min-[480px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {list.map((it) => <Card key={`${it.service}:${it.id}`} item={it} onAction={onAction} busy={busy === it.id} className="w-full" />)}
        </div>
      );
  } else {
    const songs = merged.song.filter((s) => s !== top);
    const without = (k) => merged[k].filter((x) => x !== top);
    body = (
      <>
        <div className="md:grid md:grid-cols-2 md:gap-6">
          <TopHit item={top} onAction={onAction} busy={busy === top.id && busy} />
          {songs.length > 0 && (
            <section className="mb-6">
              <Head title="Songs" onAll={songs.length > 4 ? () => onFilter('song') : null} />
              <div className="space-y-0.5">{songs.slice(0, 4).map((it) => <Row key={`${it.service}:${it.id}`} item={it} onAction={onAction} busy={busy === it.id && busy} />)}</div>
            </section>
          )}
        </div>
        <Shelf title="Künstler" items={without('artist')} onAll={() => onFilter('artist')} onAction={onAction} busy={busy} />
        <Shelf title="Alben" items={without('album')} onAll={() => onFilter('album')} onAction={onAction} busy={busy} />
        <Shelf title="Playlists" items={without('playlist')} onAll={() => onFilter('playlist')} onAction={onAction} busy={busy} />
        {without('favorite').length > 0 && (
          <section className="mb-6">
            <Head title="Sonos-Favoriten" />
            <div className="space-y-0.5">{without('favorite').map((it) => <Row key={it.id} item={it} onAction={onAction} busy={busy === it.id && busy} />)}</div>
          </section>
        )}
      </>
    );
  }

  return (
    <div className={`transition-opacity duration-200 ${stale ? 'opacity-50' : ''}`} aria-busy={stale || pending.length > 0}>
      {body}
      {!empty && loadingNote}
      {notes.length > 0 && !pending.length && (
        <div className="mt-2 space-y-1">
          {notes.map(([src, msg]) => (
            <div key={src} className="surface rounded-2xl px-3 py-2 text-sm text-white/60"><b className="text-white/75">{SERVICE[src]}:</b> {msg}</div>
          ))}
        </div>
      )}
      <p className="px-1 pt-3 text-xs text-white/45">Apple Music lässt sich nicht durchsuchen – Apple-Music-Playlists als Sonos-Favorit speichern.</p>
    </div>
  );
}

// ------------------------------------------------------------------------------------- artist page
/** A song of the artist page (a ready queue item): tap = play from here, swipe right = next. */
function TrackRow({ t, i, busy, onPlay, onNext, onAdd }) {
  const { np, wide } = useContext(BrowserCtx);
  const swipe = useSwipeNext(onNext);
  const playing = isPlayingItem(t, np);
  return (
    <li className="relative overflow-hidden rounded-2xl">
      {swipe.dx > 0 && (
        <div className={`absolute inset-y-0 left-0 flex items-center gap-2 overflow-hidden whitespace-nowrap rounded-2xl pl-4 text-sm font-semibold ${swipe.armed ? 'bg-accent text-black' : 'bg-white/10 text-white/70'}`}
          style={{ width: swipe.dx + 16 }}><PlayNext size={18} className="shrink-0" /> Als Nächstes</div>
      )}
      <div className="group relative flex items-center gap-1 rounded-2xl p-1.5 hover:bg-white/5"
        style={{ transform: swipe.dx ? `translateX(${swipe.dx}px)` : undefined, transition: swipe.dx ? 'none' : 'transform .25s', touchAction: 'pan-y' }}
        {...swipe.handlers}>
        <button type="button" disabled={busy !== null} onClick={onPlay} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="w-6 shrink-0 text-right text-sm tabular-nums text-white/45">
            {busy === i ? <Spinner className="h-3.5 w-3.5" /> : playing ? <Eq className="ml-auto text-accent" /> : i + 1}
          </span>
          <Cover src={t.cover} size="h-11 w-11" />
          <div className="min-w-0">
            <div className={`truncate font-medium ${playing ? 'text-accent' : ''}`}>{t.title}</div>
            <div className="truncate text-sm text-white/55">{[t.subtitle, fmtDuration(t.duration)].filter(Boolean).join(' · ')}</div>
          </div>
        </button>
        <button type="button" aria-label="Als Nächstes" title="Als Nächstes" disabled={busy !== null} onClick={onNext}
          className="btn-icon h-10 w-10 shrink-0 text-white/60 hover:text-white"><PlayNext size={17} /></button>
        {wide && (
          <button type="button" aria-label="Zur Warteschlange" title="Zur Warteschlange" disabled={busy !== null} onClick={onAdd}
            className="btn-icon h-10 w-10 shrink-0 text-white/60 hover:text-white"><Plus size={17} /></button>
        )}
      </div>
    </li>
  );
}

// "Zurück" from an album lands on the artist page at once (and at the same spot), without loading again
const artistCache = new Map();

export function ArtistPage({ item, onBack, onAction, busy, onError, onPlayed, onNotice }) {
  const key = `${item.service}:${item.id}`;
  const [page, setPage] = useState(() => artistCache.get(key) ?? null);
  const [more, setMore] = useState(false);
  const [working, setWorking] = useState(null);
  useEffect(() => {
    if (artistCache.has(key)) { setPage(artistCache.get(key)); return undefined; }
    let alive = true;
    setPage(null);
    setMore(false);
    apiPost('music/artist', { item }).then((p) => {
      artistCache.set(key, p);
      if (artistCache.size > 20) artistCache.delete(artistCache.keys().next().value);
      if (alive) setPage(p);
    }).catch((e) => alive && setPage({ error: e.message }));
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const songs = page?.songs ?? [];
  const name = page?.name || item.title;

  const run = async (key, fn) => {
    setWorking(key);
    try { await fn(); } catch (e) { onError(e); } finally { setWorking(null); }
  };
  const play = (key, tracks, shuffle = false) => run(key, async () => {
    await apiPost('queue/play', { tracks, shuffle, from: item });
    onPlayed?.();
  });
  const mix = () => run('mix', async () => {
    const r = await apiPost('music/artist/mix', { item });
    if (!r?.tracks?.length) throw new Error(`Für ${name} gibt es gerade keinen Mix.`);
    await apiPost('queue/play', { tracks: r.tracks, from: { ...item, title: `${name} Mix` } });
    onPlayed?.();
  });
  const queue = (key, action, t) => run(key, async () => {
    await apiPost(`queue/${action}`, { tracks: [t] });
    onNotice(`„${t.title}“ ${action === 'next' ? 'kommt als Nächstes' : 'zur Warteschlange hinzugefügt'}`);
  });

  return (
    <div>
      <button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 rounded-xl px-1 py-1 text-sm font-semibold text-white/70 hover:text-white">
        <Chevron size={18} className="rotate-90" /> Zurück
      </button>
      <div className="mb-5 flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
        <Cover src={page?.cover || item.cover} size="h-40 w-40 sm:h-44 sm:w-44" round className="shadow-tile" />
        <div className="min-w-0">
          <div className="flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-white/55 sm:justify-start">
            <SourceBadge service={item.service} /> Künstler
          </div>
          <h2 className="mt-1 line-clamp-2 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">{name}</h2>
          {page && !page.error && (
            <div className="mt-1 text-sm text-white/55">
              {[songs.length && `${songs.length} beliebte Songs`, page.albums?.length && `${page.albums.length} Alben`, page.singles?.length && `${page.singles.length} Singles`].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
      </div>
      <div className="mb-6 flex gap-2 sm:max-w-md">
        <button type="button" disabled={working !== null || !page || page.error} onClick={mix}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent py-2.5 font-semibold text-black transition active:scale-95 disabled:opacity-40">
          {working === 'mix' ? <Spinner className="h-4 w-4" dark /> : <Radio size={18} />} Mix starten
        </button>
        <button type="button" disabled={working !== null || !songs.length} onClick={() => play('all', songs)}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/10 py-2.5 font-semibold ring-1 ring-white/10 transition active:scale-95 disabled:opacity-40">
          {working === 'all' ? <Spinner className="h-4 w-4" /> : <Play size={18} />} Alle abspielen
        </button>
        <button type="button" aria-label="Zufällig" title="Zufällig" disabled={working !== null || !songs.length} onClick={() => play('shuffle', songs, true)}
          className="flex w-12 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/10 transition active:scale-95 disabled:opacity-40">
          <Shuffle size={18} />
        </button>
      </div>

      {!page && <ListSkeleton n={5} size="h-11 w-11" />}
      {page?.error && <div className="py-6 text-center text-sm text-red-300">{page.error}</div>}
      {songs.length > 0 && (
        <section className="mb-6">
          <Head title="Beliebt" />
          <ol className="space-y-0.5">
            {songs.slice(0, more ? 20 : 5).map((t, i) => (
              <TrackRow key={`${t.ref}-${i}`} t={t} i={i} busy={working}
                onPlay={() => play(i, songs.slice(i))} onNext={() => queue(`n${i}`, 'next', t)} onAdd={() => queue(`a${i}`, 'add', t)} />
            ))}
          </ol>
          {songs.length > 5 && (
            <button type="button" onClick={() => setMore((m) => !m)} className="mt-1 rounded-full px-3 py-1.5 text-sm font-semibold text-white/60 hover:text-white">
              {more ? 'Weniger anzeigen' : 'Mehr anzeigen'}
            </button>
          )}
        </section>
      )}
      {page && !page.error && (
        <>
          <Shelf title="Alben" items={page.albums ?? []} onAction={onAction} busy={busy} />
          <Shelf title="Singles & EPs" items={page.singles ?? []} onAction={onAction} busy={busy} />
        </>
      )}
    </div>
  );
}

