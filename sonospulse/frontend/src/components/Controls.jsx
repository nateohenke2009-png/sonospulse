import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
        {hint && <span className="block text-xs text-white/45">{hint}</span>}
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

// Rendered into <body> via a portal: dialogs opened from inside the scrollable rooms panel
// would otherwise be clipped by that panel's fade mask (mask-image clips all descendants).
export function Sheet({ open, onClose, title, children }) {
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="sheet-scrim absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="sheet-panel glass-strong animate-in pb-safe scroll-thin relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-6 sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="truncate text-xl font-bold">{title}</h2>
          <button type="button" aria-label="Schließen" onClick={onClose} className="btn-icon h-10 w-10 shrink-0"><Close /></button>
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
  return chips;
}
