// Edit mode of the floor plan (rare, mostly on the PC): floors, picture, walls, rooms. Loaded only when it is opened.
import { useEffect, useRef, useState } from 'react';
import { Close, Down, Plus, Up } from './Icons.jsx';
import { MemberIcon } from './CastMember.jsx';
import { FloorCanvas, GroupLines, castOf, isCast, verbundOfCast } from './House.jsx';
import { RATIOS, areaOf, centroid, hasPlan, inside, roomPos } from '../lib/plan.js';
import { PlanEditLayer, PlanLayer } from './Plan.jsx';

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
      className={`btn min-h-[36px] px-3 ${on ? 'btn-main' : ''}`}>
      {children}
    </button>
  );
}

/** Edit mode: floors (add, copy, rename, order, delete), format, picture, drawn plan (PC), drag rooms onto the floor. */
export default function HouseEditor({ house, update, state, command, onError, onDone }) {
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
      <div className="flex items-center justify-between pb-5 pt-5">
        <h1 className="text-title font-bold tracking-tight">Grundriss bearbeiten</h1>
        <button type="button" onClick={onDone} className="btn btn-main">Fertig</button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="space-y-2">
          <div className="label">Stockwerke (oben → unten)</div>
          {floors.map((f, i) => (
            <div key={f.id} className={`flex items-center gap-1 rounded-md p-1.5 ${i === cur ? 'bg-fill-2' : 'bg-fill'}`}>
              <input value={f.name} maxLength={30} onFocus={() => setCur(i)} onChange={(e) => patchFloor(f.id, { name: e.target.value })}
                className="min-w-0 flex-1 select-text rounded-md bg-transparent px-2 py-1.5 text-body outline-none focus:bg-page" />
              <button type="button" aria-label="Nach oben" onClick={() => move(i, -1)} className="btn-icon h-8 w-8 text-fg-2"><Up size={16} /></button>
              <button type="button" aria-label="Nach unten" onClick={() => move(i, 1)} className="btn-icon h-8 w-8 text-fg-2"><Down size={16} /></button>
              <button type="button" aria-label="Entfernen" onClick={() => remove(f)} className="btn-icon h-8 w-8 text-fg-2 hover:text-bad"><Close size={14} /></button>
            </div>
          ))}
          <div className="flex gap-1.5">
            <button type="button" onClick={addFloor} className="btn flex-1 ">
              <Plus size={14} /> Stockwerk
            </button>
            {floor && hasPlan(floor) && (
              <button type="button" onClick={() => copyFloor(floor)} title="Wände und Räume dieses Stockwerks kopieren"
                className="btn flex-1 ">Kopieren</button>
            )}
          </div>

          {selArea && (
            <div className="animate-in space-y-2 rounded-md bg-fill p-3">
              <div className="label">Raum-Fläche</div>
              <label className="block text-meta text-fg-2">Sonos-Raum
                <select value={selArea.uid} onChange={(e) => linkArea(selArea.id, e.target.value)}
                  className="field mt-1 bg-page py-2 text-body">
                  <option value="">– keiner (z. B. Flur) –</option>
                  {(state?.speakers ?? []).map((s) => (
                    <option key={s.uid} value={s.uid}>
                      {s.name}{placed.has(s.uid) && s.uid !== selArea.uid ? ' (woanders gesetzt)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {!selArea.uid && (
                <label className="block text-meta text-fg-2">Name
                  <input value={selArea.name} maxLength={30} placeholder="z. B. Flur"
                    onChange={(e) => edit((f) => ({ areas: f.areas.map((a) => (a.id === selArea.id ? { ...a, name: e.target.value } : a)) }), false)}
                    className="field mt-1 bg-page py-2 text-body" />
                </label>
              )}
              <button type="button" onClick={() => { edit((f) => ({ areas: f.areas.filter((a) => a.id !== selArea.id) })); setSel(null); }}
                className="btn min-h-[36px] bg-fill-2 px-3 text-bad">Fläche löschen</button>
            </div>
          )}
          {selWall && (
            <div className="animate-in flex items-center justify-between rounded-md bg-fill p-3">
              <span className="text-body font-semibold">Wand</span>
              <button type="button" onClick={() => { edit((f) => ({ walls: f.walls.filter((_, i) => i !== sel.i) })); setSel(null); }}
                className="btn min-h-[36px] bg-fill-2 px-3 text-bad">Löschen</button>
            </div>
          )}

          {floor && (
            <>
              <div className="label pt-3">Noch nicht platziert</div>
              <p className="text-meta text-fg-2">Auf „{floor.name}“ ziehen – in eine gezeichnete Fläche fallen lassen = Raum gehört zu dieser Fläche.</p>
              <div className="flex flex-wrap gap-1.5">
                {unplaced.map((s) => (
                  <button key={s.uid} type="button" onPointerDown={startDrag(s.uid)} style={{ touchAction: 'none' }}
                    className="btn min-h-[36px] cursor-grab px-3 active:cursor-grabbing">{s.name}</button>
                ))}
                {unplacedCasts.map((d) => (
                  <button key={d.entity} type="button" onPointerDown={startDrag(d.entity)} style={{ touchAction: 'none' }}
                    title="Mitspieler – neben einen Sonos ziehen, dann spielt er dort mit"
                    className="btn min-h-[36px] cursor-grab px-3 active:cursor-grabbing">
                    <MemberIcon device={d} size={14} /> {d.name}
                  </button>
                ))}
                {!unplaced.length && !unplacedCasts.length && <span className="text-meta text-fg-2">Alle Räume sind platziert.</span>}
              </div>
              {unplacedCasts.length > 0 && (
                <p className="text-meta text-fg-2">Mitspieler (Nest Mini, Sonos S2) neben einen Sonos ziehen – SonosPulse fragt dann, ob er dort mitspielen soll.</p>
              )}
            </>
          )}
        </div>
        {floor ? (
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-meta text-fg-2">Format</span>
              {ratios.map(([label, v]) => (
                <Chip key={label} on={!freeRatio && (v ? curRatio && Math.abs(v - curRatio) < 0.01 : !floor.ratio)}
                  onClick={() => { remember(); patchFloor(floor.id, { ratio: v || undefined }); }}>
                  {label === 'Auto' ? 'Wie Bild' : label}
                </Chip>
              ))}
              {freeRatio && <Chip on>Frei {curRatio.toFixed(2)}</Chip>}
              <span className="mx-1 h-5 w-px bg-line" />
              <label className="btn min-h-[36px] cursor-pointer px-3">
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
                <span className="mx-1 h-5 w-px bg-line" />
                <Chip on={grid} title="Einrasten am Raster (Taste G) · Alt gedrückt = frei" onClick={() => setGrid((g) => !g)}>Raster</Chip>
                <Chip title="Rückgängig (Strg+Z)" onClick={undoLast}>↶ Zurück</Chip>
              </div>
            ) : (
              <p className="mb-2 text-meta text-fg-2">Wände und Räume zeichnen geht am PC. Hier kannst du Format, Bild und Räume setzen.</p>
            )}

            <div className="rounded-md bg-fill p-3">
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
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-fg text-page"><MemberIcon device={castOf(state, uid)} size={13} /></span>
                      ) : !areaOf(floor, uid) && <span className="h-4 w-4 rounded-full bg-fg-2" />}
                      <span className="rounded-md bg-page/80 px-2 py-0.5 text-meta font-semibold">{nameOf(uid)}</span>
                    </button>
                  );
                })}
                {pc && (
                  <span role="presentation" title="Format frei ziehen" onPointerDown={startResize}
                    className="absolute -bottom-2 -right-2 z-30 h-4 w-4 cursor-nwse-resize rounded-sm bg-fg" />
                )}
              </FloorCanvas>
            </div>
            {pc && (
              <p className="mt-2 px-1 text-meta text-fg-2">{TOOLS.find((t) => t[0] === tool)[3]} · Strg+Z = zurück · Raum zurück in die Liste: vom Plan wegziehen</p>
            )}
          </div>
        ) : (
          <div className="note">Lege zuerst ein Stockwerk an.</div>
        )}
      </div>
      {drag && (
        <div className="pointer-events-none fixed z-[70] -translate-x-1/2 -translate-y-1/2 rounded-md bg-fg px-3 py-1.5 text-body font-semibold text-page"
          style={{ left: drag.x, top: drag.y }}>
          {nameOf(drag.uid)}
        </div>
      )}
    </div>
  );
}
