import { useMemo, useState } from 'react';
import { Crown, Link } from './Icons.jsx';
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

  // one card for all suggestions: the explanation once on top, then one compact block per suggestion
  return (
    <div className="rounded-md bg-accent/[0.08] p-4">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fill-2 text-fg"><Link size={16} /></span>
        <div className="min-w-0">
          <div className="font-semibold">{list.length === 1 ? 'Vorschlag: Verbund' : `${list.length} Vorschläge: Verbund`}</div>
          <div className="text-meta text-fg-2">Zählt wie ein Raum – eine Musik, ein Regler, spielt immer zusammen.</div>
        </div>
      </div>
      <div className="mt-3 flex flex-col divide-y divide-line">
        {list.map((s) => {
          const why = s.reasons.map((r) => WHY[r]).filter(Boolean).join(' und ');
          return (
            <div key={s.key} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-2">
                <div className="truncate text-row font-semibold">
                  {s.verbund ? <>+ zu „{s.name}“</> : <>„{s.name}“</>}
                </div>
                <div className="shrink-0 text-meta tabular-nums text-fg-2">
                  {s.verbund ? `+${s.add.length}` : `${s.members.length} Räume`}
                </div>
              </div>
              <div className="mt-0.5 text-meta text-fg-2">{why[0]?.toUpperCase() + why.slice(1)}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {s.members.map((uid) => {
                  const isNew = s.add.includes(uid);
                  return (
                    <span key={uid} className={`chip px-2.5 py-1 text-meta ${isNew ? 'bg-fill text-fg' : 'bg-fill text-fg-2'}`}>
                      {uid === s.coordinator && <Crown size={12} className="text-fg" />}
                      {nameOf(uid)}
                    </span>
                  );
                })}
              </div>
              <div className="mt-2.5 flex gap-2">
                <button type="button" disabled={!!busy} onClick={() => accept(s)}
                  className="flex-1 rounded-md bg-fill-2 px-3 py-2 text-body font-semibold text-page transition disabled:opacity-50">
                  {busy === s.key ? 'Lege an …' : s.verbund ? 'Dazunehmen' : 'Anlegen'}
                </button>
                <button type="button" disabled={!!busy} onClick={() => onEdit(s)}
                  className="rounded-md bg-fill px-3 py-2 text-body font-semibold transition hover:bg-fill ">
                  Anpassen
                </button>
                <button type="button" disabled={!!busy} onClick={() => dismiss(s)} aria-label={`Vorschlag „${s.name}“ ausblenden`}
                  className="rounded-md px-2.5 py-2 text-body font-medium text-fg-2 transition hover:text-fg">
                  Nein danke
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
