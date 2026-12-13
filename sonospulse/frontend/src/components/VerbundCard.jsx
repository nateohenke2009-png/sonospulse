import { useState } from 'react';
import { Check, Chevron, Muted, Plus, Target, Volume } from './Icons.jsx';
import CastMember from './CastMember.jsx';
import { otherSystem } from './Controls.jsx';
import RoomCard from './RoomCard.jsx';
import VolumeSlider from './VolumeSlider.jsx';
import { groupNow } from '../lib/groups.js';
import { groupUnits } from '../lib/myroom.js';

// A Verbund shown as ONE room: one slider (proportional over its members), expandable details.
export default function VerbundCard({ verbund, speakers, groups, active, state, command, onError, onEdit, onSettings }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const members = verbund.members.map((u) => speakers.find((s) => s.uid === u)).filter(Boolean);
  const activeMembers = new Set(active?.members ?? []);
  const inActive = members.length > 0 && members.every((m) => activeMembers.has(m.uid));
  const isOwn = !!active && verbund.members.includes(active.id); // active group is led by this Verbund
  // 2.29: the Verbund belongs to another Sonos system than the active group (S1 / S2) – it cannot join
  const apart = !inActive && otherSystem(members[0], speakers.find((s) => s.uid === active?.id));
  const allMuted = members.length > 0 && members.every((m) => m.muted);
  const together = new Set(members.map((m) => m.group)).size <= 1;
  // 2.16: the group of the Verbund's main room tells what plays (not the first member's)
  const main = members.find((m) => m.uid === verbund.coordinator) ?? members[0];
  const mainGroup = groups.find((g) => g.id === main?.group);
  const now = groupNow(mainGroup, state);
  // rooms of this Verbund that play along in another group right now (e.g. Kitchen 3 with the living room)
  const away = members.filter((m) => m.group !== main?.group && groups.find((g) => g.id === m.group)?.members.length > 1);
  // other rooms in the group this Verbund leads – by room name (a Verbund once), never its own speakers
  const leads = !!mainGroup && verbund.members.includes(mainGroup.id);
  const guests = leads ? groupUnits(mainGroup, state).filter((u) => u.key !== `v:${verbund.id}`).map((u) => u.name) : [];

  const run = async (action) => {
    setBusy(true);
    try { await command(action, { id: verbund.id }); } catch (e) { onError(e); } finally { setBusy(false); }
  };

  // 2.24: Google Cast speakers (Nest Mini) playing along in this Verbund
  const casts = (state?.casts?.devices ?? []).filter((d) => d.verbund === verbund.id);
  const mainName = main?.name ?? 'Sonos';

  // 2.16: plain words – an idle Verbund that is not joined yet is normal (it joins when music starts)
  let status = together ? `${members.length} Räume verbunden` : `${members.length} Räume · verbinden sich beim Abspielen`;
  if (casts.length) status = [...members.map((m) => m.name), ...casts.map((c) => c.name)].join(' + ');
  if (away.length) status = `${away.map((m) => m.name).join(', ')} ${away.length > 1 ? 'spielen' : 'spielt'} gerade woanders mit`;
  if (isOwn) status = 'Dein Raum';
  else if (inActive) status = `Spielt mit in „${active?.name}“`;
  if (now.playing && now.title && !isOwn) status = `Spielt: ${now.title}`;
  if (guests.length) status += ` · mit ${guests.join(', ')}`;

  return (
    <div className={`rounded-3xl p-4 transition-all duration-300 ${
      isOwn || inActive ? 'bg-white/[0.11] ring-1 ring-accent/50 shadow-lg shadow-pure-black/20' : 'surface'}`}>
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={() => onEdit(verbund)} className="min-w-0 truncate py-1 text-left text-lg font-semibold">
          {verbund.name}
        </button>
        {isOwn ? (
          <span className="chip shrink-0 bg-accent px-4 py-2 text-sm text-black"><Check size={16} /> Aktiv</span>
        ) : (
          <button type="button" disabled={busy || !active || apart}
            onClick={() => run(inActive ? 'detach_scene' : 'attach_scene')}
            title={apart ? 'Anderes Sonos-System (S1/S2) – lässt sich nicht mit deiner Gruppe zusammenschalten' : undefined}
            className={`chip shrink-0 px-4 py-2 text-sm transition active:scale-95 disabled:opacity-40 ${
              inActive ? 'bg-accent text-black' : 'bg-white/10 ring-1 ring-white/15'}`}>
            {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              : inActive ? <Check size={16} /> : apart ? null : <Plus size={16} />}
            {inActive ? 'Dabei' : apart ? 'Eigenes System' : 'Dazuschalten'}
          </button>
        )}
      </div>
      {/* 2.16: status on its own full-width line – it was cut off next to the button */}
      <p className={`-mt-1 line-clamp-2 text-sm ${isOwn || inActive ? 'text-accent' : 'text-white/50'}`}>
        <span className="chip mr-1.5 inline-flex -translate-y-px bg-white/10 px-1.5 py-0 align-middle text-[10px] uppercase text-white/60">Verbund</span>
        {status}
      </p>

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
          {casts.length ? 'Lautsprecher & Gleichlauf' : 'Einzelne Räume'} <Chevron size={14} className={`transition ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-3">
          {members.map((sp) => (
            <RoomCard key={sp.uid} compact speaker={sp} group={groups.find((g) => g.id === sp.group)}
              now={groupNow(groups.find((g) => g.id === sp.group), state)}
              inActive={activeMembers.has(sp.uid)} activeGroupId={active?.id}
              activeChef={speakers.find((s) => s.uid === active?.id)}
              soloActive={(active?.members.length ?? 0) <= 1}
              command={command} onError={onError} onSettings={onSettings} />
          ))}
          {casts.map((d) => (
            <CastMember key={d.entity} device={d} verbund={verbund} sonosName={mainName}
              command={command} onError={onError} />
          ))}
        </div>
      )}
    </div>
  );
}
