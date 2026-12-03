// 2.15: suggest Verbünde ("fixed rooms") from what SonosPulse already knows –
// similar names ("Living Room", "Living Room 2", "Living Room Blue") and the drawn floor plan
// (several speakers dropped into the same drawn room). Only a suggestion: nothing is saved here.
import { inside } from './plan.js';

const norm = (s) => (s ?? '').trim().toLocaleLowerCase('de');
/** "Living Room 2" -> "Living Room" (a trailing number only). */
export const baseName = (name) => (name ?? '').replace(/\s+\d+$/, '').trim() || (name ?? '').trim();

/**
 * A suggestion is either a new Verbund (`verbund: null`) or rooms to add to an existing one.
 * @returns {{key: string, name: string, members: string[], add: string[], coordinator: string,
 *   verbund: object|null, reasons: ('name'|'plan')[]}[]}
 */
export function suggestVerbuende(speakers, scenes, house) {
  const all = speakers ?? [];
  const verbuende = (scenes ?? []).filter((s) => s.verbund);
  const verbundOf = {};
  for (const v of verbuende) for (const u of v.members) verbundOf[u] = v;
  const ids = new Set(all.map((s) => s.uid));
  if (all.length < 2) return [];

  const parent = Object.fromEntries(all.map((s) => [s.uid, s.uid]));
  const find = (u) => (parent[u] === u ? u : (parent[u] = find(parent[u])));
  const edges = [];
  const join = (a, b, reason) => {
    if (a === b) return;
    edges.push([a, b, reason]);
    parent[find(a)] = find(b);
  };
  // rooms of one Verbund belong together anyway
  for (const v of verbuende) {
    const inn = v.members.filter((u) => ids.has(u));
    inn.slice(1).forEach((u) => join(inn[0], u, 'verbund'));
  }

  // 1) names: same name apart from a number, or "<other room> something"
  const byBase = {};
  for (const s of all) (byBase[norm(baseName(s.name))] ??= []).push(s.uid);
  for (const list of Object.values(byBase)) list.slice(1).forEach((u) => join(list[0], u, 'name'));
  for (const a of all) {
    for (const b of all) {
      if (a !== b && norm(b.name).startsWith(`${norm(a.name)} `)) join(a.uid, b.uid, 'name');
    }
  }

  // 2) floor plan: speakers dropped inside the same drawn room
  const areaName = {};
  for (const floor of house?.floors ?? []) {
    const owners = new Set((floor.areas ?? []).map((a) => a.uid).filter(Boolean));
    for (const area of floor.areas ?? []) {
      if ((area.pts?.length ?? 0) < 3) continue;
      const inn = Object.entries(floor.rooms ?? {})
        .filter(([uid, pt]) => ids.has(uid) && Array.isArray(pt)
          && (uid === area.uid || (!owners.has(uid) && inside(pt, area.pts))))
        .map(([uid]) => uid);
      if (inn.length < 2) continue;
      inn.slice(1).forEach((u) => join(inn[0], u, 'plan'));
      if (area.name?.trim()) inn.forEach((u) => { areaName[u] = area.name.trim(); });
    }
  }

  const groups = {};
  for (const s of all) (groups[find(s.uid)] ??= []).push(s);
  const out = [];
  for (const g of Object.values(groups)) {
    if (g.length < 2) continue;
    const members = [...g].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const uids = new Set(members.map((s) => s.uid));
    const owners = [...new Set(members.map((s) => verbundOf[s.uid]).filter(Boolean))];
    if (owners.length > 1) continue; // touches two Verbünde – too unclear to suggest anything
    const verbund = owners[0] ?? null;
    const add = members.filter((s) => !verbundOf[s.uid]).map((s) => s.uid);
    if (!add.length || (!verbund && add.length < 2)) continue;
    const reasons = [...new Set(edges
      .filter(([a, , r]) => uids.has(a) && r !== 'verbund').map(([, , r]) => r))].sort();

    let name;
    let coordinator;
    if (verbund) {
      name = verbund.name;
      coordinator = verbund.coordinator;
    } else {
      // name: drawn room name, else the most common base name
      const drawn = members.map((s) => areaName[s.uid]).find(Boolean);
      const count = {};
      for (const s of members) count[baseName(s.name)] = (count[baseName(s.name)] ?? 0) + 1;
      const common = Object.entries(count).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
      name = drawn || common;
      // Chef: the room named like the Verbund, else the one with the most bonded speakers (pair/sub)
      coordinator = (members.find((s) => norm(s.name) === norm(name))
        ?? [...members].sort((a, b) => (b.bonded?.length ?? 0) - (a.bonded?.length ?? 0))[0]).uid;
    }
    out.push({
      key: `${verbund ? `${verbund.id}:` : ''}${[...add].sort().join('+')}`,
      name,
      members: verbund ? [...verbund.members, ...add] : add,
      add,
      coordinator,
      verbund,
      reasons,
    });
  }
  return out.sort((a, b) => b.add.length - a.add.length || a.name.localeCompare(b.name, 'de'));
}

// "Nein danke" is remembered per device
const KEY = 'sonospulse.verbundDismissed';
export function dismissedSuggestions() {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); }
}
export function dismissSuggestion(key) {
  try {
    const s = dismissedSuggestions();
    s.add(key);
    localStorage.setItem(KEY, JSON.stringify([...s].slice(-50)));
  } catch { /* private mode – fine, it just shows again */ }
}
