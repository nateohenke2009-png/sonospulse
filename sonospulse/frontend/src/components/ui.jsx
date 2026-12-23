// 3.0: the few parts every screen is made of. The rules are in DESIGN.md.
import { useEffect, useRef, useState } from 'react';
import { artUrl } from '../lib/api.js';
import { Music, PersonIcon } from './Icons.jsx';

export const Spinner = ({ size = 18, className = '' }) => (
  <span className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} style={{ width: size, height: size }} />
);

/** A small window: lit = music plays in this room, dark = silent. The only use of the lamp colour. */
export function Lamp({ on, size = 18, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={`shrink-0 ${on ? 'text-fg' : 'text-fg-2'} ${className}`}
      role="img" aria-label={on ? 'Musik läuft' : 'still'}>
      <rect x="2" y="2" width="16" height="16" rx="2.5" fill={on ? 'rgb(var(--lamp))' : 'none'} stroke="currentColor" strokeWidth="1.5" className="transition-[fill] duration-300" />
      <path d="M10 2v16M2 10h16" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** Times like 1:07 – digits stand still while they count, the colon keeps its natural narrow space. */
export const Digits = ({ children }) => String(children).split(/(\D+)/).map((p, i) => <span key={i} className={i % 2 ? '' : 'tabular-nums'}>{p}</span>);

/** Three bars on a cover: this song plays right now. */
export function Eq({ className = '' }) {
  return (
    <span className={`flex h-3.5 items-end gap-[2px] ${className}`} aria-label="läuft">
      {[0, 0.2, 0.4].map((d) => (
        <span key={d} className="eq-bar block h-3.5 w-[3px] bg-current" style={{ animationDelay: `${d}s` }} />
      ))}
    </span>
  );
}

/** Tabs are words. The chosen one is dark and underlined, the row starts at the page edge. */
export function TextTabs({ tabs, value, onChange, label, className = '' }) {
  const row = useRef(null);
  useEffect(() => { // the chosen word is always fully in view
    const el = row.current?.querySelector('[aria-selected=true]');
    if (!el) return;
    const left = el.offsetLeft - row.current.offsetLeft;
    if (left < row.current.scrollLeft) row.current.scrollLeft = left - 20;
    else if (left + el.offsetWidth > row.current.scrollLeft + row.current.clientWidth) row.current.scrollLeft = left + el.offsetWidth - row.current.clientWidth + 20;
  }, [value]);
  return (
    <div ref={row} role="tablist" aria-label={label} className={`scroll-row flex overflow-x-auto ${className}`}>
      {tabs.map(([id, name]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => onChange(id)}
          className={`relative flex h-11 shrink-0 items-center whitespace-nowrap px-[9px] first:-ml-[9px] last:-mr-[9px] max-[374px]:px-2 max-[374px]:first:-ml-2 max-[374px]:last:-mr-2 text-body font-semibold transition ${value === id ? 'text-fg' : 'text-fg-2 hover:text-fg'}`}>
          {name}
          <span className={`absolute inset-x-[9px] bottom-1.5 h-0.5 max-[374px]:inset-x-2 bg-fg transition-opacity ${value === id ? '' : 'opacity-0'}`} />
        </button>
      ))}
    </div>
  );
}

/** Cover art. Without a picture the title itself becomes the cover (big) or a note stands in (small). */
export function Cover({ src, title, size = 'h-12 w-12', round = false, className = '', playing = false, big = false }) {
  const [broken, setBroken] = useState(null);
  return (
    <span className={`relative block shrink-0 overflow-hidden bg-fill-2 ${round ? 'rounded-full' : big ? 'rounded-md' : 'rounded-sm'} ${size} ${className}`}>
      {src && broken !== src ? (
        <img src={artUrl(src)} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover" onError={() => setBroken(src)} />
      ) : big && title && !round ? (
        <span className="line-clamp-4 absolute inset-x-3 bottom-3 text-row font-bold leading-tight tracking-tight text-fg">{title}</span>
      ) : <span className="flex h-full w-full items-center justify-center text-fg-2">{round ? <PersonIcon size={big ? 48 : 20} /> : <Music size={20} />}</span>}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-fg/[0.09]" />
      {playing && <span className="absolute inset-0 flex items-center justify-center bg-pure-black/55 text-lamp"><Eq /></span>}
    </span>
  );
}

export function SectionHead({ title, action }) {
  return (
    <div className="mb-3 flex min-h-[26px] items-baseline justify-between gap-4">
      <h2 className="min-w-0 truncate text-head font-bold tracking-tight">{title}</h2>
      {action}
    </div>
  );
}

export const TextButton = ({ className = '', ...p }) => (
  <button type="button" className={`-my-3 min-w-[44px] shrink-0 py-3 text-right text-body font-semibold text-fg-2 transition hover:text-fg disabled:opacity-40 ${className}`} {...p} />
);

/** Icon + words, full width: the entries of menus and room details. */
export function ActionRow({ icon, children, hint, busy = false, right = null, className = '', ...p }) {
  return (
    <button type="button" className={`row min-h-[52px] rounded-md font-semibold transition hover:bg-fg/[0.05] active:bg-fg/[0.08] disabled:opacity-40 ${className}`} {...p}>
      <span className="flex w-6 shrink-0 justify-center text-fg-2">{busy ? <Spinner /> : icon}</span>
      <span className="min-w-0 flex-1 py-1.5">
        <span className="block truncate text-row">{children}</span>
        {hint && <span className="block text-meta font-normal text-fg-2">{hint}</span>}
      </span>
      {right}
    </button>
  );
}
