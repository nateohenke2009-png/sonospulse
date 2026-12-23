import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBack } from '../lib/back.js';
import { useSwipe } from '../lib/gestures.js';
import { Close } from './Icons.jsx';

export function Toggle({ label, hint, checked, onChange, disabled = false }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} disabled={disabled} onClick={() => onChange(!checked)}
      className="flex min-h-[52px] w-full items-center justify-between gap-5 py-2 text-left disabled:opacity-40">
      <span className="min-w-0">
        <span className="block text-row font-semibold">{label}</span>
        {hint && <span className="block text-meta text-fg-2">{hint}</span>}
      </span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? 'bg-fg' : 'bg-fg-2/50'}`}>
        <span className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-page transition-transform ${checked ? 'translate-x-5' : ''}`} />
      </span>
    </button>
  );
}

/** Small range slider for EQ-style values (e.g. -10..10). Sends debounced. */
export function StepSlider({ label, value, min, max, onChange, format = (v) => (v > 0 ? `+${v}` : `${v}`) }) {
  const [local, setLocal] = useState(value ?? 0);
  const timer = useRef(null);
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) setLocal(value ?? 0);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const change = (v) => {
    editing.current = true;
    setLocal(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      onChange(v);
      editing.current = false;
    }, 250);
  };

  // the bar grows from the neutral middle, so "0" looks like nothing changed
  const zero = Math.max(min, Math.min(0, max));
  const pct = (v) => ((v - min) / (max - min)) * 100;
  return (
    <div className="py-1">
      <div className="flex justify-between text-body">
        <span className="text-row font-semibold">{label}</span>
        <span className="tabular-nums text-fg-2">{format(local)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={local}
        onChange={(e) => change(Number(e.target.value))}
        aria-label={label}
        className="range"
        style={{ '--a': `${pct(Math.min(local, zero))}%`, '--b': `${pct(Math.max(local, zero))}%` }}
      />
    </div>
  );
}

// 2.8: Esc closes only the top-most open menu (not also the big player behind it)
const sheetStack = [];

// Rendered into <body> via a portal: dialogs opened from inside the scrollable rooms panel
// would otherwise be clipped by that panel's fade mask (mask-image clips all descendants).
// 2.8: slides up with a grabber on phones – pull the top part down (or press Esc) to close.
export function Sheet({ open, onClose, title, children, dark = false, tones = undefined }) {
  const close = useRef(onClose);
  close.current = onClose;
  useBack(Boolean(open), onClose);
  const { handlers, offset } = useSwipe({ axes: 'y', onSwipe: (dir) => dir === 'down' && close.current?.() });
  useEffect(() => {
    if (!open) return undefined;
    const me = {};
    sheetStack.push(me);
    const onKey = (e) => {
      if (e.key !== 'Escape' || sheetStack.at(-1) !== me) return;
      e.stopPropagation();
      close.current?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      sheetStack.splice(sheetStack.indexOf(me), 1);
    };
  }, [open]);
  if (!open) return null;
  const drag = Math.max(0, offset.y);
  return createPortal(
    <div className={`fixed inset-0 z-50 flex items-end justify-center sm:items-center ${dark ? 'dark-scope' : ''}`}>
      <div className="animate-in absolute inset-0 bg-pure-black/50" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
        className="sheet-in relative flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-lg bg-page text-fg shadow-over sm:max-h-[86dvh] sm:rounded-lg"
        style={{ ...tones, ...(drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : {}) }}>
        <div {...handlers} style={{ touchAction: 'none' }} className="shrink-0 px-5 pt-2 sm:pt-4">
          <div className="mx-auto h-1 w-9 rounded-full bg-fg/20 sm:hidden" />
          <div className="flex min-h-[56px] items-center justify-between gap-3">
            <h2 className="min-w-0 truncate text-head font-bold tracking-tight">{title}</h2>
            <button type="button" aria-label="Schließen" onClick={onClose} className="btn-icon -mr-3 h-11 w-11 text-fg-2"><Close /></button>
          </div>
        </div>
        <div className="pb-safe-lg scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export const BOND_LABEL = {
  sub: 'Sub',
  surround_left: 'Surround links',
  surround_right: 'Surround rechts',
  pair_left: 'Stereopaar (links)',
  pair_right: 'Stereopaar (rechts)',
};

export function bondChips(speaker) {
  const roles = new Set((speaker?.bonded ?? []).map((b) => b.role));
  const chips = [];
  if (roles.has('pair_left') || roles.has('pair_right')) chips.push('Stereopaar');
  if (roles.has('surround_left') || roles.has('surround_right')) chips.push('Surround');
  if (roles.has('sub')) chips.push('+ Sub');
  // 2.29: a room of the second Sonos system (S2 home theater next to S1) – its own room, never grouped
  if (speaker?.separate) chips.push(`Sonos ${speaker.system || 'S2'}`);
  return chips;
}

// 2.29: rooms of two different Sonos systems (S1 / S2) – Sonos cannot group them, SonosPulse links them
export function otherSystem(a, b) {
  return !!a?.household && !!b?.household && a.household !== b.household;
}

/** 2.29: the link a room of the other Sonos system plays along with (or null). */
export function linkOf(uid, state) {
  return (state?.links ?? []).find((l) => l.rooms?.includes(uid) || l.guest === uid) ?? null;
}

export function linkText(link) {
  switch (link?.status) {
    case 'tv': return 'Fernseher läuft';
    case 'playing': return 'Spielt mit';
    case 'starting': return 'Startet …';
    case 'offline': return 'Nicht erreichbar';
    default: return 'Spielt mit, sobald Musik läuft';
  }
}
