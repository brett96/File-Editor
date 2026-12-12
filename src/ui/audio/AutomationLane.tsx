/**
 * Audio Pro ▸ Multitrack ▸ automation lanes: the curve of one setting of a track over time
 * (volume, pan, a filter, the wobble) drawn under the track. A lane's points are (time, height);
 * this editor adds, moves, selects, paints and deletes them and hands every change to the view,
 * which keeps it in the undo history like a clip edit and plays it as AudioParam automation.
 */
import { useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { Eraser, Pencil, X } from 'lucide-react';
import { cx } from '../components';
import { AUTO_PARAMS, WOBBLE_RATES, autoParam, insertPoint, lastAtOrBefore, moveIndices, paintStroke, pointsInBox, removeIndices, type AutoLane, type AutoParam, type AutoPoint } from '../../core/audio/automation';
import { capturePointer } from './touch';
import './multitrack-pro.css';

/** a lane's height (px) */
export const AUTO_H = 44;
/** the row under a track's lanes that adds another */
export const ADD_H = 26;
/** room above and below the curve, so points at the very top and bottom can still be grabbed */
const PAD = 5;
/** how close (px) the pointer must come to a point to grab it */
const HIT = 6;
/** a second click on a point added this recently is part of a double-click that added it, not one that deletes it */
const DOUBLE_MS = 600;

/** What the view does with a lane's edits. */
export interface LaneEditor {
  /** a drag starts: remember the session, so the whole drag is one undo step */
  begin(): void;
  /** while dragging: the lane's points now (not yet in the history) */
  preview(points: AutoPoint[]): void;
  /** the drag ended; `changed`: it moved something */
  end(changed: boolean): void;
  /** a single edit (add, delete, paint, clear): one undo step */
  commit(points: AutoPoint[]): void;
}

type Drag =
  | { kind: 'move'; x0: number; y0: number; grab: number; orig: AutoPoint[]; sel: Set<number>; moved: boolean }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; add: Set<number>; moved: boolean }
  | { kind: 'paint'; cols: Map<number, number>; last: { x: number; v: number } };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function AutomationLaneView({ lane, rest, scroll, pps, width, beat, snap, grid, where, pencil, edit, trackName }: {
  lane: AutoLane;
  /** its height with no points: where the track's own setting puts it */
  rest: number;
  scroll: number;
  pps: number;
  width: number;
  /** seconds per beat (the grid lines) */
  beat: number;
  /** where a dragged or added point goes: snapped to the grid, the playhead and clip edges, unless snapping is off or `free` (Alt) */
  snap: (t: number, free: boolean) => number;
  /** seconds per grid step with snapping on, else 0: ← / → move selected points by one, painted wobble speeds change on its lines */
  grid: number;
  /** "bar 5.2.1" for the readout */
  where: (t: number) => string;
  pencil: boolean;
  edit: LaneEditor;
  trackName: string;
}) {
  const spec = autoParam(lane.param);
  const ps = lane.points;
  const h = AUTO_H;
  const [sel, setSel] = useState<Set<number>>(() => new Set());
  const [tag, setTag] = useState<{ x: number; y: number; text: string } | null>(null);
  const [, redraw] = useState(0);
  const drag = useRef<Drag | null>(null);
  const added = useRef<{ i: number; at: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const valid = new Set([...sel].filter((i) => i < ps.length));

  const yOf = (v: number) => PAD + (1 - v) * (h - 2 * PAD);
  const vOf = (y: number) => clamp01(1 - (y - PAD) / (h - 2 * PAD));
  const xOf = (t: number) => (t - scroll) * pps;
  const tOf = (x: number) => Math.max(0, scroll + x / pps);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** the point under (x, y), or −1 */
  const hit = (x: number, y: number): number => {
    let best = -1;
    let bd = HIT * HIT;
    for (let i = Math.max(0, lastAtOrBefore(ps, tOf(x - HIT))); i < ps.length; i++) {
      const px = xOf(ps[i].t);
      if (px > x + HIT) break;
      const d = (px - x) ** 2 + (yOf(ps[i].v) - y) ** 2;
      if (d <= bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  };
  const readout = (t: number, v: number) => setTag({ x: xOf(t), y: yOf(v), text: `${where(t)} · ${spec.format(v)}` });

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    e.stopPropagation();
    (e.currentTarget.parentElement as HTMLElement | null)?.focus({ preventScroll: true });
    const { x, y } = local(e);
    const i = hit(x, y);
    if (e.button === 2) {
      if (i >= 0) {
        edit.commit(removeIndices(ps, [i]));
        setSel(new Set());
      }
      return;
    }
    if (e.button !== 0) return;
    capturePointer(e.currentTarget, e.pointerId);
    if (i >= 0) {
      const fresh = added.current && added.current.i === i && performance.now() - added.current.at < DOUBLE_MS;
      if (e.detail >= 2 && !fresh) {
        edit.commit(removeIndices(ps, [i]));
        setSel(new Set());
        return;
      }
      if (e.shiftKey) {
        const n = new Set(valid);
        if (n.has(i)) n.delete(i);
        else n.add(i);
        setSel(n);
        return;
      }
      const group = valid.has(i) ? valid : new Set([i]);
      setSel(group);
      drag.current = { kind: 'move', x0: x, y0: y, grab: i, orig: ps, sel: group, moved: false };
      edit.begin();
      return;
    }
    if (pencil || e.ctrlKey || e.metaKey) {
      const v = spec.quantize(vOf(y));
      const xi = Math.round(x);
      drag.current = { kind: 'paint', cols: new Map([[xi, v]]), last: { x: xi, v } };
      readout(tOf(xi), v);
      return;
    }
    drag.current = { kind: 'box', x0: x, y0: y, x1: x, y1: y, add: e.shiftKey ? valid : new Set(), moved: false };
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const { x, y } = local(e);
    if (d.kind === 'move') {
      if (!d.moved && Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return;
      d.moved = true;
      const g = d.orig[d.grab];
      // the grabbed point snaps (the others keep their distance to it); Alt: exactly where the pointer is
      const t = snap(Math.max(0, g.t + (x - d.x0) / pps), e.altKey);
      const next = moveIndices(d.orig, d.sel, t - g.t, (d.y0 - y) / (h - 2 * PAD), spec.quantize);
      edit.preview(next);
      readout(next[d.grab].t, next[d.grab].v);
    } else if (d.kind === 'box') {
      d.x1 = x;
      d.y1 = y;
      if (Math.abs(x - d.x0) >= 3 || Math.abs(y - d.y0) >= 3) d.moved = true;
      redraw((n) => n + 1);
    } else {
      // every pixel column between the last sample and this one, so a fast stroke leaves no gaps (and going back over it repaints it)
      const xi = Math.round(x);
      const v = spec.quantize(vOf(y));
      const { x: lx, v: lv } = d.last;
      const n = Math.abs(xi - lx);
      if (!n) d.cols.set(xi, v);
      for (let k = 1; k <= n; k++) d.cols.set(lx + Math.sign(xi - lx) * k, spec.quantize(lv + ((v - lv) * k) / n));
      d.last = { x: xi, v };
      readout(tOf(xi), v);
    }
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    setTag(null);
    if (!d) return;
    if (d.kind === 'move') {
      edit.end(d.moved);
      return;
    }
    if (d.kind === 'box') {
      if (d.moved) {
        setSel(new Set([...d.add, ...pointsInBox(ps, tOf(d.x0), tOf(d.x1), vOf(d.y0), vOf(d.y1))]));
        return;
      }
      // a click on an empty spot: a new point there
      const r = insertPoint(ps, { t: snap(tOf(d.x0), e.altKey), v: spec.quantize(vOf(d.y0)) });
      edit.commit(r.points);
      setSel(new Set([r.index]));
      added.current = { i: r.index, at: performance.now() };
      return;
    }
    const cols = [...d.cols.entries()].sort((a, b) => a[0] - b[0]);
    let stroke: AutoPoint[];
    if (spec.mode === 'step' && grid > 0) {
      // a speed lane painted with snapping on changes speed only on grid lines: each grid step crossed takes the value painted nearest its start
      const cells = new Map<number, { d: number; v: number }>();
      for (const [cx0, v] of cols) {
        const t = tOf(cx0);
        const cell = Math.floor(t / grid + 1e-9);
        const dist = t - cell * grid;
        const had = cells.get(cell);
        if (!had || dist < had.d) cells.set(cell, { d: dist, v });
      }
      stroke = [...cells.entries()].sort((a, b) => a[0] - b[0]).map(([cell, c]) => ({ t: cell * grid, v: c.v }));
    } else stroke = cols.map(([cx0, v]) => ({ t: tOf(cx0), v }));
    edit.commit(paintStroke(ps, stroke, spec.mode, 0.01));
    setSel(new Set());
  };

  const onKey = (e: RKeyboardEvent) => {
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    let handled = true;
    if (k === 'Delete' || k === 'Backspace') {
      // swallowed even with nothing selected: it would otherwise delete the selected clip
      if (valid.size) {
        edit.commit(removeIndices(ps, valid));
        setSel(new Set());
      }
    } else if (mod && k.toLowerCase() === 'a') setSel(new Set(ps.map((_, i) => i)));
    else if (k === 'Escape' && valid.size) setSel(new Set());
    else if ((k === 'ArrowUp' || k === 'ArrowDown') && valid.size) {
      const unit = spec.mode === 'step' ? 1 / (WOBBLE_RATES.length - 1) : e.shiftKey ? 0.1 : 0.01;
      edit.commit(moveIndices(ps, valid, 0, (k === 'ArrowUp' ? 1 : -1) * unit, spec.quantize));
    } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && valid.size) {
      edit.commit(moveIndices(ps, valid, (k === 'ArrowRight' ? 1 : -1) * (grid > 0 ? grid : 0.01), 0, spec.quantize));
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // ── drawing: only the points near the visible stretch ──
  const t0 = scroll;
  const t1 = scroll + width / pps;
  let line = '';
  let area = '';
  const dots: number[] = [];
  if (ps.length) {
    const i0 = Math.max(0, lastAtOrBefore(ps, t0));
    const i1 = Math.min(ps.length - 1, Math.max(i0, lastAtOrBefore(ps, t1) + 1));
    const xy: [number, number][] = [[Math.min(xOf(ps[i0].t), 0) - 2, yOf(ps[i0].v)]];
    for (let i = i0; i <= i1; i++) {
      const x = xOf(ps[i].t);
      if (spec.mode === 'step' && i > i0) xy.push([x, yOf(ps[i - 1].v)]);
      xy.push([x, yOf(ps[i].v)]);
      if (x >= -HIT && x <= width + HIT) dots.push(i);
    }
    xy.push([Math.max(xOf(ps[i1].t), width) + 2, yOf(ps[i1].v)]);
    line = xy.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    area = `${line} L${xy[xy.length - 1][0].toFixed(1)} ${h} L${xy[0][0].toFixed(1)} ${h} Z`;
  }
  const d = drag.current;
  const paint = d?.kind === 'paint' ? [...d.cols.entries()].sort((a, b) => a[0] - b[0]) : null;
  const box = d?.kind === 'box' && d.moved ? d : null;

  return (
    <div
      className={cx('ap-mt-auto', pencil && 'is-pencil')}
      style={{ height: h }}
      tabIndex={0}
      onKeyDown={onKey}
      title={`${spec.name} lane of ${trackName}. ${spec.help}\nClick to add a point; drag a point to move it (it snaps to the grid, the playhead and clip edges while the magnet is on; hold Alt to place it freely). Double-click or right-click a point to delete it. Drag across an empty spot to select the points in a box (Shift adds to the selection); Shift-click a point to select or unselect it. With the pencil on (or holding Ctrl) drag to paint a curve. Selected points: Delete removes them, the arrow keys move them.`}
    >
      {pps * beat >= 8 && <div className="ap-mt-grid" style={{ backgroundSize: `${beat * pps}px 100%`, backgroundPositionX: -scroll * pps }} />}
      <svg
        ref={svgRef}
        width={width}
        height={h}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        {ps.length ? (
          <>
            <path d={area} fill={spec.color} fillOpacity={0.13} />
            <path d={line} fill="none" stroke={spec.color} strokeWidth={1.5} />
          </>
        ) : (
          <>
            <line x1={0} x2={width} y1={yOf(rest)} y2={yOf(rest)} stroke={spec.color} strokeOpacity={0.55} strokeDasharray="4 4" />
            <text x={8} y={yOf(rest) > h / 2 ? yOf(rest) - 5 : yOf(rest) + 12} className="ap-auto-hint">
              {spec.name}: click to add a point, or turn on the pencil and draw
            </text>
          </>
        )}
        {dots.map((i) => (
          <circle key={i} cx={xOf(ps[i].t)} cy={yOf(ps[i].v)} r={valid.has(i) ? 4.5 : 3.5} fill={valid.has(i) ? '#fff' : spec.color} stroke={valid.has(i) ? spec.color : '#0b0e13'} strokeWidth={1.5}>
            <title>{`${where(ps[i].t)} · ${spec.format(ps[i].v)}`}</title>
          </circle>
        ))}
        {paint && paint.length > 0 && <polyline points={paint.map(([x, v]) => `${x},${yOf(v).toFixed(1)}`).join(' ')} fill="none" stroke="#fff" strokeWidth={1.5} strokeOpacity={0.9} />}
        {box && <rect x={Math.min(box.x0, box.x1)} y={Math.min(box.y0, box.y1)} width={Math.abs(box.x1 - box.x0)} height={Math.abs(box.y1 - box.y0)} className="ap-auto-box" />}
      </svg>
      {tag && (
        <div className="ap-auto-tag" style={{ left: Math.max(0, Math.min(width - 170, tag.x + 8)), top: tag.y < h / 2 ? tag.y + 2 : tag.y - 20 }}>
          {tag.text}
        </div>
      )}
    </div>
  );
}

/** A lane's header (beside it in the track list): its name, value, pencil, clear and remove. */
export function LaneHead({ lane, color, value, warn, pencil, onPencil, onClear, onRemove }: {
  lane: AutoLane;
  color: string;
  /** its value at the playhead (null while playing) */
  value: string | null;
  /** why the lane is not heard right now (the wobble insert is off), if it is not */
  warn: string | null;
  pencil: boolean;
  onPencil: () => void;
  onClear: () => void;
  onRemove: () => void;
}) {
  const spec = autoParam(lane.param);
  return (
    <div className="ap-mt-lanehead" style={{ height: AUTO_H, borderLeftColor: color }}>
      <div className="ap-mt-lanehead-top">
        <span className="ap-mt-lanehead-dot" style={{ background: spec.color }} />
        <span className="ap-mt-lanehead-name" title={spec.help}>{spec.name}</span>
        {warn ? (
          <span className="ap-mt-lanehead-warn" title={warn}>off</span>
        ) : (
          value !== null && <span className="ap-mt-lanehead-val" title={`${spec.name} at the playhead`}>{value}</span>
        )}
      </div>
      <div className="ap-mt-lanehead-btns">
        <button
          type="button"
          className={cx('ap-icon', pencil && 'is-on')}
          aria-pressed={pencil}
          aria-label="Pencil"
          onClick={onPencil}
          title={pencil ? 'The pencil is on: drag along the lane to paint a curve. Click to go back to adding and moving points one by one.' : 'Pencil: turn it on to paint a curve by dragging along the lane, instead of adding points one by one (holding Ctrl while you drag does the same once).'}
        >
          <Pencil size={12} />
        </button>
        <button type="button" className="ap-icon" aria-label="Clear the lane" disabled={!lane.points.length} onClick={onClear} title={`Clear: removes every point from this lane, so ${spec.name.toLowerCase()} goes back to the track's own setting. Undo (Ctrl+Z) brings them back.`}>
          <Eraser size={12} />
        </button>
        <button type="button" className="ap-icon" aria-label={`Remove the ${spec.name} lane`} onClick={onRemove} title={`Remove this lane and its points: ${spec.name.toLowerCase()} goes back to the track's own setting.`}>
          <X size={12} />
        </button>
      </div>
    </div>
  );
}

/** The row under a track's lanes: adds a lane for a setting that has none yet. */
export function AddLaneRow({ color, used, onAdd }: { color: string; used: AutoParam[]; onAdd: (p: AutoParam) => void }) {
  const free = AUTO_PARAMS.filter((p) => !used.includes(p.id));
  return (
    <div className="ap-mt-addlane" style={{ height: ADD_H, borderLeftColor: color }}>
      <select
        value=""
        disabled={!free.length}
        aria-label="Add an automation lane"
        onChange={(e) => {
          if (e.target.value) onAdd(e.target.value as AutoParam);
        }}
        title="Add a lane: a curve under the track that changes one of its settings over time. Volume for fades, Pan to move it between the speakers, Low-pass and High-pass for filter sweeps, Wobble rate and Wobble depth to change the wobble during the song (they turn the track's Wobble insert on)."
      >
        <option value="">{free.length ? '+ Add lane…' : 'Every lane is shown'}</option>
        {free.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
