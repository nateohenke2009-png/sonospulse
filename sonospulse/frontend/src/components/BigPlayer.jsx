import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBack } from '../lib/back.js';
import { useSwipe } from '../lib/gestures.js';
import { Sheet } from './Controls.jsx';
import { Chevron, Mic, Moon, QueueIcon, Speaker } from './Icons.jsx';
import { LyricsBody } from './Lyrics.jsx';
import NowPlaying from './NowPlaying.jsx';
import { QueueList } from './QueueSheet.jsx';
import RoomList from './RoomList.jsx';
import SleepTimer, { sleepText } from './SleepTimer.jsx';
import { TextTabs } from './ui.jsx';

/**
 * 2.4: full-screen player that slides up from the player line. 3.0: the one place where colour takes over –
 * a flat, dark tone from the cover. Swipe down = close, left/right = next/previous song.
 * Phone: queue, lyrics, rooms and sleep timer are four words at the bottom; wide screens keep them open beside the cover.
 */
export default function BigPlayer({ open, onClose, wide, np, group, lyrics, lyricsOn = true, clockOffset, state, command, onError, tones,
  sleepTimer, sleepOn, onVolume, solo, setSolo }) {
  useBack(open, onClose);
  const [pick, setTab] = useState('queue');
  const [sheet, setSheet] = useState(null); // 'queue' | 'lyrics' | 'rooms' | 'sleep'
  const panels = [['queue', 'Als Nächstes', QueueIcon], ['lyrics', 'Songtext', Mic], ['rooms', 'Räume', Speaker]].filter(([id]) => id !== 'lyrics' || lyricsOn);
  const tab = panels.some(([id]) => id === pick) ? pick : 'queue';
  const run = (action) => command('transport', { action }).catch(onError);
  const { handlers, offset } = useSwipe({
    onSwipe: (dir) => {
      if (dir === 'down') onClose();
      else if (np?.can_skip && dir === 'left') run('next');
      else if (np?.can_skip && dir === 'right') run('previous');
    },
  });
  useEffect(() => {
    if (!open) { setSheet(null); return undefined; }
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  // the music ended while the player was open: nothing left to show here
  useEffect(() => { if (open && !np?.title) onClose(); }, [open, np?.title, onClose]);

  const vars = { '--page': tones.page, '--fill': tones.fill, '--fill-2': tones.fill2, '--fg-2': '208 208 214' };
  const dragY = Math.max(0, offset.y);
  const dragging = offset.x !== 0 || offset.y !== 0;
  const body = (id) => (
    id === 'queue' ? <QueueList queue={state?.queue} onError={onError} playing={np?.playing} />
      : id === 'lyrics' ? <LyricsBody np={np} lyrics={lyrics} clockOffset={clockOffset} active wide={wide} />
        : id === 'rooms' ? <RoomList state={state} command={command} onError={onError} solo={solo} setSolo={setSolo} onDone={() => setSheet(null)} />
          : <SleepTimer timer={sleepTimer} clockOffset={clockOffset} groupName={group?.name} command={command} onError={onError} onDone={() => setSheet(null)} />
  );
  const sleeping = sleepText(sleepTimer, clockOffset);

  return createPortal(
    <div aria-hidden={!open} className={`dark-scope fixed inset-0 z-40 flex flex-col bg-page text-fg ${open ? '' : 'pointer-events-none'}`}
      style={{
        ...vars,
        transform: open ? `translateY(${dragY}px)` : 'translateY(100%)',
        visibility: open ? 'visible' : 'hidden', // not reachable with Tab, nothing painted once it has slid away
        transition: dragging ? 'none' : `transform .28s cubic-bezier(.2,.7,.2,1), background-color .6s, visibility 0s linear ${open ? '0s' : '.28s'}`,
      }}>
      <div className="pt-safe relative shrink-0" {...handlers} style={{ touchAction: 'none' }}>
        <div className={`grid h-14 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-2 ${wide ? 'px-8' : 'px-3'}`}>
          <button type="button" aria-label="Player schließen" onClick={onClose} className="btn-icon h-11 w-11"><Chevron size={26} /></button>
          <span className="min-w-0 truncate text-body font-semibold">{group?.name}</span>
          {wide && sleepOn ? (
            <button type="button" onClick={() => setSheet('sleep')} className="btn justify-self-end bg-transparent"><Moon size={20} /> {sleeping ?? 'Schlafen'}</button>
          ) : <span className="h-11 w-11" />}
        </div>
      </div>
      {open && (
        <div className={`min-h-0 flex-1 ${wide ? 'grid grid-cols-[minmax(0,1.1fr)_minmax(360px,1fr)] gap-12 px-12 pb-10' : 'flex flex-col px-6'}`}>
          <div className="min-h-0 flex-1" {...handlers} style={{ touchAction: 'none' }}>
            <div className="h-full" style={{
              transform: offset.x ? `translateX(${offset.x}px)` : undefined, opacity: offset.x ? Math.max(0.4, 1 - Math.abs(offset.x) / 300) : 1,
              transition: dragging ? 'none' : 'transform .2s cubic-bezier(.2,.7,.2,1), opacity .2s' }}>
              <NowPlaying np={np} group={group} clockOffset={clockOffset} command={command} onError={onError} onVolume={onVolume} wide={wide} />
            </div>
          </div>
          {wide ? (
            <div className="flex min-h-0 flex-col">
              <TextTabs tabs={panels} value={tab} onChange={setTab} label="Neben dem Cover" className="mb-2 shrink-0" />
              <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pr-3">{body(tab)}</div>
            </div>
          ) : (
            <div className={`pb-safe grid shrink-0 ${sleepOn && lyricsOn ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {[...panels, ...(sleepOn ? [['sleep', sleeping ?? 'Schlafen', Moon]] : [])].map(([id, label, Icon]) => (
                <button key={id} type="button" onClick={() => setSheet(id)}
                  className={`flex h-16 flex-col items-center justify-center gap-1 text-meta font-semibold transition ${id === 'sleep' && sleepTimer ? 'text-fg' : 'text-fg-2 hover:text-fg'}`}>
                  <Icon size={22} /> <span>{id === 'queue' ? 'Liste' : label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <Sheet open={open && Boolean(sheet)} onClose={() => setSheet(null)} dark tones={vars}
        title={{ queue: 'Als Nächstes', lyrics: np?.title, rooms: group?.name, sleep: 'Schlafen' }[sheet]}>
        {sheet && body(sheet)}
      </Sheet>
    </div>,
    document.body,
  );
}
