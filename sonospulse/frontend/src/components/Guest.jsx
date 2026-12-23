import { useEffect, useRef, useState } from 'react';
import { artUrl } from '../lib/api.js';
import { accentFor, dominantColor } from '../lib/color.js';
import Backdrop from './Backdrop.jsx';
import { Check, Disc, Plus, Search } from './Icons.jsx';

// 2.21: the guest page of a party (http://<ip>:8077/?party=<token>). Only search, wish and see what plays –
// no volume, rooms or settings. Talks to /api/party/guest|search|wish with the secret token.

const ID_KEY = 'sonospulse.guest-id';
const NAME_KEY = 'sonospulse.guest-name';
const STATUS = {
  pending: 'wartet auf Freigabe',
  approved: 'kommt gleich',
  queued: 'ist in der Liste',
  played: 'wurde gespielt',
  rejected: 'nicht dieses Mal',
};

function guestId() {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = Math.random().toString(36).slice(2, 12);
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

async function call(path, init) {
  const r = await fetch(`./api/party/${path}`, { cache: 'no-store', ...init });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error || `HTTP ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}

function Cover({ src, className }) {
  return src ? <img src={artUrl(src)} alt="" className={`${className} object-cover`} loading="lazy" draggable={false} />
    : <span className={`${className} flex items-center justify-center bg-fill text-fg-2`}><Disc size={20} /></span>;
}

export default function Guest({ token }) {
  const guest = useRef(guestId()).current;
  const [info, setInfo] = useState(null);
  const [over, setOver] = useState(null);
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) || '');
  const [named, setNamed] = useState(() => Boolean(localStorage.getItem(NAME_KEY)));
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(null);
  const toastTimer = useRef(null);

  const say = (text, bad = false) => {
    setToast({ text, bad });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    document.title = 'Party · SonosPulse';
    let alive = true;
    const load = () => call(`guest?token=${encodeURIComponent(token)}&guest=${guest}`)
      .then((d) => alive && (setInfo(d), setOver(null)))
      .catch((e) => alive && e.status === 403 && setOver(e.message));
    load();
    const t = setInterval(load, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [token, guest]);

  const cover = info?.now?.cover ? artUrl(info.now.cover) : '';
  useEffect(() => {
    const theme = document.documentElement.classList.contains('light') ? 'light' : 'dark'; // follows the phone (index.html)
    dominantColor(cover).then((rgb) => document.documentElement.style.setProperty('--accent', accentFor(rgb, theme)));
  }, [cover]);

  // search 350 ms after the last key
  useEffect(() => {
    const text = q.trim();
    if (!text) { setResults(null); return undefined; }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      call(`search?token=${encodeURIComponent(token)}&q=${encodeURIComponent(text)}`)
        .then((r) => alive && setResults(r))
        .catch((e) => alive && say(e.message, true))
        .finally(() => alive && setSearching(false));
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [q, token]);

  const wish = async (item) => {
    setBusy(item.id);
    try {
      const r = await call('wish', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, guest, name, item }),
      });
      setInfo((i) => ({ ...i, ...r.result }));
      say(info?.approve ? 'Gewünscht! Der Gastgeber schaut gleich drüber.' : 'Gewünscht! Dein Song kommt bald dran. 🎶');
      try { navigator.vibrate?.(15); } catch { /* not supported */ }
    } catch (e) {
      say(e.message, true);
    } finally {
      setBusy(null);
    }
  };

  if (over) {
    return (
      <Shell cover="">
        <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 text-center">
          <span className="text-title" aria-hidden>🎈</span>
          <h1 className="text-title font-bold">Die Party ist vorbei</h1>
          <p className="max-w-xs text-fg-2">{over}. Danke fürs Mitfeiern!</p>
        </div>
      </Shell>
    );
  }
  if (!info) return <Shell cover=""><div className="skeleton mt-16 h-72 rounded-md" /></Shell>;

  if (!named) {
    return (
      <Shell cover={cover}>
        <form className="mt-16 flex flex-col items-center gap-4 text-center"
          onSubmit={(e) => { e.preventDefault(); localStorage.setItem(NAME_KEY, name.trim()); setNamed(true); }}>
          <span className="text-title" aria-hidden>🎉</span>
          <h1 className="text-title font-bold tracking-tight">Party{info.room ? ` im ${info.room}` : ''}</h1>
          <p className="max-w-xs text-fg-2">Wünsch dir Songs! Wie heißt du? (Damit der Gastgeber weiß, von wem der Wunsch ist.)</p>
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} placeholder="Dein Name" autoFocus
            className="bg-fill w-full max-w-xs rounded-md px-4 py-3 text-center text-head outline-none placeholder:text-fg-2" />
          <button type="submit" className="w-full max-w-xs rounded-md bg-fill-2 py-3 font-bold text-page ">Los geht’s</button>
        </form>
      </Shell>
    );
  }

  const mine = [...(info.mine ?? [])].reverse();
  const open = (info.mine ?? []).filter((w) => ['pending', 'approved', 'queued'].includes(w.status)).length;
  const wished = new Set((info.mine ?? []).filter((w) => w.status !== 'rejected').map((w) => w.item.id));

  return (
    <Shell cover={cover}>
      <header className="pt-safe pb-2 pt-4 text-center">
        <p className="text-meta font-semibold text-fg-2">🎉 Party{info.room ? ` · ${info.room}` : ''}</p>
      </header>

      <section className="bg-fill flex items-center gap-4 rounded-md p-3">
        <Cover src={info.now?.cover} className="h-20 w-20 shrink-0 rounded-md" />
        <div className="min-w-0">
          <p className="text-meta font-semibold text-fg-2">{info.now?.playing ? 'Läuft gerade' : info.now?.title ? 'Pausiert' : 'Gleich geht’s los'}</p>
          <p className="line-clamp-2 text-head font-bold leading-tight">{info.now?.title || 'Noch nichts'}</p>
          <p className="truncate text-body text-fg-2">{info.now?.artist}</p>
        </div>
      </section>

      <div className="bg-fill sticky top-2 z-10 mt-4 flex items-center gap-2 rounded-md px-3">
        <Search size={20} className="shrink-0 text-fg-2" />
        <input value={q} onChange={(e) => setQ(e.target.value)} type="text" inputMode="search" enterKeyHint="search"
          placeholder="Song oder Künstler suchen" aria-label="Song suchen"
          className="min-w-0 flex-1 bg-transparent py-3.5 text-row outline-none placeholder:text-fg-2" />
        {q && <button type="button" onClick={() => setQ('')} className="text-body font-semibold text-fg-2">Leeren</button>}
      </div>
      <p className="mt-2 px-1 text-meta text-fg-2">
        {info.max_wishes ? `Du hast ${Math.max(0, info.max_wishes - open)} von ${info.max_wishes} Wünschen frei.` : 'Wünsch dir, so viel du willst.'}
        {info.approve ? ' Der Gastgeber gibt Wünsche frei.' : ''}
      </p>

      {q.trim() ? (
        <ul className="mt-3 flex flex-col gap-1">
          {searching && !results && [0, 1, 2, 3].map((i) => <li key={i} className="skeleton h-14 rounded-md" />)}
          {results?.length === 0 && !searching && <li className="py-6 text-center text-fg-2">Nichts gefunden</li>}
          {results?.map((it) => (
            <li key={`${it.service}:${it.id}`} className={`flex items-center gap-3 rounded-md p-1.5 ${searching ? 'opacity-60' : ''}`}>
              <Cover src={it.cover} className="h-12 w-12 shrink-0 rounded-md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{it.title}</span>
                <span className="block truncate text-body text-fg-2">{it.subtitle}</span>
              </span>
              <button type="button" disabled={busy === it.id || wished.has(it.id)} onClick={() => wish(it)}
                className={`flex h-10 shrink-0 items-center gap-1 rounded-full px-3.5 text-body font-bold transition ${wished.has(it.id) ? 'bg-fill text-fg-2' : 'bg-fg text-page'}`}>
                {wished.has(it.id) ? <><Check size={16} /> Gewünscht</> : <><Plus size={16} /> Wünschen</>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {mine.length > 0 && (
            <>
              <h2 className="mb-2 mt-6 text-meta font-semibold text-fg-2">Deine Wünsche</h2>
              <ul className="flex flex-col gap-1">
                {mine.map((w) => (
                  <li key={w.id} className="flex items-center gap-3 rounded-md p-1.5">
                    <Cover src={w.item.cover} className="h-11 w-11 shrink-0 rounded-md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{w.item.title}</span>
                      <span className="flex items-center gap-1.5 text-meta text-fg-2">
                        <span className={`h-1.5 w-1.5 rounded-full ${w.status === 'rejected' ? 'bg-fill' : 'bg-fill-2'}`} />
                        {STATUS[w.status] ?? w.status}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {info.next?.length > 0 && (
            <>
              <h2 className="mb-2 mt-6 text-meta font-semibold text-fg-2">Als Nächstes</h2>
              <ol className="flex flex-col gap-1">
                {info.next.map((it, i) => (
                  <li key={`${it.title}-${i}`} className="flex items-center gap-3 rounded-md p-1.5">
                    <Cover src={it.cover} className="h-11 w-11 shrink-0 rounded-md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{it.title}</span>
                      <span className="block truncate text-meta text-fg-2">{it.subtitle}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}

      {toast && (
        <div role="status" className={`fixed inset-x-4 bottom-6 z-50 mx-auto max-w-md rounded-md px-4 py-3 text-center text-body font-semibold animate-in ${
 toast.bad ? 'bg-fill text-pure-white' : 'bg-fill text-pure-white'}`}>
          {toast.text}
        </div>
      )}
    </Shell>
  );
}

function Shell({ cover, children }) {
  return (
    <div className="min-h-full">
      <Backdrop cover={cover} />
      <main className="mx-auto w-full max-w-lg px-4 pb-24">{children}</main>
    </div>
  );
}
