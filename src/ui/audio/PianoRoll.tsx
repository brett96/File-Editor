/**
 * Audio Pro ▸ Multitrack ▸ piano roll: the notes of one note clip on a grid of pitches (rows,
 * with a keyboard down the side) and beats (columns, lined up with the session's bars), with the
 * clip's instrument and its settings beside it. Drawing, moving and resizing snap to the grid
 * (Alt: free); every change goes to the view, which keeps it in the undo history and renders
 * the clip's audio again. Drawn on canvases: a long MIDI part can hold thousands of notes.
 */
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { Download, Piano, Play, Square, X, ZoomIn, ZoomOut } from 'lucide-react';
import { cx } from '../components';
import { clipBeats, type MtClip, type MtTrack } from '../../core/audio/multitrack';
import { INSTRUMENTS, defaultInstrument, drumName, instrumentDef, instrumentValue, isBlackKey, moveNotes, noteLabel, notesInBox, quantizeNotes, regionNotes, resizeNotes, snapBeat, transposeNotes, type InstrumentId, type InstrumentParam, type InstrumentSettings, type MtNote } from '../../core/audio/notes';
import { Knob, useFrame } from './controls';
import { capturePointer } from './touch';
import './multitrack-pro.css';

const ROW_H = 11;
const RULER_H = 16;
const VEL_H = 44;
const KEYS_W = 52;
/** drum tracks name each row's drum ("Closed hat"), which needs more room */
const DRUM_KEYS_W = 108;
/** how close (px) to a note's right end a drag resizes it instead of moving it */
const EDGE = 6;
/** a second click on a note drawn this recently is part of the double-click that drew it, not one that deletes it */
const DOUBLE_MS = 600;

/** grid steps in beats ('bar': the session's beats per bar) */
const GRIDS: { id: string; label: string; beats: number }[] = [
  { id: 'bar', label: 'Bar', beats: 0 },
  { id: '1/4', label: '1/4', beats: 1 },
  { id: '1/8', label: '1/8', beats: 0.5 },
  { id: '1/8T', label: '1/8 triplet', beats: 1 / 3 },
  { id: '1/16', label: '1/16', beats: 0.25 },
  { id: '1/16T', label: '1/16 triplet', beats: 1 / 6 },
  { id: '1/32', label: '1/32', beats: 0.125 },
];

function paramFormat(p: InstrumentParam): (v: number) => string {
  if (p.unit === '%') return (v) => `${Math.round(v * 100)}%`;
  if (p.unit === 's') return (v) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
  if (p.unit === 'st') return (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} st`;
  return (v) => v.toFixed(2);
}

/** A canvas at the screen's pixel density, cleared, drawing in CSS pixels. */
function prep(cv: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(w * dpr));
  const H = Math.max(1, Math.round(h * dpr));
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

type Drag =
  | { kind: 'draw'; i: number; start: number; orig: MtNote[] }
  | { kind: 'move'; i: number; orig: MtNote[]; sel: Set<number>; b0: number; p0: number; moved: boolean; lastP: number }
  | { kind: 'resize'; i: number; orig: MtNote[]; sel: Set<number>; b0: number; moved: boolean }
  | { kind: 'box'; b0: number; p0: number; b1: number; p1: number; add: Set<number> }
  | { kind: 'vel'; i: number; orig: MtNote[]; sel: Set<number>; moved: boolean };

export interface PianoRollProps {
  track: MtTrack;
  clip: MtClip;
  bpm: number;
  beatsPerBar: number;
  /** the beat of the clip's content playing now (the arrangement or the clip on its own), or null */
  clock: () => number | null;
  /** something is playing (the playhead moves) */
  running: boolean;
  /** this clip is playing on its own */
  auditioning: boolean;
  onAudition: () => void;
  /** saves the clip's notes as a MIDI file */
  onExport?: () => void;
  /** a drag starts (one undo step for all of it) */
  onBegin: () => void;
  /** while dragging: the notes now, and the clip's new length in beats if they run past its end */
  onPreview: (notes: MtNote[], beats?: number) => void;
  onEnd: (changed: boolean) => void;
  /** a single edit: one undo step */
  onCommit: (notes: MtNote[], beats?: number) => void;
  /** `record`: an undo step (a new instrument, a choice); knob turns are not, like the mixer's */
  onInstrument: (inst: InstrumentSettings, record: boolean) => void;
  onNotePreview: (pitch: number, velocity: number) => void;
  onClose: () => void;
}

export function PianoRoll({ track, clip, bpm, beatsPerBar, clock, running, auditioning, onAudition, onExport, onBegin, onPreview, onEnd, onCommit, onInstrument, onNotePreview, onClose }: PianoRollProps) {
  const notes = useMemo(() => clip.notes ?? [], [clip.notes]);
  const inst = track.instrument ?? defaultInstrument('wub');
  const def = instrumentDef(inst.id);
  const drums = !!def.drums;
  const keysW = drums ? DRUM_KEYS_W : KEYS_W;
  const color = track.color;
  const bps = bpm / 60;
  const { from, to } = clipBeats(clip, bpm);
  /** the session's beat at the clip content's beat 0: the grid and the bar lines follow the session's bars */
  const shift = clip.start * bps - from;
  const [gridId, setGridId] = useState(() => (drums ? '1/16' : '1/8'));
  const grid = gridId === 'bar' ? beatsPerBar : (GRIDS.find((g) => g.id === gridId)?.beats ?? 0.25);
  const [pxb, setPxb] = useState(40);
  const [sx, setSx] = useState(0);
  const [top, setTop] = useState(72);
  const [sel, setSel] = useState<Set<number>>(() => new Set());
  const [lastLen, setLastLen] = useState<number | null>(null);
  const [newVel, setNewVel] = useState(100);
  const [box, setBox] = useState<{ b0: number; p0: number; b1: number; p1: number } | null>(null);
  const [hoverP, setHoverP] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const keysRef = useRef<HTMLCanvasElement>(null);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const velRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const drawn = useRef<{ i: number; at: number } | null>(null);
  const fitted = useRef<string | null>(null);
  const valid = useMemo(() => new Set([...sel].filter((i) => i < notes.length)), [sel, notes.length]);
  const rows = Math.max(1, Math.floor(size.h / ROW_H));
  const topC = Math.max(Math.min(127, rows - 1), Math.min(127, top));
  const view = useRef({ pxb, sx, top: topC, rows });
  view.current = { pxb, sx, top: topC, rows };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // a clip opens fitted to the panel, scrolled to its notes (or its instrument's usual range)
  useEffect(() => {
    if (fitted.current === clip.id || size.w < 40 || size.h < 20) return;
    fitted.current = clip.id;
    const span = Math.max(beatsPerBar, to - from);
    setPxb(Math.max(6, Math.min(240, size.w / (span * 1.02))));
    setSx(from);
    const ps = notes.map((n) => n.pitch).sort((a, b) => a - b);
    const mid = ps.length ? ps[Math.floor(ps.length / 2)] : Math.round((def.range[0] + def.range[1]) / 2);
    const r = Math.max(1, Math.floor(size.h / ROW_H));
    setTop(Math.max(r - 1, Math.min(127, mid + Math.floor(r / 2))));
    setSel(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id, size.w, size.h]);

  const xOf = (b: number) => (b - sx) * pxb;
  const bOf = (x: number) => sx + x / pxb;
  const yOf = (p: number) => (topC - p) * ROW_H;
  const pOf = (y: number) => Math.max(0, Math.min(127, topC - Math.floor(y / ROW_H)));
  const snapR = (b: number) => snapBeat(b + shift, grid) - shift;
  const snapF = (b: number) => snapBeat(b + shift, grid, 'floor') - shift;
  const keyName = (p: number) => (drums ? (drumName(p) ?? noteLabel(p)) : noteLabel(p));
  const local = (e: { clientX: number; clientY: number }, el: HTMLElement | null) => {
    const r = el!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const inside = (n: MtNote) => n.start >= from - 1e-6 && n.start < to - 1e-6;

  /** the clip's length in beats when notes now run past its end (it grows to the bar they end in) */
  const grow = (next: MtNote[]): number | undefined => {
    let end = 0;
    for (const n of next) end = Math.max(end, n.start + n.length);
    if (end <= to + 1e-6) return undefined;
    return Math.ceil((end - from) / beatsPerBar - 1e-6) * beatsPerBar;
  };
  const commit = (next: MtNote[]) => onCommit(next, grow(next));

  // ── drawing ──
  useEffect(() => {
    const cv = gridRef.current;
    if (!cv || !size.w || !size.h) return;
    const W = size.w;
    const H = size.h;
    const g = prep(cv, W, H);
    const low = Math.max(0, topC - Math.ceil(H / ROW_H));
    for (let p = topC; p >= low; p--) {
      const y = yOf(p);
      g.fillStyle = drums ? (drumName(p) ? '#181d26' : '#101318') : isBlackKey(p) ? '#12161c' : '#181d25';
      g.fillRect(0, y, W, ROW_H);
      g.fillStyle = p % 12 === 0 ? '#343d4c' : '#1d222b';
      g.fillRect(0, y + ROW_H - 1, W, 1);
    }
    const lines = (step: number, style: string) => {
      if (step * pxb < 5) return;
      g.fillStyle = style;
      const end = sx + W / pxb;
      for (let sb = Math.ceil((sx + shift) / step - 1e-9) * step; sb - shift <= end; sb += step) g.fillRect(Math.round(xOf(sb - shift)), 0, 1, H);
    };
    lines(grid, 'rgba(255,255,255,0.045)');
    lines(1, 'rgba(255,255,255,0.09)');
    lines(beatsPerBar, 'rgba(255,255,255,0.22)');
    // outside the clip's region: darker (those notes do not play)
    const xa = xOf(from);
    const xb = xOf(to);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    if (xa > 0) g.fillRect(0, 0, Math.min(W, xa), H);
    if (xb < W) g.fillRect(Math.max(0, xb), 0, W - Math.max(0, xb), H);
    g.fillStyle = 'rgba(255,255,255,0.5)';
    if (xa >= 0 && xa <= W) g.fillRect(Math.round(xa), 0, 1, H);
    if (xb >= 0 && xb <= W) g.fillRect(Math.round(xb), 0, 1, H);
    g.font = '600 8.5px system-ui, sans-serif';
    g.textBaseline = 'alphabetic';
    notes.forEach((n, i) => {
      const x0 = xOf(n.start);
      const x1 = xOf(n.start + n.length);
      if (x1 < 0 || x0 > W) return;
      const y = yOf(n.pitch);
      if (y + ROW_H < 0 || y > H) return;
      const inRegion = inside(n);
      const w = Math.max(3, x1 - x0 - 1);
      g.globalAlpha = inRegion ? 0.5 + 0.5 * (n.velocity / 127) : 0.35;
      g.fillStyle = inRegion ? color : '#8a93a3';
      g.beginPath();
      g.roundRect(x0 + 0.5, y + 1, w, ROW_H - 2, 2);
      g.fill();
      g.globalAlpha = 1;
      if (valid.has(i)) {
        g.strokeStyle = '#fff';
        g.lineWidth = 1.5;
        g.stroke();
      }
      if (w > 30) {
        g.fillStyle = 'rgba(8,10,14,0.85)';
        g.fillText(keyName(n.pitch), x0 + 3, y + ROW_H - 3, w - 5);
      }
    });
    if (box) {
      const x0 = xOf(Math.min(box.b0, box.b1));
      const x1 = xOf(Math.max(box.b0, box.b1));
      const y0 = yOf(Math.max(box.p0, box.p1));
      const y1 = yOf(Math.min(box.p0, box.p1)) + ROW_H;
      g.fillStyle = 'rgba(79,179,255,0.12)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = '#4fb3ff';
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
      g.setLineDash([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, valid, sx, topC, pxb, size, grid, box, color, from, to, shift, beatsPerBar, drums]);

  useEffect(() => {
    const cv = keysRef.current;
    if (!cv || !size.h) return;
    const g = prep(cv, keysW, size.h);
    const low = Math.max(0, topC - Math.ceil(size.h / ROW_H));
    g.font = '600 9px system-ui, sans-serif';
    for (let p = topC; p >= low; p--) {
      const y = yOf(p);
      const hover = p === hoverP;
      if (drums) {
        const name = drumName(p);
        g.fillStyle = hover ? '#2d3646' : name ? '#202632' : '#14171d';
        g.fillRect(0, y, keysW, ROW_H - 1);
        g.textAlign = 'left';
        g.fillStyle = name ? '#d7dce4' : '#5b6371';
        if (name || hover) g.fillText(name ?? noteLabel(p), 4, y + ROW_H - 2.5, keysW - 8);
        continue;
      }
      const black = isBlackKey(p);
      g.fillStyle = hover ? '#9ff0d6' : '#d9dde3';
      g.fillRect(0, y, keysW, ROW_H - 1);
      if (black) {
        g.fillStyle = hover ? '#2f6e5c' : '#1a1e25';
        g.fillRect(0, y, keysW * 0.62, ROW_H - 1);
      }
      if (p % 12 === 0 || hover) {
        g.textAlign = 'right';
        g.fillStyle = '#20252e';
        g.fillText(noteLabel(p), keysW - 3, y + ROW_H - 2.5);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topC, size.h, keysW, drums, hoverP]);

  useEffect(() => {
    const cv = rulerRef.current;
    if (!cv || !size.w) return;
    const g = prep(cv, size.w, RULER_H);
    g.fillStyle = '#0b0e13';
    g.fillRect(0, 0, size.w, RULER_H);
    const xa = Math.max(0, xOf(from));
    const xb = Math.min(size.w, xOf(to));
    if (xb > xa) {
      g.fillStyle = 'rgba(56,199,160,0.2)';
      g.fillRect(xa, 0, xb - xa, RULER_H);
    }
    g.font = '600 9.5px system-ui, sans-serif';
    g.fillStyle = '#8a93a3';
    g.textAlign = 'left';
    const step = beatsPerBar * Math.max(1, Math.pow(2, Math.ceil(Math.log2(36 / (beatsPerBar * pxb)))));
    const end = sx + size.w / pxb;
    for (let sb = Math.ceil((sx + shift) / step - 1e-9) * step; sb - shift <= end; sb += step) {
      const x = Math.round(xOf(sb - shift));
      g.fillRect(x, 0, 1, RULER_H);
      g.fillText(String(Math.round(sb / beatsPerBar) + 1), x + 3, RULER_H - 4);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sx, pxb, size.w, from, to, shift, beatsPerBar]);

  useEffect(() => {
    const cv = velRef.current;
    if (!cv || !size.w) return;
    const g = prep(cv, size.w, VEL_H);
    g.fillStyle = '#0d1015';
    g.fillRect(0, 0, size.w, VEL_H);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(0, Math.round(VEL_H / 2), size.w, 1);
    notes.forEach((n, i) => {
      const x = Math.round(xOf(n.start));
      if (x < -6 || x > size.w + 6) return;
      const hgt = Math.max(1, (n.velocity / 127) * (VEL_H - 8));
      const on = valid.has(i);
      g.fillStyle = on ? '#fff' : inside(n) ? color : '#5b6371';
      g.fillRect(x, VEL_H - 4 - hgt, on ? 3 : 2, hgt);
      g.fillRect(x - 2, VEL_H - 4 - hgt, on ? 7 : 6, 2);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, valid, sx, pxb, size.w, color, from, to]);

  // the playhead: where the arrangement (or the clip on its own) is playing in this clip
  useFrame(running, () => {
    const el = headRef.current;
    if (!el) return;
    const b = clock();
    if (b === null) {
      el.style.display = 'none';
      return;
    }
    const v = view.current;
    const x = (b - v.sx) * v.pxb;
    el.style.display = 'block';
    el.style.transform = `translateX(${x}px)`;
    const w = wrapRef.current?.clientWidth ?? 0;
    if (!drag.current && w && (x > w - 4 || x < 0)) setSx(Math.max(0, b - 0.25));
  });
  useEffect(() => {
    if (!running && headRef.current) headRef.current.style.display = 'none';
  }, [running]);

  // mouse wheel: up / down through the pitches; Shift: along the beats; Ctrl: zoom
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      if (e.ctrlKey || e.metaKey) {
        const r = wrapRef.current!.getBoundingClientRect();
        const x = Math.max(0, e.clientX - r.left);
        const at = v.sx + x / v.pxb;
        const next = Math.max(4, Math.min(400, v.pxb * (e.deltaY > 0 ? 0.8 : 1.25)));
        setPxb(next);
        setSx(Math.max(0, at - x / next));
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) setSx(Math.max(0, v.sx + (e.deltaX || e.deltaY) / v.pxb));
      else setTop(Math.max(Math.min(127, v.rows - 1), Math.min(127, v.top + (e.deltaY > 0 ? -3 : 3))));
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  // ── editing ──
  const hitNote = (x: number, y: number): { i: number; edge: boolean } | null => {
    const p = pOf(y);
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      if (n.pitch !== p) continue;
      const x0 = xOf(n.start);
      const x1 = xOf(n.start + n.length);
      if (x >= x0 - 1 && x <= x1 + 1) return { i, edge: x >= x1 - Math.min(EDGE, (x1 - x0) * 0.4) };
    }
    return null;
  };
  const focus = () => rootRef.current?.focus({ preventScroll: true });
  const remove = (idx: Set<number>) => {
    commit(notes.filter((_, i) => !idx.has(i)));
    setSel(new Set());
  };

  const onGridDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    focus();
    const { x, y } = local(e, gridRef.current);
    const h = hitNote(x, y);
    if (e.button === 2) {
      if (h) remove(new Set([h.i]));
      return;
    }
    if (e.button !== 0) return;
    capturePointer(e.currentTarget, e.pointerId);
    if (h) {
      const fresh = drawn.current && drawn.current.i === h.i && performance.now() - drawn.current.at < DOUBLE_MS;
      if (e.detail >= 2 && !fresh) {
        remove(new Set([h.i]));
        return;
      }
      if (e.shiftKey && !h.edge) {
        const n = new Set(valid);
        if (n.has(h.i)) n.delete(h.i);
        else n.add(h.i);
        setSel(n);
        return;
      }
      const group = valid.has(h.i) ? valid : new Set([h.i]);
      setSel(group);
      onBegin();
      if (h.edge) drag.current = { kind: 'resize', i: h.i, orig: notes, sel: group, b0: bOf(x), moved: false };
      else {
        drag.current = { kind: 'move', i: h.i, orig: notes, sel: group, b0: bOf(x), p0: pOf(y), moved: false, lastP: notes[h.i].pitch };
        onNotePreview(notes[h.i].pitch, notes[h.i].velocity);
      }
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const b = bOf(x);
      const p = pOf(y);
      drag.current = { kind: 'box', b0: b, p0: p, b1: b, p1: p, add: e.shiftKey ? valid : new Set() };
      setBox({ b0: b, p0: p, b1: b, p1: p });
      return;
    }
    // an empty spot: a new note, as long as the last one drawn (a grid step at first); dragging right lengthens it
    const start = Math.max(0, e.altKey ? bOf(x) : snapF(bOf(x)));
    const n: MtNote = { pitch: pOf(y), start, length: lastLen ?? grid, velocity: newVel };
    const next = [...notes, n];
    const i = next.length - 1;
    onBegin();
    onPreview(next, grow(next));
    setSel(new Set([i]));
    drawn.current = { i, at: performance.now() };
    drag.current = { kind: 'draw', i, start, orig: next };
    onNotePreview(n.pitch, n.velocity);
  };

  const onGridMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e, gridRef.current);
    setHoverP(pOf(y));
    const d = drag.current;
    if (!d) {
      const h = hitNote(x, y);
      e.currentTarget.style.cursor = h ? (h.edge ? 'ew-resize' : 'grab') : 'crosshair';
      return;
    }
    const b = bOf(x);
    if (d.kind === 'draw') {
      const end = e.altKey ? b : snapR(b);
      const length = Math.max(e.altKey ? 1 / 32 : grid, end - d.start);
      const next = d.orig.map((n, k) => (k === d.i ? { ...n, length } : n));
      onPreview(next, grow(next));
      setLastLen(length);
    } else if (d.kind === 'move') {
      const g0 = d.orig[d.i];
      const db = b - d.b0;
      const dp = pOf(y) - d.p0;
      if (!d.moved && Math.abs(db * pxb) < 3 && dp === 0) return;
      d.moved = true;
      const start = e.altKey ? g0.start + db : snapR(g0.start + db);
      const next = moveNotes(d.orig, d.sel, start - g0.start, dp);
      onPreview(next, grow(next));
      const np = next[d.i].pitch;
      if (np !== d.lastP) {
        d.lastP = np;
        onNotePreview(np, next[d.i].velocity);
      }
    } else if (d.kind === 'resize') {
      const g0 = d.orig[d.i];
      const end0 = g0.start + g0.length;
      const db = b - d.b0;
      if (!d.moved && Math.abs(db * pxb) < 2) return;
      d.moved = true;
      const end = e.altKey ? end0 + db : snapR(end0 + db);
      const next = resizeNotes(d.orig, d.sel, end - end0, e.altKey ? 1 / 32 : Math.min(grid, 0.25));
      onPreview(next, grow(next));
      setLastLen(next[d.i].length);
    } else if (d.kind === 'box') {
      d.b1 = b;
      d.p1 = pOf(y);
      setBox({ b0: d.b0, p0: d.p0, b1: d.b1, p1: d.p1 });
    }
  };

  const onGridUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'box') {
      setSel(new Set([...d.add, ...notesInBox(notes, d.b0, d.b1, d.p0, d.p1)]));
      setBox(null);
      return;
    }
    if (d.kind === 'draw') onEnd(true);
    else onEnd(d.moved);
  };

  const velAt = (y: number) => Math.max(1, Math.min(127, Math.round((1 - (y - 4) / (VEL_H - 8)) * 127)));
  const onVelDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    focus();
    if (e.button !== 0) return;
    const { x, y } = local(e, velRef.current);
    let best = -1;
    let bd = 7;
    notes.forEach((n, i) => {
      const dd = Math.abs(xOf(n.start) - x) - (valid.has(i) ? 1.5 : 0);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    if (best < 0) return;
    capturePointer(e.currentTarget, e.pointerId);
    const group = valid.has(best) ? valid : new Set([best]);
    if (!valid.has(best)) setSel(group);
    onBegin();
    drag.current = { kind: 'vel', i: best, orig: notes, sel: group, moved: false };
    onVelMove(e);
  };
  const onVelMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || d.kind !== 'vel') return;
    const { y } = local(e, velRef.current);
    const v = velAt(y);
    // the grabbed note takes the new velocity; the rest of the selection moves by as much
    const dv = v - d.orig[d.i].velocity;
    d.moved = true;
    onPreview(d.orig.map((n, k) => (d.sel.has(k) ? { ...n, velocity: Math.max(1, Math.min(127, n.velocity + dv)) } : n)));
    setNewVel(v);
  };

  const transpose = (semis: number) => {
    const next = transposeNotes(notes, valid.size ? valid : null, semis);
    if (next === notes) return;
    commit(next);
    const i = valid.size ? [...valid][0] : 0;
    if (next[i]) onNotePreview(next[i].pitch, next[i].velocity);
  };
  const quantize = (ends: boolean) => {
    // on the session's grid: shift into session beats, snap, shift back
    const q = quantizeNotes(notes.map((n) => ({ ...n, start: n.start + shift })), valid.size ? valid : null, grid, ends);
    commit(q.map((n) => ({ ...n, start: Math.max(0, n.start - shift) })));
  };
  const duplicate = () => {
    const list = [...valid].map((i) => notes[i]);
    if (!list.length) return;
    const s0 = Math.min(...list.map((n) => n.start));
    const e0 = Math.max(...list.map((n) => n.start + n.length));
    const span = Math.max(grid, Math.ceil((e0 - s0) / grid - 1e-6) * grid);
    const next = [...notes, ...list.map((n) => ({ ...n, start: n.start + span }))];
    commit(next);
    setSel(new Set(list.map((_, k) => notes.length + k)));
  };

  const onKey = (e: RKeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea, [role="slider"]')) return;
    const k = e.key;
    const low = k.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    let handled = true;
    // Delete and the arrows are always taken here: in the arrangement they would delete or move the clip itself
    if (k === 'Delete' || k === 'Backspace') {
      if (valid.size) remove(valid);
    } else if (k === 'ArrowUp' || k === 'ArrowDown') transpose((k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1));
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (valid.size) commit(moveNotes(notes, valid, (k === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? beatsPerBar : grid), 0));
    } else if (mod && low === 'a') setSel(new Set(notes.map((_, i) => i)));
    else if (mod && low === 'd') duplicate();
    else if (!mod && low === 'q') quantize(e.shiftKey);
    else if (k === 'Escape' && valid.size) setSel(new Set());
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const setParam = (id: string, v: number | string, record: boolean) => onInstrument({ id: inst.id, values: { ...inst.values, [id]: v } }, record);
  const zoom = (k: number) => {
    const w = size.w || 600;
    const at = sx + w / 2 / pxb;
    const next = Math.max(4, Math.min(400, pxb * k));
    setPxb(next);
    setSx(Math.max(0, at - w / 2 / next));
  };
  const selVel = valid.size ? notes[[...valid][0]].velocity : newVel;
  const contentEnd = Math.max(to, ...notes.map((n) => n.start + n.length)) + beatsPerBar;

  return (
    <div className="ap-pr" ref={rootRef} tabIndex={-1} onKeyDown={onKey} aria-label="Piano roll">
      <div className="ap-pr-bar">
        <span className="ap-pr-title" title={`The notes of the selected clip on ${track.name}, played by its instrument (${def.name}).`}>
          <Piano size={13} /> {track.name}
        </span>
        <button
          type="button"
          className={cx('ap-btn', 'ap-text', auditioning && 'is-on')}
          aria-pressed={auditioning}
          onClick={onAudition}
          title={auditioning ? 'Stop playing the clip.' : 'Play clip: plays this clip on its own, over and over, so you can hear the notes while you edit them (the track\'s mixer settings and wobble are left out). Press Space to play the whole arrangement instead.'}
        >
          {auditioning ? <Square size={12} /> : <Play size={13} />} {auditioning ? 'Stop' : 'Play clip'}
        </button>
        {onExport && (
          <button
            type="button"
            className="ap-btn ap-text"
            onClick={onExport}
            disabled={!(clip.notes ?? []).length}
            title="Save .mid: saves the notes this clip plays as a MIDI file (at the session's tempo), to open in another music program or a DAW with its own plugins."
          >
            <Download size={13} /> .mid
          </button>
        )}
        <label className="ap-inline-field" title="Grid: the steps that drawn, moved and stretched notes snap to, and that Quantize and ← / → use. Hold Alt while dragging to place a note freely. Triplets fit three notes in the time of two.">
          Grid
          <select value={gridId} onChange={(e) => setGridId(e.target.value)}>
            {GRIDS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="ap-btn ap-text" onClick={() => quantize(false)} title="Quantize (Q): moves the start of the selected notes (or of every note, with none selected) to the nearest grid line, to tighten up the timing. Shift+Q also squares up their lengths.">
          Quantize
        </button>
        <div className="ap-seg" role="group" aria-label="Transpose">
          <button type="button" onClick={() => transpose(-12)} title="Down an octave (Shift+↓): the selected notes, or every note with none selected, play 12 semitones lower.">
            −Oct
          </button>
          <button type="button" onClick={() => transpose(-1)} title="Down a semitone (↓): the selected notes, or every note with none selected, play one key lower.">
            −1
          </button>
          <button type="button" onClick={() => transpose(1)} title="Up a semitone (↑): the selected notes, or every note with none selected, play one key higher.">
            +1
          </button>
          <button type="button" onClick={() => transpose(12)} title="Up an octave (Shift+↑): the selected notes, or every note with none selected, play 12 semitones higher.">
            +Oct
          </button>
        </div>
        <label className="ap-inline-field" title="Velocity: how hard a note is played (1 to 127), which makes it louder and, on some instruments, brighter. Changes the selected notes, and sets how hard new notes are drawn. You can also drag the bars in the Velocity strip under the grid.">
          Velocity
          <input
            type="number"
            min={1}
            max={127}
            step={1}
            value={selVel}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (!(v >= 1 && v <= 127)) return;
              setNewVel(v);
              if (valid.size) commit(notes.map((n, i) => (valid.has(i) ? { ...n, velocity: v } : n)));
            }}
          />
        </label>
        <span className="ap-spacer" />
        <span className="ap-pr-count" title="Notes in this clip, and how many are selected">
          {notes.length} note{notes.length === 1 ? '' : 's'}
          {valid.size ? ` · ${valid.size} selected` : ''}
        </span>
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => zoom(1 / 1.5)} title="Zoom out (or Ctrl + mouse wheel over the notes)">
            <ZoomOut size={14} />
          </button>
          <button type="button" className="ap-btn" onClick={() => zoom(1.5)} title="Zoom in, to place notes more finely (or Ctrl + mouse wheel over the notes)">
            <ZoomIn size={14} />
          </button>
        </div>
        <button type="button" className="ap-icon" aria-label="Close the piano roll" onClick={onClose} title="Close the piano roll (the mixer comes back with its button in the toolbar)">
          <X size={14} />
        </button>
      </div>
      <div className="ap-pr-inner">
        <div className="ap-pr-side">
          <label className="ap-pr-inst" title={`Instrument: what plays this track's notes. ${def.description} Every note clip on the track uses it.`}>
            <span>Instrument</span>
            <select value={def.id} onChange={(e) => onInstrument(defaultInstrument(e.target.value as InstrumentId), true)}>
              {INSTRUMENTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <p className="ap-pr-desc">{def.description}</p>
          <div className="ap-pr-params">
            {def.params.map((p) =>
              p.kind === 'choice' ? (
                <label key={p.id} className="ap-pr-choice" title={`${p.label}: ${p.help}`}>
                  <span>{p.label}</span>
                  <select value={String(instrumentValue(def, inst.values, p.id))} onChange={(e) => setParam(p.id, e.target.value, true)}>
                    {p.choices!.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <Knob
                  key={p.id}
                  label={p.label}
                  value={Number(instrumentValue(def, inst.values, p.id))}
                  min={p.min!}
                  max={p.max!}
                  step={p.step}
                  reset={p.default as number}
                  log={p.unit === 's'}
                  bipolar={p.unit === 'st'}
                  format={paramFormat(p)}
                  size={28}
                  color={color}
                  help={p.help}
                  onChange={(v) => setParam(p.id, v, false)}
                />
              ),
            )}
          </div>
        </div>
        <div className="ap-pr-main">
          <div className="ap-pr-rulerrow">
            <div className="ap-pr-corner" style={{ width: keysW }} />
            <canvas ref={rulerRef} className="ap-pr-ruler" style={{ height: RULER_H }} title="Bars of the session. The lighter stretch is the part of the clip that plays; notes outside it (darker) are kept but not heard." />
          </div>
          <div className="ap-pr-body" ref={bodyRef}>
            <canvas
              ref={keysRef}
              className="ap-pr-keys"
              style={{ width: keysW }}
              onPointerDown={(e) => {
                focus();
                onNotePreview(pOf(local(e, keysRef.current).y), newVel);
              }}
              onPointerMove={(e) => setHoverP(pOf(local(e, keysRef.current).y))}
              onPointerLeave={() => setHoverP(null)}
              title={drums ? 'The drums, one per row (the General MIDI layout). Click a name to hear it. Mouse wheel: scroll up and down.' : 'The keyboard: each row is one key (C4 is middle C). Click a key to hear it. Mouse wheel: scroll up and down.'}
            />
            <div className="ap-pr-gridwrap" ref={wrapRef}>
              <canvas
                ref={gridRef}
                className="ap-pr-grid"
                onPointerDown={onGridDown}
                onPointerMove={onGridMove}
                onPointerUp={onGridUp}
                onPointerCancel={onGridUp}
                onPointerLeave={() => setHoverP(null)}
                onContextMenu={(e) => e.preventDefault()}
                title={'Click an empty spot to draw a note (drag right to make it longer); it snaps to the grid, hold Alt to place it freely.\nDrag a note to move it (up and down changes its pitch); drag its right end to make it longer or shorter.\nShift-click a note to add it to the selection; Shift- or Ctrl-drag across an empty spot to select the notes in a box.\nDouble-click or right-click a note to delete it.\nKeys: Delete removes the selection, ↑ / ↓ transpose (Shift: an octave), ← / → move it a grid step (Shift: a bar), Ctrl+D duplicates it, Ctrl+A selects all, Q quantizes.\nMouse wheel: up and down; Shift + wheel: left and right; Ctrl + wheel: zoom.'}
              />
              {!notes.length && <div className="ap-pr-hint">Click in the grid to draw a note; drag to the right to make it longer.</div>}
              <div ref={headRef} className="ap-pr-playhead" />
            </div>
          </div>
          <div className="ap-pr-velrow">
            <div className="ap-pr-vel-label" style={{ width: keysW }} title="Velocity: how hard each note is played. Drag a bar up or down (with several notes selected, they all change together).">
              Velocity
            </div>
            <canvas
              ref={velRef}
              className="ap-pr-vel"
              style={{ height: VEL_H }}
              onPointerDown={onVelDown}
              onPointerMove={onVelMove}
              onPointerUp={onGridUp}
              onPointerCancel={onGridUp}
              title="Velocity of each note (taller: played harder, louder). Drag a bar up or down; with several notes selected they all change by as much."
            />
          </div>
          <div className="ap-pr-scrollrow" style={{ paddingLeft: keysW }}>
            <input
              type="range"
              className="ap-mt-scroll"
              min={0}
              max={Math.max(0, contentEnd - (size.w || 1) / pxb)}
              step={0.01}
              value={Math.min(sx, Math.max(0, contentEnd - (size.w || 1) / pxb))}
              aria-label="Scroll the notes"
              title="Scroll the notes left and right (or Shift + mouse wheel over them)"
              onChange={(e) => setSx(Number(e.target.value))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A note clip's notes in the arrangement: a small piano roll of the part that plays. */
export const NoteClipView = memo(function NoteClipView({ notes, from, to, width, height, color }: { notes: MtNote[]; from: number; to: number; width: number; height: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shown = useMemo(() => regionNotes(notes, from, to), [notes, from, to]);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    cv.width = width;
    cv.height = height;
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, width, height);
    if (!shown.length) return;
    let lo = 127;
    let hi = 0;
    for (const n of shown) {
      lo = Math.min(lo, n.pitch);
      hi = Math.max(hi, n.pitch);
    }
    // at least an octave tall, so a one-note part does not fill the clip
    const span = Math.max(12, hi - lo + 1);
    const topP = (lo + hi + 1) / 2 + span / 2;
    const rowH = (height - 4) / span;
    const k = width / Math.max(1e-6, to - from);
    g.fillStyle = color;
    for (const n of shown) {
      const y = 2 + (topP - n.pitch - 1) * rowH;
      g.fillRect(n.start * k, y, Math.max(1, n.length * k - 0.5), Math.max(1.5, Math.min(5, rowH)));
    }
  }, [shown, width, height, color, from, to]);
  return <canvas ref={ref} className="ap-clip-notes" style={{ height }} />;
});
