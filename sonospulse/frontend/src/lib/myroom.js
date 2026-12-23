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

/** Rooms of a group as the user sees them: a Verbund is one room. Chef (coordinator) first.
 *  2.16: a Verbund only counts as one room in the group that holds its main room (or all of it) –
 *  a single Verbund room playing along somewhere else (Kitchen 3 with the living room) keeps its own name. */
export function groupUnits(g, state) {
  if (!g) return [];
  const speakers = state?.speakers ?? [];
  const verbuende = (state?.scenes ?? []).filter((s) => s.verbund && verbundHere(s, g, speakers));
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

// the Verbund's main room is in this group – or every reachable room of it is
function verbundHere(v, g, speakers) {
  const members = g.members ?? [];
  const coordKnown = speakers.some((s) => s.uid === v.coordinator && s.reachable !== false);
  if (coordKnown) return members.includes(v.coordinator);
  const live = v.members.filter((u) => speakers.some((s) => s.uid === u && s.reachable !== false));
  return live.length > 0 && live.every((u) => members.includes(u));
}

/** 2.16: a group's name as the user sees it: „Wohnzimmer“, „Wohnzimmer + Kitchen 3“, „Bad + 2“. */
export function groupLabel(g, state) {
  const units = groupUnits(g, state);
  if (!units.length) return g?.name ?? '';
  // 3.0: a room of the other Sonos system playing along counts too – the name says how many rooms one really hears
  const along = (state?.links ?? []).filter((l) => l.group === g.id).map((l) => state.speakers?.find((s) => s.uid === l.guest)?.name).filter(Boolean);
  const names = [...units.map((u) => u.name), ...along];
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} + ${names[1]}`;
  return `${names[0]} + ${names.length - 1}`;
}

/** 2.16: rooms of a Verbund that sit alone, idle, while the Verbund's main room is elsewhere.
 *  They join it as soon as the Verbund plays – shown as part of the Verbund, not as rooms of their own. */
export function isVerbundPart(g, state) {
  if (!g || groupNow(g, state).playing) return false;
  const speakers = state?.speakers ?? [];
  return (state?.scenes ?? []).some((v) => v.verbund
    && g.members.every((u) => v.members.includes(u))
    && !g.members.includes(v.coordinator)
    && speakers.some((s) => s.uid === v.coordinator && s.reachable !== false));
}

/** 2.16: every group carries the name the user knows (Verbund names instead of „Living Room + 5“). */
export function withNames(state) {
  if (!state?.groups) return state;
  return { ...state, groups: state.groups.map((g) => ({ ...g, sonos_name: g.name, name: groupLabel(g, state) })) };
}

const verbundOfUnit = (u, state) => (u.key.startsWith('v:')
  ? (state?.scenes ?? []).find((s) => `v:${s.id}` === u.key) ?? null : null);

/** 2.27: ✕ – take a room (or a whole Verbund) out of group `g`. The Chef leaves too: another room leads,
 *  the music keeps playing there. */
export function removeUnit(command, g, u, state) {
  if (u.chef) return command('leave_group', { uid: u.uid });
  const v = verbundOfUnit(u, state);
  return v ? command('detach_scene', { id: v.id })
    : command('set_member', { coordinator: g.id, uid: u.uid, member: false });
}

/** 2.27: + – put every room of group `g` into the group led by `targetId` (a Verbund as a whole). */
export async function addGroup(command, targetId, g, state) {
  for (const u of groupUnits(g, state)) {
    const v = verbundOfUnit(u, state);
    // one after the other: Sonos regroups step by step
    await (v ? command('attach_scene', { id: v.id, uid: targetId })
      : command('set_member', { coordinator: targetId, uid: u.uid, member: true }));
  }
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
