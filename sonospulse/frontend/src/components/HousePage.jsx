// The house: the plan with its lights, below (or beside) it the rooms. What is needed once a month is at the end.
import { Suspense, lazy, useState } from 'react';
import { Pause, Pencil, Play, Plus } from './Icons.jsx';
import HouseView, { useHouse } from './House.jsx';
import { Message } from './MusicParts.jsx';
import RoomList from './RoomList.jsx';
import ScenesBar from './ScenesBar.jsx';
import VerbundEditor from './VerbundEditor.jsx';
import VerbundSuggestions from './VerbundSuggestions.jsx';
import { ActionRow, Spinner } from './ui.jsx';
import { useBack } from '../lib/back.js';

const HouseEditor = lazy(() => import('./HouseEditor.jsx'));

/** "Ruhe im Haus": everything pauses with one tap – and later exactly these rooms play on. */
function QuietButton({ quiet }) {
  if (!quiet.playing && !quiet.waiting) return null;
  const on = quiet.waiting > 0;
  return (
    <button type="button" disabled={quiet.busy} onClick={on ? quiet.resume : quiet.pauseAll} className={`btn ${on ? 'btn-main' : ''}`}>
      {quiet.busy ? <Spinner /> : on ? <Play size={20} /> : <Pause size={20} />} {on ? 'Weiterspielen' : 'Alles pausieren'}
    </button>
  );
}

export default function HousePage({ state, command, onError, solo, setSolo, quiet, wide }) {
  const [house, update] = useHouse();
  const [editing, setEditing] = useState(false);
  useBack(editing, () => setEditing(false));
  const [verbund, setVerbund] = useState(null); // null | 'new' | {suggestion}
  const speakers = state?.speakers ?? [];
  const scenes = state?.scenes ?? [];
  const floors = (house?.floors ?? []).filter((f) => Object.keys(f.rooms ?? {}).length).map((f) => ({ name: f.name, uids: Object.keys(f.rooms) }));
  if (editing && house) {
    return (
      <Suspense fallback={<div className="py-10"><Spinner /></div>}>
        <HouseEditor house={house} update={update} state={state} command={command} onError={onError} onDone={() => setEditing(false)} />
      </Suspense>
    );
  }
  return (
    <div>
      <div className={`flex min-h-[44px] items-center justify-between gap-4 ${wide ? 'pb-6 pt-9' : 'pb-1 pt-5'}`}>
        <h1 className="text-title font-bold tracking-tight">Haus</h1>
        <QuietButton quiet={quiet} />
      </div>
      <div className={wide ? 'grid grid-cols-[minmax(0,1fr)_minmax(280px,320px)] items-start gap-8' : ''}>
        <div className={wide ? 'sticky top-6' : 'mb-6 pt-1'}>
          {house && !house.floors?.length
            ? <Message title="Dein Haus als Plan" action={<button type="button" onClick={() => setEditing(true)} className="btn btn-main">Haus einrichten</button>}>Zeichne am PC deine Räume oder lade ein Bild hoch. Dann siehst du hier, wo gerade Musik läuft.</Message>
            : <HouseView state={state} command={command} onError={onError} house={house ?? undefined} maxH={wide ? 'calc(100vh - 290px)' : '56vh'} />}
        </div>
        <div>
          <RoomList state={state} command={command} onError={onError} solo={solo} setSolo={setSolo} floors={floors} />
          <div className="mt-8 border-t border-line pt-4">
            <VerbundSuggestions speakers={speakers} scenes={scenes} house={house} command={command} onError={onError} onEdit={(s) => setVerbund({ suggestion: s })} />
            {speakers.length > 0 && <ScenesBar scenes={scenes} speakers={speakers} hasActive={Boolean(state?.active_group)} command={command} onError={onError} />}
            {speakers.length > 1 && <ActionRow icon={<Plus size={20} />} onClick={() => setVerbund('new')} hint="Mehrere Lautsprecher als ein Raum">Verbund anlegen</ActionRow>}
            {house?.floors?.length > 0 && <ActionRow icon={<Pencil size={20} />} onClick={() => setEditing(true)}>Grundriss bearbeiten</ActionRow>}
          </div>
        </div>
      </div>
      <VerbundEditor open={Boolean(verbund)} verbund={verbund?.suggestion?.verbund ?? null} preset={verbund?.suggestion ?? null} onClose={() => setVerbund(null)}
        speakers={[...speakers].sort((a, b) => a.name.localeCompare(b.name, 'de'))} scenes={scenes} casts={state?.casts} command={command} onError={onError} />
    </div>
  );
}
