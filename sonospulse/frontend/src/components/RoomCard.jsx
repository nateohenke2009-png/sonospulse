import { useState } from 'react';
import { Check, Muted, Plus, Target, Volume } from './Icons.jsx';
import VolumeSlider from './VolumeSlider.jsx';

export default function RoomCard({ speaker, group, inActive, activeGroupId, soloActive, command, onError }) {
  const [busy, setBusy] = useState(false);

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

  const playingElsewhere = !inActive && group?.transport === 'PLAYING' && group?.track?.title;
  let status = 'Frei';
  if (inActive) status = speaker.is_coordinator ? 'Koordinator der Gruppe' : 'In der aktiven Gruppe';
  else if (group && group.members.length > 1) status = `Gruppe „${group.name}“`;
  if (playingElsewhere) status = `Spielt: ${group.track.title}`;

  return (
    <div
      className={`rounded-3xl p-4 transition-all duration-300 ease-soft ${
        inActive ? 'bg-white/[0.11] ring-1 ring-accent/50 shadow-lg shadow-black/20' : 'glass'
      } ${speaker.reachable ? '' : 'opacity-50'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold">{speaker.name}</div>
          <div className={`truncate text-sm ${inActive ? 'text-accent' : 'text-white/50'}`}>{status}</div>
        </div>
        <button
          type="button"
          onClick={toggle}
          disabled={busy || !activeGroupId || (inActive && soloActive)}
          className={`chip shrink-0 px-4 py-2 text-sm transition active:scale-95 disabled:opacity-40 ${
            inActive ? 'bg-accent text-black shadow-md shadow-accent/30' : 'bg-white/10 text-white ring-1 ring-white/15 hover:bg-white/15'
          }`}
        >
          {busy ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : inActive ? <Check size={16} /> : <Plus size={16} />}
          {inActive ? 'Dabei' : 'Dazuschalten'}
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

      {!inActive && group && (
        <button
          type="button"
          onClick={() => command('activate_group', { uid: speaker.uid }).catch(onError)}
          className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-white/45 transition hover:text-white/80"
        >
          <Target size={14} /> Diese Gruppe steuern
        </button>
      )}
    </div>
  );
}
