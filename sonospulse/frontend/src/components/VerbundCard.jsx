import { useState } from 'react';
import { Check, Chevron, Muted, Plus, Target, Volume } from './Icons.jsx';
import RoomCard from './RoomCard.jsx';
import VolumeSlider from './VolumeSlider.jsx';

// A Verbund shown as ONE room: one slider (proportional over its members), expandable details.
export default function VerbundCard({ verbund, speakers, groups, active, command, onError, onEdit, onSettings }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const members = verbund.members.map((u) => speakers.find((s) => s.uid === u)).filter(Boolean);
  const activeMembers = new Set(active?.members ?? []);
  const inActive = members.length > 0 && members.every((m) => activeMembers.has(m.uid));
  const isOwn = !!active && verbund.members.includes(active.id); // active group is led by this Verbund
  const allMuted = members.length > 0 && members.every((m) => m.muted);
  const together = new Set(members.map((m) => m.group)).size <= 1;
  const anyGroup = groups.find((g) => g.id === members[0]?.group);
  const playing = anyGroup?.transport === 'PLAYING';

  const run = async (action) => {
    setBusy(true);
    try { await command(action, { id: verbund.id }); } catch (e) { onError(e); } finally { setBusy(false); }
  };

  let status = together ? `${members.length} Räume verbunden` : 'Nicht vollständig verbunden';
  if (isOwn) status = 'Aktiv – wird gesteuert';
  else if (inActive) status = `In der Gruppe „${active?.name}“`;
  if (playing && anyGroup?.track?.title && !isOwn) status = `Spielt: ${anyGroup.track.title}`;

  return (
    <div className={`rounded-3xl p-4 transition-all duration-300 ${
      isOwn || inActive ? 'bg-white/[0.11] ring-1 ring-accent/50 shadow-lg shadow-pure-black/20' : 'surface'}`}>
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={() => onEdit(verbund)} className="min-w-0 text-left">
          <div className="truncate text-lg font-semibold">{verbund.name}</div>
          <div className={`flex items-center gap-1.5 text-sm ${isOwn || inActive ? 'text-accent' : 'text-white/50'}`}>
            <span className="chip shrink-0 bg-white/10 px-1.5 py-0 text-[10px] uppercase text-white/60">Verbund</span>
            <span className="truncate">{status}</span>
          </div>
        </button>
        {isOwn ? (
          <span className="chip shrink-0 bg-accent px-4 py-2 text-sm text-black"><Check size={16} /> Aktiv</span>
        ) : (
          <button type="button" disabled={busy || !active}
            onClick={() => run(inActive ? 'detach_scene' : 'attach_scene')}
            className={`chip shrink-0 px-4 py-2 text-sm transition active:scale-95 disabled:opacity-40 ${
              inActive ? 'bg-accent text-black' : 'bg-white/10 ring-1 ring-white/15'}`}>
            {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              : inActive ? <Check size={16} /> : <Plus size={16} />}
            {inActive ? 'Dabei' : 'Dazuschalten'}
          </button>
        )}
      </div>

      <div className="mt-2 flex items-center gap-3">
        <button type="button" aria-label={allMuted ? 'Ton an' : 'Stumm'}
          onClick={() => Promise.all(members.map((m) => command('speaker_mute', { uid: m.uid, mute: !allMuted }))).catch(onError)}
          className={`btn-icon h-11 w-11 shrink-0 ${allMuted ? 'bg-red-500/20 text-red-300' : 'text-white/80'}`}>
          {allMuted ? <Muted /> : <Volume />}
        </button>
        <VolumeSlider value={verbund.volume} label={`Lautstärke ${verbund.name}`}
          onChange={(v, phase) => command('scene_volume', { id: verbund.id, volume: v, phase }).catch(onError)} />
        <span className="w-9 shrink-0 text-right text-sm tabular-nums text-white/60">{verbund.volume}</span>
      </div>

      <div className="mt-1 flex items-center justify-between">
        {!isOwn ? (
          <button type="button" onClick={() => run('apply_scene')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white/45 transition hover:text-white/80">
            <Target size={14} /> Nur {verbund.name} steuern
          </button>
        ) : <span />}
        <button type="button" onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 text-xs font-medium text-white/45 transition hover:text-white/80">
          Einzelne Räume <Chevron size={14} className={`transition ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-3">
          {members.map((sp) => (
            <RoomCard key={sp.uid} compact speaker={sp} group={groups.find((g) => g.id === sp.group)}
              inActive={activeMembers.has(sp.uid)} activeGroupId={active?.id}
              soloActive={(active?.members.length ?? 0) <= 1}
              command={command} onError={onError} onSettings={onSettings} />
          ))}
        </div>
      )}
    </div>
  );
}
