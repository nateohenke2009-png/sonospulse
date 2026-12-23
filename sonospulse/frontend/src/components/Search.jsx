// 2.19: the search – top hit, results by kind (not by service), filters, suggestions while typing,
// recent searches, results as soon as the first service answers, artist pages with "Mix starten".
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { useLongPress } from '../lib/gestures.js';
import { featureOn } from '../lib/features.js';
import { forgetSearch, mergeResults, norm, recentSearches } from '../lib/search.js';
import { BackButton, BrowserCtx, Grid, KIND, ListSkeleton, Message, SERVICE, Shelf, SongList, SongRow, SourceBadge, isContainer, useDebounced } from './MusicParts.jsx';
import { Clock, Close, FillUp, PersonIcon, Play, Radio, Search as SearchIcon, Shuffle } from './Icons.jsx';
import { Cover, SectionHead, Spinner, TextButton } from './ui.jsx';

const SOURCES = ['spotify', 'youtube'];
const EMPTY = { q: '', spotify: [], youtube: [], errors: {} };
export const FILTERS = [['all', 'Alle'], ['song', 'Songs'], ['artist', 'Künstler'], ['album', 'Alben'], ['playlist', 'Playlists'], ['favorite', 'Favoriten']];
const TITLES = { song: 'Songs', artist: 'Künstler', album: 'Alben', playlist: 'Playlists', favorite: 'Sonos-Favoriten' };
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
  const [again, setAgain] = useState(0);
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
  }, [q, on.spotify, on.youtube, again]); // eslint-disable-line react-hooks/exhaustive-deps

  const favs = state?.favorites;
  const merged = useMemo(() => (res.q ? mergeResults({ spotify: res.spotify, youtube: res.youtube, favorites: localFavorites({ favorites: favs }, res.q) }, res.q) : null), [res, favs]);
  const stale = Boolean(q) && res.q !== q;
  const pending = stale ? SOURCES.filter((s) => on[s]) : SOURCES.filter((s) => res[s] === null);
  const asked = SOURCES.filter((s) => on[s]);
  const down = asked.length > 0 && asked.every((s) => res.errors[s]); // nobody answered – that is not "nothing found"
  return { merged, stale, pending, errors: res.errors, q: res.q, down, retry: () => { setRes(EMPTY); setAgain((n) => n + 1); } };
}

/** Suggestions while typing (YouTube Music's autocomplete). Tap = search for it, the arrow = put it in the field. */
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
  const shown = list.filter((s) => s.toLowerCase() !== typed).slice(0, 4);
  if (!shown.length) return null;
  return <Words items={shown} icon={SearchIcon} onPick={onPick} side={(s) => ({ label: `„${s}“ ins Suchfeld`, Icon: FillUp, run: () => onFill(s) })} />;
}

function Words({ items, icon: Icon, onPick, side }) {
  return (
    <ul className="mb-4">
      {items.map((s) => {
        const r = side?.(s);
        return (
          <li key={s} className="flex items-center">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(s)} className="flex min-h-[48px] min-w-0 flex-1 items-center gap-3 text-left text-row">
              <Icon size={20} className="shrink-0 text-fg-2" /><span className="truncate">{s}</span>
            </button>
            {r && <button type="button" aria-label={r.label} onMouseDown={(e) => e.preventDefault()} onClick={r.run} className="btn-icon -mr-3 h-11 w-11 text-fg-2"><r.Icon size={18} /></button>}
          </li>
        );
      })}
    </ul>
  );
}

/** Empty field: the last searches on this device. */
export function RecentSearches({ onPick, tick }) {
  const [list, setList] = useState(recentSearches);
  const [heard, setHeard] = useState([]);
  useEffect(() => { setList(recentSearches()); }, [tick]);
  useEffect(() => { // 3.0: whom this house listens to – so the page is never empty
    apiGet('history').then((h) => {
      const names = (h ?? []).map((i) => (i.kind === 'artist' ? i.title : i.kind === 'song' || i.kind === 'track' ? i.subtitle : null));
      setHeard([...new Set(names.filter((n) => n && n.length < 40 && !n.includes(',')))]);
    }).catch(() => {});
  }, []);
  const forget = (q) => { forgetSearch(q); setList(recentSearches()); };
  const artists = heard.filter((n) => !list.some((q) => q.toLowerCase() === n.toLowerCase())).slice(0, 8);
  return (
    <div className="pt-2">
      {list.length > 0 && (
        <section>
          <SectionHead title="Zuletzt gesucht" action={<TextButton onClick={() => forget(null)}>Löschen</TextButton>} />
          <Words items={list} icon={Clock} onPick={onPick} side={(s) => ({ label: `„${s}“ entfernen`, Icon: Close, run: () => forget(s) })} />
        </section>
      )}
      {artists.length > 0 && (
        <section className={list.length ? 'mt-8' : ''}>
          <SectionHead title="Zuletzt gehört" />
          <Words items={artists} icon={PersonIcon} onPick={onPick} />
        </section>
      )}
    </div>
  );
}

/** Alle · Songs · Künstler … – only kinds that have results. `video`: YouTube videos can be searched, too. */
export function searchTabs(merged, filter, video) {
  const have = FILTERS.filter(([id]) => id === 'all' || merged?.[id]?.length || id === filter);
  const all = video ? [...have, ['video', 'Videos']] : have;
  return all.length < 3 && !video ? [] : all;
}

// ------------------------------------------------------------------------------------- results
function TopHit({ item }) {
  const { onMenu, onAction, busy } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const artist = item.kind === 'artist';
  return (
    <section className="mb-9">
      <SectionHead title="Bester Treffer" />
      <div className="flex items-center gap-4" {...press}>
        <button type="button" onClick={() => onAction(isContainer(item) ? 'open' : 'play', item)} className="flex min-w-0 flex-1 items-center gap-4 text-left">
          <Cover big src={item.cover} round={artist} size="h-28 w-28" />
          <span className="min-w-0">
            <span className="line-clamp-2 text-title font-bold tracking-tight">{item.title}</span>
            <span className="mt-1 flex items-center gap-1.5 text-body text-fg-2">
              <SourceBadge service={item.service} also={item.also} />
              <span className="truncate">{item.video === 'ugc' ? 'Video' : KIND[item.kind]}{item.subtitle && !artist ? ` · ${item.subtitle}` : ''}</span>
            </span>
          </span>
        </button>
        {!item.folder && (
          <button type="button" aria-label={`${item.title} abspielen`} disabled={busy === item.id} onClick={() => onAction('play', item)}
            className="btn-icon h-14 w-14 bg-fg text-page hover:bg-fg/85">{busy === item.id ? <Spinner size={22} /> : <Play size={26} />}</button>
        )}
      </div>
    </section>
  );
}

export function SearchResults({ q, search, filter, onFilter }) {
  const { merged, stale, pending, errors, q: shownQ } = search;
  if (!merged || (!merged.top && pending.length)) return <ListSkeleton n={7} />;
  const { top } = merged;
  const notes = pending.length ? [] : Object.entries(errors ?? {}).filter(([src]) => !merged.song.some((s) => s.service === src) && !merged.album.some((s) => s.service === src));
  let body;
  if (!top && search.down) {
    return <Message title="Die Suche geht gerade nicht" action={<button type="button" onClick={search.retry} className="btn bg-fill-2">Nochmal versuchen</button>}>{Object.keys(errors).map((s) => SERVICE[s]).join(' und ')} {Object.keys(errors).length > 1 ? 'haben' : 'hat'} nicht geantwortet.</Message>;
  }
  if (!top) {
    body = (
      <Message title={`Nichts gefunden für „${shownQ || q}“`}>
        Versuch es mit weniger Wörtern.
      </Message>
    );
  } else if (filter !== 'all') {
    const list = merged[filter] ?? [];
    body = !list.length ? <Message title={`Keine ${TITLES[filter]} für diese Suche`} />
      : filter === 'song' || filter === 'favorite' ? <SongList items={list} showKind columns /> : <Grid items={list} />;
  } else {
    const without = (k) => merged[k].filter((x) => x !== top);
    const songs = without('song');
    body = (
      <>
        <div className="md:grid md:grid-cols-2 md:gap-10">
          <TopHit item={top} />
          <SongList title="Songs" items={songs.slice(0, 4)} showKind onAll={songs.length > 4 ? () => onFilter('song') : null} />
        </div>
        {['artist', 'album', 'playlist'].map((k) => (
          <Shelf key={k} title={TITLES[k]} items={without(k).slice(0, 12)} onAll={without(k).length > 6 ? () => onFilter(k) : null} />
        ))}
        <SongList title="Sonos-Favoriten" items={without('favorite')} />
      </>
    );
  }
  return (
    <div className={`transition-opacity duration-200 ${stale ? 'opacity-50' : ''}`} aria-busy={stale || pending.length > 0}>
      {body}
      {top && pending.length > 0 && !stale && (
        <p className="flex items-center gap-2 py-3 text-body text-fg-2"><Spinner /> {pending.map((s) => SERVICE[s]).join(' und ')} {pending.length > 1 ? 'suchen' : 'sucht'} noch …</p>
      )}
      {notes.map(([src, msg]) => <p key={src} className="py-1 text-meta text-fg-2">{SERVICE[src]} hat nicht geantwortet: {msg}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------- artist page
// "Zurück" from an album lands on the artist page at once (and at the same spot), without loading again
const artistCache = new Map();

export function ArtistPage({ item, onBack, onError, onNotice }) {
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

  const run = async (k, fn) => {
    setWorking(k);
    try { await fn(); } catch (e) { onError(e); } finally { setWorking(null); }
  };
  const play = (k, tracks, shuffle = false) => run(k, () => apiPost('queue/play', { tracks, shuffle, from: item }));
  const mix = () => run('mix', async () => {
    const r = await apiPost('music/artist/mix', { item });
    if (!r?.tracks?.length) throw new Error(`Für ${name} gibt es gerade keinen Mix.`);
    await apiPost('queue/play', { tracks: r.tracks, from: { ...item, title: `${name} Mix` } });
    onNotice(`${name} Mix startet`);
  });

  return (
    <div>
      <BackButton onClick={onBack} />
      <Head cover={page?.cover || item.cover} round title={name} kind="Künstler" service={item.service}>
        <button type="button" disabled={working !== null || !songs.length} onClick={() => play('all', songs)} className="btn btn-main">{working === 'all' ? <Spinner /> : <Play size={20} />} Abspielen</button>
        <button type="button" disabled={working !== null || !page || Boolean(page.error)} onClick={mix} className="btn">{working === 'mix' ? <Spinner /> : <Radio size={20} />} Mix</button>
        <button type="button" disabled={working !== null || !songs.length} onClick={() => play('shuffle', songs, true)} className="btn">{working === 'shuffle' ? <Spinner /> : <Shuffle size={20} />} Zufällig</button>
      </Head>
      {!page && <ListSkeleton n={5} />}
      {page?.error && <Message title="Das hat nicht geklappt">{page.error}</Message>}
      {songs.length > 0 && (
        <section className="mb-9">
          <SectionHead title="Beliebt" action={songs.length > 5 && <TextButton onClick={() => setMore((m) => !m)}>{more ? 'Weniger' : 'Mehr'}</TextButton>} />
          <ol>{songs.slice(0, more ? 20 : 5).map((t, i) => <SongRow key={`${t.ref}-${i}`} n={i + 1} item={{ ...t, subtitle: t.album ?? '', id: t.ref, tracks: [t] }} onPlay={() => play(i, songs.slice(i))} />)}</ol>
        </section>
      )}
      <Shelf title="Alben" items={page?.albums} />
      <Shelf title="Singles und EPs" items={page?.singles} />
    </div>
  );
}

/** The head of an artist, album or playlist page: cover, name, what to do. */
export function Head({ cover, round = false, title, kind, service, sub, children }) {
  return (
    <header className="mb-8 md:flex md:items-end md:gap-7">
      <Cover big src={cover} title={title} round={round} size="h-44 w-44 md:h-52 md:w-52" />
      <div className="mt-5 min-w-0 md:mt-0">
        <h1 className="line-clamp-3 text-title font-bold tracking-tight">{title}</h1>
        <p className="mt-1 flex items-center gap-1.5 text-body text-fg-2"><SourceBadge service={service} /><span className="truncate">{[kind, sub].filter(Boolean).join(' · ')}</span></p>
        <div className="mt-4 flex flex-wrap gap-2">{children}</div>
      </div>
    </header>
  );
}
