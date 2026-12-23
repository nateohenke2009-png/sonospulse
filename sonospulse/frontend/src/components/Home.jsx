import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api.js';
import { PULL_AT, usePullToRefresh } from '../lib/gestures.js';
import { ownerUser, useOwner } from '../lib/owner.js';
import { featureOn } from '../lib/features.js';
import { groupNow } from '../lib/groups.js';
import { groupUnits } from '../lib/myroom.js';
import { Pause, Refresh } from './Icons.jsx';
import { Message, RowShelf, Shelf, ShelfSkeleton } from './MusicParts.jsx';
import { Cover, SectionHead, Spinner, TextButton } from './ui.jsx';
import RecapSheet, { RecapBanner } from './Recap.jsx';
import PartySheet, { PartyBanner } from './Party.jsx';

export function greeting(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return 'Gute Nacht';
  if (h < 11) return 'Guten Morgen';
  if (h < 17) return 'Hallo';
  return h < 22 ? 'Guten Abend' : 'Gute Nacht';
}

/** Songs become lines, everything else covers – and never two lists of lines in a row, so the page keeps a rhythm. */
function withForm(shelves) {
  let last = true; // "Weiterhören" above is made of lines
  return (shelves ?? []).map((s) => {
    last = !last && s.items.filter((i) => i.kind === 'song').length > s.items.length * 0.8;
    return { ...s, rows: last };
  });
}

/** What plays in the other rooms: tap = control that room, the button pauses it. Silent rooms are not news. */
function Elsewhere({ state, command, onError, quiet }) {
  const [busy, setBusy] = useState(null);
  const rooms = (state?.groups ?? []).filter((g) => g.id !== state.active_group && !g.track?.tv)
    .map((g) => ({ g, now: groupNow(g, state), n: groupUnits(g, state).length })).filter((x) => x.now.playing);
  if (!rooms.length && !quiet.waiting) return null;
  const toggle = async (g) => {
    setBusy(g.id);
    try { await command('transport', { action: 'pause', uid: g.id }); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  return (
    <section className="mb-9">
      <SectionHead title="Auch im Haus" action={quiet.waiting
        ? <TextButton disabled={quiet.busy} onClick={quiet.resume}>Weiterspielen</TextButton>
        : <TextButton disabled={quiet.busy} onClick={quiet.pauseAll}>Alles pausieren</TextButton>} />
      {quiet.waiting > 0 && !rooms.length && <p className="-mt-1 text-body text-fg-2">{quiet.waiting === 1 ? 'Ein Raum ist' : `${quiet.waiting} Räume sind`} auf Pause.</p>}
      <ul className="md:grid md:grid-cols-[repeat(auto-fill,330px)] md:gap-x-5">
        {rooms.map(({ g, now, n }) => (
          <li key={g.id} className="flex items-center">
            <button type="button" onClick={() => command('activate_group', { uid: g.id }).catch(onError)} className="row min-w-0 flex-1">
              <Cover src={now.cover} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-row font-semibold">{g.name}{n > 1 && !g.name.includes('+') ? ` und ${n - 1} weitere` : ''}</span>
                <span className="block truncate text-meta text-fg-2">{[now.title, now.artist].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
            <button type="button" aria-label={`${g.name} pausieren`} onClick={() => toggle(g)} className="btn-icon -mr-2.5 h-11 w-11">{busy === g.id ? <Spinner /> : <Pause size={24} />}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 2.22: pulled down / reloading – a round arrow that turns with the finger. */
function PullIndicator({ pull, busy }) {
  return (
    <div aria-live="polite" style={{ height: busy ? 44 : pull }} className={`flex items-center justify-center overflow-hidden text-fg-2 ${pull ? '' : 'transition-[height] duration-300 ease-soft'}`}>
      {busy ? <Spinner size={22} /> : pull > 8 && <Refresh size={22} style={{ transform: `rotate(${Math.round((pull / PULL_AT) * 270)}deg)`, opacity: Math.min(1, pull / PULL_AT) }} />}
    </div>
  );
}

/** The same song heard as a Sonos favorite and from YouTube is one entry, not two: the newer one stays. */
const once = (list) => {
  const same = (a, b) => a.title?.trim().toLowerCase() === b.title?.trim().toLowerCase() && (a.kind === 'favorite') !== (b.kind === 'favorite');
  return (list ?? []).filter((x, i, all) => !all.slice(0, i).some((y) => same(x, y)));
};

/** Start page: what plays elsewhere, continue listening, own mixes, playlists, favourites. */
export default function Home({ state, np, command, onError, status, quiet, header, active = true }) {
  const [history, setHistory] = useState(null);
  const [failed, setFailed] = useState(false); // the house itself did not answer
  const [profiles, setProfiles] = useState(null);
  const [yt, setYt] = useState(null);
  const [spotify, setSpotify] = useState(null);
  const [owner] = useOwner();
  const [recap, setRecap] = useState(false); // 2.21: false = closed, else the month to show
  const [party, setParty] = useState(false); // 2.21
  const ytOn = featureOn(state, 'youtube');
  const spOn = featureOn(state, 'spotify');
  const users = state?.users ?? [];
  const lastId = localStorage.getItem('sonospulse.ytprofile') || '';
  // 2.18: the device's owner is a user (name only, YouTube optional). Not chosen yet → the person
  // whose YouTube profile was looked at last, like before.
  const user = ownerUser(users, owner) ?? (owner == null ? users.find((u) => u.yt && u.yt === lastId) ?? null : null);
  const profile = !ytOn ? null : (user?.yt && profiles?.find((p) => p.id === user.yt))
    || profiles?.find((p) => p.id === lastId) || profiles?.[0];

  useEffect(() => {
    apiGet('history').then((h) => { setHistory(once(h)); setFailed(false); }).catch(() => setFailed(true));
  }, [np?.title]);
  useEffect(() => {
    if (ytOn) apiGet('music/youtube/profiles').then(setProfiles).catch((e) => setYt({ error: e.message }));
  }, [ytOn]);
  const pid = profile?.id;
  const loadYt = useCallback(() => (pid
    ? apiGet(`music/youtube/home?profile=${encodeURIComponent(pid)}`).then(setYt).catch((e) => setYt({ error: e.message }))
    : Promise.resolve()), [pid]);
  useEffect(() => { loadYt(); }, [loadYt]);
  const spReady = spOn && status?.spotify?.available;
  const loadSpotify = useCallback(() => (spReady
    ? apiGet('music/spotify/library').then(setSpotify).catch(() => setSpotify({}))
    : Promise.resolve()), [spReady]);
  useEffect(() => { loadSpotify(); }, [loadSpotify]);

  // 2.22: reload everything on the page – pull down at the top, or "Neue Vorschläge"
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    if (pid) setYt(null); // the rows show their placeholders while new suggestions load
    try { navigator.vibrate?.(10); } catch { /* not supported */ }
    await Promise.allSettled([
      apiGet('history').then((h) => { setHistory(once(h)); setFailed(false); }),
      ytOn ? apiGet('music/youtube/profiles').then(setProfiles) : null,
      loadYt(),
      loadSpotify(),
    ]);
    setBusy(false);
  };
  // the connection is (back) there: load what was missing
  const ready = Boolean(state?.speakers);
  const missing = useRef(false);
  missing.current = failed || Boolean(yt?.error);
  useEffect(() => { if (ready && missing.current) refresh(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const root = useRef(null);
  const pull = usePullToRefresh(root, refresh);

  const favorites = (state?.favorites ?? []).map((f) => ({
    service: 'sonos', kind: 'favorite', id: f.id, title: f.title, subtitle: f.folder ? 'Ordner' : 'Sonos-Favorit', cover: f.cover, folder: f.folder,
  }));

  if (!ready && (failed || yt?.error)) { // no connection: the line above the player says so, the page keeps its shape
    return <div ref={root} hidden={!active}>{header}<ShelfSkeleton title="Weiterhören" rows /><ShelfSkeleton /></div>;
  }
  return (
    <div ref={root} hidden={!active}>
      <PullIndicator pull={pull} busy={busy} />
      {header}
      <PartyBanner state={state} onOpen={() => setParty(true)} />
      <PartySheet open={party} onClose={() => setParty(false)} state={state} onError={onError} />
      <RecapBanner state={state} onOpen={setRecap} />
      <RecapSheet open={recap !== false} onClose={() => setRecap(false)} state={state} initialMonth={recap || null} onError={onError} />
      <Elsewhere state={state} command={command} onError={onError} quiet={quiet} />

      {history === null && !failed ? <ShelfSkeleton title="Weiterhören" rows /> : <RowShelf title="Weiterhören" items={history} />}

      {profile && !yt && <ShelfSkeleton />}
      {ytOn && yt?.error && (
        <Message title="Deine Vorschläge fehlen gerade" action={<button type="button" onClick={refresh} disabled={busy} className="btn bg-fill-2">{busy && <Spinner />} Nochmal versuchen</button>}>YouTube Music hat nicht geantwortet.</Message>
      )}
      {ytOn && yt?.warning && <Message title={`${profile?.name} ist bei YouTube nicht angemeldet`}>Unter „YouTube Music“ kannst du dich neu anmelden. Bis dahin siehst du allgemeine Vorschläge.</Message>}
      {ytOn && withForm(yt?.shelves?.slice(0, 4)).map(({ rows, ...s }, i) => {
        const Form = rows ? RowShelf : Shelf;
        return <Form key={s.title} title={s.title} items={s.items} action={i === 0 && <TextButton onClick={refresh} disabled={busy}>Neue Vorschläge</TextButton>} />;
      })}
      {ytOn && profiles && !profiles.length && <Message title="Deine Mixe fehlen noch">Lege unter „YouTube Music“ ein Profil an, dann stehen hier deine Mixe und Playlists.</Message>}
      {spOn && <Shelf title="Deine Spotify-Playlists" items={spotify?.playlists} />}
      <Shelf title="Sonos-Favoriten" items={favorites} />
      {history && !history.length && !favorites.length && !yt?.shelves?.length && (!pid || yt) && <Message title="Hier landet, was du hörst">Such dir unten bei „Suche“ den ersten Song aus.</Message>}
    </div>
  );
}
