import { useEffect, useRef, useState } from 'react';
import { Cast, Speaker } from './Icons.jsx';
import VolumeSlider from './VolumeSlider.jsx';

// 2.28: a member is a Google Cast speaker (Nest Mini) or a Sonos of another system (One SL on S2)
export const isSonosMember = (d) => d?.kind === 'sonos';
export const memberKind = (d) => (isSonosMember(d) ? `Sonos${d.system ? ` ${d.system}` : ''}` : 'Google Cast');
export function MemberIcon({ device, size = 18, className }) {
  return isSonosMember(device) ? <Speaker size={size} className={className} /> : <Cast size={size} className={className} />;
}

// 2.24: a Google Cast speaker (Nest Mini) playing along in a Verbund – status, own volume, echo tuning.
const STATUS = {
  playing: { text: 'Spielt mit', tone: 'text-white/80' },
  connecting: { text: 'Verbindet …', tone: 'text-white/70' },
  ready: { text: 'Bereit – spielt mit, sobald Musik läuft', tone: 'text-white/70' },
  busy: { text: 'Spielt gerade etwas anderes', tone: 'text-amber-100' },
  offline: { text: 'Nicht erreichbar', tone: 'text-red-300' },
};

const TEST_S = 30;

export function offsetLabel(ms, castName = 'Nest', sonosName = 'Sonos') {
  if (!ms) return 'Beide gleich';
  return ms > 0 ? `${castName} ${ms} ms später` : `${sonosName} ${-ms} ms später`;
}

export default function CastMember({ device, verbund, sonosName, command, onError }) {
  const [offset, setOffset] = useState(device.offset_ms ?? 0);
  const [starting, setStarting] = useState(false);
  const [endsAt, setEndsAt] = useState(0);
  const [, setTick] = useState(0);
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

  // 2.26: the server says how long the echo test still runs (device.echo, seconds) – counted down here
  useEffect(() => {
    if (device.echo > 0) setEndsAt(Date.now() + device.echo * 1000);
    else if (!starting) setEndsAt(0);
  }, [device.echo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!endsAt) return undefined;
    const t = setInterval(() => {
      if (Date.now() >= endsAt) setEndsAt(0);
      else setTick((n) => n + 1);
    }, 250);
    return () => clearInterval(t);
  }, [endsAt]);
  const left = endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : 0;
  const testing = left > 0;

  const test = async () => {
    setStarting(true);
    try {
      const r = await command('cast_test', { id: verbund.id, seconds: TEST_S });
      setEndsAt(Date.now() + TEST_S * 1000);
      setHint(r?.mode === 'own'
        ? `Gerade lief keine Musik – SonosPulse spielt nur die Ticks. Danach ist alles wieder wie vorher.`
        : 'Die Ticks laufen über deiner Musik.');
    } catch (e) {
      onError(e);
    } finally {
      setStarting(false);
    }
  };
  const stop = () => {
    setEndsAt(0);
    command('cast_test', { id: verbund.id, seconds: 0 }).catch(onError);
  };

  const st = STATUS[device.status] ?? STATUS.ready;
  const step = 'btn-icon h-9 min-w-9 shrink-0 px-2 text-xs font-semibold tabular-nums text-white/80 bg-white/10 ring-1 ring-white/10 active:scale-95';

  return (
    <div className="rounded-2xl bg-white/5 p-3 ring-1 ring-white/10">
      <div className="flex items-center gap-2">
        <MemberIcon device={device} size={18} className="shrink-0 text-white/70" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{device.name}</div>
          <div className={`truncate text-xs ${st.tone}`}>{memberKind(device)} · {st.text}</div>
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
          {testing ? (
            <button type="button" onClick={stop} aria-label={`Hall-Test stoppen, noch ${left} Sekunden`}
              className="chip relative min-w-0 flex-1 justify-center overflow-hidden whitespace-nowrap bg-accent/15 px-2 py-2 text-sm font-medium ring-1 ring-accent/50 transition active:scale-95">
              <span aria-hidden className="absolute inset-y-0 left-0 bg-accent/30 transition-[width] duration-300 ease-linear"
                style={{ width: `${Math.min(100, (left / TEST_S) * 100)}%` }} />
              <span className="relative tabular-nums">Stopp · {left}s</span>
            </button>
          ) : (
            <button type="button" disabled={starting} onClick={test}
              className="chip min-w-0 flex-1 justify-center whitespace-nowrap bg-white/10 px-2 py-2 text-sm font-medium ring-1 ring-white/15 transition active:scale-95 disabled:opacity-50">
              {starting ? 'Startet …' : 'Hall-Test'}
            </button>
          )}
          <button type="button" className={step} aria-label="10 Millisekunden später" onClick={() => nudge(10)}>+10</button>
          <button type="button" className={step} aria-label="100 Millisekunden später" onClick={() => nudge(100)}>+100</button>
        </div>
        <p className="mt-2 text-xs leading-snug text-white/55" aria-live="polite">
          {testing
            ? `Zwei Ticks statt einem? Mit − / + verschieben, bis es nur noch einer ist. ${hint}`
            : `Hallt es? Der Hall-Test tickt ${TEST_S} s lang einmal pro Sekunde – auch ohne Musik. „+“ lässt ${device.name} später spielen, „−“ früher.`}
        </p>
      </div>
    </div>
  );
}
