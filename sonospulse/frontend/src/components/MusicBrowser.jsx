import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiGet, apiPost, apiSend, artUrl } from '../lib/api.js';
import { Sheet } from './Controls.jsx';
import Home, { Eq, ItemMenu, isPlayingItem } from './Home.jsx';
import { useLongPress } from '../lib/gestures.js';
import { getOwner } from '../lib/owner.js';
import SpotifySetup from './SpotifySetup.jsx';
import { GoogleLogin, useYtGoogle } from './YtGoogleLogin.jsx';
import { Chevron, Close, Disc, Play, PlayNext, Plus, Search, Shuffle, Star } from './Icons.jsx';

const TABS = [
  ['home', 'Für dich'], // 2.11: was "Start" – the bottom switch is called "Musik" now, no double "Start"
  ['spotify', 'Spotify'],
  ['youtube', 'YouTube Music'],
];
// 2.4: what plays now + the long-press menu, for every tile without threading props everywhere
const BrowserCtx = createContext({ np: null, onMenu: () => {} });
const KIND = { track: 'Song', song: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Künstler', favorite: 'Favorit' };
const SERVICE = { spotify: 'Spotify', youtube: 'YouTube Music', sonos: 'Sonos' };
const CONTAINERS = new Set(['album', 'playlist', 'artist']);
const isContainer = (it) => it.service !== 'sonos' && CONTAINERS.has(it.kind);

function Cover({ src, size = 'h-14 w-14' }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`relative shrink-0 overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/10 ${size}`}>
      {src && !broken ? (
        <img src={artUrl(src)} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} draggable={false} />
      ) : <div className="flex h-full w-full items-center justify-center text-white/25"><Disc size={22} /></div>}
    </div>
  );
}

/** One result row: tap = play now (songs) or open (playlists, albums, artists);
 *  buttons for "play", "play next" and "add to queue". */
function Tile({ item, onAction, busy }) {
  const { np, onMenu } = useContext(BrowserCtx);
  const press = useLongPress(() => onMenu(item));
  const queueable = item.service !== 'sonos';
  const container = isContainer(item);
  const playing = isPlayingItem(item, np);
  return (
    <div className="group flex items-center gap-3 rounded-2xl p-2 transition hover:bg-white/5" {...press}>
      <button type="button" disabled={!!busy} onClick={() => onAction(container ? 'open' : 'play', item)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <div className="relative">
          <Cover src={item.cover} />
          <div className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 transition ${busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
            {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <Play size={20} />}
          </div>
        </div>
        <div className="min-w-0">
          <div className={`flex items-center gap-2 truncate font-medium ${playing ? 'text-accent' : ''}`}>
            {playing && <Eq className="shrink-0" />}<span className="truncate">{item.title}</span>
          </div>
          <div className="truncate text-sm text-white/50">{KIND[item.kind] ?? item.kind}{item.subtitle ? ` · ${item.subtitle}` : ''}</div>
        </div>
        {container && <Chevron size={16} className="ml-auto shrink-0 -rotate-90 text-white/30" />}
      </button>
      {queueable && (
        <div className="flex shrink-0 gap-1">
          {container && (
            <button type="button" aria-label="Abspielen" title="Abspielen" disabled={!!busy} onClick={() => onAction('play', item)}
              className="btn-icon h-10 w-10 text-white/60 hover:text-white"><Play size={18} /></button>
          )}
          <button type="button" aria-label="Als Nächstes" title="Als Nächstes" disabled={!!busy} onClick={() => onAction('next', item)}
            className="btn-icon h-10 w-10 text-white/60 hover:text-white"><PlayNext /></button>
          <button type="button" aria-label="Zur Warteschlange" title="Zur Warteschlange" disabled={!!busy} onClick={() => onAction('add', item)}
            className="btn-icon h-10 w-10 text-white/60 hover:text-white"><Plus /></button>
        </div>
      )}
    </div>
  );
}

function Section({ title, items, onAction, busy, error }) {
  if (error) return <div className="surface mb-4 rounded-2xl p-3 text-sm text-white/50"><b className="text-white/70">{title}:</b> {error}</div>;
  if (!items?.length) return null;
  return (
    <section className="mb-5">
      <div className="mb-1 px-2 text-xs font-semibold uppercase tracking-widest text-white/45">{title}</div>
      <div className="grid grid-cols-1 gap-0.5">
        {items.map((it) => <Tile key={`${it.service}:${it.kind}:${it.id}`} item={it} onAction={onAction} busy={busy === it.id && busy} />)}
      </div>
    </section>
  );
}

/** 2.3: a playlist / album / artist opened – all songs, play all, shuffle, play from a song on. */
function Detail({ item, onBack, onError, onPlayed, onNotice }) {
  const [tracks, setTracks] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    let alive = true;
    apiPost('music/open', { item }).then((r) => alive && setTracks(r.tracks ?? []))
      .catch((e) => alive && setTracks({ error: e.message }));
    return () => { alive = false; };
  }, [item]);
  const list = Array.isArray(tracks) ? tracks : [];

  const send = async (key, action, body, notice) => {
    setBusy(key);
    try {
      await apiPost(`queue/${action}`, body);
      if (action === 'play') onPlayed?.();
      else onNotice(notice);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 rounded-xl px-1 py-1 text-sm font-semibold text-white/70 hover:text-white">
        <Chevron size={18} className="rotate-90" /> Zurück
      </button>
      <div className="mb-4 flex items-center gap-4">
        <Cover src={item.cover} size="h-28 w-28" />
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">{KIND[item.kind]} · {SERVICE[item.service]}</div>
          <h3 className="line-clamp-2 text-2xl font-bold leading-tight">{item.title}</h3>
          {item.subtitle && <div className="truncate text-sm text-white/55">{item.subtitle}</div>}
          {list.length > 0 && <div className="mt-0.5 text-xs text-white/40">{list.length} Songs</div>}
        </div>
      </div>
      <div className="mb-4 flex gap-2">
        <button type="button" disabled={!list.length || busy !== null} onClick={() => send('all', 'play', { tracks: list, from: item })}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent py-2.5 font-semibold text-black transition active:scale-95 disabled:opacity-40">
          <Play size={18} /> Alle abspielen
        </button>
        <button type="button" disabled={!list.length || busy !== null} onClick={() => send('shuffle', 'play', { tracks: list, shuffle: true, from: item })}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/10 py-2.5 font-semibold ring-1 ring-white/10 transition active:scale-95 disabled:opacity-40">
          <Shuffle size={18} /> Zufällig
        </button>
      </div>
      {tracks === null && <ListSkeleton />}
      {tracks?.error && <div className="py-6 text-center text-sm text-red-300">{tracks.error}</div>}
      {Array.isArray(tracks) && !list.length && <div className="py-6 text-center text-white/50">Keine Songs gefunden.</div>}
      <ol className="space-y-0.5">
        {list.map((t, i) => (
          <li key={`${t.ref}-${i}`} className="group flex items-center gap-2 rounded-2xl p-1.5 transition hover:bg-white/5">
            <button type="button" disabled={busy !== null} onClick={() => send(i, 'play', { tracks: list.slice(i), from: item })}
              className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <span className="w-6 shrink-0 text-right text-sm tabular-nums text-white/35">
                {busy === i ? <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : i + 1}
              </span>
              <Cover src={t.cover} size="h-10 w-10" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{t.title}</div>
                <div className="truncate text-xs text-white/50">{t.subtitle}</div>
              </div>
            </button>
            <button type="button" aria-label="Als Nächstes" title="Als Nächstes" disabled={busy !== null}
              onClick={() => send(`n${i}`, 'next', { tracks: [t] }, `„${t.title}“ kommt als Nächstes`)}
              className="btn-icon h-9 w-9 shrink-0 text-white/55 hover:text-white"><PlayNext size={16} /></button>
            <button type="button" aria-label="Zur Warteschlange" title="Zur Warteschlange" disabled={busy !== null}
              onClick={() => send(`a${i}`, 'add', { tracks: [t] }, `„${t.title}“ zur Warteschlange hinzugefügt`)}
              className="btn-icon h-9 w-9 shrink-0 text-white/55 hover:text-white"><Plus size={16} /></button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ListSkeleton({ n = 6 }) {
  return (
    <div className="space-y-1">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-2">
          <div className="skeleton h-14 w-14 rounded-xl" />
          <div className="flex-1"><div className="skeleton h-3.5 w-1/2 rounded" /><div className="skeleton mt-2 h-3 w-1/3 rounded opacity-60" /></div>
        </div>
      ))}
    </div>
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

// ----------------------------------------------------------------- YouTube Music profiles
function ProfileSheet({ open, onClose, onSaved, onError, profile }) {
  const [name, setName] = useState('');
  const [headers, setHeaders] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // 2.14: cookies.txt file (easiest) or copied cookie; the Google login (2.9) only if it was set up –
  // YouTube blocks it for own Google apps since 2025
  const [mode, setMode] = useState('file');
  const [google] = useYtGoogle([open]);
  const [fileName, setFileName] = useState('');
  useEffect(() => {
    if (open) { setName(profile?.name ?? ''); setHeaders(''); setError(null); setMode('file'); setFileName(''); }
  }, [open, profile]);
  const readFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setError(null);
    f.text().then((t) => { setHeaders(t); setFileName(f.name); }).catch((err) => setError(String(err)));
  };
  const modes = [['file', 'Datei (einfach)'], ['cookie', 'Cookie kopieren'], ...(google?.configured ? [['google', 'Mit Google']] : [])];
  const googleDone = (r) => {
    onSaved();
    onClose();
    if (r?.test_mode_days) {
      window.alert(`Angemeldet ✓ – aber deine Google-App steht noch auf „Testen“. Google meldet das Profil dann nach ${r.test_mode_days} Tagen ab.\n\nIn der Google Cloud Console unter „Google Auth Platform“ → „Zielgruppe“ → „App veröffentlichen“ und das Profil danach noch einmal anmelden.`);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiPost('music/youtube/profiles', { name, headers, id: profile?.id });
      onSaved();
      onClose();
    } catch (e) {
      setError(e?.message || String(e)); // shown inside the dialog – a toast would hide behind it
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title={profile ? `„${profile.name}“ neu anmelden` : 'YouTube-Music-Profil hinzufügen'}>
      <div className="segmented mb-4 flex gap-1 rounded-2xl p-1">
        {modes.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setMode(id)}
            className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${mode === id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
            {label}
          </button>
        ))}
      </div>
      {mode === 'google' ? <GoogleLogin profile={profile} onDone={googleDone} /> : (<>
      {mode === 'file' ? (<>
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-sm text-white/65">
        <li>Am <b>PC</b> in <b>Firefox</b> das Add-on <b>„cookies.txt“</b> installieren und bei der Frage <b>„In privaten Fenstern ausführen“</b> erlauben.</li>
        <li><b>Privates Fenster</b> öffnen (Strg+Umschalt+P), <b>music.youtube.com</b> öffnen und mit dem gewünschten Konto anmelden.</li>
        <li>Oben auf das <b>cookies.txt-Symbol</b> klicken → <b>„Current Site“</b> → die Datei wird gespeichert.</li>
        <li>Die Datei unten auswählen und speichern.</li>
        <li>Danach das private Fenster sofort <b>schließen – nicht abmelden</b>, die Anmeldung <b>nie wieder öffnen</b> und die Datei löschen.</li>
      </ol>
      <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="yt-name">Name</label>
      <input id="yt-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="z. B. Anna"
        className="mb-3 w-full select-text rounded-xl bg-white/10 px-3 py-2.5 outline-none ring-1 ring-white/10 focus:ring-accent" />
      <label className="mb-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-3 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95">
        <input type="file" accept=".txt,text/plain" onChange={readFile} className="sr-only" />
        {fileName ? `✓ ${fileName}` : 'cookies.txt auswählen …'}
      </label>
      </>) : (<>
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-sm text-white/65">
        <li>Am <b>PC</b> in <b>Firefox</b> ein <b>privates Fenster</b> öffnen (Strg+Umschalt+P), dort <b>music.youtube.com</b> öffnen und mit dem gewünschten Konto anmelden.</li>
        <li><b>F12</b> drücken → Reiter <b>„Netzwerk“</b> → ins Filterfeld <b>browse</b> tippen.</li>
        <li>Auf der Seite links <b>„Startseite“</b> klicken → einen Eintrag <b>browse?…</b> anklicken → <b>„Kopfzeilen“</b>.</li>
        <li>Unter <b>„Anfrage-Kopfzeilen“</b> bei <b>Cookie</b> den <b>ganzen langen Wert</b> markieren und kopieren.</li>
        <li>Unten einfügen – nur den Wert genügt. (Alle Anfrage-Kopfzeilen gehen auch.)</li>
        <li>Nach dem Speichern das private Fenster sofort <b>schließen – nicht abmelden</b>. Sonst macht Google den Cookie ungültig.</li>
        <li>Diese Anmeldung danach <b>nie wieder öffnen</b> und den Cookie <b>nirgends sonst</b> eintragen – dann hält er Wochen.</li>
      </ol>
      <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="yt-name">Name</label>
      <input id="yt-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="z. B. Anna"
        className="mb-3 w-full select-text rounded-xl bg-white/10 px-3 py-2.5 outline-none ring-1 ring-white/10 focus:ring-accent" />
      <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="yt-h">Cookie</label>
      <textarea id="yt-h" value={headers} onChange={(e) => setHeaders(e.target.value)} rows={6}
        placeholder="YSC=…; SAPISID=…; …"
        className="mb-2 w-full select-text rounded-xl bg-white/10 px-3 py-2.5 font-mono text-xs outline-none ring-1 ring-white/10 focus:ring-accent" />
      </>)}
      {error && <p className="mb-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{error}</p>}
      {mode === 'cookie' ? (
      <p className="mb-3 rounded-xl bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
        <b>Warum Firefox?</b> Chrome (und Edge) binden die Google-Anmeldung inzwischen an den Computer – ein von dort
        kopierter Cookie läuft oft schon nach Stunden ab. Geht es nur mit Chrome: gleiche Schritte im Inkognito-Fenster
        (Strg+Umschalt+N), Reiter „Network“ → „Headers“ → „Request Headers“.
      </p>
      ) : (
      <p className="mb-3 rounded-xl bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
        <b>Warum Firefox?</b> Chrome (und Edge) binden die Google-Anmeldung inzwischen an den Computer – eine von dort
        exportierte Anmeldung läuft oft schon nach Stunden ab.
      </p>
      )}
      <p className="mb-4 text-xs text-white/40">Den Cookie nirgends sonst einfügen oder verschicken – er ist wie ein Schlüssel zu deinem Konto. Die Daten bleiben auf deinem Home Assistant. Läuft die Anmeldung irgendwann ab, einfach neu einfügen.</p>
      <button type="button" disabled={busy || !name.trim() || !headers.trim()} onClick={save}
        className="w-full rounded-xl bg-accent py-3 font-semibold text-black transition active:scale-95 disabled:opacity-40">
        {busy ? 'Prüfe Anmeldung …' : 'Speichern'}
      </button>
      </>)}
    </Sheet>
  );
}

function GreetName({ profile, onSaved, onError }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState('');
  const shown = profile.greet || profile.name;
  const save = async () => {
    try {
      await apiSend('PATCH', `music/youtube/profiles/${encodeURIComponent(profile.id)}`, { greet: val });
      setEdit(false);
      onSaved();
    } catch (e) {
      onError(e);
    }
  };
  if (!edit) {
    return (
      <div className="mb-3 px-2 text-xs text-white/45">
        Begrüßung auf der Startseite: <b className="text-white/70">„Hallo, {shown}“</b>{' '}
        <button type="button" onClick={() => { setVal(shown); setEdit(true); }} className="font-semibold text-accent">Ändern</button>
      </div>
    );
  }
  return (
    <div className="mb-3 flex items-center gap-2 px-1">
      <input value={val} maxLength={30} autoFocus onChange={(e) => setVal(e.target.value)} placeholder={profile.name}
        onKeyDown={(e) => e.key === 'Enter' && save()}
        className="min-w-0 flex-1 select-text rounded-xl bg-white/10 px-3 py-2 text-sm outline-none ring-1 ring-white/10 focus:ring-accent" />
      <button type="button" onClick={save} className="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-black">Speichern</button>
      <button type="button" onClick={() => setEdit(false)} className="rounded-xl bg-white/10 px-3 py-2 text-sm">Abbrechen</button>
    </div>
  );
}

function YouTubeHome({ onAction, busy, onError }) {
  const [profiles, setProfiles] = useState(null);
  const [active, setActive] = useState(() => getOwner() || localStorage.getItem('sonospulse.ytprofile') || '');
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

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(profiles ?? []).map((p) => (
          <button key={p.id} type="button" onClick={() => setActive(p.id)}
            onContextMenu={(e) => { e.preventDefault(); remove(p); }}
            className={`chip px-4 py-2 text-sm transition ${current?.id === p.id ? 'bg-white text-black' : 'bg-white/10 ring-1 ring-white/10'}`}>
            {p.name}{p.account && p.account !== p.name ? <span className="opacity-60"> · {p.account}</span> : null}
          </button>
        ))}
        <button type="button" onClick={() => setSheet('new')}
          className="chip border border-dashed border-white/25 px-3 py-2 text-sm text-white/70"><Plus size={14} /> Profil</button>
      </div>

      {profiles && !profiles.length && (
        <div className="surface rounded-2xl p-5 text-center text-sm text-white/60">
          Lege ein Profil an (z. B. „Nate“ und „Dad“), um eure Startseite, Mixes, Lieblingssongs und Playlists hier zu sehen.
          Die Suche oben funktioniert auch ohne Profil.
        </div>
      )}
      {current && !home && <ListSkeleton />}
      {home?.error && (
        <div className="surface rounded-2xl p-4 text-center text-sm text-red-200">
          {home.error}
          <button type="button" onClick={() => setSheet(current)} className="mt-3 block w-full rounded-xl bg-white/10 py-2 font-semibold text-white">
            {current.name} neu anmelden
          </button>
        </div>
      )}
      {home?.warning && (
        <div className="mb-4 rounded-2xl bg-amber-500/15 p-4 text-sm text-amber-100">
          <b>{current?.name} ist bei YouTube nicht angemeldet</b> – darum siehst du hier allgemeine Vorschläge statt deiner Musik.
          <div className="mt-1 text-amber-100/70">{home.warning}</div>
          <button type="button" onClick={() => setSheet(current)} className="mt-3 block w-full rounded-xl bg-white/10 py-2 font-semibold text-white">
            {current?.name} neu anmelden
          </button>
        </div>
      )}
      {home?.account && <div className="mb-1 px-2 text-xs text-white/45">Angemeldet als <b className="text-white/70">{home.account}</b></div>}
      {current && <GreetName profile={current} onSaved={load} onError={onError} />}
      {home?.shelves?.map((s) => <Section key={s.title} title={s.title} items={s.items} onAction={onAction} busy={busy} />)}
      {current && home && !home.error && (
        <button type="button" onClick={() => remove(current)} className="mt-2 text-xs text-white/35 hover:text-white/60">
          Profil „{current.name}“ entfernen
        </button>
      )}

      <ProfileSheet open={!!sheet} profile={sheet && sheet !== 'new' ? sheet : null} onClose={() => setSheet(null)}
        onSaved={() => { load(); setTick((t) => t + 1); }} onError={onError} />
    </>
  );
}

/**
 * Browse & search Spotify / YouTube Music / Sonos favorites and play in the active group –
 * made for a living-room tablet, no phone needed.
 */
export default function MusicBrowser({ state, np, command, onError, onPlayed, topSlot, wide = true, searchOpen = false, onSearchClose }) {
  const [tab, setTab] = useState('home');
  const [menu, setMenu] = useState(null); // 2.4: long-press menu
  const [spSetup, setSpSetup] = useState(false); // 2.7: own Spotify connection
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(null);
  const [library, setLibrary] = useState(null);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [opened, setOpened] = useState(null); // 2.3: playlist / album / artist detail view
  const q = useDebounced(query.trim(), 450);
  const seq = useRef(0);
  const activeName = state?.groups?.find((g) => g.id === state?.active_group)?.name;

  useEffect(() => { apiGet('music/status').then(setStatus).catch(() => setStatus({})); }, []);

  useEffect(() => {
    if (tab === 'spotify' && status?.spotify?.available && !library) {
      apiGet('music/spotify/library').then(setLibrary).catch((e) => setLibrary({ error: e.message }));
    }
  }, [tab, status, library]);

  useEffect(() => {
    setResults(null);
    if (q) setOpened(null);
    if (!q) return;
    const my = ++seq.current;
    setLoading(true);
    apiGet(`music/search?q=${encodeURIComponent(q)}`)
      .then((r) => { if (my === seq.current) setResults(r); })
      .catch((e) => { if (my === seq.current) setResults({ error: e.message }); })
      .finally(() => { if (my === seq.current) setLoading(false); });
  }, [q]);

  const onAction = async (action, item) => {
    if (action === 'open') {
      setOpened(item);
      return;
    }
    if (item.folder) {
      onError(new Error(`„${item.title}“ ist ein Ordner – Sonos kann ihn nur öffnen, nicht abspielen. Speichere in der Sonos-App ein Album oder eine Playlist daraus als Favorit.`));
      return;
    }
    setBusy(item.id);
    try {
      if (item.service === 'sonos') {
        await command('play_favorite', { id: item.id });
        onPlayed?.();
      } else {
        const r = await apiPost(`queue/${action}`, { item });
        const n = r?.result ?? 1;
        if (action === 'play') onPlayed?.();
        else setNotice(`${n > 1 ? `${n} Songs` : `„${item.title}“`} ${action === 'next' ? 'kommt als Nächstes' : 'zur Warteschlange hinzugefügt'}`);
      }
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(t);
  }, [notice]);

  const svc = tab === 'home' ? null : status?.[tab];
  const playIn = async (uid, item) => {
    try {
      await command('activate_group', { uid });
      await onAction('play', item);
    } catch (e) {
      onError(e);
    }
  };
  const unavailable = svc && !svc.available;

  // 2.10.4: the page scrolls as a whole now – a new list starts at the top
  useEffect(() => { window.scrollTo({ top: 0 }); }, [tab, q, opened]);

  // 2.10.4: search + tabs live in the floating glass bar at the top (topSlot), the list scrolls behind it.
  // 2.11: PC – search field and source pills share one row. Phone – only the pills; the 🔍 in the top row
  // opens the search field in place of that row ("Abbrechen" closes it again).
  const closeSearch = () => { setQuery(''); onSearchClose?.(); };
  const showInput = wide || searchOpen || Boolean(query);
  const showPills = !q && !opened;
  const bar = (showInput || showPills) ? (
    <div className={`flex gap-2 pb-2.5 ${wide ? 'items-center' : 'flex-col'}`}>
      {showInput && (
        <div className={`flex items-center gap-1 ${wide ? 'min-w-0 flex-1' : ''}`}>
          <div className="relative min-w-0 flex-1">
            <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Song, Album, Künstler suchen"
              autoFocus={!wide} enterKeyHint="search" onKeyDown={(e) => { if (e.key === 'Escape' && !wide) closeSearch(); }}
              className="w-full select-text rounded-2xl bg-white/[0.07] py-2.5 pl-11 pr-10 outline-none ring-1 ring-white/10 transition placeholder:text-white/35 focus:bg-white/10 focus:ring-2 focus:ring-accent/70" />
            {query && (
              <button type="button" aria-label="Suche leeren" onClick={() => setQuery('')}
                className="btn-icon absolute right-1.5 top-1/2 h-9 w-9 -translate-y-1/2 text-white/50"><Close size={16} /></button>
            )}
          </div>
          {!wide && (
            <button type="button" onClick={closeSearch}
              className="shrink-0 rounded-full px-3 py-2.5 text-sm font-semibold text-white/85 transition active:scale-95">Abbrechen</button>
          )}
        </div>
      )}
      {showPills && (
        <div className={`flex gap-1.5 ${wide ? 'shrink-0' : 'scroll-thin -mx-1 overflow-x-auto px-1'}`}>
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
              className={`chip shrink-0 whitespace-nowrap px-3.5 py-2 text-sm transition duration-300 ${tab === id ? 'bg-accent text-black shadow-md shadow-pure-black/25' : 'bg-white/[0.07] text-white/70 ring-1 ring-white/10 hover:text-white'}`}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  ) : null;

  return (
    <BrowserCtx.Provider value={{ np, onMenu: setMenu }}>
    <div>
      {topSlot ? createPortal(bar, topSlot) : bar}

      {activeName && (tab !== 'home' || q || opened) && <div className="mb-2 px-1 text-xs text-white/45">Spielt in: <b className="text-white/70">{activeName}</b> (oben wechseln)</div>}
      {notice && <div className="animate-in mb-2 rounded-xl bg-emerald-500/15 px-3 py-2 text-sm text-emerald-200">{notice}</div>}

      <div className="overflow-x-hidden pb-2">
        {opened ? (
          <Detail item={opened} onBack={() => setOpened(null)} onError={onError} onPlayed={onPlayed} onNotice={setNotice} />
        ) : q ? (
          <>
            {loading && <div className="py-6 text-center text-white/50">Suche in allen Quellen …</div>}
            {results?.error && <div className="py-6 text-center text-red-300">{results.error}</div>}
            {results && !results.error && (
              <>
                <Section title={SERVICE.spotify} items={results.spotify} onAction={onAction} busy={busy}
                  error={!results.spotify?.length && results.spotify_error ? status?.spotify?.reason || results.spotify_error : null} />
                <Section title={SERVICE.youtube} items={results.youtube} onAction={onAction} busy={busy}
                  error={!results.youtube?.length ? results.youtube_error : null} />
                <Section title="Sonos-Favoriten" items={results.favorites} onAction={onAction} busy={busy} />
                {!results.spotify?.length && !results.youtube?.length && !results.favorites?.length && (
                  <div className="py-6 text-center text-white/50">Nichts gefunden.</div>
                )}
                <p className="px-2 pt-2 text-xs text-white/35">Apple Music lässt sich nicht durchsuchen – Apple-Music-Playlists als Sonos-Favorit speichern.</p>
              </>
            )}
          </>
        ) : (
          <>
            {tab === 'home' && (
              <Home state={state} np={np} command={command} onAction={onAction} onMenu={setMenu} onError={onError} status={status} />
            )}
            {tab === 'spotify' && status && status.spotify?.via !== 'app' && (
              <div className="mb-4 flex items-center gap-3 rounded-2xl bg-[#1db954]/10 p-3 ring-1 ring-[#1db954]/25">
                <div className="min-w-0 flex-1 text-xs text-white/70">
                  <b className="text-white/90">Eigene Spotify-Verbindung</b> – nie mehr „Spotify bremst“. Einmalig ca. 5 Minuten.
                </div>
                <button type="button" onClick={() => setSpSetup(true)}
                  className="shrink-0 rounded-xl bg-[#1db954] px-3 py-2 text-xs font-semibold text-pure-black transition active:scale-95">Einrichten</button>
              </div>
            )}
            {unavailable && (
              <div className="surface rounded-2xl p-5 text-center text-sm text-white/60">
                <Star className="mx-auto mb-2 text-white/30" size={28} />
                {svc.reason}
              </div>
            )}
            {tab === 'spotify' && !unavailable && (
              library?.error ? <div className="py-6 text-center text-red-300">{library.error}</div>
                : !library ? <ListSkeleton />
                  : (
                    <>
                      <Section title="Zuletzt gehört" items={library.recent} onAction={onAction} busy={busy} />
                      <Section title="Deine Playlists" items={library.playlists} onAction={onAction} busy={busy} />
                      <Section title="Lieblingssongs" items={library.liked} onAction={onAction} busy={busy} />
                      {!library.recent?.length && !library.playlists?.length && !library.liked?.length && (
                        <div className="py-6 text-center text-sm text-white/50">Noch nichts in deiner Bibliothek – nutze die Suche oben.</div>
                      )}
                    </>
                  )
            )}
            {tab === 'youtube' && !unavailable && <YouTubeHome onAction={onAction} busy={busy} onError={onError} />}
          </>
        )}
      </div>
      <SpotifySetup open={spSetup} onClose={() => setSpSetup(false)}
        onChanged={() => { setLibrary(null); apiGet('music/status').then(setStatus).catch(() => {}); }} />
      <ItemMenu item={menu} groups={state?.groups ?? []} activeId={state?.active_group} onClose={() => setMenu(null)}
        onAction={onAction} onPlayIn={playIn} />
    </div>
    </BrowserCtx.Provider>
  );
}
