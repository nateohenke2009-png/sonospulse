import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { useOwner } from '../lib/owner.js';
import { useTheme } from '../lib/theme.js';
import { Sheet, Toggle } from './Controls.jsx';
import Diagnostics from './Diagnostics.jsx';
import Updates from './Updates.jsx';
import SpotifySetup, { useSpotifyApp } from './SpotifySetup.jsx';
import YtGoogleSetup, { useYtGoogle } from './YtGoogleLogin.jsx';
import { useFrameHouse } from './Screensaver.jsx';
import PhoneApp from './PhoneApp.jsx';
import { openSetup } from './SetupWizard.jsx';

function Row({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-white/5 py-2.5 text-sm last:border-0">
      <span className="text-white/50">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

function Dot({ ok }) {
  return <span className={`mr-2 inline-block h-2 w-2 rounded-full ${ok ? 'bg-emerald-400' : 'bg-red-400'}`} />;
}

/** 2.18: ⓘ → Funktionen – switch extras on/off for the whole household (live on every device). */
function FeaturesCard({ state, onError }) {
  const [catalog, setCatalog] = useState([]);
  const [busy, setBusy] = useState(null);
  useEffect(() => { apiGet('features').then(setCatalog).catch(() => setCatalog([])); }, []);
  if (!catalog.length) return null;
  const on = (f) => (state?.features ? state.features[f.id] !== false : f.on);
  const flip = async (f, v) => {
    setBusy(f.id);
    try { await apiPost(`features/${encodeURIComponent(f.id)}`, { on: v }); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const groups = [['sources', 'Musikquellen'], ['extras', 'Extras']];
  const count = catalog.filter(on).length;
  return (
    <div className="mb-5 rounded-2xl surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Funktionen</div>
        <div className="text-xs text-white/45">{count} von {catalog.length} an</div>
      </div>
      <p className="mt-1 text-xs text-white/45">Gilt für alle Geräte im Haushalt. Was aus ist, verschwindet ganz aus der App. Räume, Player, Gruppen, Szenen und Haus sind immer da.</p>
      {groups.map(([g, title]) => {
        const items = catalog.filter((f) => f.group === g);
        if (!items.length) return null;
        return (
          <div key={g} className="mt-3">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-white/35">{title}</div>
            <div className="divide-y divide-white/5">
              {items.map((f) => (
                <Toggle key={f.id} label={f.name} hint={f.hint} checked={on(f)} disabled={busy === f.id}
                  onChange={(v) => flip(f, v)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const KIND = { room: 'Raum', verbund: 'Verbund', scene: 'Szene', virtual: 'Test' };

/** 2.7: own Spotify connection – status and the setup assistant. */
function SpotifyCard() {
  const [open, setOpen] = useState(false);
  const [st, reload] = useSpotifyApp([open]);
  return (
    <div className="mb-5 rounded-2xl surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Spotify</div>
          <div className="mt-0.5 text-sm">
            {st?.connected ? <>Eigene Verbindung ✓{st.user ? ` · ${st.user}` : ''}</> : 'Läuft – einrichten nur, wenn „Limit erreicht“ erscheint'}
          </div>
        </div>
        <button type="button" onClick={() => setOpen(true)}
          className="shrink-0 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95">
          {st?.connected ? 'Verwalten' : 'Einrichten'}
        </button>
      </div>
      <SpotifySetup open={open} onClose={() => setOpen(false)} onChanged={reload} />
    </div>
  );
}

// 2.9: own Google app for YouTube Music logins (instead of copied cookies)
function YouTubeCard() {
  const [open, setOpen] = useState(false);
  const [st, reload] = useYtGoogle([open]);
  // 2.14: YouTube blocks logins through own Google apps (2025) – only shown if it was set up before
  if (!st?.configured) return null;
  return (
    <div className="mb-5 rounded-2xl surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">YouTube-Anmeldung</div>
          <div className="mt-0.5 text-sm">
            {st?.configured ? 'Eigene Google-App ✓ – Profile per Code anmelden' : 'Per Cookie – läuft oft ab'}
          </div>
        </div>
        <button type="button" onClick={() => setOpen(true)}
          className="shrink-0 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95">
          {st?.configured ? 'Verwalten' : 'Einrichten'}
        </button>
      </div>
      <YtGoogleSetup open={open} onClose={() => setOpen(false)} onChanged={reload} />
    </div>
  );
}

/** 2.14: QR codes for the phone + the first-start assistant again. */
function PhoneCard() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-5 rounded-2xl surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">App aufs Handy</div>
          <div className="mt-0.5 text-sm">QR-Code scannen – keine Adresse abtippen</div>
        </div>
        <button type="button" onClick={() => setOpen(!open)}
          className="shrink-0 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95">
          {open ? 'Schließen' : 'Zeigen'}
        </button>
      </div>
      {open && <div className="mt-4"><PhoneApp /></div>}
      <button type="button" onClick={openSetup} className="mt-3 text-xs font-semibold text-accent">
        Einrichtung erneut zeigen
      </button>
    </div>
  );
}

function ZoneList({ zones, command, onError }) {
  if (!zones?.length) return null;
  return (
    <div className="mb-5">
      <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Geräte für Spotify &amp; YouTube</div>
      <p className="mb-2 mt-1 text-xs text-white/45">
        Jedes eingeschaltete Gerät erscheint in Spotify und im YouTube-Cast-Menü. Wählt jemand z. B. „Bad“,
        spielt nur das Bad seine Musik – die anderen Räume laufen weiter. Danach geht der Raum zurück.
      </p>
      <div className="flex flex-col divide-y divide-white/5 rounded-2xl surface px-4">
        {zones.map((z) => (
          <div key={z.id} className="py-1">
            <Toggle
              label={z.name}
              hint={
                z.active
                  ? `${z.source === 'spotify' ? 'Spotify' : 'YouTube'} spielt${z.now_playing?.title ? `: ${z.now_playing.title}` : ''}`
                  : `${KIND[z.kind] ?? z.kind}${z.enabled && z.running ? (z.spotify_online ? ' · bereit' : ' · startet …') : ''}`
              }
              checked={z.enabled}
              onChange={(v) => command('set_zone_enabled', { id: z.id, enabled: v }).catch(onError)}
            />
            {z.active && (
              <button type="button" onClick={() => command('end_zone', { id: z.id }).catch(onError)}
                className="mb-2 text-xs font-semibold text-accent">
                Beenden &amp; Räume zurückgeben
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function InfoSheet({ open, onClose, state, connected, command, onError, tabletMode, setTabletMode }) {
  const [frameHouse, setFrameHouse] = useFrameHouse();
  const [owner, setOwner] = useOwner();
  const [themePref, setThemePref] = useTheme();
  const users = state?.users ?? []; // 2.18: people (name only, YouTube optional)
  const b = state?.bridges ?? {};
  const yt = b.youtube ?? {};
  const sp = b.spotify ?? {};
  return (
    <Sheet open={open} onClose={onClose} title="System">
      <Updates onError={onError} />
      <PhoneCard />
      <SpotifyCard />
      <YouTubeCard />
      <div className="mb-5 rounded-2xl surface px-4">
        <Toggle label="Tablet-Modus (dieses Gerät)"
          hint="Nach 3 Minuten ohne Berührung: großes Cover mit Uhr. In der Android-App bleibt das Display an."
          checked={!!tabletMode} onChange={(v) => setTabletMode?.(v)} />
        {tabletMode && (
          <Toggle label="Bilderrahmen zeigt das Haus"
            hint="Statt des großen Covers: dein Haus mit den Räumen, in denen gerade Musik läuft."
            checked={frameHouse} onChange={setFrameHouse} />
        )}
      </div>
      <div className="mb-5 rounded-2xl surface p-4">
        <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Darstellung (dieses Gerät)</div>
        <div className="segmented mt-2 flex gap-1 rounded-2xl p-1">
          {[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setThemePref(id)}
              className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${themePref === id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-white/45">„Automatisch“ folgt deinem Handy bzw. Computer (tagsüber hell, nachts dunkel, wenn dort so eingestellt). Der Bilderrahmen bleibt immer dunkel.</p>
      </div>
      {users.length > 0 && (
        <div className="mb-5 rounded-2xl surface p-4">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Dieses Gerät gehört</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {[...users.map((u) => [u.id, u.name]), ['', 'niemand']].map(([id, label]) => (
              <button key={id || 'none'} type="button" onClick={() => setOwner(id)}
                className={`chip px-4 py-2 text-sm transition ${owner === id ? 'bg-white text-black' : 'bg-white/10 ring-1 ring-white/10'}`}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-white/45">
            Begrüßt auf diesem Gerät immer diese Person und zeigt ihre Mixes (wenn ein YouTube-Profil verknüpft ist).
            „niemand“ z. B. für das Wohnzimmer-Tablet. Benutzer hinzufügen: auf der Startseite rechts neben der Begrüßung.
          </p>
        </div>
      )}
      <div className="mb-5 rounded-2xl surface p-4">
        <div className="text-xs font-semibold uppercase tracking-widest text-white/45">YouTube „Mit TV-Code verknüpfen“</div>
        <div className="mt-1 font-mono text-3xl font-bold tracking-[0.15em] text-accent">
          {yt.pairing_code || '— — —'}
        </div>
        <p className="mt-1 text-xs text-white/45">
          YouTube-App → Einstellungen → Fernseher ansehen → Mit TV-Code verknüpfen. Im selben WLAN erscheint
          „{yt.device_name || 'SonosPulse'}“ auch direkt im Cast-Menü.
        </p>
      </div>

      <FeaturesCard state={state} onError={onError} />

      <ZoneList zones={state?.zones} command={command} onError={onError} />

      <Row label="Live-Verbindung"><Dot ok={connected} />{connected ? 'WebSocket' : 'getrennt – REST-Fallback'}</Row>
      <Row label={`Spotify „${sp.device_name ?? ''}“`}>
        <Dot ok={sp.online} />{sp.online ? (sp.playing ? 'spielt' : sp.active ? 'verbunden' : 'bereit') : 'offline'}
      </Row>
      <Row label="YouTube Cast">
        <Dot ok={yt.online} />
        {yt.online ? (yt.senders?.length ? yt.senders.join(', ') : 'bereit') : 'offline'}
      </Row>
      <Row label="Lautsprecher">{state?.health?.speakers ?? 0}</Row>
      <Row label="Stream"><span className="break-all font-mono text-xs">{state?.server?.stream_url}</span></Row>
      <Row label="Stream läuft auf">
        {state?.speakers?.find((s) => s.uid === state?.server?.streaming_on)?.name ?? '—'}
      </Row>
      {state?.health?.sonos_error && <Row label="Letzter Fehler"><span className="text-red-300">{state.health.sonos_error}</span></Row>}
      <Diagnostics state={state} onError={onError} />
    </Sheet>
  );
}
