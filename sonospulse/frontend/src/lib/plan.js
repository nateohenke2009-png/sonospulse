// 2.13: drawn floor plan – helpers shared by the house view and the editor.
// All coordinates are 0..1 of the floor (x of the width, y of the height).
import { groupNow } from './groups.js';

export const GRID = 40; // grid cells across the width

/** Formats to pick per floor. null = like the picture (or 16:9 without one). */
export const RATIOS = [
  ['Auto', null],
  ['16:9', 16 / 9],
  ['4:3', 4 / 3],
  ['3:2', 3 / 2],
  ['1:1', 1],
  ['3:4', 3 / 4],
];

export function roomInfo(state, uid) {
  const sp = state?.speakers?.find((s) => s.uid === uid);
  const g = state?.groups?.find((x) => x.id === sp?.group || x.members?.includes(uid));
  const now = groupNow(g, state);
  return { sp, g, now, playing: now.playing };
}

/** Centre of a polygon (area-weighted, so L-shapes look right); falls back to the vertex average. */
export function centroid(pts) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-9) {
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function inside([x, y], pts) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export const areaOf = (floor, uid) => (uid ? floor.areas?.find((a) => a.uid === uid) : undefined);

/** Where the room's label sits: centre of its drawn area, else the dropped point. */
export function roomPos(floor, uid) {
  const a = areaOf(floor, uid);
  return a ? centroid(a.pts) : floor.rooms[uid];
}

export const hasPlan = (floor) => Boolean(floor.areas?.length || floor.walls?.length);

export const toPoints = (pts) => pts.map(([x, y]) => `${x * 100},${y * 100}`).join(' ');

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/**
 * Snap a point (0..1) while drawing. r = canvas rect (pixels).
 * Order: Shift → 45°/90° from `from`; else a nearby corner/wall end; else onto a nearby wall; else the grid.
 */
export function snapPoint([x, y], r, { from, angle = false, grid = true, targets = [], segments = [] } = {}) {
  if (angle && from) {
    const dx = (x - from[0]) * r.width;
    const dy = (y - from[1]) * r.height;
    const len = Math.hypot(dx, dy);
    const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    let nx = from[0] + (Math.cos(a) * len) / r.width;
    let ny = from[1] + (Math.sin(a) * len) / r.height;
    if (grid) { // length in whole grid cells
      const cell = r.width / GRID;
      const l = Math.round(len / cell) * cell;
      nx = from[0] + (Math.cos(a) * l) / r.width;
      ny = from[1] + (Math.sin(a) * l) / r.height;
    }
    return [clamp01(nx), clamp01(ny)];
  }
  let best = null;
  let bestD = 10;
  for (const t of targets) {
    const d = Math.hypot((t[0] - x) * r.width, (t[1] - y) * r.height);
    if (d < bestD) { best = t; bestD = d; }
  }
  if (best) return [best[0], best[1]];
  for (const [x1, y1, x2, y2] of segments) {
    const ax = x1 * r.width; const ay = y1 * r.height;
    const bx = x2 * r.width; const by = y2 * r.height;
    const px = x * r.width; const py = y * r.height;
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
    if (!l2) continue;
    const t = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2));
    const qx = ax + t * (bx - ax); const qy = ay + t * (by - ay);
    if (Math.hypot(px - qx, py - qy) < 7) return [qx / r.width, qy / r.height];
  }
  if (grid) {
    const gx = 1 / GRID;
    const gy = r.width / GRID / r.height;
    return [clamp01(Math.round(x / gx) * gx), clamp01(Math.round(y / gy) * gy)];
  }
  return [clamp01(x), clamp01(y)];
}

/** Grid step in 0..1 units (x, y) for the canvas rect. */
export const gridStep = (r) => [1 / GRID, r.width / GRID / r.height];

export function newAreaId() {
  return `a${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 4)}`;
}
