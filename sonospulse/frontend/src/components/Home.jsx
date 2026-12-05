import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, artUrl } from '../lib/api.js';
import { PULL_AT, useLongPress, usePullToRefresh } from '../lib/gestures.js';
import { ownerUser, useOwner } from '../lib/owner.js';
import { featureOn } from '../lib/features.js';
import { groupNow, sortGroups } from '../lib/groups.js';
import { groupUnits, isVerbundPart } from '../lib/myroom.js';
import { Sheet } from './Controls.jsx';
import { Chevron, Disc, Folder, Muted, Pause, Play, PlayNext, Plus, Refresh, Speaker } from './Icons.jsx';
import UserSheet from './UserSheet.jsx';
import VolumeSlider from './VolumeSlider.jsx';
import RecapSheet, { RecapBanner } from './Recap.jsx';
import PartySheet, { PartyBanner } from './Party.jsx';

const CONTAINERS = new Set(['album', 'playlist', 'artist']);
export const isContainer = (it) => it?.service !== 'sonos' && CONTAINERS.has(it?.kind);
const KIND = { track: 'Song', song: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Künstler', favorite: 'Sonos-Favorit' };

export function Eq({ className = '' }) {
  return (
    <span className={`flex h-3.5 items-end gap-[2px] ${className}`} aria-label="läuft">
      {[0, 0.2, 0.4].map((d) => (
        <span key={d} className="eq-bar block h-3.5 w-[3px] rounded-sm bg-current" style={{ animationDelay: `${d}s` }} />
      ))}
    </span>
  );
}

export const isPlayingItem = (item, np) => Boolean(
  np?.playing && np?.title && item?.title
  && (item.title === np.title || (item.kind === 'album' && item.title === np.album)),
);

function CoverImg({ src, className, icon = Disc }) {
  const [broken, setBroken] = useState(false);
  const Icon = icon;
  return src && !broken
    ? <img src={artUrl(src)} alt="" loading="lazy" draggable={false} className={`object-cover ${className}`} onError={() => setBroken(true)} />
    : <div className={`flex items-center justify-center bg-white/5 text-white/25 ${className}`}><Icon size={28} /></div>;
}

/** Square card for the horizontal rows: tap = play (song) / open (album, playlist); hold = menu. */
export function Card({ item, np, onAction, onMenu }) {
  const press = useLongPress(() => onMenu(item));
  const playing = isPlayingItem(item, np);
  const container = isContainer(item);
  return (
    <div className="group w-[9.5rem] shrink-0 lg:w-40" {...press}>
      <button type="button" onClick={() => onAction(container ? 'open' : 'play', item)}
        className="relative block aspect-square w-full overflow-hidden rounded-2xl bg-white/5 shadow-tile ring-1 ring-white/10 transition active:scale-[0.97]">
        <CoverImg src={item.cover} icon={item.folder ? Folder : Disc} className="h-full w-full transition duration-500 group-hover:scale-105" />
        {playing && (
          <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-1 text-accent backdrop-blur"><Eq /></span>
        )}
        {item.folder && (
          <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white/80 backdrop-blur">Ordner</span>
        )}
        {!item.folder && (
          <span role="button" tabIndex={-1} aria-label="Abspielen"
            onClick={(e) => { e.stopPropagation(); onAction('play', item); }}
            className="absolute bottom-2 right-2 flex h-10 w-10 translate-y-2 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-lg transition group-hover:translate-y-0 group-hover:opacity-100">
            <Play size={18} className="translate-x-[1px]" />
          </span>
        )}
      </button>
      <div className="mt-2 truncate text-sm font-semibold">{item.title}</div>
      <div className="truncate text-xs text-white/50">{item.subtitle || KIND[item.kind] || ''}</div>
    </div>
  );
}

export function SkeletonRow({ n = 6, round = false }) {
  return (
    <div className="flex gap-4 overflow-hidden">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="w-[9.5rem] shrink-0 lg:w-40">
          <div className={`skeleton aspect-square ${round ? 'rounded-full' : 'rounded-2xl'}`} />
          <div className="skeleton mt-2 h-3.5 w-3/4 rounded" />
          <div className="skeleton mt-1.5 h-3 w-1/2 rounded opacity-60" />
        </div>
      ))}
    </div>
  );
}

function SectionHead({ title, sub, action }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3 px-1">
      <div className="min-w-0">
        <h3 className="truncate text-lg font-bold tracking-tight">{title}</h3>
        {sub && <p className="truncate text-xs text-white/55">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

function Row({ title, sub, children, action }) {
  return (
    <section className="mb-7">
      <SectionHead title={title} sub={sub} action={action} />
      <div className="scroll-thin -mx-3 -mt-2 flex gap-4 overflow-x-auto px-3 pb-3 pt-2">{children}</div>
    </section>
  );
}

/** 2.22: a room's controls – shared by the big and the compact room card. */
function useRoom(group, state, command, onError) {
  const now = groupNow(group, state);
  // 2.16: a Verbund on its own – one slider for all its rooms, even while they are not joined yet
  const units = groupUnits(group, state);
  const verbund = units.length === 1 && units[0].key.startsWith('v:')
    ? state?.scenes?.find((s) => `v:${s.id}` === units[0].key) : null;
  return {
    now,
    rooms: units.length,
    volume: verbund ? verbund.volume : group.volume,
    setVolume: (v, phase) => (verbund
      ? command('scene_volume', { id: verbund.id, volume: v, phase })
      : command('group_volume', { coordinator: group.id, volume: v, phase })).catch(onError),
    toggle: () => command('transport', { action: now.playing ? 'pause' : 'play', uid: group.id }).catch(onError),
    unmute: () => command('group_mute', { coordinator: group.id, mute: false }).catch(onError),
    activate: () => command('activate_group', { uid: group.id }).catch(onError),
  };
}

function MuteButton({ group, onClick, onCover, small = false }) {
  // 2.21.2: a muted room looked like it played normally
  return (
    <button type="button" aria-label={`${group.name}: Ton an`} title="Stumm – tippen für Ton" onClick={onClick}
      className={`flex ${small ? 'h-8 w-8' : 'h-9 w-9'} shrink-0 items-center justify-center rounded-full ring-1 ring-red-400/30 transition active:scale-95 ${onCover ? 'bg-red-500/35 text-pure-white' : 'bg-red-500/20 text-red-300'}`}>
      <Muted size={small ? 15 : 16} />
    </button>
  );
}

/**
 * Room with music (playing or paused): cover on the left, blurred across the whole card, title and
 * artist, play/pause and volume. What really plays (2.6.2 – not the silent SonosPulse stream).
 */
function LiveRoom({ group, state, active, command, onError }) {
  const r = useRoom(group, state, command, onError);
  const { now } = r;
  const cover = now.cover;
  return (
    <div className={`relative overflow-hidden rounded-[24px] transition ${cover ? 'dark-scope shadow-tile' : 'surface'} ${
      active ? 'ring-2 ring-accent/70' : cover ? 'ring-1 ring-white/10' : ''}`}>
      {cover && (
        <>
          <img key={cover} src={artUrl(cover)} alt="" aria-hidden draggable={false}
            className="animate-in absolute inset-0 h-full w-full scale-125 object-cover blur-2xl saturate-150" />
          <div className={`absolute inset-0 bg-gradient-to-r ${now.playing ? 'from-pure-black/70 via-pure-black/50 to-pure-black/30' : 'from-pure-black/80 via-pure-black/65 to-pure-black/50'}`} />
        </>
      )}
      <div className="relative flex gap-3.5 p-3.5">
        <button type="button" onClick={r.activate} aria-label={`${group.name} steuern`}
          className={`h-[5.25rem] w-[5.25rem] shrink-0 overflow-hidden rounded-2xl ring-1 ring-white/15 transition active:scale-[0.97] ${cover ? 'shadow-cover' : ''} ${now.paused ? 'opacity-70' : ''}`}>
          <CoverImg src={cover || null} icon={Disc} className="h-full w-full" />
        </button>
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <button type="button" onClick={r.activate} className="block w-full min-w-0 text-left">
            <div className={`flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest ${cover ? 'text-white/75' : 'text-white/55'}`}>
              {now.playing ? <Eq className="shrink-0 scale-75 text-accent" /> : <Pause size={11} className="shrink-0" />}
              <span className="truncate">{group.name}{r.rooms > 1 ? ` · ${r.rooms} Räume` : ''}</span>
            </div>
            <div className="mt-0.5 truncate font-bold leading-snug">{now.title}</div>
            <div className={`truncate text-sm ${cover ? 'text-white/75' : 'text-white/55'}`}>{now.paused ? 'Pausiert' : now.artist || ' '}{now.paused && now.artist ? ` · ${now.artist}` : ''}</div>
          </button>
          <div className="mt-1.5 flex items-center gap-2">
            <button type="button" aria-label={now.playing ? `${group.name}: Pause` : `${group.name}: Wiedergabe`} onClick={r.toggle}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/15 transition active:scale-95">
              {now.playing ? <Pause size={16} /> : <Play size={16} className="translate-x-[1px]" />}
            </button>
            <div className="min-w-0 flex-1">
              <VolumeSlider value={r.volume} label={`Lautstärke ${group.name}`} onChange={r.setVolume} />
            </div>
            {group.muted && <MuteButton group={group} onClick={r.unmute} onCover={Boolean(cover)} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Room without music: compact tile – name, volume, and play to pick up where it stopped. */
function IdleRoom({ group, state, active, command, onError }) {
  const r = useRoom(group, state, command, onError);
  return (
    <div className={`surface rounded-[20px] px-3 pb-2 pt-2.5 transition ${active ? 'ring-2 ring-accent/70' : ''}`}>
      <button type="button" onClick={r.activate} className="block w-full min-w-0 px-0.5 text-left">
        <span className="flex items-center gap-1.5">
          <Speaker size={14} className="shrink-0 text-white/45" />
          <span className="truncate text-sm font-semibold">{group.name}</span>
        </span>
        <span className="block truncate text-xs text-white/55">
          {group.muted ? 'stumm' : 'frei'}{r.rooms > 1 ? ` · ${r.rooms} Räume` : ''}
        </span>
      </button>
      <div className="mt-1 flex items-center gap-2">
        <button type="button" aria-label={`${group.name}: Wiedergabe`} onClick={r.toggle}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/10 transition active:scale-95">
          <Play size={14} className="translate-x-[1px]" />
        </button>
        <div className="min-w-0 flex-1 pl-1">
          <VolumeSlider value={r.volume} label={`Lautstärke ${group.name}`} onChange={r.setVolume} />
        </div>
        {group.muted && <MuteButton group={group} onClick={r.unmute} small />}
      </div>
    </div>
  );
}

/** 2.22: the whole house at a glance – rooms with music as big cards, the quiet ones as a compact grid. */
function RoomsSection({ groups, state, command, onError }) {
  const info = groups.map((g) => ({ g, now: groupNow(g, state) }));
  const live = info.filter((x) => x.now.playing || x.now.paused);
  const idle = info.filter((x) => !x.now.playing && !x.now.paused);
  const playing = live.filter((x) => x.now.playing).length;
  const sub = [
    playing ? `${playing} ${playing === 1 ? 'spielt' : 'spielen'}` : '',
    live.length - playing ? `${live.length - playing} pausiert` : '',
    idle.length ? `${idle.length} frei` : '',
  ].filter(Boolean).join(' · ');
  const props = (g) => ({ group: g, state, active: g.id === state?.active_group, command, onError });
  return (
    <section className="mb-8">
      <SectionHead title="Räume" sub={sub} />
      {live.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{live.map(({ g }) => <LiveRoom key={g.id} {...props(g)} />)}</div>
      )}
      {idle.length > 0 && (
        <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 ${live.length ? 'mt-3' : ''}`}>
          {idle.map(({ g }) => <IdleRoom key={g.id} {...props(g)} />)}
        </div>
      )}
    </section>
  );
}

const today = (d = new Date()) => d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

function greeting(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return 'Gute Nacht';
  if (h < 11) return 'Guten Morgen';
  if (h < 17) return 'Hallo';
  if (h < 22) return 'Guten Abend';
  return 'Gute Nacht';
}

/** Scene that fits the time of day best (by name), else the first one. */
function suggestedScene(scenes, d = new Date()) {
  const h = d.getHours();
  const words = h < 11 ? ['morgen', 'früh', 'kaffee'] : h < 17 ? ['mittag', 'tag', 'arbeit'] : h < 22 ? ['abend', 'essen', 'party', 'dinner'] : ['nacht', 'schlaf', 'ruhe'];
  return scenes.find((s) => words.some((w) => s.name.toLowerCase().includes(w))) ?? null;
}

/** Long-press menu for any tile. */
export function ItemMenu({ item, groups, activeId, onClose, onAction, onPlayIn }) {
  const [rooms, setRooms] = useState(false);
  useEffect(() => { if (item) setRooms(false); }, [item]);
  if (!item) return null;
  const sonos = item.service === 'sonos';
  const btn = 'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-medium transition hover:bg-white/10';
  const act = (a) => { onClose(); onAction(a, item); };
  return (
    <Sheet open onClose={onClose} title={item.title}>
      {!rooms ? (
        <div className="-mx-1 space-y-0.5">
          {!item.folder && <button type="button" className={btn} onClick={() => act('play')}><Play size={18} /> Jetzt abspielen</button>}
          {isContainer(item) && <button type="button" className={btn} onClick={() => act('open')}><Chevron size={18} className="-rotate-90" /> Öffnen</button>}
          {!sonos && <button type="button" className={btn} onClick={() => act('next')}><PlayNext size={18} /> Als Nächstes</button>}
          {!sonos && <button type="button" className={btn} onClick={() => act('add')}><Plus size={18} /> Zur Warteschlange</button>}
          {!item.folder && <button type="button" className={btn} onClick={() => setRooms(true)}><Speaker size={18} /> In anderem Raum spielen …</button>}
          {item.folder && <p className="px-3 py-2 text-sm text-white/55">Das ist ein Ordner. Sonos kann ihn nur öffnen, nicht abspielen – speichere in der Sonos-App ein Album oder eine Playlist daraus als Favorit.</p>}
        </div>
      ) : (
        <div className="-mx-1 space-y-0.5">
          <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-white/45">Abspielen in</p>
          {groups.map((g) => (
            <button key={g.id} type="button" className={btn} onClick={() => { onClose(); onPlayIn(g.id, item); }}>
              <Speaker size={18} /> <span className="flex-1 truncate">{g.name}</span>
              {g.id === activeId && <span className="text-xs text-white/45">aktuell</span>}
              {g.transport === 'PLAYING' && <Eq className="text-accent" />}
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}

/** 2.22: one line under the greeting – what plays where right now. */
function houseLine(groups, state) {
  const live = groups.map((g) => ({ g, now: groupNow(g, state) })).filter((x) => x.now.playing);
  if (!live.length) return 'Gerade ist es still im Haus.';
  const [{ g, now }] = live;
  const more = live.length - 1;
  return `${g.name}: „${now.title}“${more ? ` · und ${more} ${more === 1 ? 'weiterer Raum' : 'weitere Räume'}` : ''}`;
}

/** 2.22: pulled down / reloading – a round arrow that turns with the finger. */
function PullIndicator({ pull, busy }) {
  const h = busy ? 44 : pull;
  const ready = pull >= PULL_AT;
  return (
    <div aria-live="polite" style={{ height: h }}
      className={`flex items-end justify-center overflow-hidden ${pull ? '' : 'transition-[height] duration-300 ease-soft'}`}>
      {(busy || pull > 8) && (
        <span className="glass mb-2 flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold text-white/80">
          <Refresh size={15} className={busy ? 'animate-spin' : ''}
            style={busy ? undefined : { transform: `rotate(${Math.round((pull / PULL_AT) * 270)}deg)` }} />
          {busy ? 'Wird aktualisiert …' : ready ? 'Loslassen zum Aktualisieren' : 'Zum Aktualisieren ziehen'}
        </span>
      )}
    </div>
  );
}

/** 2.4: start page – greeting, continue listening, rooms, YouTube mixes, Spotify, Sonos favorites. */
export default function Home({ state, np, command, onAction, onMenu, onError, status }) {
  const [history, setHistory] = useState(null);
  const [profiles, setProfiles] = useState(null);
  const [yt, setYt] = useState(null);
  const [spotify, setSpotify] = useState(null);
  const [owner] = useOwner();
  const [userSheet, setUserSheet] = useState(null); // 2.18: null | 'pick' | 'add'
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
  const greetName = owner === '' ? null : user?.name ?? null;

  useEffect(() => {
    apiGet('history').then(setHistory).catch(() => setHistory([]));
  }, [np?.title]);
  useEffect(() => {
    if (ytOn) apiGet('music/youtube/profiles').then(setProfiles).catch(() => setProfiles([]));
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

  // 2.22: reload everything on the page – the button, or pull down at the top (touch)
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    if (pid) setYt(null); // the rows show their placeholders while new suggestions load
    try { navigator.vibrate?.(10); } catch { /* not supported */ }
    await Promise.allSettled([
      apiGet('history').then(setHistory),
      ytOn ? apiGet('music/youtube/profiles').then(setProfiles) : null,
      loadYt(),
      loadSpotify(),
    ]);
    setBusy(false);
  };
  const root = useRef(null);
  const pull = usePullToRefresh(root, refresh);

  // 2.16: playing rooms first, then A–Z; idle parts of a Verbund are shown by the Verbund
  const groups = sortGroups((state?.groups ?? []).filter((g) => !isVerbundPart(g, state)), state);
  const scenes = (state?.scenes ?? []).filter((s) => !s.verbund); // Verbünde are rooms (in „Räume“), not scenes
  const suggestion = suggestedScene(scenes);
  const favorites = (state?.favorites ?? []).map((f) => ({
    service: 'sonos', kind: 'favorite', id: f.id, title: f.title, subtitle: f.folder ? 'Ordner' : 'Sonos-Favorit', cover: f.cover, folder: f.folder,
  }));
  const card = (it) => <Card key={`${it.service}:${it.kind}:${it.id}`} item={it} np={np} onAction={onAction} onMenu={onMenu} />;

  return (
    <div ref={root} className="pb-4">
      <PullIndicator pull={pull} busy={busy} />
      <div className="mb-7 px-1">
        <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-white/55">{today()}</p>
        <div className="flex items-center gap-3">
          <h2 className="min-w-0 flex-1 text-3xl font-bold tracking-tight lg:text-4xl">
            {greeting()}
            {greetName ? (
              <>
                {', '}
                <button type="button" onClick={() => setUserSheet('pick')} aria-label={`${greetName} – Benutzer wechseln`}
                  className="inline-flex items-center gap-1 rounded-xl transition hover:text-white/80 active:scale-[0.98]">
                  {greetName}<Chevron size={22} className="mt-1 text-white/45" />
                </button>
              </>
            ) : users.length > 0 && owner == null && (
              <button type="button" onClick={() => setUserSheet('pick')}
                className="ml-2 align-middle text-base font-semibold text-accent">Wer bist du?</button>
            )}
          </h2>
          <button type="button" onClick={refresh} disabled={busy} aria-label="Neu laden" title="Neu laden"
            className="glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/85 transition active:scale-95 disabled:opacity-60">
            <Refresh size={18} className={busy ? 'animate-spin' : ''} />
          </button>
          <button type="button" onClick={() => setUserSheet('add')} aria-label="Benutzer hinzufügen" title="Benutzer hinzufügen"
            className="glass flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold text-white/85 transition active:scale-95">
            <Plus size={18} /><span className="hidden sm:inline">Benutzer</span>
          </button>
        </div>
        <p className="mt-1 truncate text-sm text-white/55">{houseLine(groups, state)}</p>
        {scenes.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {[...(suggestion ? [suggestion] : []), ...scenes.filter((s) => s !== suggestion)].slice(0, 6).map((s) => (
              <button key={s.id} type="button" onClick={() => command('apply_scene', { id: s.id }).catch(onError)}
                className={`chip px-4 py-2 text-sm transition active:scale-95 ${s === suggestion ? 'bg-accent/25 text-white ring-1 ring-accent/50' : 'bg-white/10 ring-1 ring-white/10'}`}>
                {s === suggestion ? '✦ ' : ''}{s.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <PartyBanner state={state} onOpen={() => setParty(true)} />
      <PartySheet open={party} onClose={() => setParty(false)} state={state} onError={onError} />
      <RecapBanner state={state} onOpen={setRecap} />
      <RecapSheet open={recap !== false} onClose={() => setRecap(false)} state={state} initialMonth={recap || null} onError={onError} />

      {history === null ? <Row title="Weiterhören"><SkeletonRow /></Row>
        : history.length > 0 && <Row title="Weiterhören">{history.map(card)}</Row>}

      {groups.length > 0 && <RoomsSection groups={groups} state={state} command={command} onError={onError} />}

      {profile && !yt && <Row title={`Für dich · ${profile.name}`}><SkeletonRow /></Row>}
      {ytOn && yt?.error && (
        <div className="surface mb-7 flex items-center gap-3 rounded-2xl p-4">
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold">Deine Vorschläge konnten nicht geladen werden</div>
            <div className="text-white/55">YouTube hat gerade nicht geantwortet. Versuch es gleich nochmal.</div>
          </div>
          <button type="button" onClick={refresh} disabled={busy}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95">
            <Refresh size={16} className={busy ? 'animate-spin' : ''} /> Nochmal
          </button>
        </div>
      )}
      {ytOn && yt?.warning && (
        <div className="mb-6 rounded-2xl bg-amber-500/15 p-3 text-sm text-amber-100">
          {profile?.name} ist bei YouTube nicht angemeldet – im Reiter „YouTube Music“ neu anmelden.
        </div>
      )}
      {ytOn && yt?.shelves?.slice(0, 4).map((s, i) => (
        <Row key={s.title} title={s.title} sub={i === 0 ? `Für ${profile?.name} · von YouTube Music` : undefined}
          action={i === 0 && (
            <button type="button" onClick={refresh} disabled={busy}
              className="flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-sm font-semibold text-white/70 transition hover:bg-white/10 active:scale-95">
              <Refresh size={15} className={busy ? 'animate-spin' : ''} /> Neue Vorschläge
            </button>
          )}>
          {s.items.map(card)}
        </Row>
      ))}
      {ytOn && profiles && !profiles.length && (
        <div className="surface mb-7 rounded-2xl p-4 text-sm text-white/60">
          Tipp: Im Reiter „YouTube Music“ ein Profil anlegen – dann erscheinen hier deine Mixes und Playlists.
        </div>
      )}

      {spOn && spotify?.playlists?.length > 0 && <Row title="Deine Spotify-Playlists">{spotify.playlists.map(card)}</Row>}

      {favorites.length > 0 && <Row title="Sonos-Favoriten">{favorites.map(card)}</Row>}
      <UserSheet open={!!userSheet} mode={userSheet ?? 'pick'} onClose={() => setUserSheet(null)} users={users} onError={onError} />
    </div>
  );
}
