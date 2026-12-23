import { useState } from 'react';
import { useTicker } from '../hooks/useSonosPulse.js';
import { fmtTime } from '../lib/format.js';
import { StepSlider } from './Controls.jsx';
import { Digits } from './ui.jsx';

const PRESETS = [10, 15, 30, 45, 60, 90];

function remainingSeconds(timer, clockOffset) {
  if (!timer) return 0;
  return Math.max(0, (timer.ends_at - (Date.now() - (clockOffset?.current ?? 0))) / 1000);
}

/** What the sleep button says while a timer runs: "noch 24 min". */
export function sleepText(timer, clockOffset) {
  if (!timer) return null;
  if (timer.phase === 'fading') return 'Wird leiser';
  return `noch ${Math.max(1, Math.round(remainingSeconds(timer, clockOffset) / 60))} min`;
}

/** Sleep timer: choose a time, done. The music gets quieter at the end and pauses. */
export default function SleepTimer({ timer, clockOffset, command, onError, onDone }) {
  const [fade, setFade] = useState(3);
  const [busy, setBusy] = useState(false);
  useTicker(!!timer, 1000);
  const run = async (fn) => {
    setBusy(true);
    try { await fn(); onDone(); } catch (e) { onError(e); } finally { setBusy(false); }
  };
  return (
    <>
      {timer && (
        <div className="mb-5 flex items-center justify-between gap-4">
          <span className="text-title font-bold"><Digits>{fmtTime(remainingSeconds(timer, clockOffset))}</Digits></span>
          <button type="button" disabled={busy} onClick={() => run(() => command('sleep_cancel', {}))} className="btn">Weiterspielen lassen</button>
        </div>
      )}
      <div className="mb-3 grid grid-cols-3 gap-2">
        {PRESETS.map((m) => (
          <button key={m} type="button" disabled={busy} onClick={() => run(() => command('sleep_start', { minutes: m, fade_minutes: Math.min(fade, m) }))} className="btn h-14 text-row">{m} min</button>
        ))}
      </div>
      <StepSlider label="Am Ende leiser werden" min={1} max={10} value={fade} onChange={setFade} format={(v) => `${v} min`} />
    </>
  );
}
