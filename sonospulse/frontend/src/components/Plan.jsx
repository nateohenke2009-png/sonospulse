// 2.13: the drawn floor plan – room areas (rectangles or polygons with slanted sides) and walls.
// PlanLayer shows it (phone + PC), PlanEditLayer draws it (PC with mouse).
import { useEffect, useRef, useState } from 'react';
import { useLongPress } from '../lib/gestures.js';
import { centroid, gridStep, hasPlan, newAreaId, roomInfo, snapPoint, toPoints } from '../lib/plan.js';

const WALL = 'rgb(var(--fg) / .6)';

function AreaShape({ area, state, selected, onSelect, onToggleGroup, readOnly }) {
  const info = area.uid ? roomInfo(state, area.uid) : null;
  const press = useLongPress(() => area.uid && onToggleGroup?.(area.uid));
  const vol = info?.sp?.volume ?? 0;
  const grouped = info?.g?.members?.length > 1;
  let fill = 'rgb(var(--fg) / .03)';
  let stroke = 'rgb(var(--fg) / .16)';
  let width = 1.5;
  if (info?.playing) {
    // the room glows in the cover colour, brighter when louder; a playing group shares one outline
    fill = `rgb(var(--accent) / ${(0.16 + (0.34 * vol) / 100).toFixed(2)})`;
    stroke = 'rgb(var(--accent) / .9)';
    width = 2;
  } else if (info?.sp) {
    fill = 'rgb(var(--fg) / .06)';
    stroke = 'rgb(var(--fg) / .3)';
  }
  if (selected) { stroke = 'rgb(var(--fg))'; width = 2.5; }
  const clickable = Boolean(info?.sp) && !readOnly;
  return (
    <polygon points={toPoints(area.pts)} vectorEffect="non-scaling-stroke" strokeWidth={width} strokeLinejoin="round"
      strokeDasharray={grouped && !info.playing ? '5 5' : undefined} className={info?.playing ? 'house-glow' : ''}
      style={{ fill, stroke, pointerEvents: clickable ? 'auto' : 'none', cursor: clickable ? 'pointer' : undefined, transition: 'fill .6s, stroke .6s' }}
      onClick={clickable ? () => onSelect?.(area.uid) : undefined} {...(clickable ? press : {})} />
  );
}

/** Names of areas without a Sonos room (Flur, Küche …). Linked rooms get the normal marker. */
function AreaNames({ floor }) {
  return (floor.areas ?? []).filter((a) => !a.uid && a.name).map((a) => {
    const [x, y] = centroid(a.pts);
    return (
      <span key={a.id} className="pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2 truncate text-[11px] font-semibold text-white/45"
        style={{ left: `${x * 100}%`, top: `${y * 100}%`, maxWidth: '9rem' }}>
        {a.name}
      </span>
    );
  });
}

export function PlanLayer({ floor, state, selected, onSelect, onToggleGroup, readOnly }) {
  if (!hasPlan(floor)) return null;
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {(floor.areas ?? []).map((a) => (
          <AreaShape key={a.id} area={a} state={state} selected={selected && selected === a.uid} readOnly={readOnly}
            onSelect={onSelect} onToggleGroup={onToggleGroup} />
        ))}
        {(floor.walls ?? []).map((w, i) => (
          <line key={i} x1={w[0] * 100} y1={w[1] * 100} x2={w[2] * 100} y2={w[3] * 100} vectorEffect="non-scaling-stroke"
            strokeWidth={3} strokeLinecap="round" style={{ stroke: WALL }} />
        ))}
      </svg>
      <AreaNames floor={floor} />
    </>
  );
}

// ----------------------------------------------------------------------------- editor (PC)
const near = (a, b, r, px) => Math.hypot((a[0] - b[0]) * r.width, (a[1] - b[1]) * r.height) < px;

function Handle({ p, onPointerDown, onDoubleClick, kind = 'corner', title }) {
  return (
    <span role="presentation" title={title} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick}
      className={`absolute z-30 -translate-x-1/2 -translate-y-1/2 cursor-move ${kind === 'mid'
        ? 'h-2.5 w-2.5 rounded-full bg-accent/70 ring-1 ring-white/70 hover:bg-accent'
        : 'h-3 w-3 rounded-[3px] bg-white ring-2 ring-accent'}`}
      style={{ left: `${p[0] * 100}%`, top: `${p[1] * 100}%`, touchAction: 'none' }} />
  );
}

/**
 * Drawing on top of the floor. tool: select | wall | rect | poly. edit(fn, push) changes the floor
 * (fn gets the floor, returns the changed fields; push = remember for Strg+Z).
 */
export function PlanEditLayer({ floor, tool, grid, canvasRef, sel, setSel, edit }) {
  const [draft, setDraft] = useState(null); // wall {from} · rect {start, cur} · poly {pts}
  const [hover, setHover] = useState(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(null);
  const areas = floor.areas ?? [];
  const walls = floor.walls ?? [];

  useEffect(() => { setDraft(null); setHover(null); }, [tool, floor.id]);

  const rect = () => canvasRef.current.getBoundingClientRect();
  const raw = (e, r) => [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  const snapE = (e, { from, skip } = {}) => {
    const r = rect();
    const targets = [
      ...walls.flatMap((w, i) => (skip?.wall === i ? [] : [[w[0], w[1]], [w[2], w[3]]])),
      ...areas.flatMap((a) => (skip?.area === a.id ? [] : a.pts)),
      ...(draft?.pts ?? []),
    ];
    return snapPoint(raw(e, r), r, {
      from, angle: e.shiftKey && Boolean(from), grid: grid && !e.altKey, targets,
      segments: walls.filter((_, i) => skip?.wall !== i),
    });
  };

  const addArea = (pts) => {
    const id = newAreaId();
    edit((f) => ({ areas: [...(f.areas ?? []), { id, uid: '', name: '', pts }] }));
    setSel({ type: 'area', id });
  };
  const finishPoly = (pts) => {
    setDraft(null);
    if (pts.length >= 3) addArea(pts);
  };
  const removeSel = () => {
    if (sel?.type === 'area') edit((f) => ({ areas: (f.areas ?? []).filter((a) => a.id !== sel.id) }));
    if (sel?.type === 'wall') edit((f) => ({ walls: (f.walls ?? []).filter((_, i) => i !== sel.i) }));
    setSel(null);
  };

  // keys while drawing: Esc cancels, Enter closes a polygon, Entf removes the selection
  useEffect(() => {
    const onKey = (e) => {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName)) return;
      if (e.key === 'Escape') {
        if (draft) setDraft(null); else setSel(null);
      } else if (e.key === 'Enter' && tool === 'poly' && draft?.pts) {
        finishPoly(draft.pts);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !draft) {
        e.preventDefault();
        removeSel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------- select tool: move areas, corners, walls
  const startDrag = (e, d) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const r = rect();
    drag.current = { ...d, r, start: raw(e, r), pushed: false };
    setDragging(true);
  };
  useEffect(() => {
    if (!dragging) return undefined;
    const apply = (fn) => {
      const d = drag.current;
      edit(fn, !d.pushed);
      d.pushed = true;
    };
    const move = (e) => {
      const d = drag.current;
      if (!d) return;
      const r = rect();
      const [x, y] = raw(e, r);
      if (!d.pushed && near([x, y], d.start, r, 3)) return; // a click, not a drag
      if (d.kind === 'area' || d.kind === 'wall') {
        const base = d.kind === 'area' ? d.base : [[d.base[0], d.base[1]], [d.base[2], d.base[3]]];
        let dx = x - d.start[0];
        let dy = y - d.start[1];
        if (grid && !e.altKey) {
          const [gx, gy] = gridStep(r);
          dx = Math.round(dx / gx) * gx;
          dy = Math.round(dy / gy) * gy;
        }
        const xs = base.map((p) => p[0]);
        const ys = base.map((p) => p[1]);
        dx = Math.min(1 - Math.max(...xs), Math.max(-Math.min(...xs), dx));
        dy = Math.min(1 - Math.max(...ys), Math.max(-Math.min(...ys), dy));
        const moved = base.map(([px, py]) => [px + dx, py + dy]);
        if (d.kind === 'area') apply((f) => ({ areas: f.areas.map((a) => (a.id === d.id ? { ...a, pts: moved } : a)) }));
        else apply((f) => ({ walls: f.walls.map((w, i) => (i === d.i ? [...moved[0], ...moved[1]] : w)) }));
      } else if (d.kind === 'vertex') {
        const pts = d.base;
        const from = e.shiftKey ? pts[(d.v - 1 + pts.length) % pts.length] : undefined;
        const p = snapE(e, { from, skip: { area: d.id } });
        apply((f) => ({ areas: f.areas.map((a) => (a.id === d.id ? { ...a, pts: pts.map((q, j) => (j === d.v ? p : q)) } : a)) }));
      } else if (d.kind === 'end') {
        const w = d.base;
        const other = d.end ? [w[0], w[1]] : [w[2], w[3]];
        const p = snapE(e, { from: e.shiftKey ? other : undefined, skip: { wall: d.i } });
        const nw = d.end ? [...other, ...p] : [...p, ...other];
        apply((f) => ({ walls: f.walls.map((x2, i) => (i === d.i ? nw : x2)) }));
      }
    };
    const up = () => {
      drag.current = null;
      setDragging(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [dragging]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------- draw tools
  const onDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = rect();
    if (tool === 'wall') {
      const p = snapE(e, { from: draft?.from });
      if (!draft) { setDraft({ from: p }); return; }
      if (near(p, draft.from, r, 4)) { setDraft(null); return; } // click on the same spot = done
      edit((f) => ({ walls: [...(f.walls ?? []), [...draft.from, ...p]] }));
      setDraft({ from: p }); // keep going from the end
    } else if (tool === 'rect') {
      const p = snapE(e);
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setDraft({ start: p, cur: p });
    } else if (tool === 'poly') {
      const pts = draft?.pts ?? [];
      const last = pts[pts.length - 1];
      if (pts.length >= 3 && near(raw(e, r), pts[0], r, 12)) { finishPoly(pts); return; }
      const p = snapE(e, { from: last });
      if (last && near(p, last, r, 4)) return; // second click of a double click
      setDraft({ pts: [...pts, p] });
    }
  };
  const onMove = (e) => {
    if (tool === 'rect' && draft?.start) setDraft((d) => d && { ...d, cur: snapE(e) });
    else setHover(snapE(e, { from: tool === 'wall' ? draft?.from : draft?.pts?.[draft.pts.length - 1] }));
  };
  const onUp = (e) => {
    if (tool !== 'rect' || !draft?.start) return;
    const r = rect();
    const [x0, y0] = draft.start;
    const [x1, y1] = snapE(e);
    setDraft(null);
    if (Math.abs(x1 - x0) * r.width < 12 || Math.abs(y1 - y0) * r.height < 12) return;
    addArea([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  };
  const stopDraw = (e) => {
    e.preventDefault();
    if (tool === 'poly' && draft?.pts) finishPoly(draft.pts); else setDraft(null);
  };

  const selArea = sel?.type === 'area' ? areas.find((a) => a.id === sel.id) : null;
  const selWall = sel?.type === 'wall' ? walls[sel.i] : null;
  const drawing = tool !== 'select';
  const L = (a, b, props) => (
    <line x1={a[0] * 100} y1={a[1] * 100} x2={b[0] * 100} y2={b[1] * 100} vectorEffect="non-scaling-stroke" strokeLinecap="round" {...props} />
  );

  return (
    <>
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none"
        style={{ pointerEvents: drawing ? 'none' : 'auto' }}>
        <rect x="0" y="0" width="100" height="100" fill="transparent" onPointerDown={() => setSel(null)} />
        {areas.map((a) => {
          const on = selArea?.id === a.id;
          return (
            <polygon key={a.id} points={toPoints(a.pts)} vectorEffect="non-scaling-stroke" strokeWidth={on ? 2.5 : 1.5} strokeLinejoin="round"
              style={{ fill: a.uid ? 'rgb(var(--accent) / .16)' : 'rgb(var(--fg) / .06)', stroke: on ? 'rgb(var(--fg))' : 'rgb(var(--fg) / .35)', cursor: 'move' }}
              onPointerDown={(e) => { setSel({ type: 'area', id: a.id }); startDrag(e, { kind: 'area', id: a.id, base: a.pts }); }} />
          );
        })}
        {walls.map((w, i) => (
          <g key={i}>
            {L([w[0], w[1]], [w[2], w[3]], { strokeWidth: selWall && sel.i === i ? 5 : 3.5, style: { stroke: selWall && sel.i === i ? 'rgb(var(--accent))' : WALL } })}
            {L([w[0], w[1]], [w[2], w[3]], {
              strokeWidth: 14, stroke: 'transparent', style: { cursor: 'move', pointerEvents: 'stroke' },
              onPointerDown: (e) => { setSel({ type: 'wall', i }); startDrag(e, { kind: 'wall', i, base: w }); },
            })}
          </g>
        ))}
        {/* what is being drawn right now */}
        {tool === 'wall' && draft?.from && hover && L(draft.from, hover, { strokeWidth: 3.5, strokeDasharray: '6 5', style: { stroke: 'rgb(var(--accent))' } })}
        {tool === 'rect' && draft?.start && (
          <polygon points={toPoints([draft.start, [draft.cur[0], draft.start[1]], draft.cur, [draft.start[0], draft.cur[1]]])}
            vectorEffect="non-scaling-stroke" strokeWidth={2} strokeDasharray="6 5" style={{ fill: 'rgb(var(--accent) / .15)', stroke: 'rgb(var(--accent))' }} />
        )}
        {tool === 'poly' && draft?.pts && (
          <polyline points={toPoints(hover ? [...draft.pts, hover] : draft.pts)} vectorEffect="non-scaling-stroke" strokeWidth={2}
            strokeDasharray="6 5" strokeLinejoin="round" style={{ fill: 'rgb(var(--accent) / .12)', stroke: 'rgb(var(--accent))' }} />
        )}
      </svg>

      <AreaNames floor={floor} />
      {areas.filter((a) => !a.uid && !a.name).map((a) => {
        const [x, y] = centroid(a.pts);
        return (
          <span key={a.id} className="pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2 text-[11px] text-white/35"
            style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>ohne Sonos</span>
        );
      })}

      {/* corner handles of the selection; dots in between add a corner (L-shapes, slanted sides) */}
      {!drawing && selArea && selArea.pts.map((p, v) => (
        <Handle key={`v${v}`} p={p} title="Ecke ziehen · Doppelklick entfernt sie"
          onPointerDown={(e) => startDrag(e, { kind: 'vertex', id: selArea.id, v, base: selArea.pts })}
          onDoubleClick={() => selArea.pts.length > 3 && edit((f) => ({
            areas: f.areas.map((a) => (a.id === selArea.id ? { ...a, pts: a.pts.filter((_, j) => j !== v) } : a)),
          }))} />
      ))}
      {!drawing && selArea && selArea.pts.map((p, v) => {
        const q = selArea.pts[(v + 1) % selArea.pts.length];
        const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        return (
          <Handle key={`m${v}`} p={mid} kind="mid" title="Neue Ecke"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const pts = [...selArea.pts.slice(0, v + 1), mid, ...selArea.pts.slice(v + 1)];
              edit((f) => ({ areas: f.areas.map((a) => (a.id === selArea.id ? { ...a, pts } : a)) }));
              startDrag(e, { kind: 'vertex', id: selArea.id, v: v + 1, base: pts });
              if (drag.current) drag.current.pushed = true; // already remembered for Strg+Z
            }} />
        );
      })}
      {!drawing && selWall && [0, 1].map((end) => (
        <Handle key={`e${end}`} p={end ? [selWall[2], selWall[3]] : [selWall[0], selWall[1]]} title="Wand-Ende ziehen"
          onPointerDown={(e) => startDrag(e, { kind: 'end', i: sel.i, end, base: selWall })} />
      ))}

      {drawing && (
        <div className="absolute inset-0 z-20 cursor-crosshair" style={{ touchAction: 'none' }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)}
          onDoubleClick={stopDraw} onContextMenu={stopDraw} />
      )}
      {drawing && hover && (
        <span className="pointer-events-none absolute z-30 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-white"
          style={{ left: `${hover[0] * 100}%`, top: `${hover[1] * 100}%` }} />
      )}
    </>
  );
}
