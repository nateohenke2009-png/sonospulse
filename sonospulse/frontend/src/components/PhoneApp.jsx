import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { apiGet } from '../lib/api.js';

// 2.14: SonosPulse on the phone without typing an address – scan a QR code with the camera.

export function useSetupInfo(deps = []) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let alive = true;
    apiGet('setup').then((r) => alive && setInfo(r)).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return info;
}

export function Qr({ text, label }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let alive = true;
    QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((s) => alive && setSvg(s))
      .catch(() => setSvg(''));
    return () => { alive = false; };
  }, [text]);
  return (
    <figure className="flex flex-col items-center gap-2">
      <div className="h-44 w-44 overflow-hidden rounded-2xl bg-white p-2 shadow-lg shadow-pure-black/20"
        role="img" aria-label={`QR-Code: ${label}`} dangerouslySetInnerHTML={{ __html: svg }} />
      <figcaption className="max-w-[16rem] break-all text-center font-mono text-[11px] text-white/45">{label}</figcaption>
    </figure>
  );
}

export default function PhoneApp() {
  const info = useSetupInfo();
  const [kind, setKind] = useState('browser');
  if (!info) return <p className="text-sm text-white/50">Lade …</p>;
  const link = `sonospulse://connect?home=${encodeURIComponent(info.app_url)}`;
  return (
    <div>
      <div className="segmented mb-4 flex gap-1 rounded-2xl p-1">
        {[['browser', 'iPhone & Android'], ['app', 'Android-App']].map(([id, label]) => (
          <button key={id} type="button" onClick={() => setKind(id)}
            className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${kind === id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
            {label}
          </button>
        ))}
      </div>
      {kind === 'browser' ? (
        <div className="flex flex-col items-center gap-3">
          <Qr text={info.app_url} label={info.app_url} />
          <ol className="list-decimal space-y-1 self-stretch pl-5 text-sm text-white/65">
            <li>Handy ins <b>selbe WLAN</b>, Kamera öffnen, Code scannen.</li>
            <li><b>iPhone:</b> Teilen → <b>Zum Home-Bildschirm</b>. <b>Android:</b> ⋮ → <b>Zum Startbildschirm hinzufügen</b>.</li>
          </ol>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-center gap-2">
            <div className="text-xs font-semibold uppercase tracking-widest text-white/45">1 · App laden</div>
            <Qr text={info.apk_url} label="SonosPulse.apk (GitHub)" />
            <p className="text-center text-xs text-white/45">
              Öffnen → Android fragt einmal, ob der Browser Apps installieren darf → erlauben → Installieren.
            </p>
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="text-xs font-semibold uppercase tracking-widest text-white/45">2 · Verbinden</div>
            <Qr text={link} label={info.app_url} />
            <p className="text-center text-xs text-white/45">
              Meist unnötig: Die App sucht SonosPulse beim ersten Start selbst im WLAN. Klappt das nicht, diesen Code scannen.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
