// 2.23: normal YouTube – videos, channels and playlists, listened to as sound (stories, audio plays, podcasts).
// Everything personal (Weiterhören with position, saved channels) belongs to ONE person: on a device that has an
// owner only that person's list is visible; a shared device (tablet) asks "Wer hört zu?".
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, artUrl } from '../lib/api.js';
import { ownerUser, useOwner } from '../lib/owner.js';
import { useLongPress } from '../lib/gestures.js';
import { Sheet } from './Controls.jsx';
import { Eq } from './Home.jsx';
import { ListSkeleton } from './MusicParts.jsx';
import { Check, Chevron, Close, More, Play, PlayNext, Plus, Refresh, Star } from './Icons.jsx';

const PICK_KEY = 'sonospulse.videouser';
const CHANGED = 'sonospulse-videos';

// ----------------------------------------------------------------- who listens + their list
/** The listener: the device's owner, else the person picked here (shared tablet). `locked` = owner device. */
export function useVideoUser(users) {
  const [owner] = useOwner();
  const [picked, setPicked] = useState(() => localStorage.getItem(PICK_KEY) || '');
  const own = ownerUser(users, owner);
  const pick = (id) => { localStorage.setItem(PICK_KEY, id); setPicked(id); window.dispatchEvent(new Event(CHANGED)); };
  useEffect(() => {
    const on = () => setPicked(localStorage.getItem(PICK_KEY) || '');
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, []);
  if (own) return { user: own, locked: true, pick };
  const user = (users ?? []).find((u) => u.id === picked) ?? null;
  return { user, locked: false, pick };
}

/** This person's "Weiterhören" + saved things; reloads when something changes (play, merken, remove). */
export function useVideoMe(user) {
  const [me, setMe] = useState(null);
  const load = useCallback(() => {
    if (!user) { setMe({ resume: [], saved: [] }); return; }
    apiGet(`video/me?user=${encodeURIComponent(user.id)}`).then(setMe).catch(() => setMe({ resume: [], saved: [] }));
  }, [user?.id]);
  useEffect(() => {
    load();
    window.addEventListener(CHANGED, load);
    // the position moves on while a story plays – refresh now and then while the tab is open
    const t = setInterval(load, 30000);
    return () => { window.removeEventListener(CHANGED, load); clearInterval(t); };
  }, [load]);
  return me;
}

const changed = () => window.dispatchEvent(new Event(CHANGED));

/** play / next / add / merken / vergessen for videos – one place, so every list behaves the same. */
export function useVideoActions({ user, onPlayed, onError, onNotice }) {
  const [busy, setBusy] = useState(null);
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { onError?.(e); } finally { setBusy(null); }
  };
  const who = user ? { user: user.id } : {};
  return {
    busy,
    play: (item, opts = {}) => run(opts.key ?? item.id, async () => {
      const body = opts.tracks ? { tracks: opts.tracks, from: item, ...who } : { item, ...who };
      // 2.23.1: takeFrom = "Hier weiterhören" – the server pauses it in that room and continues here
      await apiPost('queue/play', { ...body, ...(opts.fromStart ? { from_start: true } : {}), ...(opts.takeFrom ? { take_from: opts.takeFrom } : {}) });
      changed();
      onPlayed?.();
    }),
    queue: (action, item) => run(`${action}:${item.id}`, async () => {
      const r = await apiPost(`queue/${action}`, { item, ...who });
      const n = r?.result ?? 1;
      onNotice?.(`${n > 1 ? `${n} Videos` : `„${item.title}“`} ${action === 'next' ? 'kommt als Nächstes' : 'zur Warteschlange hinzugefügt'}`);
    }),
    save: (item) => run(`save:${item.id}`, async () => {
      if (!user) throw new Error('Wähle zuerst oben, wer zuhört');
      const r = await apiPost('video/saved', { item, user: user.id });
      changed();
      onNotice?.(r?.result?.kept ? `„${item.title}“ gemerkt` : `„${item.title}“ nicht mehr gemerkt`);
    }),
    forget: (item) => run(`forget:${item.id}`, async () => {
      await apiPost('video/forget', { id: item.id, user: user?.id });
      changed();
    }),
  };
}

// ----------------------------------------------------------------- small parts
export function fmtLen(sec) {
  const s = Math.round(Number(sec) || 0);
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
}

function left(r) {
  if (r.done) return 'Gehört';
  const rest = (Number(r.duration) || 0) - (Number(r.pos) || 0);
  if (!r.duration || !r.pos) return fmtLen(r.duration);
  const min = Math.max(1, Math.round(rest / 60));
  return min >= 60 ? `noch ${Math.floor(min / 60)} Std ${min % 60} Min` : `noch ${min} Min`;
}

function Thumb({ src, className = '', round = false, children }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`relative shrink-0 overflow-hidden bg-white/5 ring-1 ring-white/10 ${round ? 'rounded-full' : 'rounded-xl'} ${className}`}>
      {src && !broken
        ? <img src={artUrl(src)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} className="h-full w-full object-cover" />
        : <div className="flex h-full w-full items-center justify-center text-white/25"><YtLogo size={26} muted /></div>}
      {children}
    </div>
  );
}

export function YtLogo({ size = 18, muted = false }) {
  return (
    <svg width={size} height={size * 0.72} viewBox="0 0 28 20" aria-hidden="true" className="shrink-0">
      <rect width="28" height="20" rx="5.5" fill={muted ? 'currentColor' : '#ff0033'} opacity={muted ? 0.5 : 1} />
      <path d="M11.2 5.8v8.4l7.2-4.2z" fill={muted ? '#000' : '#fff'} opacity={muted ? 0.6 : 1} />
    </svg>
  );
}

const isSaved = (me, item) => (me?.saved ?? []).some((s) => s.kind === item.kind && s.id === item.id);
const playingVideo = (item, np) => Boolean(np?.playing && np?.title && item?.title && np.title === item.title);

function SectionTitle({ children, right }) {
  return (
    <div className="mb-2 flex items-end justify-between gap-2 px-1">
      <h3 className="text-xs font-semibold uppercase tracking-widest text-white/45">{children}</h3>
      {right}
    </div>
  );
}

/** "Wer hört zu?" – only on a device without an owner. */
function ListenerBar({ users, user, locked, pick }) {
  if (locked) {
    return (
      <div className="mb-4 flex items-center gap-2 px-1 text-xs text-white/50">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold text-white/80">{user.name.slice(0, 1).toUpperCase()}</span>
        Dein YouTube, <b className="font-semibold text-white/75">{user.name}</b> – nur auf deinen Geräten sichtbar
      </div>
    );
  }
  if (!(users ?? []).length) {
    return (
      <div className="surface mb-4 rounded-2xl p-3 text-sm text-white/60">
        Lege unter <b>⚙ → Personen</b> an, wer hier wohnt – dann merkt sich jede Person ihr eigenes „Weiterhören“.
      </div>
    );
  }
  return (
    <div className="mb-4">
      <div className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-widest text-white/45">Wer hört zu?</div>
      <div className="flex flex-wrap gap-2">
        {users.map((u) => (
          <button key={u.id} type="button" onClick={() => pick(u.id)} aria-pressed={user?.id === u.id}
            className={`chip px-4 py-2 text-sm transition ${user?.id === u.id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'bg-white/[0.07] text-white/75 ring-1 ring-white/10'}`}>
            {u.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** ⋯ menu for a video / playlist / channel. */
function VideoMenu({ item, me, act, onOpen, onClose, resume }) {
  if (!item) return null;
  const saved = isSaved(me, item);
  const btn = 'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-medium transition hover:bg-white/10 active:bg-white/10';
  const go = (fn) => () => { onClose(); fn(); };
  const channel = item.channel_id && { service: 'video', kind: 'channel', id: item.channel_id, title: item.subtitle, subtitle: 'Kanal', cover: '' };
  return (
    <Sheet open onClose={onClose} title={item.title}>
      <div className="-mx-2 mb-2 space-y-0.5">
        {resume && !item.done && Number(item.pos) > 5 && (
          <button type="button" className={btn} onClick={go(() => act.play(item, { fromStart: true }))}><Refresh /> Von vorn abspielen</button>
        )}
        {item.kind !== 'channel' && (<>
          <button type="button" className={btn} onClick={go(() => act.queue('next', item))}><PlayNext /> Als Nächstes</button>
          <button type="button" className={btn} onClick={go(() => act.queue('add', item))}><Plus /> Zur Warteschlange</button>
        </>)}
        <button type="button" className={btn} onClick={go(() => act.save(item))}>
          {saved ? <><Check /> Nicht mehr merken</> : <><Star size={18} /> {item.kind === 'channel' ? 'Kanal merken' : 'Merken'}</>}
        </button>
        {channel && channel.title && (
          <button type="button" className={btn} onClick={go(() => onOpen(channel))}><Chevron size={18} className="-rotate-90" /> Kanal „{item.subtitle}“ öffnen</button>
        )}
        {resume && (
          <button type="button" className={`${btn} text-red-200`} onClick={go(() => act.forget(item))}><Close size={18} /> Aus dem Verlauf entfernen</button>
        )}
      </div>
    </Sheet>
  );
}

/** One video as a row: 16:9 picture, title over two lines, channel · length. */
function VideoRow({ item, np, busy, onPlay, onMenu, pos }) {
  const press = useLongPress(() => onMenu(item));
  const playing = playingVideo(item, np);
  const progress = pos && item.duration ? Math.min(100, (pos / item.duration) * 100) : 0;
  return (
    <div className="group flex items-center gap-1 rounded-2xl p-1.5 transition hover:bg-white/5" {...press}>
      <button type="button" disabled={!!busy} onClick={() => onPlay(item)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Thumb src={item.cover} className="aspect-video w-32 sm:w-36">
          {item.duration > 0 && <span className="absolute bottom-1 right-1 rounded-md bg-pure-black/75 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-pure-white">{fmtLen(item.duration)}</span>}
          {progress > 0 && <span className="absolute inset-x-0 bottom-0 h-1 bg-white/25"><span className="block h-full bg-[#ff0033]" style={{ width: `${progress}%` }} /></span>}
          <span className={`absolute inset-0 flex items-center justify-center bg-pure-black/45 text-pure-white transition ${busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
            {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <Play size={22} />}
          </span>
        </Thumb>
        <div className="min-w-0 flex-1">
          <div className={`line-clamp-2 text-sm font-medium leading-snug ${playing ? 'text-accent' : ''}`}>
            {playing && <Eq className="mr-1.5 inline-flex" />}{item.title}
          </div>
          <div className="mt-0.5 truncate text-xs text-white/50">{item.subtitle}</div>
        </div>
      </button>
      <button type="button" aria-label="Mehr" title="Mehr" onClick={() => onMenu(item)}
        className="btn-icon h-10 w-10 shrink-0 text-white/55 hover:text-white"><More size={18} /></button>
    </div>
  );
}

function ChannelBubble({ item, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(item)} className="group flex w-20 shrink-0 flex-col items-center gap-1.5 text-center sm:w-24">
      <Thumb src={item.cover} round className="h-16 w-16 transition group-active:scale-95 sm:h-20 sm:w-20" />
      <span className="line-clamp-2 text-xs font-medium leading-tight text-white/80">{item.title}</span>
    </button>
  );
}

function PlaylistCard({ item, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(item)} className="group w-44 shrink-0 text-left sm:w-52">
      <Thumb src={item.cover} className="aspect-video w-full transition group-active:scale-[0.98]">
        <span className="absolute inset-y-0 right-0 flex w-1/3 flex-col items-center justify-center gap-1 bg-pure-black/65 text-[11px] font-semibold text-pure-white">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h12M4 12h12M4 18h8M18 15v6l4-3z" /></svg>
          Playlist
        </span>
      </Thumb>
      <div className="mt-1.5 line-clamp-2 text-sm font-medium leading-snug">{item.title}</div>
      <div className="truncate text-xs text-white/50">{item.subtitle}</div>
    </button>
  );
}

/** "Weiterhören" card: big picture with progress, how much is left. */
function ResumeCard({ r, np, busy, onPlay, onMenu }) {
  const press = useLongPress(() => onMenu(r));
  const pct = r.done ? 100 : r.duration ? Math.min(100, ((Number(r.pos) || 0) / r.duration) * 100) : 0;
  const playing = playingVideo(r, np);
  return (
    <div className="group relative w-60 shrink-0 sm:w-64" {...press}>
      <button type="button" disabled={!!busy} onClick={() => onPlay(r)} className="block w-full text-left">
        <Thumb src={r.cover} className="aspect-video w-full rounded-2xl shadow-tile transition group-active:scale-[0.98]">
          <span className="absolute inset-0 bg-gradient-to-t from-pure-black/70 via-transparent to-transparent" />
          <span className="absolute bottom-2.5 left-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-pure-white text-pure-black shadow-lg">
            {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black" /> : playing ? <Eq /> : <Play size={18} />}
          </span>
          <span className="absolute bottom-3 right-2.5 rounded-md bg-pure-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-pure-white">
            {r.done ? <span className="inline-flex items-center gap-1"><Check size={12} /> Gehört</span> : left(r)}
          </span>
          <span className="absolute inset-x-0 bottom-0 h-1 bg-white/25"><span className="block h-full bg-[#ff0033]" style={{ width: `${pct}%` }} /></span>
        </Thumb>
        <div className={`mt-2 line-clamp-2 text-sm font-semibold leading-snug ${playing ? 'text-accent' : ''}`}>{r.title}</div>
        <div className="truncate text-xs text-white/50">{r.subtitle}</div>
      </button>
      <button type="button" aria-label="Mehr" title="Mehr" onClick={() => onMenu(r)}
        className="btn-icon absolute right-1.5 top-1.5 h-9 w-9 bg-pure-black/45 text-pure-white opacity-90 backdrop-blur">
        <More size={16} />
      </button>
    </div>
  );
}

const Row = ({ children }) => <div className="scroll-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">{children}</div>;

// ----------------------------------------------------------------- the tab
const TOPICS = ['Hörbücher', 'Hörspiele', 'Gute-Nacht-Geschichten', 'Krimi-Hörspiele', 'Märchen', 'Podcasts'];

/** 2.23.1: search right on the page + topics to tap – the tab never looks empty. */
function DiscoverBar({ onSearch, big }) {
  const [text, setText] = useState('');
  const go = (t) => { const q = (t ?? text).trim(); if (q) onSearch(q); };
  return (
    <div className={big ? 'surface mb-6 rounded-3xl p-5 text-center sm:p-6' : 'mb-6'}>
      {big && (<>
        <div className="mb-3 flex justify-center"><YtLogo size={44} /></div>
        <div className="text-lg font-bold">YouTube zum Zuhören</div>
        <p className="mx-auto mb-4 mt-1 max-w-md text-sm text-white/60">
          Hörbücher, Hörspiele, Geschichten, Podcasts – als Ton auf deinen Sonos.
          SonosPulse merkt sich die Stelle – beim nächsten Mal geht es <b className="text-white/80">genau dort weiter</b>.
        </p>
      </>)}
      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="relative mx-auto max-w-xl">
        <svg className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Hörbuch oder Kanal suchen" aria-label="YouTube durchsuchen"
          enterKeyHint="search" type="text" inputMode="search" autoComplete="off" spellCheck={false}
          className="w-full select-text rounded-2xl bg-white/[0.08] py-3 pl-11 pr-24 outline-none ring-1 ring-white/10 transition placeholder:text-white/40 focus:bg-white/10 focus:ring-2 focus:ring-accent/70" />
        <button type="submit" disabled={!text.trim()}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-xl bg-accent px-3.5 py-2 text-sm font-semibold text-black transition active:scale-95 disabled:opacity-40">Suchen</button>
      </form>
      <div className={`mt-3 flex flex-wrap gap-2 ${big ? 'justify-center' : ''}`}>
        {TOPICS.map((t) => (
          <button key={t} type="button" onClick={() => go(t)}
            className="chip bg-white/[0.07] px-3.5 py-1.5 text-sm text-white/80 ring-1 ring-white/10 transition hover:text-white active:scale-95">{t}</button>
        ))}
      </div>
    </div>
  );
}

/** 2.23.1: the playlists of this person's own YouTube account (via their linked YouTube Music profile). */
function useVideoLibrary(user) {
  const [lib, setLib] = useState(null);
  useEffect(() => {
    if (!user) { setLib(null); return undefined; }
    let alive = true;
    setLib(null);
    apiGet(`video/library?user=${encodeURIComponent(user.id)}`).then((r) => alive && setLib(r)).catch(() => alive && setLib({ linked: true, playlists: [], error: 'Playlists gerade nicht ladbar' }));
    return () => { alive = false; };
  }, [user?.id]);
  return lib;
}

/** 2.23.1: "Läuft gerade" – a video of this person in another room: continue it HERE with one tap. */
function NowCard({ n, here, busy, onTake, onOpenPlayer }) {
  const pct = n.item.duration && n.pos ? Math.min(100, (n.pos / n.item.duration) * 100) : 0;
  return (
    <div className="surface mb-3 flex items-center gap-3 overflow-hidden rounded-2xl p-2.5 pr-3">
      <Thumb src={n.item.cover} className="aspect-video w-28 sm:w-32">
        {pct > 0 && <span className="absolute inset-x-0 bottom-0 h-1 bg-white/25"><span className="block h-full bg-[#ff0033]" style={{ width: `${pct}%` }} /></span>}
      </Thumb>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-white/55">
          {n.playing ? <Eq className="text-accent" /> : null}
          {n.playing ? 'Läuft' : 'Pausiert'} {here ? 'hier' : <>in <b className="text-white/80">{n.room}</b></>}
          {n.pos ? <span className="font-normal tabular-nums text-white/40">· {fmtLen(n.pos)}</span> : null}
        </div>
        <div className="line-clamp-2 text-sm font-semibold leading-snug">{n.item.title}</div>
      </div>
      {here ? (
        <button type="button" onClick={onOpenPlayer} className="shrink-0 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95">Player</button>
      ) : (
        <button type="button" disabled={busy} onClick={onTake}
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-sm font-semibold text-black transition active:scale-95 disabled:opacity-50">
          {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black" /> : <Play size={16} />}
          Hier weiterhören
        </button>
      )}
    </div>
  );
}

/** 2.23.1: everything this person heard, newest first (incl. finished ones). */
/** 2.23.3: the person's real YouTube watch history (as in the YouTube app), grouped by day like there. */
function useYtHistory(user) {
  const [hist, setHist] = useState(null);
  useEffect(() => {
    if (!user) { setHist(null); return undefined; }
    let alive = true;
    setHist(null);
    apiGet(`video/history?user=${encodeURIComponent(user.id)}`).then((r) => alive && setHist(r))
      .catch(() => alive && setHist({ linked: true, sections: [], error: 'YouTube-Verlauf gerade nicht ladbar' }));
    return () => { alive = false; };
  }, [user?.id]);
  return hist;
}

/** "Verlauf": YouTube (the account's history, as in the app) or "In SonosPulse" (heard here, with the spot). */
function History({ items, yt, np, act, onMenu }) {
  const [all, setAll] = useState(false);
  const linked = Boolean(yt?.linked);
  const [mode, setMode] = useState(null);
  const view = mode ?? (linked ? 'yt' : 'here');
  const own = Object.fromEntries(items.map((r) => [r.id, r]));
  if (!linked && !items.length) return null;

  // one flat list with the day headings in between – "Alle anzeigen" cuts it after 8 videos
  let rows = [];
  if (view === 'yt') {
    for (const sec of yt?.sections ?? []) {
      if (sec.title) rows.push({ head: sec.title });
      for (const it of sec.items) rows.push({ it });
    }
  } else {
    rows = items.map((r) => ({ it: { ...r, service: 'video', kind: 'video' } }));
  }
  const total = rows.filter((r) => r.it).length;
  let shown = rows;
  if (!all) {
    let n = 0;
    shown = rows.filter((r) => (r.it ? ++n <= 8 : n < 8));
  }
  const posOf = (it) => {
    const mine = own[it.id];
    if (mine) return mine.done ? 0 : mine.pos;
    return it.yt_pct && it.duration ? (it.duration * it.yt_pct) / 100 : 0; // like the red bar in the YouTube app
  };
  const tab = (key, label) => (
    <button type="button" onClick={() => { setMode(key); setAll(false); }} aria-pressed={view === key}
      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${view === key ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'}`}>{label}</button>
  );
  return (
    <section className="mb-6">
      <SectionTitle right={linked && <div className="flex gap-0.5 rounded-xl bg-white/[0.06] p-0.5 ring-1 ring-white/10">{tab('yt', 'YouTube')}{tab('here', 'In SonosPulse')}</div>}>Verlauf</SectionTitle>
      {view === 'yt' && !yt?.sections?.length && (
        yt?.error ? <div className="rounded-2xl bg-amber-500/15 px-3 py-2.5 text-xs text-amber-100">{yt.error}</div>
          : yt?.message ? <div className="rounded-2xl bg-white/[0.05] px-3 py-2.5 text-xs text-white/60 ring-1 ring-white/10">{yt.message}</div>
            : yt ? <div className="px-1 text-sm text-white/55">Auf YouTube ist noch nichts im Verlauf.</div>
              : <ListSkeleton n={3} size="aspect-video w-32" />
      )}
      {view === 'here' && !items.length && <div className="px-1 text-sm text-white/55">In SonosPulse noch nichts gehört.</div>}
      <div className="space-y-0.5">
        {shown.map((r, i) => (r.head
          ? <div key={`d${i}`} className="px-1.5 pb-1 pt-3 text-xs font-semibold text-white/55 first:pt-0">{r.head}</div>
          : (
            <VideoRow key={`${view}${r.it.id}`} item={r.it} np={np} busy={act.busy === `h${r.it.id}`} pos={posOf(r.it)}
              onMenu={(it) => onMenu(own[it.id] ? { ...it, pos: own[it.id].pos, done: own[it.id].done } : it)}
              onPlay={(it) => act.play(it, { key: `h${it.id}` })} />
          )))}
      </div>
      {total > 8 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-1 px-2 py-1 text-sm font-semibold text-white/60 hover:text-white">
          {all ? 'Weniger anzeigen' : `Alle ${total} anzeigen`}
        </button>
      )}
    </section>
  );
}

/** 2.23.1: first visit – something to tap right away instead of an empty page. */
function Suggestions({ onOpen, act, np, onMenu }) {
  const [res, setRes] = useState(null);
  useEffect(() => {
    let alive = true;
    apiGet(`video/search?q=${encodeURIComponent('Hörbuch komplett deutsch')}`).then((r) => alive && setRes(r)).catch(() => alive && setRes({}));
    return () => { alive = false; };
  }, []);
  if (!res) return <ListSkeleton n={3} size="aspect-video w-32" />;
  return (<>
    {res.playlists?.length > 0 && (
      <section className="mb-6">
        <SectionTitle>Hörbücher als Playlist</SectionTitle>
        <Row>{res.playlists.map((p) => <PlaylistCard key={p.id} item={p} onOpen={onOpen} />)}</Row>
      </section>
    )}
    {res.videos?.length > 0 && (
      <section className="mb-6">
        <SectionTitle>Vorschläge</SectionTitle>
        <div className="space-y-0.5">
          {res.videos.slice(0, 6).map((v) => <VideoRow key={v.id} item={v} np={np} busy={act.busy === v.id} onPlay={(x) => act.play(x)} onMenu={onMenu} />)}
        </div>
      </section>
    )}
  </>);
}

export function VideoHome({ users, np, deviceGroup, onOpen, onSearch, onPlayed, onError, onNotice, onOpenPlayer }) {
  const listener = useVideoUser(users);
  const me = useVideoMe(listener.user);
  const lib = useVideoLibrary(listener.user);
  const yt = useYtHistory(listener.user);
  const act = useVideoActions({ user: listener.user, onPlayed, onError, onNotice });
  const [menu, setMenu] = useState(null);
  const all = me?.resume ?? [];
  const resume = all.filter((r) => !r.done);
  const saved = me?.saved ?? [];
  const now = me?.now ?? [];
  const channels = saved.filter((s) => s.kind === 'channel');
  const kept = saved.filter((s) => s.kind !== 'channel');
  const ownLists = lib?.playlists ?? [];
  const empty = !listener.user || (me && lib && !all.length && !saved.length && !ownLists.length && !now.length && !(yt?.sections?.length));

  return (
    <div>
      <ListenerBar users={users} {...listener} />
      <DiscoverBar onSearch={onSearch} big={empty} />
      {listener.user && !me && <ListSkeleton size="aspect-video w-32" />}

      {now.length > 0 && (
        <section className="mb-6">
          <SectionTitle>Läuft gerade</SectionTitle>
          {now.map((n) => (
            <NowCard key={n.coord} n={n} here={n.coord === deviceGroup} busy={act.busy === `take:${n.coord}`}
              onOpenPlayer={onOpenPlayer} onTake={() => act.play(n.item, { key: `take:${n.coord}`, takeFrom: n.coord })} />
          ))}
        </section>
      )}

      {resume.length > 0 && (
        <section className="mb-6">
          <SectionTitle>Weiterhören</SectionTitle>
          <Row>
            {resume.map((r) => (
              <ResumeCard key={r.id} r={{ ...r, service: 'video', kind: 'video' }} np={np} busy={act.busy === r.id}
                onPlay={(it) => act.play(it)} onMenu={setMenu} />
            ))}
          </Row>
        </section>
      )}

      {ownLists.length > 0 && (
        <section className="mb-6">
          <SectionTitle>Deine YouTube-Playlists</SectionTitle>
          <Row>{ownLists.map((p) => <PlaylistCard key={p.id} item={p} onOpen={onOpen} />)}</Row>
        </section>
      )}
      {lib && lib.linked === false && listener.user && (
        <div className="mb-6 rounded-2xl bg-white/[0.05] px-3 py-2.5 text-xs text-white/55 ring-1 ring-white/10">
          Deine eigenen YouTube-Playlists erscheinen hier, sobald {listener.user.name} unter <b className="text-white/75">⚙ → Personen</b> ein
          YouTube-Music-Profil verknüpft hat (YouTube und YouTube Music teilen sich die Playlists).
        </div>
      )}
      {lib?.error && <div className="mb-6 rounded-2xl bg-amber-500/15 px-3 py-2.5 text-xs text-amber-100">{lib.error}</div>}

      {channels.length > 0 && (
        <section className="mb-6">
          <SectionTitle>Deine Kanäle</SectionTitle>
          <Row>{channels.map((c) => <ChannelBubble key={c.id} item={c} onOpen={onOpen} />)}</Row>
        </section>
      )}

      {kept.length > 0 && (
        <section className="mb-6">
          <SectionTitle>Gemerkt</SectionTitle>
          <div className="space-y-0.5">
            {kept.map((it) => (it.kind === 'playlist'
              ? <PlaylistRow key={`p${it.id}`} item={it} onOpen={onOpen} onMenu={setMenu} />
              : <VideoRow key={`v${it.id}`} item={it} np={np} busy={act.busy === it.id} onPlay={(x) => act.play(x)} onMenu={setMenu}
                  pos={resume.find((r) => r.id === it.id)?.pos} />))}
          </div>
        </section>
      )}

      <History items={all} yt={yt} np={np} act={act} onMenu={setMenu} />
      {empty && listener.user && <Suggestions onOpen={onOpen} act={act} np={np} onMenu={setMenu} />}

      <VideoMenu item={menu} me={me} act={act} onOpen={onOpen} onClose={() => setMenu(null)}
        resume={Boolean(menu && all.some((r) => r.id === menu.id) && menu.pos !== undefined)} />
    </div>
  );
}

function PlaylistRow({ item, onOpen, onMenu }) {
  return (
    <div className="flex items-center gap-1 rounded-2xl p-1.5 transition hover:bg-white/5">
      <button type="button" onClick={() => onOpen(item)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Thumb src={item.cover} className="aspect-video w-32 sm:w-36">
          <span className="absolute inset-y-0 right-0 flex w-2/5 items-center justify-center bg-pure-black/65 text-[11px] font-semibold text-pure-white">Playlist</span>
        </Thumb>
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-medium leading-snug">{item.title}</div>
          <div className="mt-0.5 truncate text-xs text-white/50">{item.subtitle}</div>
        </div>
        <Chevron size={16} className="mr-1 shrink-0 -rotate-90 text-white/30" />
      </button>
      <button type="button" aria-label="Mehr" title="Mehr" onClick={() => onMenu(item)}
        className="btn-icon h-10 w-10 shrink-0 text-white/55 hover:text-white"><More size={18} /></button>
    </div>
  );
}

// ----------------------------------------------------------------- search
export function VideoSearch({ q, users, np, onOpen, onPlayed, onError, onNotice }) {
  const { user } = useVideoUser(users);
  const me = useVideoMe(user);
  const act = useVideoActions({ user, onPlayed, onError, onNotice });
  const [res, setRes] = useState(null);
  const [menu, setMenu] = useState(null);
  const latest = useRef(q);
  useEffect(() => {
    latest.current = q;
    setRes(null);
    apiGet(`video/search?q=${encodeURIComponent(q)}`)
      .then((r) => latest.current === q && setRes(r))
      .catch((e) => latest.current === q && setRes({ error: e.message }));
  }, [q]);
  const pos = (id) => (me?.resume ?? []).find((r) => r.id === id && !r.done)?.pos;

  return (
    <div>
      <div className="mb-3 flex items-center gap-2 px-1 text-xs text-white/50"><YtLogo size={16} /> Videos auf YouTube{user ? <> · für <b className="text-white/70">{user.name}</b></> : null}</div>
      {!res && <ListSkeleton size="aspect-video w-32" />}
      {res?.error && <div className="surface rounded-2xl p-4 text-center text-sm text-red-200">{res.error}</div>}
      {res?.channels?.length > 0 && (
        <section className="mb-5">
          <SectionTitle>Kanäle</SectionTitle>
          <Row>{res.channels.map((c) => <ChannelBubble key={c.id} item={c} onOpen={onOpen} />)}</Row>
        </section>
      )}
      {res?.playlists?.length > 0 && (
        <section className="mb-5">
          <SectionTitle>Playlists</SectionTitle>
          <Row>{res.playlists.map((p) => <PlaylistCard key={p.id} item={p} onOpen={onOpen} />)}</Row>
        </section>
      )}
      {res?.videos && (
        <section>
          <SectionTitle>Videos</SectionTitle>
          {!res.videos.length && <div className="py-6 text-center text-sm text-white/50">Nichts gefunden.</div>}
          <div className="space-y-0.5">
            {res.videos.map((v) => <VideoRow key={v.id} item={v} np={np} busy={act.busy === v.id} onPlay={(x) => act.play(x)} onMenu={setMenu} pos={pos(v.id)} />)}
          </div>
        </section>
      )}
      <VideoMenu item={menu} me={me} act={act} onOpen={onOpen} onClose={() => setMenu(null)} />
    </div>
  );
}

// ----------------------------------------------------------------- channel + playlist pages
function Back({ onBack }) {
  return (
    <button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 rounded-xl px-1 py-1 text-sm font-semibold text-white/70 hover:text-white">
      <Chevron size={18} className="rotate-90" /> Zurück
    </button>
  );
}

function SaveButton({ item, me, act }) {
  const saved = isSaved(me, item);
  return (
    <button type="button" disabled={act.busy === `save:${item.id}`} onClick={() => act.save(item)}
      className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold ring-1 transition active:scale-95 ${saved ? 'bg-white/10 text-white ring-white/15' : 'bg-white/[0.07] text-white/85 ring-white/10'}`}>
      {saved ? <><Check size={18} /> Gemerkt</> : <><Star size={18} /> Merken</>}
    </button>
  );
}

export function VideoChannel({ item, users, np, onBack, onOpen, onPlayed, onError, onNotice }) {
  const { user } = useVideoUser(users);
  const me = useVideoMe(user);
  const act = useVideoActions({ user, onPlayed, onError, onNotice });
  const [data, setData] = useState(null);
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    let alive = true;
    apiGet(`video/channel/${encodeURIComponent(item.id)}`).then((r) => alive && setData(r)).catch((e) => alive && setData({ error: e.message }));
    return () => { alive = false; };
  }, [item.id]);
  const ch = { ...item, ...(data?.channel ?? {}), cover: data?.channel?.cover || item.cover };
  const videos = data?.videos ?? [];
  const pos = (id) => (me?.resume ?? []).find((r) => r.id === id && !r.done)?.pos;

  return (
    <div>
      <Back onBack={onBack} />
      <div className="mb-4 flex items-center gap-4">
        <Thumb src={ch.cover} round className="h-24 w-24 sm:h-28 sm:w-28" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-white/45"><YtLogo size={14} /> Kanal</div>
          <h3 className="line-clamp-2 text-2xl font-bold leading-tight">{ch.title}</h3>
          {videos.length > 0 && <div className="mt-0.5 text-xs text-white/40">{videos.length} neueste Videos</div>}
        </div>
      </div>
      <div className="mb-5 flex gap-2">
        <button type="button" disabled={!videos.length || act.busy !== null} onClick={() => act.play(videos[0], { tracks: videos, key: 'all' })}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent py-2.5 font-semibold text-black transition active:scale-95 disabled:opacity-40">
          {act.busy === 'all' ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black" /> : <Play size={18} />} Neueste abspielen
        </button>
        <SaveButton item={{ ...ch, service: 'video', kind: 'channel' }} me={me} act={act} />
      </div>
      {!data && <ListSkeleton size="aspect-video w-32" />}
      {data?.error && <div className="surface rounded-2xl p-4 text-center text-sm text-red-200">{data.error}</div>}
      {data?.playlists?.length > 0 && (
        <section className="mb-5">
          <SectionTitle>Playlists</SectionTitle>
          <Row>{data.playlists.map((p) => <PlaylistCard key={p.id} item={p} onOpen={onOpen} />)}</Row>
        </section>
      )}
      {videos.length > 0 && (
        <section>
          <SectionTitle>Videos</SectionTitle>
          <div className="space-y-0.5">
            {videos.map((v) => <VideoRow key={v.id} item={v} np={np} busy={act.busy === v.id} onPlay={(x) => act.play(x)} onMenu={setMenu} pos={pos(v.id)} />)}
          </div>
        </section>
      )}
      <VideoMenu item={menu} me={me} act={act} onOpen={onOpen} onClose={() => setMenu(null)} />
    </div>
  );
}

export function VideoPlaylist({ item, users, np, onBack, onOpen, onPlayed, onError, onNotice }) {
  const { user } = useVideoUser(users);
  const me = useVideoMe(user);
  const act = useVideoActions({ user, onPlayed, onError, onNotice });
  const [data, setData] = useState(null);
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    let alive = true;
    const who = user ? `?user=${encodeURIComponent(user.id)}` : '';
    apiGet(`video/playlist/${encodeURIComponent(item.id)}${who}`).then((r) => alive && setData(r)).catch((e) => alive && setData({ error: e.message }));
    return () => { alive = false; };
  }, [item.id, user?.id]);
  const pl = { ...item, ...(data?.playlist ?? {}), cover: item.cover || data?.playlist?.cover };
  const videos = data?.videos ?? [];
  const total = videos.reduce((s, v) => s + (Number(v.duration) || 0), 0);
  const pos = (id) => (me?.resume ?? []).find((r) => r.id === id && !r.done)?.pos;

  return (
    <div>
      <Back onBack={onBack} />
      <div className="mb-4 flex items-center gap-4">
        <Thumb src={pl.cover} className="aspect-video w-40 shrink-0 rounded-2xl sm:w-48" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-white/45"><YtLogo size={14} /> Playlist</div>
          <h3 className="line-clamp-2 text-xl font-bold leading-tight sm:text-2xl">{pl.title}</h3>
          <div className="truncate text-sm text-white/55">{pl.subtitle}</div>
          {videos.length > 0 && <div className="mt-0.5 text-xs text-white/40">{videos.length} Videos{total ? ` · ${Math.round(total / 60)} Min` : ''}</div>}
        </div>
      </div>
      <div className="mb-5 flex gap-2">
        <button type="button" disabled={!videos.length || act.busy !== null} onClick={() => act.play(pl, { tracks: videos, key: 'all' })}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent py-2.5 font-semibold text-black transition active:scale-95 disabled:opacity-40">
          {act.busy === 'all' ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black" /> : <Play size={18} />} Alle abspielen
        </button>
        <SaveButton item={{ ...pl, service: 'video', kind: 'playlist' }} me={me} act={act} />
      </div>
      {!data && <ListSkeleton size="aspect-video w-32" />}
      {data?.error && <div className="surface rounded-2xl p-4 text-center text-sm text-red-200">{data.error}</div>}
      {data && !data.error && !videos.length && <div className="py-6 text-center text-sm text-white/50">Keine Videos in dieser Playlist.</div>}
      <div className="space-y-0.5">
        {videos.map((v, i) => (
          <VideoRow key={`${v.id}-${i}`} item={v} np={np} busy={act.busy === `i${i}`} pos={pos(v.id)} onMenu={setMenu}
            onPlay={(x) => act.play(x, { tracks: videos.slice(i), key: `i${i}` })} />
        ))}
      </div>
      <VideoMenu item={menu} me={me} act={act} onOpen={onOpen} onClose={() => setMenu(null)} />
    </div>
  );
}
