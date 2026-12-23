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

const label = 'text-meta font-semibold text-fg-2';
const btn = 'shrink-0 rounded-md bg-fill px-4 py-2 text-body font-semibold transition disabled:opacity-50';

function Fold({ id, icon, title, summary, open, onToggle, children }) {
  return (
    <section className="bg-fill mb-2.5 overflow-hidden rounded-md">
      <button type="button" aria-expanded={open} aria-controls={`set-${id}`} onClick={() => onToggle(id)}
        className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition hover:bg-fill">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-fill text-fg">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          {summary && <span className="block truncate text-meta text-fg-2">{summary}</span>}
        </span>
        <Chevron size={18} className={`shrink-0 text-fg-2 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div id={`set-${id}`} className="animate-in border-t border-line px-4 pb-4 pt-2">{children}</div>}
    </section>
  );
}

function Row({ label: name, children }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-2.5 text-body last:border-0">
      <span className="text-fg-2">{name}</span>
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
      <div className="bg-fill mt-2 flex gap-1 rounded-md p-1">
        {[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([id, name]) => (
          <button key={id} type="button" onClick={() => setThemePref(id)} aria-pressed={themePref === id}
            className={`flex-1 rounded-md py-2 text-body font-semibold transition ${themePref === id ? 'bg-fg text-page' : 'text-fg-2 hover:text-fg'}`}>
            {name}
          </button>
        ))}
      </div>
      <p className="mt-2 text-meta text-fg-2">„Automatisch“ folgt deinem Handy bzw. Computer. Der Bilderrahmen bleibt immer dunkel.</p>

      {users.length > 0 && (
        <div className="mt-4">
          <div className={label}>Dieses Gerät gehört</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {[...users.map((u) => [u.id, u.name]), ['', 'niemand']].map(([id, name]) => (
              <button key={id || 'none'} type="button" onClick={() => setOwner(id)} aria-pressed={owner === id}
                className={`chip px-4 py-2 text-body transition ${owner === id ? 'bg-fg text-page' : 'bg-fill'}`}>
                {name}
              </button>
            ))}
          </div>
          <p className="mt-2 text-meta text-fg-2">
            Begrüßt diese Person und zeigt ihre Mixes. „niemand“ z. B. für das Wohnzimmer-Tablet.
            Neue Benutzer: auf der Startseite rechts neben der Begrüßung.
          </p>
        </div>
      )}

      <div className="mt-3 divide-y divide-line">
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
      <p className="text-meta text-fg-2">Gilt für alle Geräte im Haushalt. Was aus ist, verschwindet ganz aus der App. Räume, Player, Gruppen, Szenen und Haus sind immer da.</p>
      {[['sources', 'Musikquellen'], ['extras', 'Extras']].map(([g, title]) => {
        const items = catalog.filter((f) => f.group === g);
        if (!items.length) return null;
        return (
          <div key={g} className="mt-3">
            <div className={label}>{title}</div>
            <div className="divide-y divide-line">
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
          <div className="mt-0.5 text-body">
            {sp?.connected ? <>Eigene Verbindung ✓{sp.user ? ` · ${sp.user}` : ''}</> : 'Läuft – einrichten nur, wenn „Limit erreicht“ erscheint'}
          </div>
        </div>
        <button type="button" onClick={() => setSpOpen(true)} className={btn}>{sp?.connected ? 'Verwalten' : 'Einrichten'}</button>
      </div>
      <SpotifySetup open={spOpen} onClose={() => setSpOpen(false)} onChanged={reloadSp} />

      {/* 2.14: YouTube blocks logins through own Google apps (2025) – only shown if it was set up before */}
      {ytApp?.configured && (
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
          <div className="min-w-0">
            <div className={label}>YouTube-Anmeldung</div>
            <div className="mt-0.5 text-body">Eigene Google-App ✓ – Profile per Code anmelden</div>
          </div>
          <button type="button" onClick={() => setYtOpen(true)} className={btn}>Verwalten</button>
        </div>
      )}
      <YtGoogleSetup open={ytOpen} onClose={() => setYtOpen(false)} onChanged={reloadYt} />

      <div className="mt-3 border-t border-line pt-3">
        <div className={label}>YouTube „Mit TV-Code verknüpfen“</div>
        <div className="mt-1 font-mono text-title font-bold tracking-[0.15em] text-fg">{yt.pairing_code || '— — —'}</div>
        <p className="mt-1 text-meta text-fg-2">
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
      <p className="text-meta text-fg-2">
        Jedes eingeschaltete Gerät erscheint in Spotify und im YouTube-Cast-Menü. Wählt jemand z. B. „Bad“,
        spielt nur das Bad seine Musik – die anderen Räume laufen weiter. Danach geht der Raum zurück.
      </p>
      <div className="mt-1 flex flex-col divide-y divide-line">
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
                className="mb-2 text-meta font-semibold text-fg">Beenden &amp; Räume zurückgeben</button>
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
      <Row label="Stream"><span className="break-all font-mono text-meta">{state?.server?.stream_url}</span></Row>
      <Row label="Stream läuft auf">{state?.speakers?.find((s) => s.uid === state?.server?.streaming_on)?.name ?? '—'}</Row>
      {state?.health?.sonos_error && <Row label="Letzter Fehler"><span className="text-bad">{state.health.sonos_error}</span></Row>}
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
            <button type="button" onClick={() => setExtra('recap')} className="bg-fill rounded-md p-3.5 text-left transition ">
              <span className="block text-title" aria-hidden>📅</span>
              <span className="mt-1 block font-semibold">Monatsrückblick</span>
              <span className="block text-meta text-fg-2">Was lief wann und wo</span>
            </button>
          )}
          {featureOn(state, 'party') && (
            <button type="button" onClick={() => setExtra('party')} className="bg-fill rounded-md p-3.5 text-left transition ">
              <span className="block text-title" aria-hidden>🎉</span>
              <span className="mt-1 block font-semibold">Party-Modus</span>
              <span className="block text-meta text-fg-2">{state?.party?.active ? 'Läuft gerade' : 'Gäste wünschen Songs'}</span>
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
