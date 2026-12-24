// 3.0: "Wo spielt die Musik?" – the one place for rooms. The same list is the sheet behind the room button
// of the player, the rooms part of the big player and the lower half of the house page.
import { useState } from 'react';
import { bondChips, linkText, Sheet, Toggle } from './Controls.jsx';
import CastMember from './CastMember.jsx';
import { Check, Chevron, Close, Crown, Gear, Minus, Muted, Pause, Play, Plus, Rooms, Target, Unlink, Volume, Walk } from './Icons.jsx';
import RoomSheet from './RoomSheet.jsx';
import VerbundEditor from './VerbundEditor.jsx';
import VolumeSlider from './VolumeSlider.jsx';
import { ActionRow, Cover, Lamp, Spinner } from './ui.jsx';
import { groupUnits, unitOf } from '../lib/myroom.js';
import { allRooms, canMoveHere, roomActions } from '../lib/rooms.js';

/** One short line under a room's name. */
function status(r) {
  if (r.offline) return 'Nicht erreichbar';
  if (r.linked) return linkText(r.link);
  if (r.tv) return 'Fernseher läuft';
  const { now } = r;
  if (now.title && (now.playing || now.paused)) return `${now.paused ? 'Pause · ' : ''}${now.title}${now.artist ? ` · ${now.artist}` : ''}`;
  return r.muted ? 'Stumm' : ''; // a dark window says it already
}

function useBusy(onError) {
  const [busy, setBusy] = useState(null);
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  return [busy, run];
}

/** A room that plays with mine: name, slider, take out. */
function TogetherRow({ r, busy, alone, onOpen, onLeave, onVolume }) {
  return (
    <li className="flex items-center gap-3">
      <button type="button" onClick={onOpen} className="flex min-h-[52px] w-[7.5rem] shrink-0 items-center gap-2 text-left sm:w-40">
        <span className={`min-w-0 truncate text-row font-semibold ${r.muted ? 'text-fg-2' : ''}`}>{r.name}</span>
        {r.muted && <Muted size={16} className="shrink-0 text-fg-2" />}
      </button>
      {r.tv ? <span className="min-w-0 flex-1 truncate text-body text-fg-2">Fernseher läuft</span> : (
        <>
          <VolumeSlider value={r.volume} label={`Lautstärke ${r.name}`} onChange={onVolume} />
          <span className="w-7 shrink-0 text-right text-body tabular-nums text-fg-2">{r.volume}</span>
        </>
      )}
      {!alone && (
        <button type="button" aria-label={`${r.name} herausnehmen`} disabled={Boolean(busy)} onClick={onLeave}
          className="btn-icon -mr-3 h-11 w-11 text-fg-2">{busy === r.key ? <Spinner /> : <Close size={18} />}</button>
      )}
    </li>
  );
}

/** A room that does its own thing: lamp, name, what plays there. Tap = everything about it, + = play along. */
function OtherRow({ r, busy, onOpen, onJoin }) {
  return (
    <li className="flex items-center">
      <button type="button" onClick={onOpen} className={`row min-h-[52px] min-w-0 flex-1 ${r.offline ? 'opacity-60' : ''}`}>
        <Lamp on={r.now.playing} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-row font-semibold">{r.name}</span>
          {status(r) && <span className="block truncate text-meta text-fg-2">{status(r)}</span>}
        </span>
      </button>
      {!r.offline && !r.tv && (
        <button type="button" aria-label={`${r.name} dazuschalten`} disabled={Boolean(busy)} onClick={onJoin}
          className="btn-icon -mr-3 h-11 w-11">{busy === r.key ? <Spinner /> : <Plus size={22} />}</button>
      )}
    </li>
  );
}

/** Everything about one room. The daily things are buttons, the rare ones are at the end. */
function RoomDetail({ room, state, command, onError, onClose, onDone, onSettings, onEditVerbund }) {
  const [busy, run] = useBusy(onError);
  const [parts, setParts] = useState(false);
  if (!room) return null;
  const act = roomActions(command, state);
  const { now } = room;
  const myRoom = allRooms(state).find((x) => x.mine);
  const group = state.groups.find((g) => g.id === state.active_group);
  const has = !room.tv && now.title && (now.playing || now.paused);
  const go = (key, fn) => run(key, async () => { await fn(); onDone(); });
  const casts = room.verbund ? (state?.casts?.devices ?? []).filter((d) => d.verbund === room.verbund.id) : [];
  const chips = room.members.length === 1 ? bondChips(room.speaker) : [];
  const shiftLink = (d) => run('offset', () => command('link_offset', { uid: room.link.guest, offset_ms: (room.link.offset_ms ?? 0) + d }));
  return (
    <Sheet open onClose={onClose} title={room.name}>
      {room.tv && <p className="mb-2 text-body text-fg-2">Fernseher läuft. Musik geht hier wieder, sobald er aus ist.</p>}
      {has && (
        <div className="mb-2 flex items-center gap-3">
          <Cover src={now.cover} size="h-14 w-14" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-row font-semibold">{now.title}</div>
            <div className="truncate text-meta text-fg-2">{now.artist}</div>
          </div>
          <button type="button" aria-label={now.playing ? 'Pause' : 'Weiterspielen'} disabled={busy === 'toggle'} onClick={() => run('toggle', () => act.toggle(room))}
            className="btn-icon h-12 w-12 bg-fg text-page hover:bg-fg/85">
            {busy === 'toggle' ? <Spinner /> : now.playing ? <Pause size={22} /> : <Play size={22} />}
          </button>
        </div>
      )}
      <div className="mb-3 flex items-center gap-3">
        <button type="button" aria-label={room.muted ? 'Ton an' : 'Stumm schalten'} onClick={() => act.mute(room).catch(onError)} className={`btn-icon -ml-3 h-11 w-11 ${room.muted ? 'bg-fill-2' : 'text-fg-2'}`}>
          {room.muted ? <Muted /> : <Volume />}
        </button>
        <VolumeSlider large value={room.volume} label={`Lautstärke ${room.name}`} onChange={(v, phase) => act.volume(room, v, phase).catch(onError)} />
        <span className="w-8 text-right text-row font-semibold tabular-nums">{room.volume}</span>
      </div>

      <div className="border-t border-line pt-1">
        {canMoveHere(room, state) && (
          <ActionRow icon={<Walk />} busy={busy === 'move'} disabled={Boolean(busy)} onClick={() => go('move', () => act.moveHere(room))}
            hint="Alle anderen Räume dieser Gruppe werden still">Musik hierher mitnehmen</ActionRow>
        )}
        {!room.inMine && !room.offline && !room.tv && group && (
          <ActionRow icon={<Plus size={20} />} busy={busy === 'join'} disabled={Boolean(busy)} onClick={() => go('join', () => act.join(room))}>
            Mit {myRoom?.name ?? group.name} zusammen spielen
          </ActionRow>
        )}
        {!room.mine && !room.offline && (
          <ActionRow icon={<Target size={20} />} onClick={() => go('control', () => act.control(room))} hint="Neue Musik startet dann hier">{room.name} mit diesem Gerät steuern</ActionRow>
        )}
        {room.inMine && room.shared && !room.chef && !room.linked && (
          <ActionRow icon={<Crown size={20} />} busy={busy === 'chef'} disabled={Boolean(busy)} onClick={() => go('chef', () => command('make_chef', { uid: room.uid }))}
            hint="Neue Musik von hier läuft in allen Räumen">Zum führenden Raum machen</ActionRow>
        )}
        {(room.inMine ? room.shared || room.linked : false) && (
          <ActionRow icon={<Minus size={20} />} busy={busy === 'leave'} disabled={Boolean(busy)} onClick={() => go('leave', () => act.leave(room))}>Aus der Gruppe nehmen</ActionRow>
        )}
        {room.link && room.linked && room.link.status !== 'tv' && (
          <div className="flex min-h-[52px] items-center gap-3">
            <span className="w-6" />
            <span className="flex-1 text-row font-semibold">Gleichlauf</span>
            <button type="button" className="btn-icon h-11 w-11 bg-fill" aria-label="Früher" disabled={Boolean(busy)} onClick={() => shiftLink(-50)}><Minus /></button>
            <span className="w-16 text-center text-body tabular-nums">{room.link.offset_ms > 0 ? '+' : ''}{room.link.offset_ms ?? 0} ms</span>
            <button type="button" className="btn-icon h-11 w-11 bg-fill" aria-label="Später" disabled={Boolean(busy)} onClick={() => shiftLink(50)}><Plus /></button>
          </div>
        )}
        {(room.members.length > 1 || casts.length > 0) && (
          <>
            <ActionRow icon={<Rooms size={20} />} aria-expanded={parts} onClick={() => setParts((v) => !v)}
              right={<Chevron size={18} className={`text-fg-2 transition-transform ${parts ? 'rotate-180' : ''}`} />}>
              Einzelne Lautsprecher
            </ActionRow>
            {parts && (
              <div className="animate-in pb-2 pl-9">
                {room.members.map((m) => (
                  <div key={m.uid} className="flex items-center gap-3">
                    <button type="button" onClick={() => onSettings(m.uid)} className="flex min-h-[48px] w-32 shrink-0 items-center text-left text-body font-semibold"><span className="truncate">{m.name}</span></button>
                    <VolumeSlider value={m.volume} label={`Lautstärke ${m.name}`} onChange={(v) => command('speaker_volume', { uid: m.uid, volume: v }).catch(onError)} />
                    <span className="w-7 text-right text-body tabular-nums text-fg-2">{m.volume}</span>
                  </div>
                ))}
                {casts.map((d) => <CastMember key={d.entity} device={d} verbund={room.verbund} sonosName={room.speaker?.name ?? 'Sonos'} command={command} onError={onError} />)}
              </div>
            )}
          </>
        )}
        {room.verbund
          ? <ActionRow icon={<Gear size={20} />} onClick={() => onEditVerbund(room.verbund)}>Verbund bearbeiten</ActionRow>
          : <ActionRow icon={<Gear size={20} />} onClick={() => onSettings(room.uid)} hint={chips.join(' · ') || undefined}>Klang und Name</ActionRow>}
      </div>
    </Sheet>
  );
}

/**
 * The rooms. First what plays together with mine, then all others (by floor on the house page).
 * `floors`: [{name, uids}] groups the other rooms by floor.
 */
export default function RoomList({ state, command, onError, solo = false, setSolo, floors = null, onDone = () => {} }) {
  const [detail, setDetail] = useState(null); // key of the opened room
  const [settings, setSettings] = useState(null); // speaker uid
  const [editor, setEditor] = useState(null); // Verbund
  const [busy, run] = useBusy(onError);
  const speakers = state?.speakers ?? [];
  const group = state?.groups?.find((g) => g.id === state?.active_group);
  if (!speakers.length) {
    return <p className="flex items-center gap-3 py-6 text-body text-fg-2"><Spinner /> Suche Lautsprecher im Netzwerk …</p>;
  }
  const rooms = allRooms(state);
  const act = roomActions(command, state);
  // the leading room first – new music from it runs everywhere
  const mine = rooms.filter((r) => r.inMine).sort((a, b) => (b.group?.id === group?.id && b.chef) - (a.group?.id === group?.id && a.chef));
  const others = rooms.filter((r) => !r.inMine);
  const playingFirst = (list) => [...list].sort((a, b) => b.now.playing - a.now.playing);
  const together = mine.length > 1;
  const myUnit = state?.my_room ? unitOf(state.my_room, state) : null;
  const guest = together && myUnit && !myUnit.chef && groupUnits(group, state).length > 1;
  const left = new Set(others.map((r) => r.key));
  const sections = floors
    ? [...floors.map((f) => ({ name: f.name, rooms: others.filter((r) => left.has(r.key) && r.members.some((m) => f.uids.includes(m.uid)) && left.delete(r.key)) })),
      { name: 'Weitere Räume', rooms: others.filter((r) => left.has(r.key)) }].filter((s) => s.rooms.length)
    : others.length ? [{ name: 'Andere Räume', rooms: others }] : [];
  const openRoom = rooms.find((r) => r.key === detail);

  return (
    <div>
      {group && (
        <section className="mb-7">
          <div className="flex items-center gap-3">
            <button type="button" aria-label={group.muted ? 'Ton an' : 'Stumm schalten'} onClick={() => command('group_mute', { coordinator: group.id, mute: !group.muted }).catch(onError)}
              className={`btn-icon -ml-3 h-11 w-11 ${group.muted ? 'bg-fill-2' : 'text-fg-2'}`}>
              {group.muted ? <Muted /> : <Volume />}
            </button>
            <VolumeSlider large value={group.volume} label={together ? 'Lautstärke aller Räume' : `Lautstärke ${group.name}`}
              onChange={(v, phase) => command('group_volume', { coordinator: group.id, volume: v, phase }).catch(onError)} />
            <span className="w-8 text-right text-row font-semibold tabular-nums">{group.volume}</span>
          </div>
          {together ? (
            <ul className="mt-1" aria-label="Spielen zusammen">
              {mine.map((r) => (
                <TogetherRow key={r.key} r={r} busy={busy} onOpen={() => setDetail(r.key)}
                  onLeave={() => run(r.key, () => act.leave(r))} onVolume={(v, phase) => act.volume(r, v, phase).catch(onError)} />
              ))}
            </ul>
          ) : mine[0] && (
            <ul><li><button type="button" onClick={() => setDetail(mine[0].key)} className="row">
              <Lamp on={mine[0].now.playing} />
              <span className="min-w-0 flex-1"><span className="block truncate text-row font-semibold">{mine[0].name}</span>
                {status(mine[0]) && <span className="block truncate text-meta text-fg-2">{status(mine[0])}</span>}</span>
              <Check size={20} aria-label="Dein Raum" />
            </button></li></ul>
          )}
          {setSolo && together && myUnit?.chef && (
            <Toggle label={`Neue Musik nur hier: ${myUnit.name}`} hint="Die anderen spielen ohne dich weiter" checked={solo} onChange={setSolo} />
          )}
          {guest && <p className="mt-2 text-meta text-fg-2">Neue Musik startet nur hier: {myUnit.name}</p>}
        </section>
      )}

      {sections.map((s) => (
        <section key={s.name} className="mb-7">
          {s.name && <h3 className="label mb-1">{s.name}</h3>}
          <ul>
            {playingFirst(s.rooms).map((r) => (
              <OtherRow key={r.key} r={r} busy={busy} onOpen={() => setDetail(r.key)} onJoin={() => run(r.key, () => act.join(r))} />
            ))}
          </ul>
        </section>
      ))}

      <div className="flex flex-wrap gap-2">
        {others.some((r) => !r.offline && !r.tv) && (
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => run('all', () => command('group_all'))}>{busy === 'all' ? <Spinner /> : <Plus />} Überall spielen</button>
        )}
        {together && (
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => run('none', () => command('ungroup_all'))}>{busy === 'none' ? <Spinner /> : <Unlink />} Alle trennen</button>
        )}
      </div>

      <RoomDetail room={openRoom} state={state} command={command} onError={onError} onClose={() => setDetail(null)}
        onDone={() => { setDetail(null); onDone(); }} onSettings={setSettings} onEditVerbund={setEditor} />
      <RoomSheet open={Boolean(settings)} speaker={speakers.find((s) => s.uid === settings)} onClose={() => setSettings(null)} command={command} onError={onError} />
      <VerbundEditor open={Boolean(editor)} verbund={editor} preset={null} onClose={() => setEditor(null)}
        speakers={[...speakers].sort((a, b) => a.name.localeCompare(b.name, 'de'))} scenes={state?.scenes ?? []} casts={state?.casts} command={command} onError={onError} />
    </div>
  );
}

/** The sheet behind the room button of the player. */
export function RoomPicker({ open, onClose, state, ...rest }) {
  const group = state?.groups?.find((g) => g.id === state?.active_group);
  return (
    <Sheet open={open} onClose={onClose} title={group?.name ?? 'Räume'}>
      <RoomList state={state} {...rest} />
    </Sheet>
  );
}

