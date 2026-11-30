import { useState } from 'react';
import { artUrl } from '../lib/api.js';
import { Close, Star } from './Icons.jsx';

export function FavoritesGrid({ favorites, command, onError, onPlayed }) {
  const [starting, setStarting] = useState(null);
  const [broken, setBroken] = useState({}); // covers whose URL is dead (e.g. expired YouTube thumbnails)

  const play = async (fav) => {
    setStarting(fav.id);
    try {
      await command('play_favorite', { id: fav.id });
      onPlayed?.();
    } catch (e) {
      onError(e);
    } finally {
      setStarting(null);
    }
  };

  if (!favorites?.length) {
    return (
      <div className="p-6 text-center text-white/50">
        Keine Sonos-Favoriten gefunden. Favoriten werden aus deinem Sonos-System übernommen.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {favorites.map((fav) => (
        <button
          key={fav.id}
          type="button"
          onClick={() => play(fav)}
          className="group flex flex-col gap-2 rounded-2xl p-2 text-left transition hover:bg-white/5 active:scale-[.97]"
        >
          <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/10">
            {fav.cover && !broken[fav.id] ? (
              <img src={artUrl(fav.cover)} alt="" loading="lazy" className="h-full w-full object-cover" draggable={false}
                onError={() => setBroken((b) => ({ ...b, [fav.id]: true }))} />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-white/25"><Star size={40} /></div>
            )}
            {starting === fav.id && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                <span className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              </div>
            )}
          </div>
          <div className="line-clamp-2 px-1 text-sm font-medium leading-snug">{fav.title}</div>
        </button>
      ))}
    </div>
  );
}

export default function FavoritesDrawer({ open, onClose, ...props }) {
  return (
    <div className={`fixed inset-0 z-40 ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-black/50 backdrop-blur-sm transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0'}`}
      />
      <aside
        className={`glass-strong absolute right-0 top-0 flex h-full w-full max-w-md flex-col transition-transform duration-300 ease-soft ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="pt-safe flex items-center justify-between px-5 pb-3">
          <h2 className="text-xl font-bold">Favoriten &amp; Radio</h2>
          <button type="button" aria-label="Schließen" onClick={onClose} className="btn-icon h-11 w-11"><Close /></button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-3 pb-6">
          <FavoritesGrid {...props} onPlayed={onClose} />
        </div>
      </aside>
    </div>
  );
}
