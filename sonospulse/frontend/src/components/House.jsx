// 3.0 "Licht im Haus": the floor plan lies in the dark, a room with music has its light on –
// brighter when it is louder. One look answers the only question this page has: where does what play?
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend } from '../lib/api.js';
import { useLongPress, useSwipe } from '../lib/gestures.js';
import { groupNow } from '../lib/groups.js';
import { unitOf } from '../lib/myroom.js';
import { GRID, areaOf, hasPlan, roomInfo, roomPos } from '../lib/plan.js';
import { MemberIcon } from './CastMember.jsx';
import { PlanLayer } from './Plan.jsx';
import { Cover, Lamp, TextTabs } from './ui.jsx';

export const FLOOR_KEY = 'sonospulse.floor';
// 2.25: Google Cast speakers (Nest Mini) stand in the plan under their Home Assistant id
// 2.28: + a Sonos of another system (S2) as "sonos:<uid>" – it plays along the same way
export const isCast = (key) => key.startsWith('media_player.') || key.startsWith('sonos:');
export const castOf = (state, key) => (state?.casts?.devices ?? []).find((d) => d.entity === key);
export const verbundOfCast = (state, dev) => (dev?.verbund ? (state?.scenes ?? []).find((s) => s.id === dev.verbund) : null);
const imgUrl = (image) => (image ? `./api/house/img/${image}` : '');

/** House layout from the backend + save (debounced). */
export function useHouse(load = true) {
  const [house, setHouse] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    if (load) apiGet('house').then(setHouse).catch(() => setHouse({ floors: [] }));
  }, [load]);
  const update = useCallback((fn) => {
    setHouse((h) => {
      const next = fn(h ?? { floors: [] });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => apiSend('PUT', 'house', next).catch(() => {}), 400);
      return next;
    });
  }, []);
  return [house, update];
}

/** 2.17: Verbünde set to "only the Verbund's name" – one marker per floor instead of every speaker.
 *  Placed on the drawn area of its main room (or any member's area), else in the middle of its speakers. */
export function namedVerbuende(floor, state) {
  const out = [];
  for (const v of state?.scenes ?? []) {
    if (!v.verbund || !v.plan_name_only) continue;
    const here = v.members.filter((u) => floor.rooms[u] || areaOf(floor, u));
    if (!here.length) continue;
    const anchor = here.includes(v.coordinator) ? v.coordinator : here[0];
    const areaUid = [anchor, ...here].find((u) => areaOf(floor, u));
    const pts = here.map((u) => roomPos(floor, u));
    const pos = areaUid ? roomPos(floor, areaUid)
      : [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    out.push({ v, here, anchor, pos, hasArea: Boolean(areaUid) });
  }
  return out;
}

/** Thin lines between rooms that play the same music (the leading room -> the others).
 *  2.17: a Verbund shown by name only is one point – no lines inside it. */
export function GroupLines({ floor, state, named = [] }) {
  const of = new Map(named.flatMap((n) => n.here.map((u) => [u, n])));
  const key = (u) => (of.has(u) ? `v:${of.get(u).v.id}` : u);
  const pos = (u) => of.get(u)?.pos ?? roomPos(floor, u);
  const lines = [];
  const seen = new Set();
  for (const g of state?.groups ?? []) {
    const placed = (g.members ?? []).filter((uid) => floor.rooms[uid] || areaOf(floor, uid));
    if (placed.length < 2) continue;
    const hub = placed.includes(g.id) ? g.id : placed[0];
    for (const uid of placed) {
      const k = `${key(hub)}-${key(uid)}`;
      if (key(uid) === key(hub) || seen.has(k)) continue;
      seen.add(k);
      lines.push({ key: k, a: pos(hub), b: pos(uid), on: groupNow(g, state).playing });
    }
  }
  // 2.25: a Cast speaker belongs to the Sonos of its Verbund
  for (const id of Object.keys(floor.rooms).filter(isCast)) {
    const dev = castOf(state, id);
    const v = verbundOfCast(state, dev);
    const to = v && [v.coordinator, ...v.members].find((u) => floor.rooms[u] || areaOf(floor, u));
    if (to) lines.push({ key: id, a: floor.rooms[id], b: pos(to), on: dev.status === 'playing', dots: true });
  }
  if (!lines.length) return null;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      {lines.map((l) => (
        <line key={l.key} x1={l.a[0] * 100} y1={l.a[1] * 100} x2={l.b[0] * 100} y2={l.b[1] * 100} vectorEffect="non-scaling-stroke"
          strokeWidth={2} strokeLinecap="round" strokeDasharray={l.dots ? '1 6' : undefined} style={{ stroke: l.on ? 'rgb(var(--fg))' : 'rgb(var(--fg) / .35)' }} />
      ))}
    </svg>
  );
}

// a label near the edge of the plan stays inside it
const place = (pos) => ({
  className: `absolute z-10 flex min-h-[44px] min-w-[44px] justify-center gap-1 outline-none ${pos[0] > 0.85 ? '-translate-x-full items-end' : pos[0] < 0.15 ? 'items-start' : '-translate-x-1/2 items-center'} ${
    pos[1] > 0.85 ? '-translate-y-full flex-col-reverse' : '-translate-y-1/2 flex-col'}`,
  style: { left: `${pos[0] * 100}%`, top: `${pos[1] * 100}%` },
});
const LABEL = 'max-w-[8.5rem] truncate rounded-sm px-1.5 py-0.5 text-meta font-semibold';

/** 2.25: a Nest Mini & Co. – tap = the room it plays along with */
function CastMarker({ dev, pos, verbund, readOnly, onSelect }) {
  return (
    <button type="button" disabled={readOnly || !verbund} onClick={() => verbund && onSelect?.(verbund.coordinator)} aria-label={verbund ? `${dev.name}, spielt mit in ${verbund.name}` : dev.name}
      {...place(pos)}>
      <span className={`flex h-7 w-7 items-center justify-center rounded-full ${dev.status === 'playing' ? 'bg-lamp text-pure-black' : 'bg-page text-fg-2'}`}><MemberIcon device={dev} size={16} /></span>
    </button>
  );
}

function Marker({ uid, pos, state, onSelect, onToggleGroup, readOnly, verbund = null }) {
  const { sp, g, now, playing } = roomInfo(state, uid);
  const press = useLongPress(() => onToggleGroup?.(uid));
  if (!sp) return null;
  const mine = state?.my_room && unitOf(state.my_room, state)?.key === unitOf(uid, state)?.key
    && state?.groups?.find((x) => x.members?.includes(state.my_room))?.id === g?.id;
  // the cover only once per group – on the leading room
  const lead = playing && (g?.id === uid || verbund?.members.includes(g?.id));
  return (
    <button type="button" disabled={readOnly} onClick={() => onSelect?.(uid)} {...(readOnly ? {} : press)} aria-pressed={Boolean(mine)}
      {...place(pos)}>
      {lead && now.cover && <Cover src={now.cover} size="h-10 w-10 lg:h-12 lg:w-12" />}
      <span className={`${LABEL} ${mine && !readOnly ? 'bg-fg text-page' : playing ? 'bg-page text-fg' : 'bg-page/75 text-fg'}`}>{verbund ? verbund.name : sp.name}</span>
    </button>
  );
}

/** The light: the picture again, at full brightness, but only inside the rooms that play. */
function Lights({ floor, state, src }) {
  const lit = [...new Set([...Object.keys(floor.rooms).filter((u) => !isCast(u)), ...(floor.areas ?? []).map((a) => a.uid).filter(Boolean)])]
    .map((uid) => ({ uid, info: roomInfo(state, uid), area: areaOf(floor, uid) }));
  return lit.map(({ uid, info, area }) => {
    const v = Math.min(1, (info.sp?.volume ?? 0) / 45);
    const on = info.playing ? 0.6 + 0.4 * v : 0;
    const p = area ? null : floor.rooms[uid];
    const cut = area ? { clipPath: `polygon(${area.pts.map(([x, y]) => `${x * 100}% ${y * 100}%`).join(',')})` }
      : (() => { const m = `radial-gradient(circle at ${p[0] * 100}% ${p[1] * 100}%, #000 0, #000 5%, transparent 17%)`; return { WebkitMaskImage: m, maskImage: m }; })();
    return (
      <span key={uid} aria-hidden className="pointer-events-none absolute inset-0 transition-opacity duration-500" style={{ ...cut, opacity: on }}>
        {src && <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />}
        <span className="absolute inset-0 bg-lamp" style={{ opacity: src ? 0.14 : 0.9 }} />
      </span>
    );
  });
}

/** One floor, sized to its picture so room positions stay put.
 *  2.13: the format can be chosen per floor (`ratio`), the picture can serve as a template only (`hide_image`). */
export function FloorCanvas({ floor, state, children, canvasRef, maxH = '64vh', edit = false, grid = false }) {
  const [imgRatio, setImgRatio] = useState(3 / 2);
  const src = imgUrl(floor.image);
  const ratio = floor.ratio || (src ? imgRatio : 16 / 9);
  const showImg = src && (edit || !floor.hide_image);
  const lines = 'linear-gradient(rgb(var(--fg) / .07) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--fg) / .07) 1px, transparent 1px)';
  return (
    <div ref={canvasRef} className={`relative mx-auto w-full select-none ${edit ? '' : 'dark-scope overflow-hidden rounded-md bg-fill text-fg'}`}
      style={{
        aspectRatio: ratio,
        maxWidth: `calc(${maxH} * ${ratio})`,
        ...(edit && grid ? { backgroundImage: lines, backgroundSize: `${100 / GRID}% ${(100 * ratio) / GRID}%` } : {}),
      }}>
      {src && (
        <img key={src} src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain"
          style={edit ? { opacity: hasPlan(floor) || floor.hide_image ? 0.45 : 1 } : { opacity: showImg ? 0.34 : 0, filter: 'saturate(.45)' }}
          onLoad={(e) => e.currentTarget.naturalWidth && setImgRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} />
      )}
      {!edit && <Lights floor={floor} state={state} src={showImg ? src : ''} />}
      {children}
    </div>
  );
}

/** The floors of the house, one at a time. Tap a room = control it, hold = play along / not, swipe up/down = other floor. */
export default function HouseView({ state, command, onError, readOnly = false, maxH, house: given }) {
  const [own] = useHouse(!given);
  const house = given ?? own;
  const floors = house?.floors ?? [];
  const [index, setIndexRaw] = useState(() => Number(localStorage.getItem(FLOOR_KEY)) || 0);
  const [dir, setDir] = useState(0);
  const at = Math.min(index, Math.max(0, floors.length - 1));
  const setIndex = (i) => {
    const n = Math.max(0, Math.min(floors.length - 1, i));
    if (n === at) return;
    setDir(n > at ? 1 : -1);
    setIndexRaw(n);
    localStorage.setItem(FLOOR_KEY, String(n));
  };
  const { handlers } = useSwipe({
    axes: 'y',
    threshold: 60,
    onSwipe: (d) => (d === 'up' ? setIndex(at + 1) : d === 'down' ? setIndex(at - 1) : null),
  });
  const plays = (f) => Object.keys(f.rooms).some((uid) => roomInfo(state, uid).playing);
  // the screensaver shows the floor where music plays
  const live = floors.map(plays).join();
  useEffect(() => {
    if (!readOnly || !floors.length) return;
    const i = floors.findIndex(plays);
    if (i >= 0) setIndexRaw(i);
  }, [readOnly, live]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleGroup = (uid) => {
    const active = state?.groups?.find((x) => x.id === state?.active_group);
    if (!active || active.id === uid) return;
    // 2.17: a Verbund shown by name is one room – it joins / leaves as a whole
    const v = (state?.scenes ?? []).find((s) => s.verbund && s.plan_name_only && s.members.includes(uid));
    if (v) {
      if (v.members.includes(active.id)) return;
      const inIt = v.members.every((u) => active.members.includes(u) || !state.speakers.some((s) => s.uid === u));
      command(inIt ? 'detach_scene' : 'attach_scene', inIt ? { id: v.id } : { id: v.id, uid: active.id }).catch(onError);
      return;
    }
    command('set_member', { coordinator: active.id, uid, member: !active.members.includes(uid) }).catch(onError);
  };
  const select = (u) => command('activate_group', { uid: u }).catch(onError); // 2.12: the room this device controls

  if (!house) return readOnly ? null : <div className="skeleton aspect-[3/2] w-full rounded-md" />;
  if (!floors.length) return null;
  const floor = floors[at];
  const named = namedVerbuende(floor, state); // 2.17
  const hidden = new Set(named.flatMap((n) => n.here));
  const marks = { state, readOnly, onSelect: select, onToggleGroup: toggleGroup };

  return (
    <div>
      {!readOnly && floors.length > 1 && (
        <TextTabs label="Stockwerk" value={floor.id} onChange={(id) => setIndex(floors.findIndex((f) => f.id === id))} className="-mx-page mb-2 px-page lg:mx-0 lg:px-0"
          tabs={floors.map((f) => [f.id, <span key="n" className="flex items-center gap-2">{plays(f) && <Lamp on size={16} />}{f.name}</span>])} />
      )}
      <div {...(readOnly ? {} : handlers)} style={{ touchAction: 'pan-x' }}>
        <div key={floor.id} style={{ animation: dir ? `${dir > 0 ? 'floor-up' : 'floor-down'} .28s cubic-bezier(.2,.7,.2,1) both` : undefined }}>
          <FloorCanvas floor={floor} state={state} maxH={maxH}>
            <PlanLayer floor={floor} state={state} readOnly={readOnly} onSelect={select} onToggleGroup={toggleGroup} />
            <GroupLines floor={floor} state={state} named={named} />
            {Object.keys(floor.rooms).filter((uid) => !hidden.has(uid) && !isCast(uid)).map((uid) => <Marker key={uid} uid={uid} pos={roomPos(floor, uid)} {...marks} />)}
            {Object.keys(floor.rooms).filter(isCast).map((key) => {
              const dev = castOf(state, key);
              return dev && <CastMarker key={key} dev={dev} pos={floor.rooms[key]} verbund={verbundOfCast(state, dev)} readOnly={readOnly} onSelect={select} />;
            })}
            {named.map((n) => <Marker key={`v:${n.v.id}`} uid={n.anchor} pos={n.pos} verbund={n.v} {...marks} />)}
          </FloorCanvas>
        </div>
      </div>
    </div>
  );
}
