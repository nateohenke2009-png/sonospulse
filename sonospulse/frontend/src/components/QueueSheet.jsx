import { useEffect, useRef, useState } from 'react';
import { apiPost } from '../lib/api.js';
import { Close, Grip, Repeat, Shuffle } from './Icons.jsx';
import { Cover, TextButton } from './ui.jsx';

const NEXT_REPEAT = { off: 'all', all: 'one', one: 'off' };
const REPEAT_LABEL = { off: 'Wiederholen', all: 'Alle wiederholen', one: 'Song wiederholen' };
const ROW = 60; // px – every line is the same height, so dragging is simple arithmetic

/** SonosPulse's own queue (mixed Spotify + YouTube Music) – drag to reorder, remove, jump, shuffle, repeat. */
export function QueueList({ queue, onError, playing = false }) {
  const q = queue ?? { items: [], index: -1, repeat: 'off', shuffle: false, active: false };
  const send = (action, body) => apiPost(`queue/${action}`, body).catch(onError);
  const items = q.items ?? [];
  const waitIdx = q.waiting && !q.active ? items.findIndex((it) => it.qid === q.waiting.qid) : -1;
  const from = Math.max(0, waitIdx >= 0 ? waitIdx : q.index);
  const [past, setPast] = useState(false); // what already played is one tap away, not in the way
  const [drag, setDrag] = useState(null); // {i, dy}
  const start = useRef(null);
  useEffect(() => { setDrag(null); }, [items.length, q.index]);
  const first = past ? 0 : from;
  const shown = items.slice(first, first + 150);
  const target = drag ? Math.max(0, Math.min(items.length - 1, drag.i + Math.round(drag.dy / ROW))) : null;

  const grip = (i, it) => ({
    onPointerDown: (e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); start.current = e.clientY; setDrag({ i, dy: 0 }); },
    onPointerMove: (e) => { if (start.current != null) setDrag({ i, dy: e.clientY - start.current }); },
    onPointerUp: () => {
      start.current = null;
      if (target != null && target !== i) send('move', { qid: it.qid, to: target });
      setDrag(null);
    },
    onPointerCancel: () => { start.current = null; setDrag(null); },
    onKeyDown: (e) => {
      const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (d && items[i + d]) { e.preventDefault(); send('move', { qid: it.qid, to: i + d }); }
    },
  });
  const shift = (i) => {
    if (!drag) return 0;
    if (i === drag.i) return drag.dy;
    if (drag.i < i && i <= target) return -ROW;
    return target <= i && i < drag.i ? ROW : 0;
  };

  if (!items.length) return <p className="py-10 text-body text-fg-2">Noch nichts in der Liste. Halte einen Song gedrückt, um ihn hier einzureihen.</p>;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={q.shuffle} onClick={() => send('shuffle', { on: !q.shuffle })} className={`btn px-3.5 ${q.shuffle ? 'btn-main' : ''}`}><Shuffle size={18} /> Zufällig</button>
        <button type="button" aria-pressed={q.repeat !== 'off'} onClick={() => send('repeat', { mode: NEXT_REPEAT[q.repeat] ?? 'off' })} className={`btn px-3.5 ${q.repeat !== 'off' ? 'btn-main' : ''}`}>
          <Repeat size={18} one={q.repeat === 'one'} /> {REPEAT_LABEL[q.repeat] ?? REPEAT_LABEL.off}</button>
      </div>
      {waitIdx >= 0 ? (
        // 2.26: "Als Nächstes" while a Sonos favorite / the Spotify app plays – the songs wait for it
        <div className="note mb-3 flex items-center gap-3">
          <p className="min-w-0 flex-1">Geht weiter, wenn {q.waiting.title ? `„${q.waiting.title}“` : 'die laufende Musik'} zu Ende ist.</p>
          <TextButton className="text-fg" onClick={() => send('jump', { qid: q.waiting.qid })}>Jetzt starten</TextButton>
        </div>
      ) : !q.active && <p className="note mb-3">Gerade läuft etwas anderes. Tippe auf einen Song, um hier weiterzuhören.</p>}
      {from > 0 && <TextButton className="mb-2" onClick={() => setPast((v) => !v)}>{past ? 'Gespielte ausblenden' : `${from} schon gespielt`}</TextButton>}
      <ul>
        {shown.map((it, n) => {
          const i = first + n;
          const current = i === q.index && (q.active || waitIdx < 0);
          return (
            <li key={it.qid} className={`flex items-center gap-1 ${i < from ? 'opacity-60' : ''} ${drag?.i === i ? 'relative z-10 bg-fill-2' : ''}`}
              style={{ height: ROW, transform: drag ? `translateY(${shift(i)}px)` : undefined, transition: drag && drag.i !== i ? 'transform .16s' : 'none' }}>
              <button type="button" onClick={() => send('jump', { qid: it.qid })} aria-current={current || undefined} className="row min-w-0 flex-1">
                <Cover src={it.cover} size="h-11 w-11" playing={current && playing} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-body ${current ? 'font-bold' : 'font-semibold'}`}>{it.title}</span>
                  <span className="block truncate text-meta text-fg-2">{it.subtitle}</span>
                </span>
              </button>
              {!(current && q.active) && (
                <>
                  <button type="button" aria-label={`${it.title} entfernen`} onClick={() => send('remove', { qid: it.qid })} className="btn-icon h-11 w-11 text-fg-2"><Close size={18} /></button>
                  <button type="button" aria-label={`${it.title} verschieben`} {...grip(i, it)} className="-mr-3 flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center text-fg-2"><Grip size={20} /></button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {items.length - from > 1 && <TextButton className="mt-3" onClick={() => send('clear')}>Liste leeren</TextButton>}
    </>
  );
}
