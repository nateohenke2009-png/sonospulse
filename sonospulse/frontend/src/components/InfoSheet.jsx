import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { useOwner } from '../lib/owner.js';
import { useTheme } from '../lib/theme.js';
import { Sheet, Toggle } from './Controls.jsx';
import UserSheet from './UserSheet.jsx';
import { ActionRow } from './ui.jsx';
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
import { Activity, Cast, Chevron, Clock, Music, PersonIcon, Phone, QrCode, Sliders, Users } from './Icons.jsx';

// 2.20.1: one tidy list of sections that fold open, each with a short summary so you see the state without opening it.
// 3.0: the person on top, then what one does now and then, then what one sets once.

const label = 'label';
const btn = 'btn shrink-0';

/** The whole screen without the browser's bars (a tablet on the wall). Hidden where the browser does not allow it. */
function Fullscreen() {
  const [on, setOn] = useState(Boolean(document.fullscreenElement));
  useEffect(() => {
    const sync = () => setOn(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  if (!document.fullscreenEnabled) return null;
  return <Toggle label="Vollbild" checked={on} onChange={(v) => { (v ? document.documentElement.requestFullscreen() : document.exitFullscreen()).catch(() => {}); }} />;
}

function Fold({ id, icon, title, summary, open, onToggle, children }) {
  return (
    <section className="border-t border-line">
      <ActionRow icon={icon} hint={summary} aria-expanded={open} aria-controls={`set-${id}`} onClick={() => onToggle(id)} className="min-h-[60px]"
        right={<Chevron size={20} className={`shrink-0 text-fg-2 transition-transform ${open ? 'rotate-180' : ''}`} />}>{title}</ActionRow>
      {open && <div id={`set-${id}`} className="animate-in pb-5 pt-1 sm:pl-9">{children}</div>}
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
  return <span className={`mr-2 inline-block h-2 w-2 rounded-full ${ok ? 'bg-fg' : 'bg-bad'}`} />;
}

// ---------------------------------------------------------------------------------- this device
function DeviceSection({ tabletMode, setTabletMode }) {
  const [frameHouse, setFrameHouse] = useFrameHouse();
  const [themePref, setThemePref] = useTheme();
  return (
    <>
      <div className={label}>Hell oder dunkel</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([id, name]) => (
          <button key={id} type="button" onClick={() => setThemePref(id)} aria-pressed={themePref === id} className={`btn ${themePref === id ? 'btn-main' : ''}`}>{name}</button>
        ))}
      </div>
      <div className="mt-3 divide-y divide-line">
        <Fullscreen />
        <Toggle label="Tablet-Modus"
          hint="Nach 3 Minuten ohne Berührung großes Cover mit Uhr"
          checked={!!tabletMode} onChange={(v) => setTabletMode?.(v)} />
        {tabletMode && (
          <Toggle label="Haus statt Cover"
            hint="Zeigt, in welchen Räumen Musik läuft"
            checked={frameHouse} onChange={setFrameHouse} />
        )}
      </div>
    </>
  );
}

function useDeviceSummary(tabletMode) {
  const [themePref] = useTheme();
  return [{ auto: 'Hell und dunkel automatisch', light: 'Immer hell', dark: 'Immer dunkel' }[themePref], tabletMode ? 'Tablet-Modus' : null].filter(Boolean).join(' · ');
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
      <p className="text-meta text-fg-2">Was aus ist, verschwindet auf allen Geräten.</p>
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
            {sp?.connected ? <>Eigene Verbindung{sp.user ? ` · ${sp.user}` : ''}</> : 'Eigene Verbindung, falls „Limit erreicht“ erscheint'}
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
            <div className="mt-0.5 text-body">Eigene Google-App</div>
          </div>
          <button type="button" onClick={() => setYtOpen(true)} className={btn}>Verwalten</button>
        </div>
      )}
      <YtGoogleSetup open={ytOpen} onClose={() => setYtOpen(false)} onChanged={reloadYt} />

      <div className="mt-3 border-t border-line pt-3">
        <div className={label}>TV-Code für die YouTube-App</div>
        <div className="mt-1 text-title font-bold">{yt.pairing_code || '— — —'}</div>
        <p className="mt-1 text-meta text-fg-2">
          YouTube-App → Einstellungen → Fernseher ansehen → Mit TV-Code verknüpfen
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
        Diese Räume kann man in Spotify und YouTube direkt auswählen. Die anderen spielen weiter.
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
                className="btn mb-2">Beenden und Räume zurückgeben</button>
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
      <Row label="Live-Verbindung"><Dot ok={connected} />{connected ? 'steht' : 'getrennt'}</Row>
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
  const [extra, setExtra] = useState(null); // 2.21: 'recap' | 'party' · 3.0: 'person'
  const [owner] = useOwner();
  const user = (state?.users ?? []).find((u) => u.id === owner);
  const catalog = useCatalog();
  const deviceSummary = useDeviceSummary(tabletMode);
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
      <button type="button" onClick={() => setExtra('person')} className="row mb-2">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-fill text-head font-bold">{user ? user.name[0].toUpperCase() : <PersonIcon size={24} />}</span>
        <span className="min-w-0 flex-1"><span className="block truncate text-row font-semibold">{user?.name ?? 'Für alle'}</span>
          <span className="block text-meta text-fg-2">{user ? 'Dieses Gerät zeigt deine Musik' : 'Dieses Gerät gehört niemandem allein'}</span></span>
        <span className="text-body font-semibold text-fg-2">Wechseln</span>
      </button>
      <UserSheet open={extra === 'person'} mode="pick" onClose={() => setExtra(null)} users={state?.users ?? []} onError={onError} />
      {featureOn(state, 'party') && <ActionRow icon={<Users size={20} />} onClick={() => setExtra('party')} hint={state?.party?.active ? 'Läuft gerade' : 'Gäste wünschen sich Songs'}>Party</ActionRow>}
      {featureOn(state, 'recap') && <ActionRow icon={<Clock size={20} />} onClick={() => setExtra('recap')} hint="Was lief wann und wo">Rückblick</ActionRow>}
      <div className="h-3" />
      <RecapSheet open={extra === 'recap'} onClose={() => setExtra(null)} state={state} onError={onError} />
      <PartySheet open={extra === 'party'} onClose={() => setExtra(null)} state={state} onError={onError} />

      <Fold {...f('device')} icon={<Phone />} title="Dieses Gerät" summary={deviceSummary}>
        <DeviceSection tabletMode={tabletMode} setTabletMode={setTabletMode} />
      </Fold>

      {catalog.length > 0 && (
        <Fold {...f('features')} icon={<Sliders />} title="Funktionen" summary={`${featOn} von ${catalog.length} an · für alle Geräte`}>
          <FeaturesSection state={state} catalog={catalog} onError={onError} />
        </Fold>
      )}

      <Fold {...f('services')} icon={<Music size={18} />} title="Musikdienste"
        summary="Spotify, YouTube">
        <ServicesSection state={state} />
      </Fold>

      {zones.length > 0 && (
        <Fold {...f('zones')} icon={<Cast />} title="Räume in Spotify und YouTube"
          summary={`${zonesOn} von ${zones.length} an${zonesPlaying ? ` · ${zonesPlaying} spielt` : ''}`}>
          <ZonesSection zones={zones} command={command} onError={onError} />
        </Fold>
      )}

      <Fold {...f('phone')} icon={<QrCode />} title="Weiteres Handy" summary="QR-Code und Einrichtung">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setQr(!qr)} className={btn}>{qr ? 'Code ausblenden' : 'QR-Code'}</button>
          <button type="button" onClick={openSetup} className={btn}>Einrichtung</button>
        </div>
        {qr && <div className="mt-4"><PhoneApp /></div>}
      </Fold>

      <Fold {...f('system')} icon={<Activity />} title="System"
        summary={<>{!allOk && <Dot ok={false} />}{allOk ? 'Alles läuft' : connected ? 'Etwas braucht Aufmerksamkeit' : 'Verbinde …'}</>}>
        <SystemSection state={state} connected={connected} onError={onError} />
      </Fold>
      <Updates onError={onError} />
    </Sheet>
  );
}
