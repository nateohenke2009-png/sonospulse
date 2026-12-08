import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSwipe } from '../lib/gestures.js';
import { Chevron } from './Icons.jsx';
import { LyricsBody } from './Lyrics.jsx';
import { QueueList } from './QueueSheet.jsx';
import RoomsPanel from './RoomsPanel.jsx';

const TABS = [['queue', 'Als Nächstes'], ['lyrics', 'Songtext'], ['rooms', 'Räume']];

/**
 * 2.4: full-screen player that slides up from the mini player.
 * Swipe down = close, swipe left/right on the player side = next/previous song.
 * On wide screens a side panel shows the queue, lyrics or rooms.
 */
export default function BigPlayer({ open, onClose, wide, nowPlaying, np, lyrics, lyricsOn = true, clockOffset, state, command, onError }) {
  const [pick, setTab] = useState('queue');
  const tabs = TABS.filter(([id]) => id !== 'lyrics' || lyricsOn); // 2.18: Songtexte switched off
  const tab = tabs.some(([id]) => id === pick) ? pick : 'queue';
  const run = (action) => command('transport', { action }).catch(onError);
  const { handlers, offset } = useSwipe({
    onSwipe: (dir) => {
      if (dir === 'down') onClose();
      else if (np?.can_skip && dir === 'left') run('next');
      else if (np?.can_skip && dir === 'right') run('previous');
    },
  });
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const dragY = Math.max(0, offset.y);
  const dragging = offset.x !== 0 || offset.y !== 0;

  return createPortal(
    <div aria-hidden={!open}
      className={`fixed inset-0 z-40 flex flex-col bg-ink/75 backdrop-blur-2xl ${open ? '' : 'pointer-events-none'}`}
      style={{
        transform: open ? `translateY(${dragY}px)` : 'translateY(100%)',
        // 2.8: hidden once it has slid away – no blur layer kept alive, not reachable with Tab
        visibility: open ? 'visible' : 'hidden',
        transition: dragging ? 'none'
          : `transform .38s cubic-bezier(.22,.61,.36,1), visibility 0s linear ${open ? '0s' : '.38s'}`,
      }}>
      <div className="absolute inset-0 bg-accent/10" />
      <div className="pt-safe relative flex items-center justify-between px-4 pb-1 sm:px-6" {...handlers} style={{ touchAction: 'none' }}>
        <button type="button" aria-label="Player schließen" onClick={onClose} className="btn-icon h-11 w-11"><Chevron size={24} /></button>
        <div className="mx-auto h-1.5 w-12 rounded-full bg-white/25" />
        <span className="h-11 w-11" />
      </div>
      {open && (
        <div className={`relative min-h-0 flex-1 ${wide ? 'grid grid-cols-[minmax(0,1.1fr)_minmax(380px,1fr)] gap-8 px-8 pb-8' : 'overflow-y-auto px-4 pb-8'}`}>
          <div className={`flex items-center justify-center ${wide ? 'min-h-0' : 'min-h-full py-2'}`} {...handlers} style={{ touchAction: wide ? 'none' : 'pan-y' }}>
            <div className="w-full" style={{
              transform: `translateX(${offset.x}px)`,
              opacity: offset.x ? Math.max(0.4, 1 - Math.abs(offset.x) / 300) : 1,
              transition: dragging ? 'none' : 'transform .25s cubic-bezier(.22,.61,.36,1), opacity .25s',
            }}>
              {nowPlaying}
            </div>
          </div>
          {wide && (
            <div className="surface flex min-h-0 flex-col rounded-[28px] p-4">
              <div className="segmented mb-3 flex gap-1 rounded-2xl p-1">
                {tabs.map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setTab(id)}
                    className={`flex-1 rounded-xl py-2 text-sm font-semibold transition ${tab === id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-1">
                {tab === 'queue' && <QueueList queue={state?.queue} onError={onError} playing={np?.playing} />}
                {tab === 'lyrics' && <LyricsBody np={np} lyrics={lyrics} clockOffset={clockOffset} active height="max-h-none" />}
                {tab === 'rooms' && <RoomsPanel state={state} command={command} onError={onError} />}
              </div>
            </div>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}
