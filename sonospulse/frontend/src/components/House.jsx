import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, artUrl } from '../lib/api.js';
import { dominantColor } from '../lib/color.js';
import { useLongPress, useSwipe } from '../lib/gestures.js';
import { Check, Close, Crown, Down, Pause, Play, Plus, Up } from './Icons.jsx';
import { MemberIcon } from './CastMember.jsx';
import VolumeSlider from './VolumeSlider.jsx';
import { groupNow } from '../lib/groups.js';
import { groupUnits, unitOf } from '../lib/myroom.js';
import { GRID, RATIOS, areaOf, centroid, hasPlan, inside, roomInfo, roomPos } from '../lib/plan.js';
import { PlanEditLayer, PlanLayer } from './Plan.jsx';

const FLOOR_KEY = 'sonospulse.floor';
const Spinner = () => <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />;
// 2.25: Google Cast speakers (Nest Mini) stand in the plan under their Home Assistant id
// 2.28: + a Sonos of another system (S2) as "sonos:<uid>" – it plays along the same way
const isCast = (key) => key.startsWith('media_player.') || key.startsWith('sonos:');
const castOf = (state, key) => (state?.casts?.devices ?? []).find((d) => d.entity === key);
const verbundOfCast = (state, dev) => (dev?.verbund ? (state?.scenes ?? []).find((s) => s.id === dev.verbund) : null);
const imgUrl = (image) => (image ? `./api/house/img/${image}` : '');
const PC_QUERY = '(min-width: 1024px) and (pointer: fine)';

/** 2.13: drawing needs a mouse and room – on the phone the plan is only shown. */
function usePc() {
  const [pc, setPc] = useState(() => window.matchMedia?.(PC_QUERY).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(PC_QUERY);
    if (!mq) return undefined;
    const f = () => setPc(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return pc;
}

/** House layout from the backend + save (debounced). */
export function useHouse() {
  const [house, setHouse] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    apiGet('house').then(setHouse).catch(() => setHouse({ floors: [] }));
  }, []);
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

/** Stylised floor plate when no picture is uploaded yet. */
function Plate({ name }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="h-[78%] w-[88%] rounded-[28px] border border-white/15 bg-white/[0.04]"
        style={{ backgroundImage: 'linear-gradient(rgb(var(--fg) / .06) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--fg) / .06) 1px, transparent 1px)', backgroundSize: '40px 40px' }}>
        <div className="p-4 text-sm font-semibold text-white/30">{name}</div>
      </div>
    </div>
  );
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

/** Lines between rooms of the same group on this floor (coordinator -> members).
 *  2.16: also between two drawn areas – the dashed outline alone did not show WHICH rooms play together.
 *  2.17: a Verbund shown by name only is one point – no lines inside it. */
function GroupLines({ floor, state, named = [] }) {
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
      lines.push({ key: k, a: pos(hub), b: pos(uid), playing: groupNow(g, state).playing });
    }
  }
  if (!lines.length) return null;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      {lines.map((l) => (
        <line key={l.key} x1={l.a[0] * 100} y1={l.a[1] * 100} x2={l.b[0] * 100} y2={l.b[1] * 100}
          vectorEffect="non-scaling-stroke" strokeWidth={l.playing ? 3 : 2} strokeLinecap="round"
          strokeDasharray="6 7" className={l.playing ? 'house-flow' : ''}
          style={{ stroke: l.playing ? 'rgb(var(--accent))' : 'rgb(var(--fg) / .3)' }} />
      ))}
    </svg>
  );
}

/** 2.25: a Nest Mini & Co. – small speaker symbol, lit while it plays along; tap = its Verbund */
function CastMarker({ dev, pos, verbund, readOnly, onSelect }) {
  const playing = dev.status === 'playing';
  const edgeX = pos[0] > 0.85 ? '-translate-x-full items-end' : pos[0] < 0.15 ? 'items-start' : '-translate-x-1/2 items-center';
  const edgeY = pos[1] > 0.85 ? '-translate-y-full flex-col-reverse' : '-translate-y-1/2 flex-col';
  return (
    <button type="button" disabled={readOnly || !verbund} onClick={() => verbund && onSelect?.(verbund.coordinator)}
      title={verbund ? `${dev.name} · im Verbund „${verbund.name}“` : `${dev.name} · in keinem Verbund`}
      className={`absolute z-10 flex gap-1 outline-none ${edgeX} ${edgeY}`}
      style={{ left: `${pos[0] * 100}%`, top: `${pos[1] * 100}%` }}>
      <span className={`flex h-7 w-7 items-center justify-center rounded-full ring-2 ${
        playing ? 'bg-accent text-black ring-white' : 'bg-black/60 text-white ring-white/40'}`}>
        <MemberIcon device={dev} size={14} />
      </span>
      <span className="max-w-[9rem] truncate rounded-lg bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold backdrop-blur">{dev.name}</span>
    </button>
  );
}

/** 2.25: dotted line from a Cast speaker to the Sonos of its Verbund (on this floor) */
function CastLines({ floor, state }) {
  const lines = [];
  for (const key of Object.keys(floor.rooms).filter(isCast)) {
    const dev = castOf(state, key);
    const v = verbundOfCast(state, dev);
    if (!v) continue;
    const to = [v.coordinator, ...v.members].find((u) => floor.rooms[u] || areaOf(floor, u));
    if (!to) continue;
    lines.push({ key, a: floor.rooms[key], b: roomPos(floor, to), playing: dev.status === 'playing' });
  }
  if (!lines.length) return null;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      {lines.map((l) => (
        <line key={l.key} x1={l.a[0] * 100} y1={l.a[1] * 100} x2={l.b[0] * 100} y2={l.b[1] * 100}
          vectorEffect="non-scaling-stroke" strokeWidth={2} strokeLinecap="round" strokeDasharray="2 5"
          className={l.playing ? 'house-flow' : ''}
          style={{ stroke: l.playing ? 'rgb(var(--accent))' : 'rgb(var(--fg) / .3)' }} />
      ))}
    </svg>
  );
}

/** 2.21: the cover colour of one room (same song = same colour, so a group reads as one) */
function useCoverColor(src) {
  const [rgb, setRgb] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!src) { setRgb(null); return undefined; }
    dominantColor(src).then((c) => alive && setRgb(c));
    return () => { alive = false; };
  }, [src]);
  return rgb;
}

/** 2.21: sound waves around a playing room – louder = wider and faster; in the colour of its cover */
function SoundWaves({ rgb, volume = 30 }) {
  const v = Math.max(0, Math.min(100, volume)) / 100;
  const dur = (3.4 - v * 1.9).toFixed(2);
  const color = rgb ? `rgb(${rgb} / .75)` : 'rgb(var(--accent) / .75)';
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {[0, 1, 2].map((i) => (
        <span key={i} className="sound-wave absolute inset-0 rounded-full border-2"
          style={{ borderColor: color, '--wave': (1.7 + v * 1.6).toFixed(2), animationDuration: `${dur}s`, animationDelay: `${(-i * dur) / 3}s` }} />
      ))}
    </span>
  );
}

function Marker({ uid, pos, state, selected, onSelect, onToggleGroup, readOnly, hasArea = false, verbund = null }) {
  const { sp, g, now, playing } = roomInfo(state, uid);
  const press = useLongPress(() => onToggleGroup?.(uid));
  const rgb = useCoverColor(playing && now.cover ? artUrl(now.cover) : '');
  if (!sp) return null;
  const t = now;
  const active = g && g.id === state?.active_group;
  // 2.12: 👑 = Chef of a group; the ring marks the room this device controls
  // 2.16: only on the Chef's own speaker, and only when the group has more than one room (a Verbund alone is one room)
  const unit = groupUnits(g, state).length > 1 ? unitOf(uid, state) : null;
  const crown = unit?.chef && (uid === g?.id || Boolean(verbund));
  const mine = state?.my_room && unitOf(state.my_room, state)?.key === unitOf(uid, state)?.key
    && state?.groups?.find((x) => x.members?.includes(state.my_room))?.id === g?.id;
  // 2.16: rooms near the edge keep their name inside the plan (it was cut off at the right and bottom)
  const edgeX = pos[0] > 0.85 ? '-translate-x-full items-end' : pos[0] < 0.15 ? 'items-start' : '-translate-x-1/2 items-center';
  const edgeY = pos[1] > 0.85 ? '-translate-y-full flex-col-reverse' : '-translate-y-1/2 flex-col';
  const vol = verbund ? verbund.volume : sp.volume;
  const titleLine = playing && t.title && (!unit || crown);
  return (
    <button type="button" disabled={readOnly} onClick={() => onSelect?.(uid)} {...(readOnly ? {} : press)}
      className={`absolute z-10 flex gap-1 outline-none ${edgeX} ${edgeY}`}
      style={{ left: `${pos[0] * 100}%`, top: `${pos[1] * 100}%` }}>
      {playing ? (
        <span className="relative flex h-12 w-12 items-center justify-center lg:h-14 lg:w-14">
          <SoundWaves rgb={rgb} volume={verbund ? verbund.volume : (g?.volume ?? sp.volume)} />
          <span className={`relative h-full w-full overflow-hidden rounded-full ring-[3px] ${selected ? 'ring-white' : 'ring-accent'} shadow-cover`}
            style={!selected && rgb ? { '--tw-ring-color': `rgb(${rgb})` } : undefined}>
            {t.cover ? <img src={artUrl(t.cover)} alt="" className="h-full w-full object-cover" draggable={false} />
              : <span className="block h-full w-full bg-accent" />}
          </span>
        </span>
      ) : hasArea ? null : (
        <span className={`h-4 w-4 rounded-full ring-2 ${selected ? 'bg-white ring-white' : active ? 'bg-accent ring-white/80' : 'bg-white/70 ring-black/40'}`} />
      )}
      <span className={`max-w-[8.5rem] rounded-xl px-2 py-1 text-center leading-tight backdrop-blur sm:max-w-[11rem] ${playing ? 'bg-black/70' : 'bg-black/50'} ${mine ? 'ring-2 ring-accent' : ''}`}>
        <span className="flex items-center justify-center gap-1 truncate text-xs font-semibold">
          {crown && <Crown size={11} className="shrink-0 text-accent" aria-label="Chef der Gruppe" />}
          <span className="truncate">{verbund ? verbund.name : sp.name}</span>
          {playing && <span className={`shrink-0 font-medium tabular-nums text-accent ${titleLine ? 'sm:hidden' : ''}`}>{vol}</span>}
        </span>
        {/* 2.26: the song only once per group (on the Chef) and not on the phone – labels used to cover each other */}
        {titleLine && <span className="hidden truncate text-[11px] text-accent sm:block">{t.title} · {vol}</span>}
      </span>
    </button>
  );
}

// 2.17: on the phone a row of chips above the plan (the plan gets the full width), beside it from tablet size on
function FloorSwitcher({ floors, index, setIndex, playingFloors }) {
  return (
    <div className="order-first flex flex-wrap items-center justify-center gap-2 sm:order-none sm:flex-col sm:flex-nowrap">
      <button type="button" aria-label="Stockwerk hoch" disabled={index <= 0} onClick={() => setIndex(index - 1)}
        className="btn-icon hidden h-10 w-10 text-white/70 disabled:opacity-20 sm:inline-flex"><Up /></button>
      {floors.map((f, i) => (
        <button key={f.id} type="button" onClick={() => setIndex(i)}
          className={`relative min-w-[3.25rem] rounded-full px-3 py-1.5 text-xs font-semibold transition ${i === index ? 'bg-white text-black' : 'bg-white/10 text-white/70'}`}>
          <span className="block max-w-[7rem] truncate">{f.name}</span>
          {playingFloors.has(f.id) && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-ink" />}
        </button>
      ))}
      <button type="button" aria-label="Stockwerk runter" disabled={index >= floors.length - 1} onClick={() => setIndex(index + 1)}
        className="btn-icon hidden h-10 w-10 text-white/70 disabled:opacity-20 sm:inline-flex"><Down /></button>
    </div>
  );
}

/** The picture of one floor (or a plate), sized to the image so room positions stay put.
 *  2.13: the format can be chosen per floor (`ratio`), the picture can serve as a template only (`hide_image`). */
function FloorCanvas({ floor, children, canvasRef, maxH = 'calc(100vh - 300px)', edit = false, grid = false }) {
  const [imgRatio, setImgRatio] = useState(16 / 9);
  const src = imgUrl(floor.image);
  const ratio = floor.ratio || (src ? imgRatio : 16 / 9);
  const plan = hasPlan(floor);
  const showImg = src && (edit || !floor.hide_image);
  return (
    <div ref={canvasRef} className={`relative mx-auto w-full select-none ${edit ? 'rounded-lg ring-1 ring-white/15' : ''}`}
      style={{
        aspectRatio: ratio,
        maxWidth: `calc(${maxH} * ${ratio})`,
        ...(edit && grid ? {
          backgroundImage: 'linear-gradient(rgb(var(--fg) / .07) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--fg) / .07) 1px, transparent 1px)',
          backgroundSize: `${100 / GRID}% ${(100 * ratio) / GRID}%`,
        } : {}),
      }}>
      {src && (
        <img key={src} src={src} alt="" draggable={false} className="animate-in absolute inset-0 h-full w-full object-contain"
          style={{ opacity: !showImg ? 0 : edit && (plan || floor.hide_image) ? 0.45 : 1 }}
          onLoad={(e) => e.currentTarget.naturalWidth && setImgRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} />
      )}
      {!showImg && !plan && !edit && <Plate name={floor.name} />}
      {children}
    </div>
  );
}

/** Bar for the tapped room: play/pause, volume, control here, join/leave the active group. */
function RoomBar({ uid, state, command, onError, onClose }) {
  const [busy, setBusy] = useState(null);
  const { sp, g, now, playing } = roomInfo(state, uid);
  if (!sp) return null;
  const active = state?.groups?.find((x) => x.id === state?.active_group);
  const inActive = active?.members?.includes(uid);
  const t = now;
  const unit = groupUnits(g, state).length > 1 ? unitOf(uid, state) : null;
  const mine = state?.my_room && unitOf(state.my_room, state)?.key === unitOf(uid, state)?.key
    && state?.groups?.find((x) => x.members?.includes(state.my_room))?.id === g?.id;
  // 2.17: a Verbund shown by name only is handled as one room here too (name, slider, join/leave)
  const v = (state?.scenes ?? []).find((x) => x.verbund && x.plan_name_only && x.members.includes(uid));
  const vIn = v && v.members.every((u) => active?.members?.includes(u) || !state.speakers.some((s) => s.uid === u));
  const isActiveHere = v ? v.members.includes(active?.id) : active?.id === uid;
  const joinLeave = () => (v
    ? command(vIn ? 'detach_scene' : 'attach_scene', vIn ? { id: v.id } : { id: v.id, uid: active.id })
    : command('set_member', { coordinator: active.id, uid, member: !inActive })).catch(onError);
  const act = async (key, action) => {
    setBusy(key);
    try { await command(action, { uid }); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const chip = 'chip bg-white/10 px-3 py-2 text-sm ring-1 ring-white/10 transition active:scale-[0.97] disabled:opacity-50';
  return (
    <div className="glass-strong animate-in relative mt-3 flex flex-wrap items-center gap-3 rounded-2xl p-3">
      <div className="min-w-0 flex-1 basis-full pr-9 sm:basis-0 sm:pr-0">
        <div className="flex items-center gap-1.5 truncate font-semibold">
          {unit?.chef && <Crown size={14} className="shrink-0 text-accent" />}
          <span className="truncate">{v ? v.name : sp.name}</span>
        </div>
        <div className="truncate text-xs text-white/55">
          {playing && t.title ? `${t.title}${t.artist ? ` · ${t.artist}` : ''}` : 'frei'}
          {unit ? (unit.chef ? ' · Chef der Gruppe' : ` · spielt mit in „${g.name}“`) : ''}
        </div>
        {unit && mine && (
          <div className="mt-0.5 text-[11px] text-white/55">
            {unit.chef ? 'Neue Musik läuft in der ganzen Gruppe.' : 'Neue Musik läuft nur hier – die Gruppe spielt weiter.'}
          </div>
        )}
      </div>
      <button type="button" aria-label={playing ? 'Pause' : 'Wiedergabe'}
        onClick={() => command('transport', { action: playing ? 'pause' : 'play', uid }).catch(onError)}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black transition active:scale-95">
        {playing ? <Pause size={18} /> : <Play size={18} className="translate-x-[1px]" />}
      </button>
      <div className="min-w-0 flex-1 sm:w-52 sm:flex-none">
        {v ? (
          <VolumeSlider value={v.volume} label={`Lautstärke ${v.name}`}
            onChange={(x, phase) => command('scene_volume', { id: v.id, volume: x, phase }).catch(onError)} />
        ) : (
          <VolumeSlider value={sp.volume} label={`Lautstärke ${sp.name}`} onChange={(x) => command('speaker_volume', { uid, volume: x }).catch(onError)} />
        )}
      </div>
      {/* 2.26: 👑 moves to this room; the Chef itself can leave too (another room takes over) */}
      {unit && !unit.chef && (
        <button type="button" disabled={!!busy} onClick={() => act('chef', 'make_chef')} className={chip}>
          {busy === 'chef' ? <Spinner /> : <Crown size={14} className="text-accent" />} Zum Chef
        </button>
      )}
      {unit?.chef && isActiveHere ? (
        <button type="button" disabled={!!busy} onClick={() => act('leave', 'leave_group')} className={chip}>
          {busy === 'leave' && <Spinner />} Aus Gruppe nehmen
        </button>
      ) : active && !isActiveHere && (
        <button type="button" onClick={joinLeave} className={chip}>
          {(v ? vIn : inActive) ? 'Aus Gruppe nehmen' : <><Plus size={14} /> zu „{active.name}“</>}
        </button>
      )}
      {mine ? (
        <span className="chip bg-accent/25 px-3 py-2 text-sm ring-1 ring-accent/50"><Check size={14} /> Dein Raum</span>
      ) : (
        <button type="button" onClick={() => command('activate_group', { uid }).catch(onError)}
          className="chip bg-accent/25 px-3 py-2 text-sm ring-1 ring-accent/50">Hier steuern</button>
      )}
      <button type="button" aria-label="Schließen" onClick={onClose}
        className="btn-icon absolute right-2 top-2 h-9 w-9 text-white/50 sm:static"><Close size={16} /></button>
    </div>
  );
}

/**
 * 2.5: the house – one floor at a time (your picture), rooms as dots, playing rooms with their
 * cover and a pulsing ring, groups connected by lines. Switch floors on the right or by swiping.
 */
export default function HouseView({ state, command, onError, readOnly = false, maxH, house: given, onEdit, onEditing }) {
  const [own, update] = useHouse();
  const house = given ?? own;
  const floors = house?.floors ?? [];
  const [index, setIndexRaw] = useState(() => Number(localStorage.getItem(FLOOR_KEY)) || 0);
  const [dir, setDir] = useState(0);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  // 2.15: the page hides the rooms list while drawing (the editor needs the whole width)
  useEffect(() => { onEditing?.(editing); }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const setIndex = (i) => {
    const n = Math.max(0, Math.min(floors.length - 1, i));
    setDir(n > index ? 1 : -1);
    setIndexRaw(n);
    localStorage.setItem(FLOOR_KEY, String(n));
    setSelected(null);
  };
  const { handlers } = useSwipe({
    axes: 'y',
    threshold: 60,
    onSwipe: (d) => (d === 'up' ? setIndex(index + 1) : d === 'down' ? setIndex(index - 1) : null),
  });

  const playingFloors = new Set(floors.filter((f) => Object.keys(f.rooms).some((uid) => roomInfo(state, uid).playing)).map((f) => f.id));
  // the screensaver shows the floor where music plays
  useEffect(() => {
    if (!readOnly || !floors.length) return;
    const i = floors.findIndex((f) => playingFloors.has(f.id));
    if (i >= 0 && i !== index) setIndexRaw(i);
  }, [readOnly, floors.length, [...playingFloors].join()]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const select = (u) => {
    setSelected((s) => (s === u ? null : u));
    command('activate_group', { uid: u }).catch(onError); // 2.12: tapping marks the room for this device
  };

  if (!house) return <div className="skeleton aspect-video w-full rounded-3xl" />;
  if (editing && !readOnly) {
    return <HouseEditor house={house} update={update} state={state} command={command} onError={onError} onDone={() => setEditing(false)} />;
  }
  if (!floors.length) {
    if (readOnly) return null;
    return (
      <div className="surface rounded-3xl p-8 text-center">
        <div className="text-xl font-bold">Dein Haus einrichten</div>
        <p className="mx-auto mt-2 max-w-md text-sm text-white/60">
          Lege die Stockwerke an, zeichne am PC Wände und Räume (oder lade ein Bild hoch) und zieh deine Räume an die richtige Stelle.
          Danach siehst du hier auf einen Blick, wo was läuft.
        </p>
        <button type="button" onClick={() => setEditing(true)} className="mt-5 rounded-xl bg-accent px-5 py-3 font-semibold text-black">Haus einrichten</button>
      </div>
    );
  }
  const floor = floors[Math.min(index, floors.length - 1)];
  const named = namedVerbuende(floor, state); // 2.17
  const hiddenUids = new Set(named.flatMap((n) => n.here));
  // 2.17: a Verbund counts as one room („2 Räume spielen“, not one per speaker)
  const playingHere = new Set(Object.keys(floor.rooms).filter((uid) => roomInfo(state, uid).playing)
    .map((uid) => (state?.scenes ?? []).find((v) => v.verbund && v.members.includes(uid))?.id ?? uid)).size;

  return (
    <div>
      {!readOnly && (
        <div className="mb-2 flex items-baseline justify-between px-1">
          <div>
            <h3 className="text-2xl font-bold tracking-tight">{floor.name}</h3>
            <div className="text-xs text-white/50">{playingHere ? `${playingHere} ${playingHere === 1 ? 'Raum spielt' : 'Räume spielen'}` : 'Ruhig hier'}</div>
          </div>
          <button type="button" onClick={() => (onEdit ? onEdit() : setEditing(true))} className="text-sm font-semibold text-white/60 hover:text-white">Bearbeiten</button>
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 overflow-hidden" {...(readOnly ? {} : handlers)} style={{ touchAction: 'pan-x' }}>
          <div key={floor.id} style={{ animation: dir ? `${dir > 0 ? 'floor-up' : 'floor-down'} .4s cubic-bezier(.22,.61,.36,1) both` : undefined }}>
            <FloorCanvas floor={floor} maxH={maxH}>
              <PlanLayer floor={floor} state={state} selected={selected} readOnly={readOnly} onSelect={select} onToggleGroup={toggleGroup} />
              <GroupLines floor={floor} state={state} named={named} />
              {/* 2.17: speakers of a Verbund shown by name only – just a small dot where each one stands */}
              {named.flatMap((n) => n.here.filter((u) => floor.rooms[u] && !areaOf(floor, u)).map((u) => (
                <span key={`dot-${u}`} aria-hidden className="pointer-events-none absolute z-[5] h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/45 ring-1 ring-black/30"
                  style={{ left: `${floor.rooms[u][0] * 100}%`, top: `${floor.rooms[u][1] * 100}%` }} />
              )))}
              <CastLines floor={floor} state={state} />
              {Object.keys(floor.rooms).filter((uid) => !hiddenUids.has(uid) && !isCast(uid)).map((uid) => (
                <Marker key={uid} uid={uid} pos={roomPos(floor, uid)} hasArea={Boolean(areaOf(floor, uid))} state={state}
                  selected={selected === uid} readOnly={readOnly} onSelect={select} onToggleGroup={toggleGroup} />
              ))}
              {Object.keys(floor.rooms).filter(isCast).map((key) => {
                const dev = castOf(state, key);
                return dev ? (
                  <CastMarker key={key} dev={dev} pos={floor.rooms[key]} verbund={verbundOfCast(state, dev)}
                    readOnly={readOnly} onSelect={select} />
                ) : null;
              })}
              {named.map((n) => (
                <Marker key={`v:${n.v.id}`} uid={n.anchor} pos={n.pos} hasArea={n.hasArea} state={state} verbund={n.v}
                  selected={selected === n.anchor} readOnly={readOnly} onSelect={select} onToggleGroup={toggleGroup} />
              ))}
            </FloorCanvas>
          </div>
        </div>
        {floors.length > 1 && <FloorSwitcher floors={floors} index={index} setIndex={setIndex} playingFloors={playingFloors} />}
      </div>
      {!readOnly && selected && (
        <RoomBar uid={selected} state={state} command={command} onError={onError} onClose={() => setSelected(null)} />
      )}
      {!readOnly && !selected && (
        <p className="mt-2 px-1 text-xs text-white/40">Raum antippen = dein Raum auf diesem Gerät · gedrückt halten = zu deinem Raum dazu/weg · wischen = Stockwerk wechseln</p>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------- editor
function newId() {
  return `f${Date.now().toString(36).slice(-6)}`;
}

const TOOLS = [
  ['select', 'Auswählen', 'V', 'Fläche, Ecke oder Wand anklicken und ziehen · Punkt zwischen zwei Ecken = neue Ecke · Entf löscht'],
  ['wall', 'Wand', 'W', 'Klick = Anfang, Klick = Ende, es geht gleich weiter · Doppelklick/Esc = fertig · Shift = 45°/90°'],
  ['rect', 'Raum ▭', 'R', 'Rechteck aufziehen · danach links den Sonos-Raum wählen'],
  ['poly', 'Raum ⬠', 'P', 'Ecken anklicken (auch schräg) · auf die erste Ecke klicken oder Enter = fertig'],
];

function Chip({ on, onClick, children, title }) {
  return (
    <button type="button" title={title} onClick={onClick}
      className={`chip px-3 py-1.5 text-sm ring-1 ${on ? 'bg-white font-semibold text-black ring-white' : 'bg-white/10 text-white/75 ring-white/10 hover:bg-white/15'}`}>
      {children}
    </button>
  );
}

/** Edit mode: floors (add, copy, rename, order, delete), format, picture, drawn plan (PC), drag rooms onto the floor. */
function HouseEditor({ house, update, state, command, onError, onDone }) {
  const floors = house.floors;
  const pc = usePc();
  const [cur, setCur] = useState(0);
  const [drag, setDrag] = useState(null); // {uid, x, y}
  const [uploading, setUploading] = useState(false);
  const [tool, setTool] = useState('select');
  const [grid, setGrid] = useState(true);
  const [sel, setSel] = useState(null); // {type:'area', id} | {type:'wall', i}
  const undo = useRef([]);
  const canvas = useRef(null);
  const floor = floors[Math.min(cur, floors.length - 1)];
  const placed = new Set(floors.flatMap((f) => Object.keys(f.rooms)));
  const unplaced = (state?.speakers ?? []).filter((s) => !placed.has(s.uid));
  const casts = state?.casts?.devices ?? [];
  const unplacedCasts = casts.filter((d) => !placed.has(d.entity));

  const setFloors = (fn) => update((h) => ({ ...h, floors: fn(h.floors) }));
  const remember = () => {
    undo.current.push(floors);
    if (undo.current.length > 80) undo.current.shift();
  };
  const patchFloor = (id, patch) => setFloors((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  /** change the current floor's plan; push = remember for Strg+Z */
  const edit = (fn, push = true) => {
    if (!floor) return;
    if (push) remember();
    const id = floor.id;
    setFloors((fs) => fs.map((f) => (f.id === id ? { ...f, ...fn(f) } : f)));
  };
  const undoLast = () => {
    const prev = undo.current.pop();
    if (prev) { setFloors(() => prev); setSel(null); }
  };
  useEffect(() => setSel(null), [floor?.id]);

  // shortcuts (PC): V W R P tools, G grid, Strg+Z undo
  useEffect(() => {
    if (!pc) return undefined;
    const onKey = (e) => {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoLast(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = TOOLS.find((x) => x[2].toLowerCase() === e.key.toLowerCase());
      if (t) setTool(t[0]);
      if (e.key.toLowerCase() === 'g') setGrid((g) => !g);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const addFloor = () => {
    setFloors((fs) => [...fs, { id: newId(), name: fs.length ? 'Neues Stockwerk' : 'Ground floor', image: '', rooms: {} }]);
    setCur(floors.length);
  };
  const copyFloor = (f) => {
    // walls + areas + format; rooms can only live on one floor, so the copy starts without them
    setFloors((fs) => [...fs, {
      id: newId(), name: `${f.name} (Kopie)`.slice(0, 30), image: '', rooms: {},
      ...(f.ratio ? { ratio: f.ratio } : {}),
      ...(f.walls ? { walls: f.walls } : {}),
      ...(f.areas ? { areas: f.areas.map((a, i) => ({ ...a, uid: '', id: `${a.id.slice(0, 14)}c${i}` })) } : {}),
    }]);
    setCur(floors.length);
  };
  const move = (i, d) => setFloors((fs) => {
    const a = [...fs];
    const j = i + d;
    if (j < 0 || j >= a.length) return fs;
    [a[i], a[j]] = [a[j], a[i]];
    return a;
  });
  const remove = (f) => {
    if (!window.confirm(`Stockwerk „${f.name}“ entfernen? Die Räume darauf kommen zurück in die Liste.`)) return;
    remember();
    setFloors((fs) => fs.filter((x) => x.id !== f.id));
    setCur(0);
  };
  const upload = async (file) => {
    if (!file || !floor) return;
    setUploading(true);
    try {
      const r = await fetch(`./api/house/image?floor=${encodeURIComponent(floor.id)}`, { method: 'POST', body: file });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      patchFloor(floor.id, { image: data.result.image });
    } catch (e) {
      onError(e);
    } finally {
      setUploading(false);
    }
  };

  /** Put a Sonos room into an area (one area per room, in the whole house). uid '' = unlink. */
  const linkArea = (areaId, uid) => {
    remember();
    setFloors((fs) => fs.map((f) => {
      const rooms = { ...f.rooms };
      let areas = f.areas?.map((a) => (uid && a.uid === uid && a.id !== areaId ? { ...a, uid: '' } : a));
      if (uid) delete rooms[uid];
      if (f.id === floor.id && areas) {
        areas = areas.map((a) => (a.id === areaId ? { ...a, uid } : a));
        if (uid) rooms[uid] = centroid(areas.find((a) => a.id === areaId).pts);
      }
      return { ...f, rooms, ...(areas ? { areas } : {}) };
    }));
  };

  // drag rooms (from the list or already placed) with finger or mouse; dropped into an empty area = linked to it
  useEffect(() => {
    if (!drag) return undefined;
    const moveFn = (e) => setDrag((d) => d && { ...d, x: e.clientX, y: e.clientY });
    const up = (e) => {
      const r = canvas.current?.getBoundingClientRect();
      const uid = drag.uid;
      setDrag(null);
      if (!floor) return;
      const isIn = r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      const drop = isIn ? [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] : null;
      remember();
      setFloors((fs) => fs.map((f) => {
        const rooms = { ...f.rooms };
        delete rooms[uid];
        const here = drop && f.id === floor.id;
        // a Cast speaker only gets a spot – drawn areas belong to Sonos rooms
        const target = here && !isCast(uid) ? f.areas?.find((a) => (!a.uid || a.uid === uid) && inside(drop, a.pts)) : null;
        const areas = f.areas?.map((a) => (a.id === target?.id ? { ...a, uid } : a.uid === uid ? { ...a, uid: '' } : a));
        if (here) rooms[uid] = target ? centroid(target.pts) : drop;
        return { ...f, rooms, ...(areas ? { areas } : {}) };
      }));
      if (drop && isCast(uid)) offerVerbund(uid, drop);
    };
    window.addEventListener('pointermove', moveFn);
    window.addEventListener('pointerup', up, { once: true });
    return () => { window.removeEventListener('pointermove', moveFn); window.removeEventListener('pointerup', up); };
  }, [drag?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (uid) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDrag({ uid, x: e.clientX, y: e.clientY });
  };
  const nameOf = (uid) => state?.speakers?.find((s) => s.uid === uid)?.name ?? castOf(state, uid)?.name ?? uid;

  /** 2.25: a Cast speaker dropped next to a Sonos – offer to let it play along there (its Verbund, or a new one). */
  const offerVerbund = (entity, pt) => {
    const dev = castOf(state, entity);
    if (!dev || !floor) return;
    const isSonos = (u) => (state?.speakers ?? []).some((s) => s.uid === u);
    // the Sonos room it stands in: a drawn area first, else the nearest Sonos within 15 % of the floor
    let uid = (floor.areas ?? []).find((a) => a.uid && isSonos(a.uid) && inside(pt, a.pts))?.uid;
    if (!uid) {
      let best = 0.15;
      for (const k of Object.keys(floor.rooms)) {
        if (isCast(k) || !isSonos(k)) continue;
        const q = roomPos(floor, k);
        const d = Math.hypot(q[0] - pt[0], q[1] - pt[1]);
        if (d < best) { best = d; uid = k; }
      }
    }
    if (!uid) return;
    const scenes = state?.scenes ?? [];
    const v = scenes.find((s) => s.verbund && s.members.includes(uid));
    if (v && dev.verbund === v.id) return; // already plays along there
    const old = verbundOfCast(state, dev);
    const room = nameOf(uid);
    let question = v
      ? `${dev.name} in den Verbund „${v.name}“ aufnehmen? Dann spielt er dort mit.`
      : `${dev.name} mit „${room}“ verbinden? SonosPulse legt dafür den Verbund „${room}“ an, dann spielt er dort mit.`;
    if (old) question += `\n\nBisher spielt er im Verbund „${old.name}“ mit – dort wird er herausgenommen.`;
    // after the drop has been drawn
    setTimeout(async () => {
      if (!window.confirm(question)) return;
      const ids = (x) => (x.casts ?? []).map((c) => c.entity);
      try {
        if (old) await command('update_scene', { id: old.id, data: { casts: ids(old).filter((e) => e !== entity) } });
        if (v) await command('update_scene', { id: v.id, data: { casts: [...ids(v), entity] } });
        else await command('save_scene', { data: { name: room, verbund: true, members: [uid], coordinator: uid, casts: [entity] } });
      } catch (e) {
        onError(e);
      }
    }, 60);
  };
  const selArea = sel?.type === 'area' ? floor?.areas?.find((a) => a.id === sel.id) : null;
  const selWall = sel?.type === 'wall' ? floor?.walls?.[sel.i] : null;
  const ratios = floor?.image ? RATIOS : RATIOS.slice(1);
  const curRatio = floor?.ratio ?? (floor?.image ? null : 16 / 9);
  const freeRatio = curRatio && !ratios.some(([, v]) => v && Math.abs(v - curRatio) < 0.01);
  const drawing = pc && tool !== 'select';

  // free format: drag the corner of the floor
  const startResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    remember();
    const r = canvas.current.getBoundingClientRect();
    const moveFn = (ev) => {
      const w = Math.max(80, ev.clientX - r.left);
      const h = Math.max(80, ev.clientY - r.top);
      edit(() => ({ ratio: Math.round(Math.min(4, Math.max(0.25, w / h)) * 100) / 100 }), false);
    };
    const up = () => { window.removeEventListener('pointermove', moveFn); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', moveFn);
    window.addEventListener('pointerup', up);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between px-1">
        <h3 className="text-2xl font-bold tracking-tight">Haus bearbeiten</h3>
        <button type="button" onClick={onDone} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black">Fertig</button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Stockwerke (oben → unten)</div>
          {floors.map((f, i) => (
            <div key={f.id} className={`flex items-center gap-1 rounded-xl p-1.5 ring-1 ${i === cur ? 'bg-white/10 ring-accent/60' : 'bg-white/5 ring-white/10'}`}>
              <input value={f.name} maxLength={30} onFocus={() => setCur(i)} onChange={(e) => patchFloor(f.id, { name: e.target.value })}
                className="min-w-0 flex-1 select-text rounded-lg bg-transparent px-2 py-1.5 text-sm outline-none focus:bg-white/10" />
              <button type="button" aria-label="Nach oben" onClick={() => move(i, -1)} className="btn-icon h-8 w-8 text-white/50"><Up size={16} /></button>
              <button type="button" aria-label="Nach unten" onClick={() => move(i, 1)} className="btn-icon h-8 w-8 text-white/50"><Down size={16} /></button>
              <button type="button" aria-label="Entfernen" onClick={() => remove(f)} className="btn-icon h-8 w-8 text-white/50 hover:text-red-300"><Close size={14} /></button>
            </div>
          ))}
          <div className="flex gap-1.5">
            <button type="button" onClick={addFloor} className="chip flex-1 justify-center border border-dashed border-white/25 py-2 text-sm text-white/70">
              <Plus size={14} /> Stockwerk
            </button>
            {floor && hasPlan(floor) && (
              <button type="button" onClick={() => copyFloor(floor)} title="Wände und Räume dieses Stockwerks kopieren"
                className="chip flex-1 justify-center border border-dashed border-white/25 py-2 text-sm text-white/70">Kopieren</button>
            )}
          </div>

          {selArea && (
            <div className="animate-in space-y-2 rounded-2xl bg-white/[0.06] p-3 ring-1 ring-accent/40">
              <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Raum-Fläche</div>
              <label className="block text-xs text-white/55">Sonos-Raum
                <select value={selArea.uid} onChange={(e) => linkArea(selArea.id, e.target.value)}
                  className="mt-1 block w-full rounded-lg bg-white/10 px-2 py-2 text-sm text-white outline-none ring-1 ring-white/10">
                  <option value="" className="bg-ink">– keiner (z. B. Flur) –</option>
                  {(state?.speakers ?? []).map((s) => (
                    <option key={s.uid} value={s.uid} className="bg-ink">
                      {s.name}{placed.has(s.uid) && s.uid !== selArea.uid ? ' (woanders gesetzt)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {!selArea.uid && (
                <label className="block text-xs text-white/55">Name
                  <input value={selArea.name} maxLength={30} placeholder="z. B. Flur"
                    onChange={(e) => edit((f) => ({ areas: f.areas.map((a) => (a.id === selArea.id ? { ...a, name: e.target.value } : a)) }), false)}
                    className="mt-1 block w-full select-text rounded-lg bg-white/10 px-2 py-2 text-sm outline-none ring-1 ring-white/10" />
                </label>
              )}
              <button type="button" onClick={() => { edit((f) => ({ areas: f.areas.filter((a) => a.id !== selArea.id) })); setSel(null); }}
                className="chip bg-white/10 px-3 py-1.5 text-sm text-red-300 ring-1 ring-white/10">Fläche löschen</button>
            </div>
          )}
          {selWall && (
            <div className="animate-in flex items-center justify-between rounded-2xl bg-white/[0.06] p-3 ring-1 ring-accent/40">
              <span className="text-sm font-semibold">Wand</span>
              <button type="button" onClick={() => { edit((f) => ({ walls: f.walls.filter((_, i) => i !== sel.i) })); setSel(null); }}
                className="chip bg-white/10 px-3 py-1.5 text-sm text-red-300 ring-1 ring-white/10">Löschen</button>
            </div>
          )}

          {floor && (
            <>
              <div className="pt-3 text-xs font-semibold uppercase tracking-widest text-white/45">Noch nicht platziert</div>
              <p className="text-xs text-white/40">Auf „{floor.name}“ ziehen – in eine gezeichnete Fläche fallen lassen = Raum gehört zu dieser Fläche.</p>
              <div className="flex flex-wrap gap-1.5">
                {unplaced.map((s) => (
                  <button key={s.uid} type="button" onPointerDown={startDrag(s.uid)} style={{ touchAction: 'none' }}
                    className="chip cursor-grab bg-white/10 px-3 py-1.5 text-sm ring-1 ring-white/10 active:cursor-grabbing">{s.name}</button>
                ))}
                {unplacedCasts.map((d) => (
                  <button key={d.entity} type="button" onPointerDown={startDrag(d.entity)} style={{ touchAction: 'none' }}
                    title="Mitspieler – neben einen Sonos ziehen, dann spielt er dort mit"
                    className="chip cursor-grab bg-white/10 px-3 py-1.5 text-sm ring-1 ring-white/10 active:cursor-grabbing">
                    <MemberIcon device={d} size={14} /> {d.name}
                  </button>
                ))}
                {!unplaced.length && !unplacedCasts.length && <span className="text-xs text-white/40">Alle Räume sind platziert ✓</span>}
              </div>
              {unplacedCasts.length > 0 && (
                <p className="text-xs text-white/40">Mitspieler (Nest Mini, Sonos S2) neben einen Sonos ziehen – SonosPulse fragt dann, ob er dort mitspielen soll.</p>
              )}
            </>
          )}
        </div>
        {floor ? (
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs text-white/45">Format</span>
              {ratios.map(([label, v]) => (
                <Chip key={label} on={!freeRatio && (v ? curRatio && Math.abs(v - curRatio) < 0.01 : !floor.ratio)}
                  onClick={() => { remember(); patchFloor(floor.id, { ratio: v || undefined }); }}>
                  {label === 'Auto' ? 'Wie Bild' : label}
                </Chip>
              ))}
              {freeRatio && <Chip on>Frei {curRatio.toFixed(2)}</Chip>}
              <span className="mx-1 h-5 w-px bg-white/15" />
              <label className="chip cursor-pointer bg-white/10 px-3 py-1.5 text-sm text-white/75 ring-1 ring-white/10 hover:bg-white/15">
                {uploading ? 'Lade hoch …' : floor.image ? 'Bild ersetzen' : 'Bild als Vorlage'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                  onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              {floor.image && (
                <Chip on={!floor.hide_image} title="Aus = Bild nur hier beim Zeichnen als Vorlage"
                  onClick={() => patchFloor(floor.id, { hide_image: !floor.hide_image || undefined })}>
                  {floor.hide_image ? 'Bild nur Vorlage' : 'Bild im Haus zeigen'}
                </Chip>
              )}
            </div>

            {pc ? (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                {TOOLS.map(([id, label, key, help]) => (
                  <Chip key={id} on={tool === id} title={`${help} (Taste ${key})`} onClick={() => setTool(id)}>{label}</Chip>
                ))}
                <span className="mx-1 h-5 w-px bg-white/15" />
                <Chip on={grid} title="Einrasten am Raster (Taste G) · Alt gedrückt = frei" onClick={() => setGrid((g) => !g)}>Raster</Chip>
                <Chip title="Rückgängig (Strg+Z)" onClick={undoLast}>↶ Zurück</Chip>
              </div>
            ) : (
              <p className="mb-2 text-xs text-white/45">Wände und Räume zeichnen geht am PC. Hier kannst du Format, Bild und Räume setzen.</p>
            )}

            <div className="surface rounded-3xl p-3">
              <FloorCanvas floor={floor} canvasRef={canvas} maxH="calc(100vh - 360px)" edit grid={grid && pc}>
                {pc ? (
                  <PlanEditLayer floor={floor} tool={tool} grid={grid} canvasRef={canvas} sel={sel} setSel={setSel} edit={edit} />
                ) : (
                  <PlanLayer floor={floor} state={state} readOnly />
                )}
                <GroupLines floor={floor} state={state} />
                {Object.keys(floor.rooms).map((uid) => {
                  const pos = roomPos(floor, uid);
                  return (
                    <button key={uid} type="button" onPointerDown={startDrag(uid)}
                      style={{ left: `${pos[0] * 100}%`, top: `${pos[1] * 100}%`, touchAction: 'none', pointerEvents: drawing ? 'none' : undefined }}
                      className={`absolute z-10 flex -translate-x-1/2 -translate-y-1/2 cursor-grab flex-col items-center gap-1 ${drag?.uid === uid ? 'opacity-30' : ''}`}>
                      {isCast(uid) ? (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-black ring-2 ring-white"><MemberIcon device={castOf(state, uid)} size={13} /></span>
                      ) : !areaOf(floor, uid) && <span className="h-4 w-4 rounded-full bg-accent ring-2 ring-white" />}
                      <span className="rounded-lg bg-black/70 px-2 py-0.5 text-xs font-semibold">{nameOf(uid)}</span>
                    </button>
                  );
                })}
                {pc && (
                  <span role="presentation" title="Format frei ziehen" onPointerDown={startResize}
                    className="absolute -bottom-2 -right-2 z-30 h-4 w-4 cursor-nwse-resize rounded-[4px] bg-white/80 ring-2 ring-black/30" />
                )}
              </FloorCanvas>
            </div>
            {pc && (
              <p className="mt-2 px-1 text-xs text-white/45">{TOOLS.find((t) => t[0] === tool)[3]} · Strg+Z = zurück · Raum zurück in die Liste: vom Plan wegziehen</p>
            )}
          </div>
        ) : (
          <div className="surface flex items-center justify-center rounded-3xl p-10 text-sm text-white/50">Lege zuerst ein Stockwerk an.</div>
        )}
      </div>
      {drag && (
        <div className="pointer-events-none fixed z-[70] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent px-3 py-1.5 text-sm font-semibold text-black shadow-xl"
          style={{ left: drag.x, top: drag.y }}>
          {nameOf(drag.uid)}
        </div>
      )}
    </div>
  );
}
