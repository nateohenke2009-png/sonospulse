import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { Sheet } from './Controls.jsx';
import Diagnostics from './Diagnostics.jsx';
import PhoneApp from './PhoneApp.jsx';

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

function Step({ title, children }) {
  return (
    <div>
      <h3 className="mb-2 text-head font-bold tracking-tight">{title}</h3>
      <div className="space-y-3 text-body text-fg-2">{children}</div>
    </div>
  );
}

function Box({ title, children }) {
  return (
    <div className="rounded-md bg-fill p-4">
      <div className="mb-1 font-semibold text-fg">{title}</div>
      <div className="text-body text-fg-2">{children}</div>
    </div>
  );
}

const STEPS = 4;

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

  return (
    <Sheet open={open} onClose={finish} title={`Einrichtung · ${step + 1} von ${STEPS}`}>
      <div className="mb-5 flex gap-1.5" aria-hidden="true">
        {Array.from({ length: STEPS }, (_, i) => (
          <div key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-fill-2' : 'bg-fill'}`} />
        ))}
      </div>

      {step === 0 && (
        <Step title="Willkommen bei SonosPulse 👋">
          <p>In vier kurzen Schritten ist alles bereit. Alles außer dem ersten Schritt ist freiwillig.</p>
          {rooms.length > 0 ? (
            <Box title={`✓ ${rooms.length} ${rooms.length === 1 ? 'Raum' : 'Räume'} gefunden`}>
              {rooms.join(' · ')}
            </Box>
          ) : (
            <Box title="⏳ Noch keine Lautsprecher gefunden">
              Das dauert beim ersten Start bis zu einer Minute. Bleibt die Liste leer, blockiert das Netzwerk die
              automatische Suche (z. B. Gäste-WLAN, getrennte Netze). Dann in Home Assistant beim Add-on unter
              <b> Konfiguration</b> bei <b>static_speaker_ips</b> die IP-Adressen der Sonos eintragen
              (stehen in der Sonos-App unter Einstellungen → System → Über mein System).
            </Box>
          )}
          <p className="text-meta text-fg-2">Fehlt ein Raum? Neue Lautsprecher, Stereopaare und Subs richtest du einmal in der Sonos-S1-App ein – SonosPulse findet sie danach von selbst.</p>
        </Step>
      )}

      {step === 1 && (
        <Step title="Musik abspielen">
          <p>Das klappt sofort, ohne Anmeldung in SonosPulse:</p>
          <Box title="Spotify (Premium)">
            Spotify-App → Geräte-Symbol → <b>„{deviceName}“</b>. Auch jeder Raum erscheint dort einzeln.
          </Box>
          <Box title="YouTube & YouTube Music">
            Cast-Symbol → <b>„{deviceName}“</b>. Taucht es nicht auf: YouTube → Einstellungen → Fernseher ansehen →
            Mit TV-Code verknüpfen{code ? <> → <b className="whitespace-nowrap font-mono text-fg">{code}</b></> : ''}.
          </Box>
          <Box title="Radio & Sonos-Favoriten">
            Alles, was du in der Sonos-App als Favorit gespeichert hast, steht unter <b>Musik → Favoriten</b>.
          </Box>
          <p className="text-meta text-fg-2">
            Später, wenn du willst: <b>Musik → YouTube Music → ＋ Profil</b> zeigt deine eigenen Mixes und Playlists
            direkt in SonosPulse. Eine eigene Spotify-Verbindung (⚙ Einstellungen → Musikdienste) brauchst du nur, wenn „Limit erreicht“ erscheint.
          </p>
        </Step>
      )}

      {step === 2 && (
        <Step title="Aufs Handy">
          <p>Code mit der Handy-Kamera scannen – keine Adresse abtippen.</p>
          <PhoneApp />
        </Step>
      )}

      {step === 3 && (
        <Step title="Kurzer Test">
          <p>Der Selbsttest prüft Lautsprecher, Stream, Spotify und YouTube. Alles grün? Dann viel Spaß!</p>
          <Diagnostics state={state} onError={onError} />
          <p className="text-meta text-fg-2">Diesen Assistenten findest du später wieder unter ⚙ <b>Einstellungen → App aufs Handy → Einrichtung erneut zeigen</b>.</p>
        </Step>
      )}

      <div className="mt-6 flex gap-2 pb-2">
        {step > 0 ? (
          <button type="button" onClick={() => setStep(step - 1)}
            className="rounded-md bg-fill px-5 py-3 text-body font-semibold transition ">
            Zurück
          </button>
        ) : (
          <button type="button" onClick={finish}
            className="rounded-md bg-fill px-5 py-3 text-body font-semibold transition ">
            Überspringen
          </button>
        )}
        <button type="button" onClick={() => (step < STEPS - 1 ? setStep(step + 1) : finish())}
          className="flex-1 rounded-md bg-fill-2 py-3 text-body font-semibold text-page transition ">
          {step < STEPS - 1 ? 'Weiter' : 'Fertig'}
        </button>
      </div>
    </Sheet>
  );
}
