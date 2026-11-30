import { Close } from './Icons.jsx';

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

export default function InfoSheet({ open, onClose, state, connected }) {
  if (!open) return null;
  const b = state?.bridges ?? {};
  const yt = b.youtube ?? {};
  const sp = b.spotify ?? {};
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="glass-strong animate-in pb-safe relative w-full max-w-lg rounded-t-3xl p-6 sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">System</h2>
          <button type="button" aria-label="Schließen" onClick={onClose} className="btn-icon h-10 w-10"><Close /></button>
        </div>

        <div className="mb-5 rounded-2xl bg-white/5 p-4">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">YouTube „Mit TV-Code verknüpfen“</div>
          <div className="mt-1 font-mono text-3xl font-bold tracking-[0.15em] text-accent">
            {yt.pairing_code || '— — —'}
          </div>
          <p className="mt-1 text-xs text-white/45">
            YouTube-App → Einstellungen → Fernseher ansehen → Mit TV-Code verknüpfen. Im selben WLAN erscheint
            „{yt.device_name || 'SonosPulse'}“ auch direkt im Cast-Menü.
          </p>
        </div>

        <Row label="Live-Verbindung"><Dot ok={connected} />{connected ? 'WebSocket' : 'getrennt – REST-Fallback'}</Row>
        <Row label="Spotify Connect"><Dot ok={sp.online} />{sp.online ? (sp.playing ? 'spielt' : sp.active ? 'verbunden' : 'bereit') : 'offline'}</Row>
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
      </div>
    </div>
  );
}
