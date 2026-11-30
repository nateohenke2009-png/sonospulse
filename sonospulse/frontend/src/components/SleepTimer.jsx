import { useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { fmtTime } from '../lib/format.js';
import { Sheet, StepSlider } from './Controls.jsx';
import { Moon } from './Icons.jsx';

const PRESETS = [10, 15, 30, 45, 60, 90];

function remainingSeconds(timer, clockOffset) {
  if (!timer) return 0;
  const now = Date.now() - (clockOffset?.current ?? 0);
  return Math.max(0, (timer.ends_at - now) / 1000);
}

/** Small countdown chip, e.g. under the track title. */
export function SleepBadge({ timer, clockOffset, onClick }) {
  useTicker(!!timer, 1000);
  if (!timer) return null;
  const left = remainingSeconds(timer, clockOffset);
  return (
    <button type="button" onClick={onClick}
      className="chip bg-indigo-400/15 text-indigo-200 ring-1 ring-indigo-300/30 transition active:scale-95">
      <Moon size={13} />
      {timer.phase === 'fading' ? 'Wird leiser' : 'Schläft in'} {fmtTime(left)}
    </button>
  );
}

/** Moon button next to the transport controls + the picker sheet. */
export default function SleepTimer({ timer, clockOffset, groupName, command, onError, disabled, openInitially = false }) {
  const [open, setOpen] = useState(openInitially);
  const [minutes, setMinutes] = useState(30);
  const [fade, setFade] = useState(3);
  const [busy, setBusy] = useState(false);
  useTicker(open && !!timer, 1000);

  const start = async (m) => {
    setBusy(true);
    try {
      await command('sleep_start', { minutes: m, fade_minutes: Math.min(fade, m) });
      setOpen(false);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try { await command('sleep_cancel', {}); setOpen(false); } catch (e) { onError(e); } finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" aria-label="Sleep-Timer" disabled={disabled} onClick={() => setOpen(true)}
        className={`btn-icon h-12 w-12 ${timer ? 'bg-indigo-400/20 text-indigo-200' : 'text-white/70'}`}>
        <Moon />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title="Sleep-Timer">
        {timer ? (
          <div className="mb-5 rounded-2xl bg-indigo-400/10 p-4 text-center ring-1 ring-indigo-300/20">
            <div className="text-xs font-semibold uppercase tracking-widest text-indigo-200/70">
              {timer.phase === 'fading' ? 'Wird gerade leiser' : `Läuft für ${groupName ?? 'diese Gruppe'}`}
            </div>
            <div className="mt-1 text-4xl font-bold tabular-nums">{fmtTime(remainingSeconds(timer, clockOffset))}</div>
            <div className="mt-1 text-xs text-white/50">davon die letzten {timer.fade_minutes} Min. langsam leiser</div>
            <button type="button" disabled={busy} onClick={cancel}
              className="mt-4 w-full rounded-xl bg-white/10 py-3 font-semibold transition active:scale-95 disabled:opacity-40">
              Timer abbrechen
            </button>
          </div>
        ) : (
          <p className="mb-4 text-sm text-white/55">
            Die Musik in <b className="text-white/80">{groupName ?? 'der aktiven Gruppe'}</b> läuft normal weiter,
            wird am Ende langsam leiser und pausiert dann. Danach ist die Lautstärke wieder wie vorher.
          </p>
        )}

        <div className="mb-1 text-xs font-semibold uppercase tracking-widest text-white/45">
          {timer ? 'Neu starten mit' : 'Aus nach'}
        </div>
        <div className="mb-4 grid grid-cols-3 gap-2">
          {PRESETS.map((m) => (
            <button key={m} type="button" disabled={busy} onClick={() => { setMinutes(m); start(m); }}
              className={`rounded-xl py-3 text-lg font-semibold ring-1 transition active:scale-95 disabled:opacity-40 ${
                minutes === m && !timer ? 'bg-accent/20 ring-accent/50' : 'bg-white/5 ring-white/10 hover:bg-white/10'}`}>
              {m} <span className="text-sm font-normal text-white/50">Min.</span>
            </button>
          ))}
        </div>
        <StepSlider label="Davon langsam leiser werden" min={1} max={10} value={fade}
          onChange={setFade} format={(v) => `${v} Min.`} />
      </Sheet>
    </>
  );
}
