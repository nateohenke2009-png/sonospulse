import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, apiSend } from '../lib/api.js';
import { copyText } from '../lib/clipboard.js';
import { Sheet } from './Controls.jsx';

const CONSOLE = 'https://console.cloud.google.com/';
const field = 'w-full select-text rounded-xl bg-white/10 px-3 py-2.5 text-sm outline-none ring-1 ring-white/10 focus:ring-accent';
const primary = 'rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-black transition active:scale-95 disabled:opacity-40';

function Step({ n, children }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold">{n}</span>
      <div className="min-w-0 flex-1 text-sm text-white/75">{children}</div>
    </li>
  );
}

/** 2.9: is the own Google app (Client-ID + secret) set up? */
export function useYtGoogle(deps = []) {
  const [st, setSt] = useState(null);
  const reload = () => apiGet('youtube/google').then(setSt).catch(() => setSt({}));
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [st, reload];
}

/**
 * 2.9: one-time setup of the own Google app for YouTube Music logins – a guided sheet like the
 * Spotify one. Afterwards every profile signs in with a code (google.com/device), no cookie.
 */
export default function YtGoogleSetup({ open, onClose, onChanged }) {
  const [st, reload] = useYtGoogle([open]);
  const [cid, setCid] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [redo, setRedo] = useState(false);
  useEffect(() => { if (open) { setErr(null); setCid(''); setSecret(''); setRedo(false); } }, [open]);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await apiPost('youtube/google/client', { client_id: cid, client_secret: secret });
      await reload();
      setRedo(false);
      onChanged?.();
      onClose();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('Google-App entfernen? Profile, die mit Google angemeldet sind, müssen sich danach neu anmelden.')) return;
    try {
      await apiSend('DELETE', 'youtube/google/client');
      await reload();
      onChanged?.();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Google-App für YouTube Music">
      {st?.configured && !redo ? (
        <div>
          <div className="rounded-2xl bg-emerald-500/15 p-4 text-sm text-emerald-200">
            <b>Eingerichtet ✓</b> (Client-ID {st.client_id}). Profile melden sich jetzt im YouTube-Reiter unter
            „＋ Profil“ bzw. „neu anmelden“ → „Mit Google“ per Code an – ohne Cookie.
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setRedo(true)} className="flex-1 rounded-xl bg-white/10 py-2.5 text-sm font-semibold ring-1 ring-white/10">Ändern</button>
            <button type="button" onClick={remove} className="flex-1 rounded-xl bg-white/10 py-2.5 text-sm font-semibold text-red-300 ring-1 ring-white/10">Entfernen</button>
          </div>
        </div>
      ) : (
        <>
          <p className="mb-4 text-sm text-white/60">
            <b>Einmalig</b> ca. 10 Minuten, am besten am <b>PC</b>. Kostenlos, keine Kreditkarte nötig. Danach hält die
            YouTube-Anmeldung dauerhaft.
          </p>
          <ol className="space-y-4">
            <Step n={1}>
              <a href={CONSOLE} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent underline">console.cloud.google.com</a>{' '}
              öffnen, mit deinem Google-Konto anmelden. Oben auf die Projektauswahl → <b>„Neues Projekt“</b> → Name
              „SonosPulse“ → <b>Erstellen</b>. Danach oben das neue Projekt auswählen.
            </Step>
            <Step n={2}>
              Ins Suchfeld oben <b>„YouTube Data API v3“</b> eingeben, öffnen und <b>„Aktivieren“</b> klicken.
            </Step>
            <Step n={3}>
              Ins Suchfeld <b>„Google Auth Platform“</b> eingeben (früher „OAuth-Zustimmungsbildschirm“) →
              <b> „Jetzt starten“</b>: App-Name „SonosPulse“, deine E-Mail, Zielgruppe <b>„Extern“</b>, nochmals deine
              E-Mail, zustimmen → <b>Erstellen</b>.
            </Step>
            <Step n={4}>
              Links <b>„Zielgruppe“</b> → <b>„App veröffentlichen“</b> → bestätigen (Status „In Produktion“).
              <span className="text-white/55"> Wichtig: Sonst beendet Google die Anmeldung nach 7 Tagen.</span>
            </Step>
            <Step n={5}>
              Links <b>„Clients“</b> → <b>„Client erstellen“</b> → Anwendungstyp <b>„Fernseher und Geräte mit eingeschränkter
              Eingabe“</b> (TVs and Limited Input devices), Name „SonosPulse“ → <b>Erstellen</b>. Client-ID und
              Clientschlüssel <b>gleich kopieren</b> – den Schlüssel zeigt Google später nicht mehr ganz.
            </Step>
            <Step n={6}>
              Hier einfügen:
              <div className="mt-2 space-y-2">
                <input value={cid} onChange={(e) => setCid(e.target.value)} placeholder="Client-ID (…apps.googleusercontent.com)" className={field} />
                <input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Clientschlüssel (GOCSPX-…)" className={field}
                  autoComplete="off" spellCheck={false} />
                <button type="button" onClick={save} disabled={busy || !cid.trim() || !secret.trim()} className={`${primary} w-full`}>
                  {busy ? 'Speichere …' : 'Speichern'}
                </button>
              </div>
            </Step>
          </ol>
          <p className="mt-4 text-xs text-white/45">
            Die Google-App gehört nur dir; Client-ID und Schlüssel bleiben auf deinem Home Assistant. Beim Anmelden
            sagt Google „Diese App wurde nicht überprüft“ – das ist bei eigenen Apps normal.
          </p>
        </>
      )}
      {err && <p className="mt-4 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{err}</p>}
    </Sheet>
  );
}

/**
 * 2.9: sign a profile in with the own Google app – SonosPulse shows a code, the user confirms it at
 * google.com/device (any phone or computer), SonosPulse notices by itself.
 */
export function GoogleLogin({ profile, onDone }) {
  const [st, reload] = useYtGoogle([]);
  const [setup, setSetup] = useState(false);
  const [name, setName] = useState(profile?.name ?? '');
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const poll = (flow, interval) => {
    timer.current = setTimeout(async () => {
      try {
        const r = (await apiPost('youtube/google/poll', { flow })).result;
        if (r.status === 'done') {
          setCode(null);
          onDone(r);
          return;
        }
        poll(flow, r.interval || interval);
      } catch (e) {
        setCode(null);
        setErr(e.message);
      }
    }, interval * 1000);
  };
  const start = async () => {
    setBusy(true);
    setErr(null);
    clearTimeout(timer.current);
    try {
      const r = (await apiPost('youtube/google/begin', { name, id: profile?.id })).result;
      setCode(r);
      poll(r.flow, r.interval || 5);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => copyText(code.user_code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })
    .catch(() => {});

  if (st && !st.configured) {
    return (
      <div>
        <p className="mb-3 text-sm text-white/65">
          Für die Anmeldung mit Google braucht SonosPulse einmalig eine eigene, kostenlose <b>Google-App</b> (ca. 10 Minuten
          am PC). Danach meldet sich jedes Profil nur noch mit einem Code an – und bleibt angemeldet.
        </p>
        <button type="button" onClick={() => setSetup(true)} className={`${primary} w-full`}>Google-App einrichten</button>
        <YtGoogleSetup open={setup} onClose={() => setSetup(false)} onChanged={reload} />
      </div>
    );
  }
  return (
    <div>
      {!code ? (
        <>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="yt-gname">Name</label>
          <input id="yt-gname" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="z. B. Nate"
            className={`${field} mb-3`} />
          <button type="button" onClick={start} disabled={busy || !name.trim() || !st} className={`${primary} w-full`}>
            {busy ? 'Hole Code …' : 'Code für die Anmeldung anzeigen'}
          </button>
        </>
      ) : (
        <div className="text-center">
          <p className="text-sm text-white/65">Auf dem Handy oder PC öffnen:</p>
          <a href={code.verification_url} target="_blank" rel="noopener noreferrer"
            className="mt-1 inline-block text-lg font-semibold text-accent underline">{code.verification_url.replace(/^https?:\/\/(www\.)?/, '')}</a>
          <p className="mt-3 text-sm text-white/65">und diesen Code eingeben:</p>
          <button type="button" onClick={copy} title="Kopieren"
            className="mt-1 select-all rounded-2xl bg-white/10 px-5 py-3 font-mono text-3xl font-bold tracking-widest ring-1 ring-white/15">
            {code.user_code}
          </button>
          <p className="mt-1 h-4 text-xs text-white/45">{copied ? 'Kopiert ✓' : 'Antippen zum Kopieren'}</p>
          <ol className="mx-auto mt-3 max-w-sm list-decimal space-y-1 pl-5 text-left text-xs text-white/60">
            <li>Das Google-Konto für <b>{name}</b> wählen.</li>
            <li>Kommt „Google hat diese App nicht überprüft“: <b>„Erweitert“</b> → <b>„Zu SonosPulse (unsicher)“</b> – es ist deine eigene App.</li>
            <li>Zugriff erlauben. SonosPulse merkt es von selbst.</li>
          </ol>
          <div className="mt-4 flex items-center justify-center gap-2 text-sm text-white/55">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-white/70" /> Warte auf die Bestätigung …
          </div>
        </div>
      )}
      {err && <p className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{err}</p>}
    </div>
  );
}
