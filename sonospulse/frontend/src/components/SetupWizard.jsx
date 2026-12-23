import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { Sheet } from './Controls.jsx';
import Diagnostics from './Diagnostics.jsx';
import PhoneApp from './PhoneApp.jsx';
import { Spinner } from './ui.jsx';

// 2.14: first-start assistant. Shown once per installation (the server remembers it), can be skipped,
// and can be opened again from ⚙ Einstellungen ("Einrichtung erneut zeigen").

export const SETUP_EVENT = 'sonospulse-setup';

export function openSetup() {
  window.dispatchEvent(new Event(SETUP_EVENT));
}

/** Opens the assistant on the first start of a new installation, and whenever openSetup() is called. */
export function useSetupWizard() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const kiosk = new URLSearchParams(window.location.search).has('kiosk');
    if (!kiosk) apiGet('setup').then((r) => { if (!r.done) setOpen(true); }).catch(() => {});
    const on = () => setOpen(true);
    window.addEventListener(SETUP_EVENT, on);
    return () => window.removeEventListener(SETUP_EVENT, on);
  }, []);
  return [open, setOpen];
}

/** One way to play music: name + how, as a plain list. */
function Way({ title, children }) {
  return (
    <li className="py-3.5">
      <div className="text-row font-semibold">{title}</div>
      <div className="mt-0.5 text-body text-fg-2">{children}</div>
    </li>
  );
}

const TITLES = ['Deine Räume', 'Musik abspielen', 'Aufs Handy', 'Kurzer Test'];

export default function SetupWizard({ open, onClose, state, onError }) {
  const [step, setStep] = useState(0);
  useEffect(() => { if (open) setStep(0); }, [open]);

  const finish = () => {
    apiPost('setup/done', { done: true }).catch(onError);
    onClose();
  };

  const rooms = [...new Set((state?.speakers ?? []).map((s) => s.name))].sort((a, b) => a.localeCompare(b, 'de'));
  const deviceName = state?.bridges?.spotify?.device_name || 'SonosPulse';
  const code = state?.bridges?.youtube?.pairing_code;
  const last = step === TITLES.length - 1;

  return (
    <Sheet open={open} onClose={finish} title={TITLES[step]}>
      <div className="mb-5 flex gap-1.5" role="img" aria-label={`Schritt ${step + 1} von ${TITLES.length}`}>
        {TITLES.map((t, i) => <span key={t} className={`h-1 flex-1 ${i <= step ? 'bg-fg' : 'bg-fill-2'}`} />)}
      </div>

      {step === 0 && (rooms.length > 0 ? (
        <>
          <p className="text-body text-fg-2">{rooms.length === 1 ? 'Ein Lautsprecher' : `${rooms.length} Lautsprecher`} gefunden. Fehlt einer? Neue richtest du zuerst in der Sonos-App ein.</p>
          <ul className="mt-3 divide-y divide-line">{rooms.map((r) => <li key={r} className="py-3 text-row font-semibold">{r}</li>)}</ul>
        </>
      ) : (
        <>
          <p className="flex items-center gap-3 text-row font-semibold"><Spinner /> Suche Lautsprecher …</p>
          <p className="mt-3 text-body text-fg-2">
            Beim ersten Start dauert das bis zu einer Minute. Bleibt es dabei, blockiert das Netzwerk die Suche. Trage dann in Home Assistant beim
            Add-on unter <b>Konfiguration</b> bei <b>static_speaker_ips</b> die IP-Adressen ein. Sie stehen in der Sonos-App unter Einstellungen → System → Über mein System.
          </p>
        </>
      ))}

      {step === 1 && (
        <ul className="divide-y divide-line">
          <Way title="Spotify">Geräte-Symbol antippen und <b>{deviceName}</b> oder einen Raum wählen.</Way>
          <Way title="YouTube und YouTube Music">Cast-Symbol antippen und <b>{deviceName}</b> wählen.
            {code && <> Nicht dabei? Einstellungen → Fernseher ansehen → Mit TV-Code verknüpfen: <b className="whitespace-nowrap font-mono text-fg">{code}</b></>}</Way>
          <Way title="Radio und Sonos-Favoriten">Stehen in SonosPulse unter Musik.</Way>
        </ul>
      )}
      {step === 2 && <PhoneApp />}
      {step === 3 && (
        <>
          <p className="text-body text-fg-2">Prüft Lautsprecher, Stream, Spotify und YouTube.</p>
          <Diagnostics state={state} onError={onError} />
        </>
      )}

      <div className="mt-8 flex gap-2">
        <button type="button" onClick={() => (step ? setStep(step - 1) : finish())} className="btn">{step ? 'Zurück' : 'Überspringen'}</button>
        <button type="button" onClick={() => (last ? finish() : setStep(step + 1))} className="btn btn-main flex-1">{last ? 'Fertig' : 'Weiter'}</button>
      </div>
    </Sheet>
  );
}
