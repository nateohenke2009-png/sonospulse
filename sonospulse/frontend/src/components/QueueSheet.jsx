import { apiPost, artUrl } from '../lib/api.js';
import { Sheet } from './Controls.jsx';
import { Eq } from './Home.jsx';
import { Close, Down, Repeat, Shuffle, Up } from './Icons.jsx';

const NEXT_REPEAT = { off: 'all', all: 'one', one: 'off' };
const REPEAT_LABEL = { off: 'Wiederholen aus', all: 'Alle wiederholen', one: 'Song wiederholen' };
const SRC = { spotify: 'text-[#5ef08f]', youtube: 'text-[#ff6b84]' };

/** SonosPulse's own queue (mixed Spotify + YouTube Music) – reorder, remove, jump, shuffle, repeat. */
export function QueueList({ queue, onError, playing = false }) {
  const q = queue ?? { items: [], index: -1, repeat: 'off', shuffle: false, active: false };
  const send = (action, body) => apiPost(`queue/${action}`, body).catch(onError);
  const items = q.items ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => send('shuffle', { on: !q.shuffle })}
          className={`chip px-3 py-2 text-sm transition ${q.shuffle ? 'bg-accent text-black' : 'bg-white/10 ring-1 ring-white/10'}`}>
          <Shuffle size={16} /> Zufall
        </button>
        <button type="button" onClick={() => send('repeat', { mode: NEXT_REPEAT[q.repeat] ?? 'off' })}
          className={`chip px-3 py-2 text-sm transition ${q.repeat !== 'off' ? 'bg-accent text-black' : 'bg-white/10 ring-1 ring-white/10'}`}>
          <Repeat size={16} one={q.repeat === 'one'} /> {REPEAT_LABEL[q.repeat] ?? REPEAT_LABEL.off}
        </button>
        {items.length > 0 && (
          <button type="button" onClick={() => send('clear')}
            className="chip ml-auto bg-white/10 px-3 py-2 text-sm text-white/70 ring-1 ring-white/10">Leeren</button>
        )}
      </div>

      {!q.active && items.length > 0 && (
        <p className="surface mb-3 rounded-xl px-3 py-2 text-xs text-white/50">
          Gerade spielt etwas anderes – tippe auf einen Song, um die Warteschlange fortzusetzen.
        </p>
      )}
      {!items.length && (
        <p className="py-8 text-center text-sm text-white/50">
          Die Warteschlange ist leer. Unter „Musik“ suchen und mit ⤵ oder ＋ Songs hinzufügen.
        </p>
      )}

      <ul className="space-y-1">
        {items.map((it, i) => {
          const current = i === q.index;
          const past = i < q.index;
          return (
            <li key={it.qid}
              className={`flex items-center gap-2 rounded-2xl p-1.5 ${current ? 'bg-white/10 ring-1 ring-accent/60' : ''} ${past ? 'opacity-45' : ''}`}>
              <button type="button" onClick={() => send('jump', { qid: it.qid })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-white/5">
                  {it.cover && <img src={artUrl(it.cover)} alt="" loading="lazy" className="h-full w-full object-cover"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
                  {current && playing && (
                    <span className="dark-scope absolute inset-0 flex items-center justify-center bg-pure-black/50 text-accent"><Eq /></span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className={`truncate text-sm ${current ? 'font-bold' : 'font-medium'}`}>{it.title}</div>
                  <div className="truncate text-xs text-white/50">
                    <span className={SRC[it.source]}>●</span> {it.subtitle}
                  </div>
                </div>
              </button>
              <div className="flex shrink-0">
                <button type="button" aria-label="Nach oben" disabled={i === 0} onClick={() => send('move', { qid: it.qid, to: i - 1 })}
                  className="btn-icon h-9 w-9 text-white/55 disabled:opacity-20"><Up /></button>
                <button type="button" aria-label="Nach unten" disabled={i === items.length - 1} onClick={() => send('move', { qid: it.qid, to: i + 1 })}
                  className="btn-icon h-9 w-9 text-white/55 disabled:opacity-20"><Down /></button>
                {current && q.active ? (
                  <span className="h-9 w-9" title="Läuft gerade – mit ⏭ überspringen" />
                ) : (
                  <button type="button" aria-label="Entfernen" onClick={() => send('remove', { qid: it.qid })}
                    className="btn-icon h-9 w-9 text-white/55 hover:text-red-300"><Close size={16} /></button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default function QueueSheet({ open, onClose, queue, onError, playing }) {
  return (
    <Sheet open={open} onClose={onClose} title="Warteschlange">
      <QueueList queue={queue} onError={onError} playing={playing} />
    </Sheet>
  );
}
