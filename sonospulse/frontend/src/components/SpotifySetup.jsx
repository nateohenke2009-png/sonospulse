import { useEffect, useState } from 'react';
import { apiGet, apiPost, apiSend } from '../lib/api.js';
import { copyText } from '../lib/clipboard.js';
import { Sheet } from './Controls.jsx';

const DASHBOARD = 'https://developer.spotify.com/dashboard';
const FALLBACK_REDIRECT = 'http://127.0.0.1:8077/api/spotify/callback';

function Step({ n, children }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold">{n}</span>
      <div className="min-w-0 flex-1 text-sm text-white/75">{children}</div>
    </li>
  );
}

/** Status of the own Spotify connection (2.7) – reloads when the sheet changes it. */
export function useSpotifyApp(deps = []) {
  const [st, setSt] = useState(null);
  const reload = () => apiGet('spotify/app').then(setSt).catch(() => setSt({}));
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [st, reload];
}

/**
 * 2.7: set up the own Spotify app (Client ID + login) – a guided sheet.
 * Spotify only allows https or 127.0.0.1 as return address, so after "Agree" the browser shows an
 * error page; the user copies its address and pastes it here.
 */
export default function SpotifySetup({ open, onClose, onChanged }) {
  const [st, reload] = useSpotifyApp([open]);
  const [cid, setCid] = useState('');
  const [auth, setAuth] = useState(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState(false);
  const [redo, setRedo] = useState(false);

  useEffect(() => {
    if (open) { setErr(null); setPasted(''); setAuth(null); setRedo(false); }
  }, [open]);

  const redirect = st?.redirect_uri || FALLBACK_REDIRECT;
  const copy = () => copyText(redirect).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })
    .catch((e) => setErr(e.message));

  const begin = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiPost('spotify/app/begin', { client_id: cid.trim() });
      setAuth(r.result);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const finish = async () => {
    setBusy(true);
    setErr(null);
    try {
      await apiPost('spotify/app/finish', { url: pasted });
      await reload();
      setRedo(false);
      setAuth(null);
      onChanged?.();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!window.confirm('Eigene Spotify-Verbindung trennen? SonosPulse nutzt dann wieder die gemeinsame Kennung.')) return;
    try {
      await apiSend('DELETE', 'spotify/app');
      await reload();
      onChanged?.();
    } catch (e) {
      setErr(e.message);
    }
  };

  const field = 'w-full select-text rounded-xl bg-white/10 px-3 py-2.5 text-sm outline-none ring-1 ring-white/10 focus:ring-accent';
  const primary = 'rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-black transition active:scale-95 disabled:opacity-40';

  return (
    <Sheet open={open} onClose={onClose} title="Eigene Spotify-Verbindung">
      {st?.connected && !redo ? (
        <div>
          <div className="rounded-2xl bg-emerald-500/15 p-4 text-sm text-emerald-200">
            <b>Verbunden{st.user ? ` als ${st.user}` : ''} ✓</b> – Bibliothek, Suche und Playlists laufen über deine eigene
            Spotify-App (Client-ID {st.client_id}). Kein „Spotify bremst“ mehr.
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setRedo(true)} className="flex-1 rounded-xl bg-white/10 py-2.5 text-sm font-semibold ring-1 ring-white/10">Neu verbinden</button>
            <button type="button" onClick={disconnect} className="flex-1 rounded-xl bg-white/10 py-2.5 text-sm font-semibold text-red-300 ring-1 ring-white/10">Trennen</button>
          </div>
        </div>
      ) : (
        <>
          <p className="mb-4 text-sm text-white/60">
            Einmalig ca. 5 Minuten, am besten am <b>PC</b>. Danach hat SonosPulse eigene Spotify-Limits – Abspielen bleibt wie bisher.
          </p>
          <ol className="space-y-4">
            <Step n={1}>
              <a href={DASHBOARD} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent underline">
                developer.spotify.com/dashboard
              </a>{' '}
              öffnen und mit deinem Spotify-Konto anmelden → <b>„Create app“</b>. Name z. B. „SonosPulse“, Beschreibung beliebig.
            </Step>
            <Step n={2}>
              Bei <b>„Redirect URIs“</b> genau diese Adresse eintragen und auf <b>„Add“</b> tippen:
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 select-all truncate rounded-lg bg-black/40 px-2 py-1.5 font-mono text-xs">{redirect}</code>
                <button type="button" onClick={copy} className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/10">
                  {copied ? 'Kopiert ✓' : 'Kopieren'}
                </button>
              </div>
            </Step>
            <Step n={3}>Bei „Which API/SDKs“ <b>„Web API“</b> ankreuzen, Bedingungen bestätigen, <b>Save</b>.</Step>
            <Step n={4}>
              In deiner App auf <b>„Settings“</b>, die <b>Client ID</b> kopieren und hier einfügen:
              <div className="mt-2 flex gap-2">
                <input value={cid} onChange={(e) => setCid(e.target.value)} placeholder="z. B. 3f2a…(32 Zeichen)" className={field} />
                <button type="button" onClick={begin} disabled={busy || cid.trim().length < 32} className={primary}>Weiter</button>
              </div>
            </Step>
            {auth && (
              <>
                <Step n={5}>
                  <a href={auth.authorize_url} target="_blank" rel="noopener noreferrer"
                    className="inline-block rounded-xl bg-[#1db954] px-4 py-2.5 text-sm font-semibold text-pure-black">
                    Bei Spotify anmelden
                  </a>
                  <div className="mt-1">… und dort <b>„Agree“</b> tippen.</div>
                </Step>
                <Step n={6}>
                  Danach zeigt der Browser <b>„Seite nicht erreichbar“</b> – das ist richtig so. Die <b>komplette Adresse aus der
                  Adresszeile</b> kopieren (beginnt mit <code className="font-mono text-xs">http://127.0.0.1</code>) und hier einfügen:
                  <div className="mt-2 flex gap-2">
                    <input value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="http://127.0.0.1:8077/api/spotify/callback?code=…" className={field} />
                    <button type="button" onClick={finish} disabled={busy || !pasted.trim()} className={primary}>Verbinden</button>
                  </div>
                </Step>
              </>
            )}
          </ol>
          <p className="mt-4 text-xs text-white/45">
            Spotify gibt neuen Apps keinen Zugriff mehr auf seine automatischen Playlists (Daily Mix, Mix der Woche). Deine
            eigenen Playlists, Lieblingssongs, Alben und die Suche gehen.
          </p>
        </>
      )}
      {err && <p className="mt-4 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{err}</p>}
    </Sheet>
  );
}
