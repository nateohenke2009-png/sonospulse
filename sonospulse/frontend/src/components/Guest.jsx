import { useEffect, useRef, useState } from 'react';
import { Check, Close, Search } from './Icons.jsx';
import { Cover, Spinner } from './ui.jsx';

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

/** One song: cover, title, a line below, something at the right. */
function Song({ it, sub, right = null }) {
  return (
    <li className="row">
      <Cover src={it.cover} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-row font-semibold">{it.title}</span>
        <span className="block truncate text-meta text-fg-2">{sub ?? it.subtitle}</span>
      </span>
      {right}
    </li>
  );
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
      say(info?.approve ? 'Gewünscht! Der Gastgeber schaut gleich drüber.' : 'Gewünscht! Dein Song kommt bald dran.');
      try { navigator.vibrate?.(15); } catch { /* not supported */ }
    } catch (e) {
      say(e.message, true);
    } finally {
      setBusy(null);
    }
  };

  if (over) return <Shell><h1 className="pt-[28vh] text-title font-bold tracking-tight">Die Party ist vorbei</h1><p className="mt-2 text-row text-fg-2">{over}. Danke fürs Mitfeiern!</p></Shell>;
  if (!info) return <Shell><div className="skeleton mt-6 aspect-square w-40 rounded-md" /><div className="skeleton mt-6 h-12 rounded-md" /></Shell>;

  if (!named) {
    return (
      <Shell>
        <form className="pt-[18vh]" onSubmit={(e) => { e.preventDefault(); localStorage.setItem(NAME_KEY, name.trim()); setNamed(true); }}>
          <h1 className="text-title font-bold tracking-tight">Party{info.room ? ` im ${info.room}` : ''}</h1>
          <p className="mt-2 text-row text-fg-2">Hier wünschst du dir Songs. Wie heißt du?</p>
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} placeholder="Dein Name" aria-label="Dein Name" autoFocus className="field mt-6" />
          <button type="submit" className="btn btn-main mt-3 min-h-[52px] w-full text-row">Los geht’s</button>
        </form>
      </Shell>
    );
  }

  const mine = [...(info.mine ?? [])].reverse();
  const open = (info.mine ?? []).filter((w) => ['pending', 'approved', 'queued'].includes(w.status)).length;
  const wished = new Set((info.mine ?? []).filter((w) => w.status !== 'rejected').map((w) => w.item.id));
  const free = info.max_wishes ? Math.max(0, info.max_wishes - open) : null;

  return (
    <Shell>
      <header className="flex items-center gap-4 pb-4 pt-5">
        <Cover big src={info.now?.cover} size="h-24 w-24" />
        <div className="min-w-0">
          <p className="text-meta font-semibold text-fg-2">{info.now?.playing ? 'Läuft gerade' : info.now?.title ? 'Pause' : 'Gleich geht es los'}</p>
          <p className="line-clamp-2 text-head font-bold leading-tight tracking-tight">{info.now?.title || `Party${info.room ? ` im ${info.room}` : ''}`}</p>
          <p className="truncate text-body text-fg-2">{info.now?.artist}</p>
        </div>
      </header>

      <div className="sticky top-0 z-10 -mx-page bg-page px-page py-2">
        <div className="relative">
          <Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} type="text" inputMode="search" enterKeyHint="search" placeholder="Song wünschen" aria-label="Song suchen" className="field px-11" />
          {q && <button type="button" aria-label="Leeren" onClick={() => setQ('')} className="btn-icon absolute right-1 top-1/2 h-11 w-11 -translate-y-1/2 text-fg-2"><Close /></button>}
        </div>
      </div>
      {(free != null || info.approve) && (
        <p className="mb-2 text-meta text-fg-2">
          {free != null && (free ? `Noch ${free} von ${info.max_wishes} Wünschen frei.` : 'Alle Wünsche vergeben. Sobald einer gespielt ist, geht der nächste.')}{info.approve ? ' Der Gastgeber gibt Wünsche frei.' : ''}
        </p>
      )}

      {q.trim() ? (
        <ul>
          {searching && !results && [0, 1, 2, 3].map((i) => <li key={i} className="row"><span className="skeleton h-12 w-12 rounded-sm" /><span className="skeleton h-4 w-1/2 rounded-sm" /></li>)}
          {results?.length === 0 && !searching && <li className="py-6 text-row text-fg-2">Nichts gefunden</li>}
          {results?.map((it) => (
            <Song key={`${it.service}:${it.id}`} it={it} right={wished.has(it.id)
              ? <span className="flex items-center gap-1.5 text-body font-semibold text-fg-2"><Check size={18} /> Gewünscht</span>
              : <button type="button" aria-label={`${it.title} wünschen`} disabled={busy === it.id} onClick={() => wish(it)} className="btn">{busy === it.id ? <Spinner /> : 'Wünschen'}</button>} />
          ))}
        </ul>
      ) : (
        <>
          {mine.length > 0 && <><h2 className="mb-1 mt-6 text-head font-bold tracking-tight">Deine Wünsche</h2><ul>{mine.map((w) => <Song key={w.id} it={w.item} sub={STATUS[w.status] ?? w.status} />)}</ul></>}
          {info.next?.length > 0 && <><h2 className="mb-1 mt-8 text-head font-bold tracking-tight">Als Nächstes</h2><ol>{info.next.map((it, i) => <Song key={`${it.title}-${i}`} it={it} />)}</ol></>}
        </>
      )}

      {toast && <div role="status" className="animate-in fixed inset-x-5 bottom-6 z-50 mx-auto max-w-md rounded-md bg-fg px-4 py-3 text-body font-semibold text-page">{toast.text}</div>}
    </Shell>
  );
}

const Shell = ({ children }) => <main className="pt-safe mx-auto min-h-full w-full max-w-lg px-page pb-24">{children}</main>;
