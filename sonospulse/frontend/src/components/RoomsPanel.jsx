import { useState } from 'react';
import { Link, Muted, Plus, Unlink, Volume } from './Icons.jsx';
import RoomCard from './RoomCard.jsx';
import RoomSheet from './RoomSheet.jsx';
import ScenesBar from './ScenesBar.jsx';
import VerbundCard from './VerbundCard.jsx';
import VerbundEditor from './VerbundEditor.jsx';
import VolumeSlider from './VolumeSlider.jsx';

export default function RoomsPanel({ state, command, onError }) {
  const [busy, setBusy] = useState(null);
  const [settingsFor, setSettingsFor] = useState(null); // speaker uid
  const [editor, setEditor] = useState(null); // null | 'new' | verbund object
  const groups = state?.groups ?? [];
  const speakers = state?.speakers ?? [];
  const scenes = state?.scenes ?? [];
  const verbuende = scenes.filter((s) => s.verbund);
  const inVerbund = new Set(verbuende.flatMap((v) => v.members));
  const active = groups.find((g) => g.id === state?.active_group);
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));

  const singles = speakers
    .filter((s) => !inVerbund.has(s.uid))
    .sort((a, b) => {
      const ia = active?.members.includes(a.uid) ? 0 : 1;
      const ib = active?.members.includes(b.uid) ? 0 : 1;
      return ia - ib || a.name.localeCompare(b.name, 'de');
    });

  const bulk = async (action) => {
    setBusy(action);
    try { await command(action); } catch (e) { onError(e); } finally { setBusy(null); }
  };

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
        <div className="surface rounded-3xl p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-widest text-white/45">{active.members.length > 1 ? 'Deine Gruppe' : 'Dein Raum'} · Lautstärke</div>
              <div className="truncate text-xl font-bold">{active.name}</div>
            </div>
            <span className="text-2xl font-semibold tabular-nums text-white/80">{active.volume}</span>
          </div>
          <div className="mt-1 flex items-center gap-3">
            <button
              type="button"
              aria-label={active.muted ? 'Gruppe Ton an' : 'Gruppe stumm'}
              onClick={() => command('group_mute', { coordinator: active.id, mute: !active.muted }).catch(onError)}
              className={`btn-icon h-12 w-12 shrink-0 ${active.muted ? 'bg-red-500/20 text-red-300' : 'text-white/85'}`}
            >
              {active.muted ? <Muted size={22} /> : <Volume size={22} />}
            </button>
            <VolumeSlider
              large
              value={active.volume}
              label="Gruppen-Lautstärke"
              onChange={(v, phase) => command('group_volume', { coordinator: active.id, volume: v, phase }).catch(onError)}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={!!busy} onClick={() => bulk('group_all')}
              className="chip justify-center bg-white/10 py-2.5 text-sm ring-1 ring-white/10 transition hover:bg-white/15 active:scale-[.98] disabled:opacity-50">
              <Link /> {busy === 'group_all' ? 'Gruppiere …' : 'Alle gruppieren'}
            </button>
            <button type="button" disabled={!!busy} onClick={() => bulk('ungroup_all')}
              className="chip justify-center bg-white/10 py-2.5 text-sm ring-1 ring-white/10 transition hover:bg-white/15 active:scale-[.98] disabled:opacity-50">
              <Unlink /> {busy === 'ungroup_all' ? 'Trenne …' : 'Alle trennen'}
            </button>
          </div>
        </div>
      )}

      <ScenesBar scenes={scenes} speakers={speakers} hasActive={!!active} command={command} onError={onError} />

      {verbuende.map((v) => (
        <VerbundCard key={v.id} verbund={v} speakers={speakers} groups={groups} active={active}
          command={command} onError={onError} onEdit={setEditor} onSettings={(sp) => setSettingsFor(sp.uid)} />
      ))}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        {singles.map((sp) => (
          <RoomCard
            key={sp.uid}
            speaker={sp}
            group={byId[sp.group]}
            inActive={!!active?.members.includes(sp.uid)}
            soloActive={(active?.members.length ?? 0) <= 1}
            activeGroupId={active?.id}
            command={command}
            onError={onError}
            onSettings={(s) => setSettingsFor(s.uid)}
          />
        ))}
      </div>

      <button type="button" onClick={() => setEditor('new')}
        className="chip justify-center border border-dashed border-white/20 py-3 text-sm text-white/60 transition hover:bg-white/5">
        <Plus size={16} /> Verbund erstellen (mehrere Räume = ein fester Raum)
      </button>

      <RoomSheet open={!!settingsFor} speaker={speakers.find((s) => s.uid === settingsFor)}
        onClose={() => setSettingsFor(null)} command={command} onError={onError} />
      <VerbundEditor open={!!editor} verbund={editor && editor !== 'new' ? editor : null}
        onClose={() => setEditor(null)} speakers={[...speakers].sort((a, b) => a.name.localeCompare(b.name, 'de'))}
        scenes={scenes} command={command} onError={onError} />
    </div>
  );
}
