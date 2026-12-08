import { useEffect, useRef, useState } from 'react';
import { Cast } from './Icons.jsx';
import VolumeSlider from './VolumeSlider.jsx';

// 2.24: a Google Cast speaker (Nest Mini) playing along in a Verbund – status, own volume, echo tuning.
const STATUS = {
  playing: { text: 'Spielt mit', tone: 'text-white/80' },
  connecting: { text: 'Verbindet …', tone: 'text-white/70' },
  ready: { text: 'Bereit – spielt mit, sobald Musik läuft', tone: 'text-white/70' },
  busy: { text: 'Spielt gerade etwas anderes', tone: 'text-amber-100' },
  offline: { text: 'Nicht erreichbar', tone: 'text-red-300' },
};

export function offsetLabel(ms, castName = 'Nest', sonosName = 'Sonos') {
  if (!ms) return 'Beide gleich';
  return ms > 0 ? `${castName} ${ms} ms später` : `${sonosName} ${-ms} ms später`;
}

export default function CastMember({ device, verbund, sonosName, command, onError }) {
  const [offset, setOffset] = useState(device.offset_ms ?? 0);
  const [testing, setTesting] = useState(false);
  const [hint, setHint] = useState('');
  const timer = useRef(null);
  const editing = useRef(false);
  const current = useRef(device.offset_ms ?? 0); // quick taps add up (state would lag one render behind)

  // follow the server unless the user is tuning right now
  useEffect(() => {
    if (!editing.current) {
      current.current = device.offset_ms ?? 0;
      setOffset(current.current);
    }
  }, [device.offset_ms]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const nudge = (delta) => {
    const next = Math.max(-8000, Math.min(8000, current.current + delta));
    current.current = next;
    editing.current = true;
    setOffset(next);
    clearTimeout(timer.current);
    // several taps -> one restart of the speaker (each restart is a short gap on it)
    timer.current = setTimeout(() => {
      command('cast_offset', { entity: device.entity, offset_ms: next })
        .catch(onError)
        .finally(() => { editing.current = false; });
    }, 1200);
  };

  const test = async () => {
    setTesting(true);
    try {
      await command('cast_test', { id: verbund.id, seconds: 20 });
      setHint('20 Sekunden lang tickt es einmal pro Sekunde. Hörst du zwei Ticks, verschiebe mit − / +, bis es nur noch einer ist.');
    } catch (e) {
      onError(e);
    } finally {
      setTimeout(() => setTesting(false), 20000);
    }
  };

  const st = STATUS[device.status] ?? STATUS.ready;
  const step = 'btn-icon h-9 min-w-9 shrink-0 px-2 text-xs font-semibold tabular-nums text-white/80 bg-white/10 ring-1 ring-white/10 active:scale-95';

  return (
    <div className="rounded-2xl bg-white/5 p-3 ring-1 ring-white/10">
      <div className="flex items-center gap-2">
        <Cast size={18} className="shrink-0 text-white/70" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{device.name}</div>
          <div className={`truncate text-xs ${st.tone}`}>Google Cast · {st.text}</div>
        </div>
      </div>

      <div className="mt-2 flex items-center gap-3">
        <VolumeSlider value={device.volume ?? 0} label={`Lautstärke ${device.name}`} disabled={!device.available}
          onChange={(v) => command('cast_volume', { entity: device.entity, volume: v }).catch(onError)} />
        <span className="w-9 shrink-0 text-right text-sm tabular-nums text-white/70">{device.volume ?? '–'}</span>
      </div>

      <div className="mt-3 border-t border-white/10 pt-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-widest text-white/55">Gleichlauf</span>
          <span className="text-xs tabular-nums text-white/70">{offsetLabel(offset, device.name, sonosName)}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className={step} aria-label="100 Millisekunden früher" onClick={() => nudge(-100)}>−100</button>
          <button type="button" className={step} aria-label="10 Millisekunden früher" onClick={() => nudge(-10)}>−10</button>
          <button type="button" disabled={testing} onClick={test}
            className="chip flex-1 justify-center bg-white/10 py-2 text-sm ring-1 ring-white/15 transition active:scale-95 disabled:opacity-50">
            {testing ? 'Tickt …' : 'Hall-Test'}
          </button>
          <button type="button" className={step} aria-label="10 Millisekunden später" onClick={() => nudge(10)}>+10</button>
          <button type="button" className={step} aria-label="100 Millisekunden später" onClick={() => nudge(100)}>+100</button>
        </div>
        <p className="mt-2 text-xs text-white/55">
          {hint || `Hallt es? „+“ lässt ${device.name} später spielen, „−“ früher. Kurz still beim Verstellen ist normal.`}
        </p>
      </div>
    </div>
  );
}
