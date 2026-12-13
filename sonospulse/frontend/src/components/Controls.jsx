import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSwipe } from '../lib/gestures.js';
import { Close } from './Icons.jsx';

export function Toggle({ label, hint, checked, onChange, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 py-2.5 text-left disabled:opacity-40"
    >
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-xs text-white/55">{hint}</span>}
      </span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? 'bg-accent' : 'bg-white/15'}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-6' : 'left-1'}`} />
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

  return (
    <div className="py-2">
      <div className="mb-1 flex justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-white/60">{format(local)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={local}
        onChange={(e) => change(Number(e.target.value))}
        className="w-full accent-[rgb(var(--accent))]"
      />
    </div>
  );
}

// 2.8: Esc closes only the top-most open menu (not also the big player behind it)
const sheetStack = [];

// Rendered into <body> via a portal: dialogs opened from inside the scrollable rooms panel
// would otherwise be clipped by that panel's fade mask (mask-image clips all descendants).
// 2.8: slides up with a grabber on phones – pull the top part down (or press Esc) to close.
export function Sheet({ open, onClose, title, children }) {
  const close = useRef(onClose);
  close.current = onClose;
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
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="sheet-scrim scrim-in absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
        className="sheet-panel glass-strong sheet-in pb-safe-lg scroll-thin relative max-h-[92vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] px-5 pt-2 max-sm:border-x-0 max-sm:border-b-0 sm:rounded-[28px] sm:px-6 sm:pt-6"
        style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}>
        <div {...handlers} style={{ touchAction: 'none' }} className="-mx-5 px-5 sm:mx-0 sm:px-0">
          <div className="mx-auto mb-2 mt-1 h-1.5 w-10 rounded-full bg-white/25 sm:hidden" />
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="truncate text-xl font-bold tracking-tight">{title}</h2>
            <button type="button" aria-label="Schließen" onClick={onClose} className="btn-icon h-10 w-10 shrink-0 bg-white/5"><Close /></button>
          </div>
        </div>
        {children}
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
  if (speaker?.separate) chips.push(`Sonos ${speaker.system || 'S2'} · eigenes System`);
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
    case 'tv': return 'Fernseher läuft – SonosPulse schickt hier nichts';
    case 'playing': return 'Spielt über SonosPulse mit';
    case 'starting': return 'Startet über SonosPulse …';
    case 'offline': return 'Nicht erreichbar';
    default: return 'Spielt mit, sobald Musik über SonosPulse läuft';
  }
}
