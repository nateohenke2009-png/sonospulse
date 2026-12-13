import { useState } from 'react';
import { bondChips, otherSystem } from './Controls.jsx';
import { Check, Gear, Muted, Plus, Target, Volume } from './Icons.jsx';
import VolumeSlider from './VolumeSlider.jsx';

export default function RoomCard({
  speaker, group, now, inActive, activeGroupId, soloActive, command, onError, onSettings, compact = false,
  activeChef,
}) {
  const [busy, setBusy] = useState(false);
  // 2.29: S1 and S2 rooms cannot play in one group – the room stays on its own
  const apart = !inActive && otherSystem(speaker, activeChef);

  const toggle = async () => {
    if (!activeGroupId) return;
    setBusy(true);
    try {
      await command('set_member', { coordinator: activeGroupId, uid: speaker.uid, member: !inActive });
    } catch (e) {
      onError(e);
    } finally {
      setTimeout(() => setBusy(false), 600);
    }
  };

  // 2.16: what really plays (not our silent stream / an old title); alone in your group = „Dein Raum“
  const title = now ? (now.playing ? now.title : '') : (group?.transport === 'PLAYING' ? group?.track?.title : '');
  const together = (group?.members.length ?? 1) > 1;
  let status = 'Frei';
  if (inActive) status = !together ? 'Dein Raum' : speaker.is_coordinator ? 'Chef der Gruppe' : 'In deiner Gruppe';
  else if (together) status = `Spielt mit in „${group.name}“`;
  if (!inActive && title) status = `Spielt: ${title}${group.zoneName ? ` · ${group.zoneName}` : ''}`;
  const chips = bondChips(speaker);

  const shell = compact
    ? `rounded-2xl p-3 ${inActive ? 'bg-white/[0.07]' : 'bg-black/20'}`
    : `rounded-3xl p-4 transition-all duration-300 ease-soft ${
      inActive ? 'bg-white/[0.11] ring-1 ring-accent/50 shadow-lg shadow-pure-black/20' : 'surface'}`;

  return (
    <div className={`${shell} ${speaker.reachable ? '' : 'opacity-50'}`}>
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={() => onSettings?.(speaker)} className="group min-w-0 text-left">
          <div className="flex items-center gap-1.5">
            <span className={`truncate font-semibold ${compact ? 'text-base' : 'text-lg'}`}>{speaker.name}</span>
            <Gear size={15} className="shrink-0 text-white/35 transition group-hover:text-white/80" />
          </div>
          <div className={`line-clamp-2 break-words text-sm ${inActive ? 'text-accent' : 'text-white/50'}`}>{status}</div>
          {chips.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {chips.map((c) => (
                <span key={c} className="chip bg-white/10 px-2 py-0.5 text-[10px] text-white/65">{c}</span>
              ))}
            </div>
          )}
        </button>
        <button
          type="button"
          onClick={toggle}
          disabled={busy || !activeGroupId || (inActive && soloActive) || apart}
          title={apart ? 'Anderes Sonos-System (S1/S2) – lässt sich nicht mit deiner Gruppe zusammenschalten' : undefined}
          className={`chip shrink-0 px-4 py-2 text-sm transition active:scale-95 disabled:opacity-40 ${
            inActive ? 'bg-accent text-black shadow-md shadow-accent/30' : 'bg-white/10 text-white ring-1 ring-white/15 hover:bg-white/15'
          }`}
        >
          {busy ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : inActive ? <Check size={16} /> : apart ? null : <Plus size={16} />}
          {inActive ? 'Dabei' : apart ? 'Eigenes System' : 'Dazuschalten'}
        </button>
      </div>

      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          aria-label={speaker.muted ? 'Ton an' : 'Stumm'}
          onClick={() => command('speaker_mute', { uid: speaker.uid, mute: !speaker.muted }).catch(onError)}
          className={`btn-icon h-11 w-11 shrink-0 ${speaker.muted ? 'bg-red-500/20 text-red-300' : 'text-white/80'}`}
        >
          {speaker.muted ? <Muted /> : <Volume />}
        </button>
        <VolumeSlider
          value={speaker.volume}
          label={`Lautstärke ${speaker.name}`}
          onChange={(v) => command('speaker_volume', { uid: speaker.uid, volume: v }).catch(onError)}
        />
        <span className="w-9 shrink-0 text-right text-sm tabular-nums text-white/60">{speaker.volume}</span>
      </div>

      {!inActive && group && !compact && (
        <button
          type="button"
          onClick={() => command('activate_group', { uid: speaker.uid }).catch(onError)}
          className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-white/45 transition hover:text-white/80"
        >
          <Target size={14} /> {together ? 'Diese Gruppe steuern' : 'Hier steuern'}
        </button>
      )}
    </div>
  );
}
