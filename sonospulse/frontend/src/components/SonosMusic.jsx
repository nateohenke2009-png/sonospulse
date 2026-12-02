import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, apiSend } from '../lib/api.js';
import { copyText } from '../lib/clipboard.js';
import { Sheet } from './Controls.jsx';

const primary = 'rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-black transition active:scale-95 disabled:opacity-40';
const secondary = 'rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95';

export function useSonosMusic(deps = []) {
  const [st, setSt] = useState(null);
  const reload = () => apiGet('sonos-music').then(setSt).catch((e) => setSt({ available: false, error: e.message }));
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [st, reload];
}

/** Link SonosPulse with YouTube Music the way the Sonos app does (code + confirm with Google). */
function Link({ onDone }) {
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const poll = () => {
    timer.current = setTimeout(async () => {
      try {
        const r = (await apiPost('sonos-music/finish')).result;
        if (r.status === 'done') { setLink(null); onDone(); return; }
        poll();
      } catch (e) {
        setErr(e.message);
        setLink(null);
      }
    }, 3000);
  };
  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = (await apiPost('sonos-music/begin')).result;
      setLink(r);
      poll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {!link ? (
        <button type="button" onClick={start} disabled={busy} className={`${primary} w-full`}>
          {busy ? 'Frage Google …' : 'Mit YouTube Music verknüpfen'}
        </button>
      ) : (
        <div className="rounded-2xl surface p-4 text-sm">
          <p className="text-white/75">
            Öffne diesen Link, melde dich mit deinem Google-Konto an und bestätige
            {link.code ? <> den Code</> : null}. SonosPulse merkt es von selbst.
          </p>
          <a href={link.url} target="_blank" rel="noopener noreferrer"
            className="mt-2 block break-all font-semibold text-accent underline">{link.url}</a>
          {link.code && (
            <div className="mt-3 flex items-center gap-3">
              <span className="font-mono text-2xl font-bold tracking-[0.15em] text-accent">{link.code}</span>
              <button type="button" className="chip bg-white/10 px-3 py-1 text-xs ring-1 ring-white/10"
                onClick={() => copyText(link.code).then(() => setCopied(true))}>{copied ? 'kopiert ✓' : 'kopieren'}</button>
            </div>
          )}
          <p className="mt-3 text-xs text-white/45">Warte auf die Bestätigung …</p>
        </div>
      )}
      {err && <p className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{err}</p>}
    </div>
  );
}

function Item({ it, onOpen, onPlay, playing }) {
  return (
    <div className="flex items-center gap-3 py-2">
      <button type="button" disabled={!it.can_open} onClick={() => onOpen(it)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/10">
          {it.art && <img src={it.art} alt="" loading="lazy" className="h-full w-full object-cover" />}
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{it.title}</div>
          <div className="truncate text-xs text-white/50">{it.subtitle || it.type}</div>
        </div>
      </button>
      {it.can_play && (
        <button type="button" onClick={() => onPlay(it)} disabled={playing}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-black transition active:scale-95 disabled:opacity-40"
          aria-label={`${it.title} abspielen`}>▶</button>
      )}
    </div>
  );
}

function Browser({ onError }) {
  const [stack, setStack] = useState([{ id: 'root', title: 'YouTube Music' }]);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const cur = stack.at(-1);
  useEffect(() => {
    setData(null);
    setErr(null);
    apiGet(`sonos-music/browse?id=${encodeURIComponent(cur.id)}`).then(setData).catch((e) => setErr(e.message));
  }, [cur.id]);

  const play = async (it) => {
    setBusy(true);
    setMsg(null);
    try {
      await apiPost('sonos-music/play', { id: it.id, container: it.container, title: it.title });
      setMsg(`„${it.title}“ startet …`);
    } catch (e) {
      setMsg(null);
      setErr(e.message);
      onError?.(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        {stack.length > 1 && (
          <button type="button" onClick={() => setStack((s) => s.slice(0, -1))} className="chip bg-white/10 px-3 py-1 text-sm ring-1 ring-white/10">‹ Zurück</button>
        )}
        <div className="truncate text-sm font-semibold">{cur.title}</div>
      </div>
      {msg && <p className="mb-2 rounded-xl bg-emerald-500/15 px-3 py-2 text-sm text-emerald-200">{msg}</p>}
      {err && <p className="mb-2 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{err}</p>}
      {!data && !err && <div className="skeleton h-40 rounded-2xl" />}
      {data && (
        <div className="divide-y divide-white/5">
          {data.items.length === 0 && <p className="py-4 text-sm text-white/50">Hier ist nichts.</p>}
          {data.items.map((it) => (
            <Item key={it.id} it={it} playing={busy}
              onOpen={(x) => setStack((s) => [...s, { id: x.id, title: x.title }])} onPlay={play} />
          ))}
        </div>
      )}
    </div>
  );
}

/** 2.10 (test): YouTube Music via the official Sonos integration – link once, browse the mixes, play. */
export default function SonosMusicCard({ onError }) {
  const [open, setOpen] = useState(false);
  const [st, reload] = useSonosMusic([open]);
  const unlink = async () => {
    if (!window.confirm('Verknüpfung mit YouTube Music (über Sonos) entfernen?')) return;
    await apiSend('DELETE', 'sonos-music').catch(() => {});
    reload();
  };
  return (
    <div className="mb-5 rounded-2xl surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">YouTube Music über Sonos · Test</div>
          <div className="mt-0.5 text-sm">
            {st?.linked ? 'Verknüpft ✓ – deine Mixes wie in der Sonos-App' : 'Ohne Cookie – wie die Sonos-App'}
          </div>
        </div>
        <button type="button" onClick={() => setOpen(true)} className={`shrink-0 ${secondary}`}>
          {st?.linked ? 'Öffnen' : 'Testen'}
        </button>
      </div>
      <Sheet open={open} onClose={() => setOpen(false)} title="YouTube Music über Sonos">
        <p className="mb-4 text-sm text-white/60">
          Test: SonosPulse nutzt denselben offiziellen Zugang wie die Sonos-App. Abgespielt wird direkt auf
          dem Sonos im aktiven Raum.
        </p>
        {st?.available && (
          <p className="-mt-2 mb-4 text-xs text-white/45">Sonos-Dienst: {st.service} (Nr. {st.service_id}, {st.auth})</p>
        )}
        {st === null && <div className="skeleton h-12 rounded-xl" />}
        {st && st.available === false && (
          <p className="rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{st.error || 'Nicht verfügbar'}</p>
        )}
        {st?.available && !st.linked && <Link onDone={reload} />}
        {st?.available && st.linked && open && (
          <>
            <Browser onError={onError} />
            <button type="button" onClick={unlink} className="mt-6 text-xs font-semibold text-red-300">Verknüpfung entfernen</button>
          </>
        )}
      </Sheet>
    </div>
  );
}
