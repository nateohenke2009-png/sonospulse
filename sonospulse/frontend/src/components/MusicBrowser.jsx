import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, apiSend, artUrl } from '../lib/api.js';
import { Sheet } from './Controls.jsx';
import { FavoritesGrid } from './Favorites.jsx';
import { Close, Disc, Play, PlayNext, Plus, Search, Star } from './Icons.jsx';

const TABS = [
  ['spotify', 'Spotify'],
  ['youtube', 'YouTube Music'],
  ['favorites', 'Favoriten'],
];
const KIND = { track: 'Song', song: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Künstler', favorite: 'Favorit' };
const SERVICE = { spotify: 'Spotify', youtube: 'YouTube Music', sonos: 'Sonos' };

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

/** One result row: tap = play now; buttons for "play next" and "add to queue". */
function Tile({ item, onAction, busy }) {
  const queueable = item.service !== 'sonos';
  return (
    <div className="group flex items-center gap-3 rounded-2xl p-2 transition hover:bg-white/5">
      <button type="button" disabled={!!busy} onClick={() => onAction('play', item)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <div className="relative">
          <Cover src={item.cover} />
          <div className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 transition ${busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
            {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <Play size={20} />}
          </div>
        </div>
        <div className="min-w-0">
          <div className="truncate font-medium">{item.title}</div>
          <div className="truncate text-sm text-white/50">{KIND[item.kind] ?? item.kind}{item.subtitle ? ` · ${item.subtitle}` : ''}</div>
        </div>
      </button>
      {queueable && (
        <div className="flex shrink-0 gap-1">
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
  if (error) return <div className="mb-4 rounded-2xl bg-white/5 p-3 text-sm text-white/50"><b className="text-white/70">{title}:</b> {error}</div>;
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
  useEffect(() => {
    if (open) { setName(profile?.name ?? ''); setHeaders(''); setError(null); }
  }, [open, profile]);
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
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-sm text-white/65">
        <li>Am <b>PC</b> in Chrome oder Edge <b>music.youtube.com</b> öffnen und mit dem gewünschten Konto anmelden.</li>
        <li><b>F12</b> drücken → Reiter <b>„Netzwerk“</b> (Network) → ins Filterfeld <b>browse</b> tippen.</li>
        <li>Auf der Seite links <b>„Startseite“</b> klicken → einen Eintrag <b>browse?…</b> anklicken → <b>Header</b>.</li>
        <li>Unter <b>„Anfrage-Header“</b> bei <b>cookie</b> den <b>ganzen langen Wert</b> markieren und kopieren.</li>
        <li>Unten einfügen – nur den Wert genügt. (Alle Anfrage-Header gehen auch.)</li>
      </ol>
      <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="yt-name">Name</label>
      <input id="yt-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="z. B. Nate"
        className="mb-3 w-full select-text rounded-xl bg-white/10 px-3 py-2.5 outline-none ring-1 ring-white/10 focus:ring-accent" />
      <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="yt-h">Cookie</label>
      <textarea id="yt-h" value={headers} onChange={(e) => setHeaders(e.target.value)} rows={6}
        placeholder="YSC=…; SAPISID=…; …"
        className="mb-2 w-full select-text rounded-xl bg-white/10 px-3 py-2.5 font-mono text-xs outline-none ring-1 ring-white/10 focus:ring-accent" />
      {error && <p className="mb-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{error}</p>}
      <p className="mb-4 text-xs text-white/40">Den Cookie nirgends sonst einfügen oder verschicken – er ist wie ein Schlüssel zu deinem Konto. Die Daten bleiben auf deinem Home Assistant. Läuft die Anmeldung irgendwann ab, einfach neu einfügen.</p>
      <button type="button" disabled={busy || !name.trim() || !headers.trim()} onClick={save}
        className="w-full rounded-xl bg-accent py-3 font-semibold text-black transition active:scale-95 disabled:opacity-40">
        {busy ? 'Prüfe Anmeldung …' : 'Speichern'}
      </button>
    </Sheet>
  );
}

function YouTubeHome({ onAction, busy, onError }) {
  const [profiles, setProfiles] = useState(null);
  const [active, setActive] = useState(() => localStorage.getItem('sonospulse.ytprofile') || '');
  const [home, setHome] = useState(null);
  const [sheet, setSheet] = useState(null); // null | 'new' | profile
  const load = () => apiGet('music/youtube/profiles').then(setProfiles).catch(() => setProfiles([]));
  useEffect(() => { load(); }, []);
  const current = profiles?.find((p) => p.id === active) ?? profiles?.[0];

  useEffect(() => {
    if (!current) return;
    localStorage.setItem('sonospulse.ytprofile', current.id);
    setHome(null);
    apiGet(`music/youtube/home?profile=${encodeURIComponent(current.id)}`)
      .then(setHome).catch((e) => setHome({ error: e.message }));
  }, [current?.id]);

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
            {p.name}
          </button>
        ))}
        <button type="button" onClick={() => setSheet('new')}
          className="chip border border-dashed border-white/25 px-3 py-2 text-sm text-white/70"><Plus size={14} /> Profil</button>
      </div>

      {profiles && !profiles.length && (
        <div className="rounded-2xl bg-white/5 p-5 text-center text-sm text-white/60">
          Lege ein Profil an (z. B. „Nate“ und „Dad“), um eure Startseite, Mixes, Lieblingssongs und Playlists hier zu sehen.
          Die Suche oben funktioniert auch ohne Profil.
        </div>
      )}
      {current && !home && <div className="py-6 text-center text-white/50">Lade Startseite von {current.name} …</div>}
      {home?.error && (
        <div className="rounded-2xl bg-white/5 p-4 text-center text-sm text-red-200">
          {home.error}
          <button type="button" onClick={() => setSheet(current)} className="mt-3 block w-full rounded-xl bg-white/10 py-2 font-semibold text-white">
            {current.name} neu anmelden
          </button>
        </div>
      )}
      {home?.shelves?.map((s) => <Section key={s.title} title={s.title} items={s.items} onAction={onAction} busy={busy} />)}
      {current && home && !home.error && (
        <button type="button" onClick={() => remove(current)} className="mt-2 text-xs text-white/35 hover:text-white/60">
          Profil „{current.name}“ entfernen
        </button>
      )}

      <ProfileSheet open={!!sheet} profile={sheet && sheet !== 'new' ? sheet : null} onClose={() => setSheet(null)}
        onSaved={load} onError={onError} />
    </>
  );
}

/**
 * Browse & search Spotify / YouTube Music / Sonos favorites and play in the active group –
 * made for a living-room tablet, no phone needed.
 */
export default function MusicBrowser({ state, command, onError, onPlayed }) {
  const [tab, setTab] = useState('spotify');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(null);
  const [library, setLibrary] = useState(null);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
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
    if (!q) return;
    const my = ++seq.current;
    setLoading(true);
    apiGet(`music/search?q=${encodeURIComponent(q)}`)
      .then((r) => { if (my === seq.current) setResults(r); })
      .catch((e) => { if (my === seq.current) setResults({ error: e.message }); })
      .finally(() => { if (my === seq.current) setLoading(false); });
  }, [q]);

  const onAction = async (action, item) => {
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

  const svc = tab === 'favorites' ? null : status?.[tab];
  const unavailable = svc && !svc.available;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative mb-3">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Song, Album oder Künstler suchen – überall"
          className="w-full select-text rounded-2xl bg-white/10 py-3 pl-11 pr-10 outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-accent" />
        {query && (
          <button type="button" aria-label="Suche leeren" onClick={() => setQuery('')}
            className="btn-icon absolute right-1.5 top-1/2 h-9 w-9 -translate-y-1/2 text-white/50"><Close size={16} /></button>
        )}
      </div>

      {!q && (
        <div className="mb-3 flex gap-1 rounded-2xl bg-white/5 p-1">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)}
              className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${tab === id ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      {activeName && <div className="mb-2 px-1 text-xs text-white/45">Spielt in: <b className="text-white/70">{activeName}</b> (oben wechseln)</div>}
      {notice && <div className="animate-in mb-2 rounded-xl bg-emerald-500/15 px-3 py-2 text-sm text-emerald-200">{notice}</div>}

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-6">
        {q ? (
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
            {tab === 'spotify' && !unavailable && (
              library?.error ? <div className="py-6 text-center text-red-300">{library.error}</div>
                : !library ? <div className="py-6 text-center text-white/50">Lade deine Bibliothek …</div>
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
    </div>
  );
}
