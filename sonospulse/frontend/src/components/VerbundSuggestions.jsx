import { useMemo, useState } from 'react';
import { Spinner } from './ui.jsx';
import { dismissSuggestion, dismissedSuggestions, suggestVerbuende } from '../lib/verbundSuggest.js';

const WHY = {
  name: 'heißen ähnlich',
  plan: 'liegen im Grundriss im selben Raum',
};

// 2.15: "These speakers look like one room – make them a Verbund?" (names + drawn floor plan)
export default function VerbundSuggestions({ speakers, scenes, house, command, onError, onEdit }) {
  const [hidden, setHidden] = useState(() => dismissedSuggestions());
  const [busy, setBusy] = useState(null);
  const list = useMemo(
    () => suggestVerbuende(speakers, scenes, house).filter((s) => !hidden.has(s.key)),
    [speakers, scenes, house, hidden],
  );
  if (!list.length) return null;
  const nameOf = (uid) => speakers.find((s) => s.uid === uid)?.name ?? uid;

  const accept = async (s) => {
    setBusy(s.key);
    try {
      if (s.verbund) {
        await command('update_scene', { id: s.verbund.id, data: { members: s.members, capture_volumes: true } });
      } else {
        await command('save_scene', {
          data: { name: s.name, members: s.members, coordinator: s.coordinator, verbund: true, keep_together: true, with_volumes: true },
        });
      }
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };
  const dismiss = (s) => {
    dismissSuggestion(s.key);
    setHidden(dismissedSuggestions());
  };

  return list.map((s) => (
    <div key={s.key} className="mb-4 rounded-md bg-fill p-4">
      <p className="text-row font-semibold">{s.verbund ? `${s.add.map(nameOf).join(' und ')} zu „${s.name}“ dazunehmen?` : `Aus ${s.members.length} Lautsprechern den Raum „${s.name}“ machen?`}</p>
      <p className="mt-0.5 text-body text-fg-2">{s.members.map(nameOf).join(', ')} {s.reasons.map((r) => WHY[r]).filter(Boolean).join(' und ')}. Zusammen haben sie einen Regler und spielen immer dasselbe.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(busy)} onClick={() => accept(s)} className="btn btn-main">{busy === s.key && <Spinner />} {s.verbund ? 'Dazunehmen' : 'Anlegen'}</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => onEdit(s)} className="btn bg-fill-2">Anpassen</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => dismiss(s)} className="btn bg-transparent text-fg-2">Nein danke</button>
      </div>
    </div>
  ));
}
