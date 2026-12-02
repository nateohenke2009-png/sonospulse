// 2.12: every device controls its own room. The room is remembered on this device only
// (laptop = Bad, phone = Wohnzimmer); picking a room no longer moves any music.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { setDeviceRoom, setDeviceSolo } from './api.js';
import { groupNow } from './groups.js';

const KEY = 'sonospulse.room';
const EMPTY_QUEUE = { active: false, index: -1, repeat: 'off', shuffle: false, items: [] };

function load() {
  try { return localStorage.getItem(KEY) || null; } catch { return null; }
}

function save(uid) {
  try { localStorage.setItem(KEY, uid); } catch { /* private mode */ }
}

/** Rooms of a group as the user sees them: a Verbund is one room. Chef (coordinator) first. */
export function groupUnits(g, state) {
  if (!g) return [];
  const speakers = state?.speakers ?? [];
  const verbuende = (state?.scenes ?? []).filter((s) => s.verbund);
  const units = [];
  const seen = new Set();
  for (const uid of g.members ?? []) {
    const v = verbuende.find((x) => x.members.includes(uid));
    const key = v ? `v:${v.id}` : uid;
    if (seen.has(key)) continue;
    seen.add(key);
    const members = v ? v.members.filter((m) => g.members.includes(m)) : [uid];
    units.push({
      key,
      uid: v ? (members.includes(g.id) ? g.id : members[0]) : uid,
      name: v ? v.name : speakers.find((s) => s.uid === uid)?.name ?? uid,
      chef: members.includes(g.id),
    });
  }
  return units.sort((a, b) => b.chef - a.chef);
}

/** The unit (room / Verbund) a speaker belongs to inside its group. */
export function unitOf(uid, state) {
  const g = state?.groups?.find((x) => x.members?.includes(uid));
  const units = groupUnits(g, state);
  const verbund = (state?.scenes ?? []).find((s) => s.verbund && s.members.includes(uid));
  return units.find((u) => u.uid === uid || (verbund && u.key === `v:${verbund.id}`)) ?? null;
}

export function useMyRoom(state, command) {
  const [saved, setSaved] = useState(load);
  const speakers = state?.speakers ?? [];
  const known = saved && speakers.some((s) => s.uid === saved);
  const myUid = known ? saved : state?.active_speaker ?? state?.active_group ?? null;
  setDeviceRoom(myUid);
  const myGroup = state?.groups?.find((g) => g.members?.includes(myUid)) ?? null;

  // 2.12.1: "Nur hier" – only for the Chef of a group with other rooms; everybody else plays alone anyway
  const [soloWanted, setSolo] = useState(false);
  const soloable = Boolean(myGroup && groupUnits(myGroup, state).length > 1 && unitOf(myUid, state)?.chef);
  const solo = soloWanted && soloable;
  setDeviceSolo(solo);
  useEffect(() => { if (soloWanted && !soloable) setSolo(false); }, [soloWanted, soloable]);

  const mark = useCallback((uid) => {
    if (!uid) return;
    save(uid);
    setDeviceRoom(uid);
    setSaved(uid);
    setSolo(false);
  }, []);

  // the whole app keeps reading state.active_group / now_playing / queue – they now mean "this device's room"
  const myState = useMemo(() => {
    if (!state || !myGroup) return state;
    const view = state.views?.[myGroup.id];
    return {
      ...state,
      active_group: myGroup.id,
      my_room: myUid,
      now_playing: view ? view.now_playing : state.now_playing,
      queue: view ? view.queue ?? EMPTY_QUEUE : state.queue,
    };
  }, [state, myGroup, myUid]);

  const cmd = useCallback(async (action, args = {}) => {
    if (action === 'activate_group') {
      mark(args.uid);
      return null;
    }
    if (action === 'apply_scene' && !confirmScene(args.id, state, myGroup)) return null;
    const withRoom = ['transport', 'sleep_start', 'group_all', 'attach_scene', 'play_favorite'];
    if (action === 'play_favorite' && !args.uid && myUid) return command(action, { ...args, uid: myUid, solo });
    if (withRoom.includes(action) && !args.uid && myUid) return command(action, { ...args, uid: myUid });
    if (action === 'sleep_cancel' && !args.uid && myGroup) return command(action, { ...args, uid: myGroup.id });
    return command(action, args);
  }, [command, mark, myUid, myGroup, state, solo]);

  return { myUid, myGroup, myState, mark, cmd, solo, soloable, setSolo };
}

// A scene takes its rooms. When one of them plays other music right now (somebody else listens there),
// ask first instead of silently taking the room away.
function confirmScene(id, state, myGroup) {
  const sc = state?.scenes?.find((s) => s.id === id);
  if (!sc) return true;
  const busy = [];
  for (const g of state?.groups ?? []) {
    if (g.id === myGroup?.id || !g.members.some((u) => sc.members.includes(u))) continue;
    if (g.members.every((u) => sc.members.includes(u)) && g.members.length === sc.members.length) continue;
    const now = groupNow(g, state);
    if (now.playing) busy.push(`„${g.name}“ spielt gerade${now.title ? ` „${now.title}“` : ' Musik'}`);
  }
  if (!busy.length) return true;
  return window.confirm(`${busy.join('\n')}.\n\nTrotzdem die Szene „${sc.name}“ starten? Diese Räume spielen dann mit.`);
}
