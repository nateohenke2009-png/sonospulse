import { useEffect, useState } from 'react';
import GroupCard from './GroupCard.jsx';
import { linkOf } from './Controls.jsx';
import { Plus } from './Icons.jsx';
import RoomCard from './RoomCard.jsx';
import RoomSheet from './RoomSheet.jsx';
import ScenesBar from './ScenesBar.jsx';
import VerbundCard from './VerbundCard.jsx';
import VerbundEditor from './VerbundEditor.jsx';
import VerbundSuggestions from './VerbundSuggestions.jsx';
import { apiGet } from '../lib/api.js';
import { byPlaying, groupNow } from '../lib/groups.js';
import { groupUnits } from '../lib/myroom.js';

// 2.15: `narrow` = side column next to the house on the PC (one card per row)
export default function RoomsPanel({ state, command, onError, narrow = false }) {
  const [settingsFor, setSettingsFor] = useState(null); // speaker uid
  const [editor, setEditor] = useState(null); // null | 'new' | verbund object | {suggestion}
  const [house, setHouse] = useState(null); // 2.15: floor plan for the Verbund suggestions
  useEffect(() => {
    // load at once, and again a moment later: right after drawing, the editor's last change is still being saved (400 ms)
    let alive = true;
    const load = () => apiGet('house').then((h) => alive && setHouse(h)).catch(() => {});
    load();
    const t = setTimeout(load, 700);
    return () => { alive = false; clearTimeout(t); };
  }, []);
  const groups = state?.groups ?? [];
  const speakers = state?.speakers ?? [];
  const scenes = state?.scenes ?? [];
  const verbuende = scenes.filter((s) => s.verbund);
  const inVerbund = new Set(verbuende.flatMap((v) => v.members));
  const active = groups.find((g) => g.id === state?.active_group);
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));

  // 2.17: the rooms of your own group live in the top card – below only the rooms you can add
  const mine = new Set(groupUnits(active, state).map((u) => u.key));
  const singles = speakers.filter((s) => !inVerbund.has(s.uid) && !mine.has(s.uid));
  const others = verbuende.filter((v) => !mine.has(`v:${v.id}`));

  // 2.15: grouped by floor (from the house plan) – rooms and Verbünde under their floor's name
  const floors = (house?.floors ?? []).filter((f) => Object.keys(f.rooms ?? {}).length);
  const floorOf = {};
  floors.forEach((f, i) => Object.keys(f.rooms).forEach((u) => { floorOf[u] ??= i; }));
  const sections = floors.map((f) => ({ id: f.id, name: f.name, items: [] }));
  const rest = { id: 'rest', name: floors.length ? 'Weitere Räume' : '', items: [] };
  for (const v of others) {
    const i = floorOf[v.coordinator] ?? v.members.map((u) => floorOf[u]).find((x) => x !== undefined);
    (i !== undefined ? sections[i] : rest).items.push({ verbund: v });
  }
  for (const sp of singles) (floorOf[sp.uid] !== undefined ? sections[floorOf[sp.uid]] : rest).items.push({ sp });
  // 2.16: in every floor – playing rooms first, then A–Z (Verbünde and single rooms mixed)
  const playingUid = (u) => groupNow(byId[speakers.find((s) => s.uid === u)?.group], state).playing;
  const info = (it) => (it.verbund
    ? { name: it.verbund.name, playing: playingUid(it.verbund.coordinator) }
    : { name: it.sp.name, playing: playingUid(it.sp.uid) });
  for (const sec of [...sections, rest]) sec.items = byPlaying(sec.items, info);
  const shown = [...sections, rest].filter((s) => s.items.length);

  if (!speakers.length) {
    return (
      <div className="surface rounded-3xl p-6 text-center text-white/60">
        <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />
        Suche Sonos-Lautsprecher im Netzwerk …
        <p className="mt-2 text-xs text-white/40">Tipp: feste IPs unter <code>static_speaker_ips</code> eintragen, falls die Suche scheitert.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {active && (
        <GroupCard group={active} state={state} command={command} onError={onError}
          onSettings={setSettingsFor} onEditVerbund={setEditor} />
      )}

      <VerbundSuggestions speakers={speakers} scenes={scenes} house={house} command={command} onError={onError}
        onEdit={(s) => setEditor({ suggestion: s })} />

      <ScenesBar scenes={scenes} speakers={speakers} hasActive={!!active} command={command} onError={onError} />

      {!shown.length && (
        <p className="px-1 py-2 text-center text-sm text-white/55">Alle Räume sind in deiner Gruppe.</p>
      )}
      {shown.map((sec) => (
        <section key={sec.id} className="flex flex-col gap-3" aria-label={sec.name || 'Räume'}>
          {sec.name && (
            <h3 className="mt-2 flex items-baseline justify-between px-1">
              <span className="text-xs font-semibold uppercase tracking-widest text-white/60">{sec.name}</span>
              <span className="text-xs tabular-nums text-white/65">
                {sec.items.length} {sec.items.length === 1 ? 'Raum' : 'Räume'}
              </span>
            </h3>
          )}
          <div className={`grid grid-flow-row-dense grid-cols-1 gap-3 ${narrow ? '' : 'md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2'}`}>
            {sec.items.map(({ verbund: v, sp }) => (v ? (
              <div key={v.id} className={narrow ? '' : 'md:col-span-2 lg:col-span-1 xl:col-span-2'}>
                <VerbundCard verbund={v} speakers={speakers} groups={groups} active={active} state={state}
                  command={command} onError={onError} onEdit={setEditor} onSettings={(x) => setSettingsFor(x.uid)} />
              </div>
            ) : (
              <RoomCard
                key={sp.uid}
                speaker={sp}
                group={byId[sp.group]}
                now={groupNow(byId[sp.group], state)}
                inActive={!!active?.members.includes(sp.uid) || !!active?.linked?.includes(sp.uid)}
                soloActive={(active?.members.length ?? 0) <= 1 && !active?.linked?.includes(sp.uid)}
                activeGroupId={active?.id}
                link={linkOf(sp.uid, state)}
                command={command}
                onError={onError}
                onSettings={(s) => setSettingsFor(s.uid)}
              />
            )))}
          </div>
        </section>
      ))}

      <button type="button" onClick={() => setEditor('new')}
        className="chip justify-center border border-dashed border-white/20 py-3 text-sm text-white/60 transition hover:bg-white/5">
        <Plus size={16} /> Verbund erstellen (mehrere Räume = ein fester Raum)
      </button>

      <RoomSheet open={!!settingsFor} speaker={speakers.find((s) => s.uid === settingsFor)}
        onClose={() => setSettingsFor(null)} command={command} onError={onError} />
      <VerbundEditor open={!!editor}
        verbund={editor?.suggestion ? editor.suggestion.verbund : editor && editor !== 'new' ? editor : null}
        preset={editor?.suggestion ?? null}
        onClose={() => setEditor(null)} speakers={[...speakers].sort((a, b) => a.name.localeCompare(b.name, 'de'))}
        scenes={scenes} casts={state?.casts} command={command} onError={onError} />
    </div>
  );
}
