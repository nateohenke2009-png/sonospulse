import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, apiSend, getDeviceRoom } from '../lib/api.js';
import Home, { greeting } from './Home.jsx';
import ItemMenu from './ItemMenu.jsx';
import { ownerProfileId, ownerUser, useOwner } from '../lib/owner.js';
import { featureOn } from '../lib/features.js';
import { rememberSearch } from '../lib/search.js';
import { BackButton, BrowserCtx, KIND, ListSkeleton, Message, Shelf, ShelfSkeleton, SongList, SongRow, useDebounced } from './MusicParts.jsx';
import { ArtistPage, Head, RecentSearches, SearchResults, SearchSuggestions, searchTabs, useSearch } from './Search.jsx';
import SpotifySetup from './SpotifySetup.jsx';
import { Spinner, TextButton, TextTabs } from './ui.jsx';
import { useBack } from '../lib/back.js';
import { VideoChannel, VideoHome, VideoPlaylist, VideoSearch } from './VideoTab.jsx';
import YtProfileSheet from './YtProfileSheet.jsx';
import { Close, Gear, Play, Plus, Search, Shuffle } from './Icons.jsx';

export const SOURCES = [
  ['home', 'Für dich'],
  ['spotify', 'Spotify'],
  ['youtube', 'YouTube Music'],
  ['video', 'YouTube'], // 2.23: normal YouTube videos as sound (stories, audio plays) – per person
];

/** 2.3: a playlist or album opened – all songs, play all, shuffle, play from a song on. */
function Detail({ item, onBack, onError }) {
  const [tracks, setTracks] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    let alive = true;
    setTracks(null);
    apiPost('music/open', { item }).then((r) => alive && setTracks(r.tracks ?? []))
      .catch((e) => alive && setTracks({ error: e.message }));
    return () => { alive = false; };
  }, [item]);
  const list = Array.isArray(tracks) ? tracks : [];
  const play = async (key, body) => {
    setBusy(key);
    try { await apiPost('queue/play', { ...body, from: item }); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  return (
    <div>
      <BackButton onClick={onBack} />
      <Head cover={item.cover} title={item.title} kind={KIND[item.kind]} service={item.service} sub={[item.subtitle, list.length ? `${list.length} Songs` : null].filter(Boolean).join(' · ')}>
        <button type="button" disabled={!list.length || busy !== null} onClick={() => play('all', { tracks: list })} className="btn btn-main">{busy === 'all' ? <Spinner /> : <Play size={20} />} Abspielen</button>
        <button type="button" disabled={!list.length || busy !== null} onClick={() => play('shuffle', { tracks: list, shuffle: true })} className="btn">{busy === 'shuffle' ? <Spinner /> : <Shuffle size={20} />} Zufällig</button>
      </Head>
      {tracks === null && <ListSkeleton n={8} />}
      {tracks?.error && <Message title="Das hat nicht geklappt">{tracks.error}</Message>}
      {Array.isArray(tracks) && !list.length && <Message title="Hier sind keine Songs drin" />}
      <ol>
        {list.map((t, i) => <SongRow key={`${t.ref}-${i}`} n={i + 1} item={{ ...t, id: t.ref, tracks: [t] }} onPlay={() => play(i, { tracks: list.slice(i) })} />)}
      </ol>
    </div>
  );
}

function YouTubeHome({ onError, users }) {
  const [profiles, setProfiles] = useState(null);
  const [active, setActive] = useState(() => ownerProfileId(users));
  const [home, setHome] = useState(null);
  const [sheet, setSheet] = useState(null); // null | 'new' | profile
  const [tick, setTick] = useState(0); // reload the home page after a re-login
  const load = () => apiGet('music/youtube/profiles').then(setProfiles).catch(() => setProfiles([]));
  useEffect(() => { load(); }, []);
  const current = profiles?.find((p) => p.id === active) ?? profiles?.[0];

  useEffect(() => {
    if (!current) return;
    localStorage.setItem('sonospulse.ytprofile', current.id);
    setHome(null);
    apiGet(`music/youtube/home?profile=${encodeURIComponent(current.id)}`)
      .then(setHome).catch((e) => setHome({ error: e.message }));
  }, [current?.id, tick]);

  const remove = async (p) => {
    if (!window.confirm(`Profil „${p.name}“ entfernen?`)) return;
    try { await apiSend('DELETE', `music/youtube/profiles/${encodeURIComponent(p.id)}`); load(); } catch (e) { onError(e); }
  };
  const login = current && <button type="button" onClick={() => setSheet(current)} className="btn bg-fill-2">{current.name} neu anmelden</button>;

  return (
    <>
      {profiles?.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {profiles.length > 1 && profiles.map((p) => (
            <button key={p.id} type="button" aria-pressed={current?.id === p.id} onClick={() => setActive(p.id)} className={`btn ${current?.id === p.id ? 'btn-main' : ''}`}>{p.name}</button>
          ))}
          <button type="button" aria-label="Profil hinzufügen" onClick={() => setSheet('new')} className="btn w-11 px-0"><Plus /></button>
        </div>
      )}
      {profiles && !profiles.length && (
        <Message title="Deine eigene YouTube-Music-Startseite" action={<button type="button" onClick={() => setSheet('new')} className="btn btn-main">Profil anlegen</button>}>
          Mit einem Profil siehst du hier deine Mixe, Lieblingssongs und Playlists. Die Suche geht auch ohne.
        </Message>
      )}
      {((current && !home) || !profiles) && <><ShelfSkeleton /><ShelfSkeleton /></>}
      {home?.error && <Message title="YouTube Music antwortet nicht" action={login}>{home.error}</Message>}
      {home?.warning && <Message title={`${current?.name} ist nicht angemeldet`} action={login}>Du siehst allgemeine Vorschläge statt deiner Musik. {home.warning}</Message>}
      {home?.shelves?.map((s) => <Shelf key={s.title} title={s.title} items={s.items} />)}
      {current && home && !home.error && (
        <p className="flex flex-wrap items-center gap-x-4 text-meta text-fg-2">
          {home.account && <span>Angemeldet als {home.account}</span>}
          <TextButton className="text-meta" onClick={() => remove(current)}>Profil „{current.name}“ entfernen</TextButton>
        </p>
      )}
      <YtProfileSheet open={!!sheet} profile={sheet && sheet !== 'new' ? sheet : null} onClose={() => setSheet(null)}
        onSaved={() => { load(); setTick((t) => t + 1); }} onError={onError} />
    </>
  );
}

function SpotifyHome({ status, onError }) {
  const [library, setLibrary] = useState(null);
  const [setup, setSetup] = useState(false); // 2.7: own Spotify connection
  const [own, setOwn] = useState(null); // status after the setup changed it
  const sp = (own ?? status)?.spotify;
  const load = () => apiGet('music/spotify/library').then(setLibrary).catch((e) => setLibrary({ error: e.message }));
  useEffect(() => { if (sp?.available) load(); }, [sp?.available]);
  const empty = library && !library.error && !library.recent?.length && !library.playlists?.length && !library.liked?.length;
  const connect = sp && sp.via !== 'app' && <button type="button" onClick={() => setSetup(true)} className="btn bg-fill-2">Eigene Verbindung einrichten</button>;
  return (
    <>
      {sp && !sp.available && <Message title="Spotify ist nicht verbunden" action={connect}>{sp.reason}</Message>}
      {library?.error && <Message title="Spotify antwortet nicht" action={connect}>{library.error}</Message>}
      {empty && <Message title="Deine Bibliothek ist noch leer" action={connect}>Was du bei Spotify hörst und speicherst, steht dann hier.</Message>}
      {(!sp || (sp.available && !library)) && <><ShelfSkeleton /><ShelfSkeleton /></>}
      <Shelf title="Zuletzt gehört" items={library?.recent} />
      <Shelf title="Deine Playlists" items={library?.playlists} />
      <SongList title="Lieblingssongs" items={library?.liked} columns />
      {library && !library.error && !empty && connect && <TextButton onClick={() => setSetup(true)}>Eigene Spotify-Verbindung einrichten</TextButton>}
      <SpotifySetup open={setup} onClose={() => setSetup(false)} onError={onError}
        onChanged={() => { setLibrary(null); apiGet('music/status').then(setOwn).then(load).catch(() => {}); }} />
    </>
  );
}

/** The person this device belongs to; the way to everything rare (settings). */
function Avatar({ name, onClick }) {
  return (
    <button type="button" aria-label="Einstellungen" onClick={onClick} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-fill text-row font-bold transition hover:bg-fill-2">
      {name ? name.trim()[0].toUpperCase() : <Gear size={22} />}
    </button>
  );
}

/**
 * Music page and search page. Both stay in place while the other (or the house) is shown;
 * each has its own stack of opened albums, playlists and artists.
 */
export default function MusicBrowser({ state, np, command, onError, onNotice, wide, page, source, setSource, sources, searchTick, goSearch, quiet, onSettings }) {
  const [menu, setMenu] = useState(null); // 2.4: long-press menu
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null);
  const [stacks, setStacks] = useState({ music: [], search: [] }); // 2.19: album from an artist page, "Zurück" goes to the artist
  const [filter, setFilter] = useState('all');
  const [typing, setTyping] = useState(false); // suggestions only while writing
  const [owner] = useOwner();
  const input = useRef(null);
  const q = useDebounced(query.trim(), 260);
  const videoOn = featureOn(state, 'video');
  const search = useSearch(filter === 'video' ? '' : q, state, status);
  const where = page === 'search' ? 'search' : 'music';
  const opened = { music: stacks.music[stacks.music.length - 1], search: stacks.search[stacks.search.length - 1] };

  useEffect(() => { apiGet('music/status').then(setStatus).catch(() => setStatus({})); }, []);

  // ---- open / back: "Zurück" returns to where you were (2.19)
  const scrolls = useRef({ music: [], search: [] });
  const jump = (y) => requestAnimationFrame(() => window.scrollTo({ top: y }));
  const openItem = (item) => {
    const depth = stacks[where].length;
    scrolls.current[where] = [...scrolls.current[where].slice(0, depth), window.scrollY];
    setStacks((s) => ({ ...s, [where]: [...s[where], item] }));
    jump(0);
  };
  const back = () => {
    jump(scrolls.current[where][stacks[where].length - 1] ?? 0);
    setStacks((s) => ({ ...s, [where]: s[where].slice(0, -1) }));
  };
  useBack(opened[where] ? where : false, back);
  const first = useRef(true);
  useEffect(() => { // another source or a new search starts at the top, with nothing opened
    if (first.current) { first.current = false; return; }
    setStacks((s) => (s.music.length ? { ...s, music: [] } : s));
    jump(0);
  }, [source]);
  useEffect(() => { if (q) { setStacks((s) => (s.search.length ? { ...s, search: [] } : s)); jump(0); } }, [q, filter]);
  useEffect(() => { if (searchTick) { setStacks((s) => (s.search.length ? { ...s, search: [] } : s)); input.current?.focus(); } }, [searchTick]);

  const onAction = async (action, item) => {
    if (page === 'search' && q) rememberSearch(q); // 2.19: a search that was used is worth remembering
    if (action === 'open') { openItem(item); return; }
    if (item.folder) { setMenu(item); return; } // explains why a folder cannot play
    setBusy(item.id);
    try {
      if (item.service === 'sonos') await command('play_favorite', { id: item.id });
      else {
        const r = await apiPost(`queue/${action}`, item.tracks ? { tracks: item.tracks } : { item });
        const n = r?.result ?? 1;
        if (action !== 'play') onNotice(`${n > 1 ? `${n} Songs ` : ''}${n > 1 ? (action === 'next' ? 'kommen' : 'stehen') : action === 'next' ? 'Kommt' : 'Steht'} ${action === 'next' ? 'als Nächstes' : 'am Ende der Liste'}`);
      }
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };
  const playIn = async (uid, item) => {
    try {
      await command('activate_group', { uid });
      await onAction('play', item);
    } catch (e) { onError(e); }
  };
  // 2.23.1: the group this device controls – "Läuft gerade" offers "Hier weiterhören" for the OTHER rooms
  const deviceGroup = state?.groups?.find((g) => g.members?.includes(getDeviceRoom()))?.id ?? state?.active_group;
  const pick = (text) => { setQuery(text); rememberSearch(text); setTyping(false); input.current?.blur(); };
  const videoProps = {
    users: state?.users, np, deviceGroup, onOpen: openItem, onError, onNotice,
    onSearch: (text) => { goSearch(!text); setFilter('video'); if (text) pick(text); },
  };
  const openedPage = (item) => (item.service === 'video'
    ? (item.kind === 'channel' ? <VideoChannel key={item.id} item={item} {...videoProps} onBack={back} /> : <VideoPlaylist key={item.id} item={item} {...videoProps} onBack={back} />)
    : item.kind === 'artist' && item.service !== 'sonos'
      ? <ArtistPage key={item.id} item={item} onBack={back} onError={onError} onNotice={onNotice} />
      : <Detail key={item.id} item={item} onBack={back} onError={onError} />);

  const name = owner === '' ? null : ownerUser(state?.users ?? [], owner)?.name ?? null;
  const tabs = searchTabs(q && !search.stale ? search.merged : null, filter, videoOn && (Boolean(q) || filter === 'video'));
  const header = (
    <>
      <div className={`flex items-center justify-between gap-4 ${wide ? 'pb-6 pt-9' : 'pb-1 pt-5'}`}>
        <h1 className="min-w-0 text-title font-bold tracking-tight max-[374px]:text-[1.5rem] max-[374px]:leading-8">{source === 'home' ? `${greeting()}${name ? `, ${name}` : ''}` : sources.find(([id]) => id === source)?.[1]}</h1>
        {!wide && <Avatar name={name} onClick={onSettings} />}
      </div>
    </>
  );
  const sourceTabs = !wide && sources.length > 1 && (
    <TextTabs tabs={sources} value={source} onChange={setSource} label="Woher die Musik kommt" className="sticky top-0 z-10 -mx-page mb-4 bg-page px-page" />
  );

  return (
    <BrowserCtx.Provider value={{ np, onMenu: setMenu, onAction, busy, wide }}>
      <div hidden={where !== 'music'}>
        <div hidden={Boolean(opened.music)}>
          <Home active={source === 'home'} state={state} np={np} command={command} onError={onError} status={status} quiet={quiet} header={<>{header}{sourceTabs}</>} />
          {source !== 'home' && <>{header}{sourceTabs}</>}
          {source === 'spotify' && <SpotifyHome status={status} onError={onError} />}
          {source === 'youtube' && <YouTubeHome onError={onError} users={state?.users} />}
          {source === 'video' && <VideoHome {...videoProps} />}
        </div>
        {opened.music && openedPage(opened.music)}
      </div>

      <div hidden={where !== 'search'}>
        <div hidden={Boolean(opened.search)}>
          <div className={`sticky top-0 z-10 -mx-page bg-page px-page pb-1 ${wide ? 'pt-8' : 'pt-4'}`}>
            <div className="relative">
              <Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-2" />
              <input ref={input} value={query} placeholder={filter === 'video' ? 'Videos und Kanäle auf YouTube' : 'Songs, Künstler, Alben'} aria-label="Suchen" enterKeyHint="search" type="text" inputMode="search" autoComplete="off" spellCheck={false}
                onChange={(e) => { setQuery(e.target.value); setTyping(true); }} onBlur={() => setTimeout(() => setTyping(false), 150)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { rememberSearch(query); setTyping(false); e.currentTarget.blur(); }
                  if (e.key === 'Escape') { if (typing && query) setTyping(false); else setQuery(''); }
                }} className="field px-11" />
              {query && (
                <button type="button" aria-label="Suche leeren" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); setFilter('all'); input.current?.focus(); }}
                  className="btn-icon absolute right-1 top-1/2 h-11 w-11 -translate-y-1/2 text-fg-2"><Close size={20} /></button>
              )}
            </div>
            {(q || filter === 'video') && tabs.length > 0 ? <TextTabs tabs={tabs} value={filter} onChange={setFilter} label="Ergebnisse filtern" className="-mx-page mt-1 px-page" /> : <div className="h-3" />}
          </div>
          <div className="pt-3">
            {typing && query.trim() && filter !== 'video' && featureOn(state, 'youtube') && (
              <SearchSuggestions query={query} onPick={pick} onFill={(t) => { setQuery(`${t} `); setTyping(true); input.current?.focus(); }} />
            )}
            {!q ? <RecentSearches onPick={pick} tick={page} />
              : filter === 'video' ? <VideoSearch q={q} {...videoProps} />
                : <SearchResults q={q} search={search} filter={filter} onFilter={setFilter} />}
          </div>
        </div>
        {opened.search && openedPage(opened.search)}
      </div>

      <ItemMenu item={menu} state={state} onClose={() => setMenu(null)} onAction={onAction} onPlayIn={playIn} />
    </BrowserCtx.Provider>
  );
}
