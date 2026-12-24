// 3.0: one view of the house. Every room – a single speaker, a Verbund, a room of the other Sonos system –
// becomes the same kind of object, so every list in the app can show it with the same row.
import { linkOf } from '../components/Controls.jsx';
import { groupNow } from './groups.js';
import { addGroup, groupUnits, removeUnit, unitOf } from './myroom.js';

const byName = (a, b) => a.name.localeCompare(b.name, 'de');

/** All rooms of the house: [{key, name, uid, verbund, speaker, group, now, volume, muted, inMine, chef, mine, link, tv, offline}] */
export function allRooms(state) {
  const speakers = state?.speakers ?? [];
  const groups = state?.groups ?? [];
  const verbuende = (state?.scenes ?? []).filter((s) => s.verbund);
  const mineGroup = groups.find((g) => g.id === state?.active_group) ?? null;
  const mineKeys = new Set(groupUnits(mineGroup, state).map((u) => u.key));
  const myUnit = state?.my_room ? unitOf(state.my_room, state) : null;
  const sp = (uid) => speakers.find((s) => s.uid === uid);
  const out = [];
  const used = new Set();
  const add = (key, name, uid, members, verbund) => {
    const speaker = sp(uid);
    const group = groups.find((g) => g.id === speaker?.group) ?? null;
    const link = linkOf(uid, state);
    const linked = Boolean(link && mineGroup && link.group === mineGroup.id);
    // a room of the other Sonos system playing along: its light is on when mine plays
    const now = linked ? (link.status === 'playing' ? groupNow(mineGroup, state) : { playing: false, paused: false, title: '', artist: '', cover: '' }) : groupNow(group, state);
    out.push({
      key, name, uid, verbund, speaker, group, members, link,
      now,
      tv: Boolean(group?.track?.tv), // its TV plays: the room stays as it is
      volume: verbund ? verbund.volume ?? 0 : speaker?.volume ?? 0,
      muted: members.length > 0 && members.every((m) => m.muted),
      inMine: mineKeys.has(key) || linked,
      linked,
      chef: Boolean(group && members.some((m) => m.uid === group.id)),
      mine: myUnit ? myUnit.key === key : false,
      shared: groupUnits(group, state).length > 1,
      offline: speaker ? speaker.reachable === false : true,
    });
  };
  for (const v of verbuende) {
    const members = v.members.map(sp).filter(Boolean);
    if (!members.length) continue;
    // a member playing along somewhere else on its own (Kitchen 3 with the living room) is a room of its own right now
    const main = members.find((m) => m.uid === v.coordinator) ?? members[0];
    members.forEach((m) => used.add(m.uid));
    add(`v:${v.id}`, v.name, main.uid, members, v);
    for (const m of members) {
      const g = groups.find((x) => x.id === m.group);
      if (m.group !== main.group && (g?.members.length ?? 0) > 1) add(m.uid, m.name, m.uid, [m], null);
    }
  }
  for (const s of speakers) if (!used.has(s.uid)) add(s.uid, s.name, s.uid, [s], null);
  return out.sort(byName);
}

/** Commands on a room, whatever kind it is. */
export function roomActions(command, state) {
  const target = state?.active_group;
  const volume = (r, v, phase) => (r.verbund
    ? command('scene_volume', { id: r.verbund.id, volume: v, phase })
    : command('speaker_volume', { uid: r.uid, volume: v }));
  const join = (r) => (r.verbund
    ? command('attach_scene', { id: r.verbund.id, uid: target })
    : command('set_member', { coordinator: target, uid: r.uid, member: true }));
  const leave = (r) => (r.linked
    ? command('set_member', { coordinator: target, uid: r.uid, member: false })
    : removeUnit(command, r.group, { key: r.key, uid: r.uid, chef: r.chef }, state));
  return {
    volume,
    join,
    leave,
    joinGroup: (r) => addGroup(command, target, r.group, state),
    mute: (r) => Promise.all(r.members.map((m) => command('speaker_mute', { uid: m.uid, mute: !r.muted }))),
    toggle: (r) => command('transport', { action: r.now.playing ? 'pause' : 'play', uid: r.group?.id ?? r.uid }),
    control: (r) => command('activate_group', { uid: r.uid }),
    /**
     * "Musik mitnehmen": the music of my group moves into room `r` and stops everywhere else.
     * The new room joins first, then the others leave, the leading room last – Sonos hands the music on.
     */
    async moveHere(r) {
      const from = state.groups.find((g) => g.id === target);
      const others = groupUnits(from, state).filter((u) => u.key !== r.key);
      if (!r.inMine) await join(r);
      for (const x of allRooms(state).filter((x) => x.linked && x.key !== r.key)) await leave(x);
      for (const u of [...others.filter((x) => !x.chef), ...others.filter((x) => x.chef)]) {
        await removeUnit(command, from, u, state); // one after the other: Sonos regroups step by step
      }
      await command('activate_group', { uid: r.uid });
    },
  };
}

/** Can the music of my group move into this room? */
export function canMoveHere(r, state) {
  const from = state?.groups?.find((g) => g.id === state.active_group);
  const now = groupNow(from, state);
  if (!(now.playing || now.paused) || r.offline || r.tv) return false;
  const lead = state.speakers.find((s) => s.uid === from.id);
  if (lead?.household && r.speaker?.household && lead.household !== r.speaker.household) return false; // S1 and S2 cannot be grouped
  const units = groupUnits(from, state);
  return !(units.length === 1 && units[0].key === r.key);
}
