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
import RecapSheet from './Recap.jsx';
import PartySheet from './Party.jsx';
import { featureOn } from '../lib/features.js';
import { Activity, Cast, Chevron, Music, Phone, QrCode, Sliders } from './Icons.jsx';

// 2.20.1: "Einstellungen" (⚙ instead of ⓘ) – one tidy list of sections that fold open, each with a short
// summary on the right so you see the state without opening it.

const label = 'text-[11px] font-semibold uppercase tracking-widest text-white/50';
const btn = 'shrink-0 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95 disabled:opacity-50';

function Fold({ id, icon, title, summary, open, onToggle, children }) {
  return (
    <section className="surface mb-2.5 overflow-hidden rounded-2xl">
      <button type="button" aria-expanded={open} aria-controls={`set-${id}`} onClick={() => onToggle(id)}
        className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition hover:bg-white/[0.03]">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.08] text-white/80">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          {summary && <span className="block truncate text-xs text-white/55">{summary}</span>}
        </span>
        <Chevron size={18} className={`shrink-0 text-white/50 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div id={`set-${id}`} className="animate-in border-t border-white/[0.06] px-4 pb-4 pt-2">{children}</div>}
    </section>
  );
}

function Row({ label: name, children }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-white/5 py-2.5 text-sm last:border-0">
      <span className="text-white/55">{name}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

function Dot({ ok }) {
  return <span className={`mr-2 inline-block h-2 w-2 rounded-full ${ok ? 'bg-emerald-400' : 'bg-red-400'}`} />;
}

// ---------------------------------------------------------------------------------- this device
function DeviceSection({ state, tabletMode, setTabletMode }) {
  const [frameHouse, setFrameHouse] = useFrameHouse();
  const [owner, setOwner] = useOwner();
  const [themePref, setThemePref] = useTheme();
  const users = state?.users ?? []; // 2.18: people (name only, YouTube optional)
  return (
    <>
      <div className={label}>Darstellung</div>
      <div className="segmented mt-2 flex gap-1 rounded-2xl p-1">
        {[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([id, name]) => (
          <button key={id} type="button" onClick={() => setThemePref(id)} aria-pressed={themePref === id}
            className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${themePref === id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
            {name}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-white/50">„Automatisch“ folgt deinem Handy bzw. Computer. Der Bilderrahmen bleibt immer dunkel.</p>

      {users.length > 0 && (
        <div className="mt-4">
          <div className={label}>Dieses Gerät gehört</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {[...users.map((u) => [u.id, u.name]), ['', 'niemand']].map(([id, name]) => (
              <button key={id || 'none'} type="button" onClick={() => setOwner(id)} aria-pressed={owner === id}
                className={`chip px-4 py-2 text-sm transition ${owner === id ? 'bg-white text-black' : 'bg-white/10 ring-1 ring-white/10'}`}>
                {name}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-white/50">
            Begrüßt diese Person und zeigt ihre Mixes. „niemand“ z. B. für das Wohnzimmer-Tablet.
            Neue Benutzer: auf der Startseite rechts neben der Begrüßung.
          </p>
        </div>
      )}

      <div className="mt-3 divide-y divide-white/5">
        <Toggle label="Tablet-Modus"
          hint="Nach 3 Minuten ohne Berührung: großes Cover mit Uhr. In der Android-App bleibt das Display an."
          checked={!!tabletMode} onChange={(v) => setTabletMode?.(v)} />
        {tabletMode && (
          <Toggle label="Bilderrahmen zeigt das Haus"
            hint="Statt des großen Covers: dein Haus mit den Räumen, in denen gerade Musik läuft."
            checked={frameHouse} onChange={setFrameHouse} />
        )}
      </div>
    </>
  );
}

function useDeviceSummary(state, tabletMode) {
  const [themePref] = useTheme();
  const [owner] = useOwner();
  const theme = { auto: 'Automatisch', light: 'Hell', dark: 'Dunkel' }[themePref] ?? 'Automatisch';
  const user = (state?.users ?? []).find((u) => u.id === owner);
  return [theme, user ? `gehört ${user.name}` : null, tabletMode ? 'Tablet-Modus' : null].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------------- features
/** 2.18: switch extras on/off for the whole household (live on every device). */
function useCatalog() {
  const [catalog, setCatalog] = useState([]);
  useEffect(() => { apiGet('features').then(setCatalog).catch(() => setCatalog([])); }, []);
  return catalog;
}

function FeaturesSection({ state, catalog, onError }) {
  const [busy, setBusy] = useState(null);
  const on = (f) => (state?.features ? state.features[f.id] !== false : f.on);
  const flip = async (f, v) => {
    setBusy(f.id);
    try { await apiPost(`features/${encodeURIComponent(f.id)}`, { on: v }); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  return (
    <>
      <p className="text-xs text-white/50">Gilt für alle Geräte im Haushalt. Was aus ist, verschwindet ganz aus der App. Räume, Player, Gruppen, Szenen und Haus sind immer da.</p>
      {[['sources', 'Musikquellen'], ['extras', 'Extras']].map(([g, title]) => {
        const items = catalog.filter((f) => f.group === g);
        if (!items.length) return null;
        return (
          <div key={g} className="mt-3">
            <div className={label}>{title}</div>
            <div className="divide-y divide-white/5">
              {items.map((f) => (
                <Toggle key={f.id} label={f.name} hint={f.hint} checked={on(f)} disabled={busy === f.id} onChange={(v) => flip(f, v)} />
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------------- music services
function ServicesSection({ state }) {
  const [spOpen, setSpOpen] = useState(false);
  const [sp, reloadSp] = useSpotifyApp([spOpen]);
  const [ytOpen, setYtOpen] = useState(false);
  const [ytApp, reloadYt] = useYtGoogle([ytOpen]);
  const yt = state?.bridges?.youtube ?? {};
  return (
    <>
      <div className="flex items-center justify-between gap-3 py-1">
        <div className="min-w-0">
          <div className={label}>Spotify</div>
          <div className="mt-0.5 text-sm">
            {sp?.connected ? <>Eigene Verbindung ✓{sp.user ? ` · ${sp.user}` : ''}</> : 'Läuft – einrichten nur, wenn „Limit erreicht“ erscheint'}
          </div>
        </div>
        <button type="button" onClick={() => setSpOpen(true)} className={btn}>{sp?.connected ? 'Verwalten' : 'Einrichten'}</button>
      </div>
      <SpotifySetup open={spOpen} onClose={() => setSpOpen(false)} onChanged={reloadSp} />

      {/* 2.14: YouTube blocks logins through own Google apps (2025) – only shown if it was set up before */}
      {ytApp?.configured && (
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/5 pt-3">
          <div className="min-w-0">
            <div className={label}>YouTube-Anmeldung</div>
            <div className="mt-0.5 text-sm">Eigene Google-App ✓ – Profile per Code anmelden</div>
          </div>
          <button type="button" onClick={() => setYtOpen(true)} className={btn}>Verwalten</button>
        </div>
      )}
      <YtGoogleSetup open={ytOpen} onClose={() => setYtOpen(false)} onChanged={reloadYt} />

      <div className="mt-3 border-t border-white/5 pt-3">
        <div className={label}>YouTube „Mit TV-Code verknüpfen“</div>
        <div className="mt-1 font-mono text-3xl font-bold tracking-[0.15em] text-accent">{yt.pairing_code || '— — —'}</div>
        <p className="mt-1 text-xs text-white/50">
          YouTube-App → Einstellungen → Fernseher ansehen → Mit TV-Code verknüpfen. Im selben WLAN erscheint
          „{yt.device_name || 'SonosPulse'}“ auch direkt im Cast-Menü.
        </p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------- cast devices
const KIND = { room: 'Raum', verbund: 'Verbund', scene: 'Szene', virtual: 'Test' };

function ZonesSection({ zones, command, onError }) {
  return (
    <>
      <p className="text-xs text-white/50">
        Jedes eingeschaltete Gerät erscheint in Spotify und im YouTube-Cast-Menü. Wählt jemand z. B. „Bad“,
        spielt nur das Bad seine Musik – die anderen Räume laufen weiter. Danach geht der Raum zurück.
      </p>
      <div className="mt-1 flex flex-col divide-y divide-white/5">
        {zones.map((z) => (
          <div key={z.id} className="py-0.5">
            <Toggle label={z.name}
              hint={z.active
                ? `${z.source === 'spotify' ? 'Spotify' : 'YouTube'} spielt${z.now_playing?.title ? `: ${z.now_playing.title}` : ''}`
                : `${KIND[z.kind] ?? z.kind}${z.enabled && z.running ? (z.spotify_online ? ' · bereit' : ' · startet …') : ''}`}
              checked={z.enabled}
              onChange={(v) => command('set_zone_enabled', { id: z.id, enabled: v }).catch(onError)} />
            {z.active && (
              <button type="button" onClick={() => command('end_zone', { id: z.id }).catch(onError)}
                className="mb-2 text-xs font-semibold text-accent">Beenden &amp; Räume zurückgeben</button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------- system
function SystemSection({ state, connected, onError }) {
  const b = state?.bridges ?? {};
  const yt = b.youtube ?? {};
  const sp = b.spotify ?? {};
  return (
    <>
      <Row label="Live-Verbindung"><Dot ok={connected} />{connected ? 'WebSocket' : 'getrennt – REST-Fallback'}</Row>
      <Row label={`Spotify „${sp.device_name ?? ''}“`}>
        <Dot ok={sp.online} />{sp.online ? (sp.playing ? 'spielt' : sp.active ? 'verbunden' : 'bereit') : 'offline'}
      </Row>
      <Row label="YouTube Cast"><Dot ok={yt.online} />{yt.online ? (yt.senders?.length ? yt.senders.join(', ') : 'bereit') : 'offline'}</Row>
      <Row label="Lautsprecher">{state?.health?.speakers ?? 0}</Row>
      <Row label="Stream"><span className="break-all font-mono text-xs">{state?.server?.stream_url}</span></Row>
      <Row label="Stream läuft auf">{state?.speakers?.find((s) => s.uid === state?.server?.streaming_on)?.name ?? '—'}</Row>
      {state?.health?.sonos_error && <Row label="Letzter Fehler"><span className="text-red-300">{state.health.sonos_error}</span></Row>}
      <Diagnostics state={state} onError={onError} />
    </>
  );
}

// ---------------------------------------------------------------------------------- sheet
export default function InfoSheet({ open, onClose, state, connected, command, onError, tabletMode, setTabletMode }) {
  const [openIds, setOpenIds] = useState(() => new Set());
  const [qr, setQr] = useState(false);
  const [extra, setExtra] = useState(null); // 2.21: 'recap' | 'party'
  const catalog = useCatalog();
  const [spApp] = useSpotifyApp([open]);
  const deviceSummary = useDeviceSummary(state, tabletMode);
  useEffect(() => { if (!open) setOpenIds(new Set()); }, [open]); // closed again next time – tidy
  const toggle = (id) => setOpenIds((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const f = (id) => ({ id, open: openIds.has(id), onToggle: toggle });

  const featOn = catalog.filter((x) => (state?.features ? state.features[x.id] !== false : x.on)).length;
  const zones = state?.zones ?? [];
  const zonesOn = zones.filter((z) => z.enabled).length;
  const zonesPlaying = zones.filter((z) => z.active).length;
  const b = state?.bridges ?? {};
  const allOk = connected && b.spotify?.online && b.youtube?.online && !state?.health?.sonos_error;

  return (
    <Sheet open={open} onClose={onClose} title="Einstellungen">
      <Updates onError={onError} />

      {(featureOn(state, 'recap') || featureOn(state, 'party')) && (
        <div className="mb-2.5 grid grid-cols-2 gap-2.5">
          {featureOn(state, 'recap') && (
            <button type="button" onClick={() => setExtra('recap')} className="surface rounded-2xl p-3.5 text-left transition active:scale-[0.98]">
              <span className="block text-2xl" aria-hidden>📅</span>
              <span className="mt-1 block font-semibold">Monatsrückblick</span>
              <span className="block text-xs text-white/55">Was lief wann und wo</span>
            </button>
          )}
          {featureOn(state, 'party') && (
            <button type="button" onClick={() => setExtra('party')} className="surface rounded-2xl p-3.5 text-left transition active:scale-[0.98]">
              <span className="block text-2xl" aria-hidden>🎉</span>
              <span className="mt-1 block font-semibold">Party-Modus</span>
              <span className="block text-xs text-white/55">{state?.party?.active ? 'Läuft gerade' : 'Gäste wünschen Songs'}</span>
            </button>
          )}
        </div>
      )}
      <RecapSheet open={extra === 'recap'} onClose={() => setExtra(null)} state={state} onError={onError} />
      <PartySheet open={extra === 'party'} onClose={() => setExtra(null)} state={state} onError={onError} />

      <Fold {...f('device')} icon={<Phone />} title="Dieses Gerät" summary={deviceSummary}>
        <DeviceSection state={state} tabletMode={tabletMode} setTabletMode={setTabletMode} />
      </Fold>

      {catalog.length > 0 && (
        <Fold {...f('features')} icon={<Sliders />} title="Funktionen" summary={`${featOn} von ${catalog.length} an · für alle Geräte`}>
          <FeaturesSection state={state} catalog={catalog} onError={onError} />
        </Fold>
      )}

      <Fold {...f('services')} icon={<Music size={18} />} title="Musikdienste"
        summary={`Spotify${spApp?.connected ? ' (eigene Verbindung)' : ''} · YouTube-TV-Code ${b.youtube?.pairing_code || '—'}`}>
        <ServicesSection state={state} />
      </Fold>

      {zones.length > 0 && (
        <Fold {...f('zones')} icon={<Cast />} title="Geräte für Spotify & YouTube"
          summary={`${zonesOn} von ${zones.length} an${zonesPlaying ? ` · ${zonesPlaying} spielt` : ''}`}>
          <ZonesSection zones={zones} command={command} onError={onError} />
        </Fold>
      )}

      <Fold {...f('phone')} icon={<QrCode />} title="App aufs Handy" summary="QR-Code scannen, Einrichtung erneut zeigen">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setQr(!qr)} className={btn}>{qr ? 'QR-Code ausblenden' : 'QR-Code zeigen'}</button>
          <button type="button" onClick={openSetup} className={btn}>Einrichtung erneut zeigen</button>
        </div>
        {qr && <div className="mt-4"><PhoneApp /></div>}
      </Fold>

      <Fold {...f('system')} icon={<Activity />} title="System & Diagnose"
        summary={<><Dot ok={allOk} />{allOk ? 'Alles läuft' : connected ? 'Etwas braucht Aufmerksamkeit' : 'Verbinde …'}</>}>
        <SystemSection state={state} connected={connected} onError={onError} />
      </Fold>
    </Sheet>
  );
}
