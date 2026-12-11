/**
 * Audio Pro ▸ Multitrack: arrange regions of the session's files on tracks and mix them on a
 * console (trim, low cut, 3-band EQ, one-knob compressor, reverb and delay sends, pan, fader,
 * meters, master limiter), then bounce the mix to a new file. Non-destructive: clips point into
 * the files, so trims and moves never change the audio itself.
 */
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { ArrowRightToLine, Copy, Download, Magnet, SlidersVertical, Pause, Play, Plus, Redo2, Scissors, SkipBack, Trash2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { cx } from '../components';
import { openGuide } from '../help/open';
import { columnPeaks } from '../../core/audio/analysis';
import { frames } from '../../core/audio/edit';
import { bounceSession, buildMultitrack, clipEnd, gridStep, mtId, newSession, newTrack, nudgeTime, sessionDuration, snapClipStart, snapEdge, splitClip, type MixGraph, type MtClip, type MtGrid, type MtSession, type MtTrack } from '../../core/audio/multitrack';
import { analyzeAudio } from './analyze';
import { Fader, Knob, Meter, useFrame, type MeterHandle } from './controls';
import { analyserPeakDb, dbText, formatClock, parseClock, useStore, type AudioFile, type AudioOut, type AudioStore } from './store';

const LANE_H = 76;
const HEAD_W = 168;
const RULER_H = 24;

const dbFmt = (v: number) => `${dbText(v)} dB`;
const panFmt = (v: number) => (Math.abs(v) < 0.01 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);
const hzFmt = (v: number) => (v < 21 ? 'Off' : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
const pctFmt = (v: number) => `${Math.round(v * 100)}%`;

const GRIDS: { value: MtGrid; label: string }[] = [
  { value: 'bar', label: 'Bar' },
  { value: 1, label: 'Beat' },
  { value: 0.5, label: '½ beat' },
  { value: 0.25, label: '¼ beat' },
  { value: 0.125, label: '⅛ beat' },
  { value: 0.0625, label: '1/16 beat' },
];
/** how close (px) a dragged edge must come to the playhead or another clip's edge to stick to it */
const SNAP_PX = 10;

/** "6.3.2": bar 6, beat 3, sixteenth 2 (all counted from 1). */
function barBeat(s: Pick<MtSession, 'bpm' | 'beatsPerBar'>, t: number): string {
  const beat = 60 / s.bpm;
  const barLen = beat * s.beatsPerBar;
  const bar = Math.floor(t / barLen + 1e-9);
  const inBar = Math.max(0, t - bar * barLen);
  const b = Math.min(s.beatsPerBar - 1, Math.floor(inBar / beat + 1e-9));
  const six = Math.min(3, Math.floor(((inBar - b * beat) / beat) * 4 + 1e-9));
  return `${bar + 1}.${b + 1}.${six + 1}`;
}

type DragState =
  | { kind: 'move'; clipId: string; fromTrack: string; x0: number; y0: number; start0: number; moved: boolean; before: MtSession }
  | { kind: 'trim-l' | 'trim-r' | 'fade-in' | 'fade-out'; clipId: string; trackId: string; x0: number; c0: MtClip; before: MtSession; moved: boolean };

export function MultitrackView({ store, out, onError, onInfo, active, registerStop }: {
  store: AudioStore;
  out: AudioOut;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  active: boolean;
  registerStop: (fn: () => void) => () => void;
}) {
  const version = useStore(store);
  const [s, setS] = useState<MtSession>(newSession);
  const [past, setPast] = useState<MtSession[]>([]);
  const [future, setFuture] = useState<MtSession[]>([]);
  const [pps, setPps] = useState(40);
  const [scroll, setScroll] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [showMixer, setShowMixer] = useState(true);
  /** while dragging a clip or an edge: where it is (shown on the ruler) and the target it stuck to (a guide line) */
  const [dragTip, setDragTip] = useState<{ at: number; text: string; guide: number | null } | null>(null);
  const graph = useRef<{ g: MixGraph; t0: number; from: number; key: string } | null>(null);
  const meters = useRef(new Map<string, MeterHandle | null>());
  const scratch = useMemo(() => new Float32Array(1024), []);
  const masterScratch = useMemo(() => new Float32Array(2048), []);
  const lanesRef = useRef<HTMLDivElement>(null);
  const [laneW, setLaneW] = useState(800);
  const sRef = useRef(s);
  sRef.current = s;

  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLaneW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ── history: the session is small (no audio), so whole snapshots are fine ──
  const commit = (next: MtSession, before: MtSession = s) => {
    setPast((p) => [...p.slice(-199), before]);
    setFuture([]);
    setS(next);
  };
  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    setPast(past.slice(0, -1));
    setFuture([s, ...future]);
    setS(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, s]);
    setS(next);
  };
  const updTrack = (id: string, patch: Partial<MtTrack>, record = false) => {
    const next = { ...s, tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
    if (record) commit(next);
    else setS(next);
  };

  // ── playback ──
  const beat = 60 / s.bpm;
  /** what dragged clip edges stick to: the session start, the playhead (when stopped) and the other clips' edges */
  const snapTargets = (cur: MtSession, exclude: string | null) => {
    const ts = [0];
    if (!playing) ts.push(playhead);
    for (const t of cur.tracks) for (const c of t.clips) if (c.id !== exclude) ts.push(c.start, clipEnd(c));
    return ts;
  };
  /** where a clip of `length` dropped or dragged to `t` starts (snapping on and no Alt: grid, playhead, clip edges) */
  const placeClip = (cur: MtSession, t: number, length: number, exclude: string | null, free: boolean) =>
    cur.snap && !free ? snapClipStart(Math.max(0, t), length, snapTargets(cur, exclude), SNAP_PX / pps, gridStep(cur)) : { start: Math.max(0, t), guide: null };
  const tipText = (cur: MtSession, what: string, t: number) => `${what} ${formatClock(t, 3)} · bar ${barBeat(cur, t)}`;
  const fileOf = (id: string): AudioFile | null => store.file(id);
  const buffers = () => {
    const m = new Map<string, AudioBuffer>();
    for (const t of s.tracks) for (const c of t.clips) {
      const f = fileOf(c.fileId);
      if (f && !m.has(f.id)) m.set(f.id, store.buffer(f));
    }
    return m;
  };
  // what needs a rebuild of the graph (clips, files, effect settings) — faders do not
  const structKey = JSON.stringify([s.tracks.map((t) => [t.id, t.clips]), s.bpm, s.delayBeats, s.delayFeedback, s.reverbDecay, s.limiter, store.files.map((f) => f.rev)]);

  const now = () => {
    const p = graph.current;
    return p && out.created ? p.from + (out.ctx.currentTime - p.t0) : playhead;
  };
  const stop = () => {
    const p = graph.current;
    if (p) {
      setPlayhead(Math.max(0, now()));
      p.g.stop();
    }
    graph.current = null;
    setPlaying(false);
    meters.current.forEach((m) => m?.set(-Infinity));
  };
  const start = (from: number) => {
    graph.current?.g.stop();
    const ctx = out.ctx;
    const t0 = ctx.currentTime + 0.05;
    const g = buildMultitrack(ctx, s, buffers(), from, t0, ctx.destination, true);
    graph.current = { g, t0, from, key: structKey };
    setPlaying(true);
  };
  const toggle = () => (playing ? stop() : start(playhead >= sessionDuration(s) ? 0 : playhead));
  useEffect(() => registerStop(stop));
  useEffect(() => () => graph.current?.g.stop(), []);
  // live mix changes; structural changes restart from where it is
  useEffect(() => {
    const p = graph.current;
    if (!p) return;
    if (p.key !== structKey) start(Math.max(0, now()));
    else p.g.update(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);

  const clockRef = useRef<HTMLSpanElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  useFrame(playing && active, () => {
    const p = graph.current;
    if (!p) return;
    const t = now();
    if (t > sessionDuration(s) + 2) {
      stop();
      setPlayhead(0);
      return;
    }
    if (clockRef.current) clockRef.current.textContent = formatClock(Math.max(0, t), 2);
    if (headRef.current) headRef.current.style.transform = `translateX(${(t - scroll) * pps}px)`;
    for (const t2 of s.tracks) {
      const an = p.g.meters.get(t2.id);
      if (an) meters.current.get(t2.id)?.set(analyserPeakDb(an, scratch as Float32Array<ArrayBuffer>));
    }
    meters.current.get('master')?.set(analyserPeakDb(p.g.master, masterScratch as Float32Array<ArrayBuffer>));
    // follow the playhead
    const x = (t - scroll) * pps;
    if (x > laneW * 0.9) setScroll(t - (laneW * 0.1) / pps);
  });

  // ── editing ──
  const findClip = (id: string | null): { t: MtTrack; c: MtClip } | null => {
    for (const t of s.tracks) for (const c of t.clips) if (c.id === id) return { t, c };
    return null;
  };
  /** `at`: where it starts (already snapped) */
  const addClip = (trackId: string, file: AudioFile, at: number) => {
    const len = frames(file.data) / file.data.sampleRate;
    const c: MtClip = { id: mtId('c'), fileId: file.id, start: Math.max(0, at), offset: 0, length: len, gainDb: 0, fadeIn: 0, fadeOut: 0 };
    commit({ ...s, tracks: s.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, c] } : t)) });
    setSel(c.id);
    adoptTempo(file);
  };
  /**
   * The first file sets the session tempo, so the bars and beats (and snapping) line up with its music:
   * its known tempo, or one measured now (in the background) if it has not been yet. A tempo typed in
   * the meantime is kept.
   */
  const adoptTempo = (file: AudioFile) => {
    if (s.tracks.some((t) => t.clips.length)) return;
    const round = (bpm: number) => Math.round(bpm * 100) / 100;
    if (file.tempo) return setS((cur) => ({ ...cur, bpm: round(file.tempo!.bpm) }));
    if (file.tempo === null) return;
    const before = s.bpm;
    analyzeAudio(file.data, { tempo: true })
      .then((r) => {
        if (r.tempo === undefined || file.tempo !== undefined) return;
        file.tempo = r.tempo;
        store.emit();
        if (r.tempo) setS((cur) => (cur.bpm === before ? { ...cur, bpm: round(r.tempo!.bpm) } : cur));
      })
      .catch(() => undefined);
  };
  const split = () => {
    const at = playing ? now() : playhead;
    let changed = false;
    const tracks = s.tracks.map((t) => {
      const hit = t.clips.find((c) => (sel ? c.id === sel : true) && c.start < at && clipEnd(c) > at);
      if (!hit) return t;
      changed = true;
      return splitClip(t, hit.id, at);
    });
    if (changed) commit({ ...s, tracks });
  };
  const del = () => {
    if (!sel) return;
    commit({ ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== sel) })) });
    setSel(null);
  };
  const duplicate = () => {
    const hit = findClip(sel);
    if (!hit) return;
    const c: MtClip = { ...hit.c, id: mtId('c'), start: clipEnd(hit.c) };
    commit({ ...s, tracks: s.tracks.map((t) => (t.id === hit.t.id ? { ...t, clips: [...t.clips, c] } : t)) });
    setSel(c.id);
  };
  const addTrack = () => commit({ ...s, tracks: [...s.tracks, newTrack(s.tracks.length)] });
  const setClip = (trackId: string, c: MtClip) => commit({ ...s, tracks: s.tracks.map((t) => (t.id === trackId ? { ...t, clips: t.clips.map((x) => (x.id === c.id ? c : x)) } : t)) });
  /** moves the selected clip so it starts exactly at the playhead */
  const toPlayhead = () => {
    const hit = findClip(sel);
    if (hit) setClip(hit.t.id, { ...hit.c, start: Math.max(0, playing ? now() : playhead) });
  };
  /**
   * ← / →: the selected clip (or, with none, the playhead) one step: a grid step when snapping
   * (to the next grid line), else 10 ms; Shift: a bar; Alt: 1 ms.
   */
  const nudge = (dir: 1 | -1, fine: boolean, bar: boolean) => {
    const by = fine ? 0.001 : bar ? beat * s.beatsPerBar : s.snap ? gridStep(s) : 0.01;
    const onGrid = !fine && (bar || s.snap);
    const hit = findClip(sel);
    if (hit) return setClip(hit.t.id, { ...hit.c, start: nudgeTime(hit.c.start, dir, by, onGrid) });
    const at = nudgeTime(playing ? now() : playhead, dir, by, onGrid);
    setPlayhead(at);
    if (playing) start(at);
  };

  // Files asks before removing a file the arrangement uses …
  useEffect(
    () =>
      store.registerUsage((id) => {
        const n = sRef.current.tracks.reduce((a, t) => a + t.clips.filter((c) => c.fileId === id).length, 0);
        return n ? `It is used by ${n} clip${n > 1 ? 's' : ''} in the multitrack: ${n > 1 ? 'they' : 'it'} will be removed.` : null;
      }),
    [store],
  );
  // … and when it is gone its clips go too (from the undo history as well: nothing can bring back a clip of a missing file)
  useEffect(() => {
    const gone = (c: MtClip) => !store.file(c.fileId);
    const has = (x: MtSession) => x.tracks.some((t) => t.clips.some(gone));
    const strip = (x: MtSession): MtSession => (has(x) ? { ...x, tracks: x.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !gone(c)) })) } : x);
    if (has(s)) setS(strip(s));
    if (past.some(has)) setPast(past.map(strip));
    if (future.some(has)) setFuture(future.map(strip));
    const picked = findClip(sel);
    if (picked && gone(picked.c)) setSel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
  const removeTrack = (id: string) => {
    const t = s.tracks.find((x) => x.id === id);
    if (t?.clips.length && !window.confirm(`Remove ${t.name} and its ${t.clips.length} clips?`)) return;
    commit({ ...s, tracks: s.tracks.filter((x) => x.id !== id) });
  };

  const bounce = async () => {
    stop();
    setBusy('Bouncing the mix…');
    await new Promise((r) => setTimeout(r, 16));
    try {
      const rate = Math.max(44100, ...s.tracks.flatMap((t) => t.clips.map((c) => fileOf(c.fileId)?.data.sampleRate ?? 0)));
      const data = await bounceSession(s, buffers(), Math.min(rate, 96000));
      const f = store.add('Mixdown.wav', data, { activate: false, dirty: true });
      if (s.bpm) f.tempo = { bpm: s.bpm, firstBeat: 0, confidence: 1 };
      onInfo(`Bounced to ${f.name} in Files: edit it in Edit, or export it with Save as.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Bounce failed.');
    } finally {
      setBusy(null);
    }
  };

  // ── pointer: clips ──
  const drag = useRef<DragState | null>(null);
  const timeAt = (clientX: number) => {
    const r = lanesRef.current!.getBoundingClientRect();
    return scroll + (clientX - r.left) / pps;
  };
  const trackAt = (clientY: number): MtTrack | null => {
    const r = lanesRef.current!.getBoundingClientRect();
    const i = Math.floor((clientY - r.top - RULER_H) / LANE_H);
    return s.tracks[i] ?? null;
  };
  const onClipDown = (e: RPointerEvent<HTMLElement>, t: MtTrack, c: MtClip, part: 'body' | 'trim-l' | 'trim-r' | 'fade-in' | 'fade-out') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSel(c.id);
    if (part === 'body') drag.current = { kind: 'move', clipId: c.id, fromTrack: t.id, x0: e.clientX, y0: e.clientY, start0: c.start, moved: false, before: s };
    else drag.current = { kind: part, clipId: c.id, trackId: t.id, x0: e.clientX, c0: c, before: s, moved: false };
  };
  const onClipMove = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dt = (e.clientX - d.x0) / pps;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3 && (d.kind !== 'move' || Math.abs(e.clientY - d.y0) < 3)) return;
    d.moved = true;
    const cur = sRef.current;
    // with snapping on, edges stick to the grid, the playhead and other clips; Alt (or snapping off): exactly where the pointer is
    const snap = cur.snap && !e.altKey;
    const tol = SNAP_PX / pps;
    const step = gridStep(cur);
    if (d.kind === 'move') {
      const target = trackAt(e.clientY) ?? cur.tracks.find((t) => t.id === d.fromTrack)!;
      let clip: MtClip | null = null;
      const stripped = cur.tracks.map((t) => {
        const c = t.clips.find((x) => x.id === d.clipId);
        if (c) clip = c;
        return c ? { ...t, clips: t.clips.filter((x) => x.id !== d.clipId) } : t;
      });
      if (!clip) return;
      const r = placeClip(cur, d.start0 + dt, (clip as MtClip).length, d.clipId, !snap);
      const moved: MtClip = { ...(clip as MtClip), start: r.start };
      setS({ ...cur, tracks: stripped.map((t) => (t.id === target.id ? { ...t, clips: [...t.clips, moved] } : t)) });
      setDragTip({ at: r.start, text: tipText(cur, 'Start', r.start), guide: r.guide });
      return;
    }
    const c0 = d.c0;
    const f = fileOf(c0.fileId);
    const fileLen = f ? frames(f.data) / f.data.sampleRate : c0.offset + c0.length;
    const edge = (t: number) => (snap ? snapEdge(t, snapTargets(cur, c0.id), tol, step) : { t, guide: null });
    let c: MtClip = c0;
    if (d.kind === 'trim-l') {
      const r = edge(c0.start + dt);
      const start = Math.max(0, Math.min(clipEnd(c0) - 0.05, Math.max(c0.start - c0.offset, r.t)));
      const delta = start - c0.start;
      c = { ...c0, start, offset: c0.offset + delta, length: c0.length - delta };
      setDragTip({ at: start, text: tipText(cur, 'Start', start), guide: start === r.t ? r.guide : null });
    } else if (d.kind === 'trim-r') {
      const r = edge(clipEnd(c0) + dt);
      const end = Math.max(c0.start + 0.05, Math.min(c0.start + fileLen - c0.offset, r.t));
      c = { ...c0, length: end - c0.start };
      setDragTip({ at: end, text: tipText(cur, 'End', end), guide: end === r.t ? r.guide : null });
    } else if (d.kind === 'fade-in') {
      c = { ...c0, fadeIn: Math.max(0, Math.min(c0.length - c0.fadeOut, c0.fadeIn + dt)) };
      setDragTip({ at: c.start + c.fadeIn, text: `Fade in ${formatClock(c.fadeIn, 3)}`, guide: null });
    } else {
      c = { ...c0, fadeOut: Math.max(0, Math.min(c0.length - c0.fadeIn, c0.fadeOut - dt)) };
      setDragTip({ at: clipEnd(c) - c.fadeOut, text: `Fade out ${formatClock(c.fadeOut, 3)}`, guide: null });
    }
    setS({ ...cur, tracks: cur.tracks.map((t) => (t.id === d.trackId ? { ...t, clips: t.clips.map((x) => (x.id === c.id ? c : x)) } : t)) });
  };
  const onClipUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragTip(null);
    if (d?.moved) {
      setPast((p) => [...p.slice(-199), d.before]);
      setFuture([]);
    }
  };

  const onLaneDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = Math.max(0, timeAt(e.clientX));
    setSel(null);
    setPlayhead(t);
    if (playing) start(t);
  };
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const at = timeAt(e.clientX);
      const next = Math.max(2, Math.min(2000, pps * (e.deltaY > 0 ? 0.8 : 1.25)));
      setPps(next);
      setScroll(Math.max(0, at - (at - scroll) * (pps / next)));
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) setScroll((v) => Math.max(0, v + (e.deltaX || e.deltaY) / pps));
    else return;
  };
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) e.preventDefault();
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  const onDropFile = (e: React.DragEvent, t: MtTrack | null) => {
    const id = e.dataTransfer.getData('application/x-audio-pro-file');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const f = fileOf(id);
    if (!f) return;
    // it lands where it was dropped, snapped like a moved clip (Alt: exactly there)
    const at = placeClip(s, timeAt(e.clientX), frames(f.data) / f.data.sampleRate, null, e.altKey).start;
    let track = t;
    if (!track) {
      track = newTrack(s.tracks.length);
      const c: MtClip = { id: mtId('c'), fileId: f.id, start: at, offset: 0, length: frames(f.data) / f.data.sampleRate, gainDb: 0, fadeIn: 0, fadeOut: 0 };
      commit({ ...s, tracks: [...s.tracks, { ...track, name: f.name.replace(/\.[^.]+$/, ''), clips: [c] }] });
      setSel(c.id);
      adoptTempo(f);
      return;
    }
    addClip(track.id, f, at);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea, [role="slider"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    let handled = true;
    if (k === ' ') toggle();
    else if (mod && k === 'z' && !e.shiftKey) undo();
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
    else if (mod && k === 'd') duplicate();
    else if (k === 's' && !mod) split();
    else if (k === 'p' && !mod) toPlayhead();
    else if ((k === 'arrowleft' || k === 'arrowright') && !mod) nudge(k === 'arrowright' ? 1 : -1, e.altKey, e.shiftKey);
    else if (k === 'delete' || k === 'backspace') del();
    else if (k === 'home') {
      setPlayhead(0);
      setScroll(0);
      if (playing) start(0);
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // ── ruler ──
  const visible = laneW / pps;
  const barSec = beat * s.beatsPerBar;
  const barStep = Math.max(1, Math.pow(2, Math.ceil(Math.log2(70 / (barSec * pps)))));
  const bars: number[] = [];
  for (let b = Math.floor(scroll / barSec / barStep) * barStep; b * barSec <= scroll + visible; b += barStep) bars.push(b);
  const selected = findClip(sel);
  const total = Math.max(sessionDuration(s) + 30, scroll + visible);

  return (
    <div className="ap-mt" tabIndex={0} onKeyDown={onKey} data-file-drop>
      <div className="ap-toolbar">
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => {
            setPlayhead(0);
            setScroll(0);
            if (playing) start(0);
          }} title="Go to the start (Home)">
            <SkipBack size={15} />
          </button>
          <button type="button" className={cx('ap-btn', 'ap-play', playing && 'is-on')} onClick={toggle} title="Play / stop (Space). Playback starts at the playhead (the white line): click the ruler or an empty spot on a track to move it.">
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
        </div>
        <div className="ap-clock" title="Playhead position: minutes:seconds, and bar.beat at the session tempo">
          <span ref={clockRef}>{formatClock(playhead, 2)}</span>
          <small>
            Bar {Math.floor(playhead / barSec) + 1}.{Math.floor((playhead % barSec) / beat) + 1}
          </small>
        </div>
        <label className="ap-inline-field" title="Session tempo in beats per minute: it sets the bars and beats of the grid, snapping and the delay time. The first file you add sets it (its tempo is measured if need be); type another to match your music.">
          <input type="number" min={30} max={300} step={0.01} value={s.bpm} onChange={(e) => {
            const v = Number(e.target.value);
            if (v >= 30 && v <= 300) setS({ ...s, bpm: v });
          }} />
          BPM
        </label>
        <label className="ap-inline-field" title="Beats per bar (the time signature): 4/4 for most pop, rock and dance music, 3/4 for a waltz">
          <select value={s.beatsPerBar} onChange={(e) => setS({ ...s, beatsPerBar: Number(e.target.value) })}>
            {[2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}/4</option>)}
          </select>
        </label>
        <div className="ap-group">
          <button
            type="button"
            className={cx('ap-btn', s.snap && 'is-on')}
            aria-pressed={s.snap}
            aria-label="Snapping"
            onClick={() => setS({ ...s, snap: !s.snap })}
            title={
              s.snap
                ? 'Snapping is on: a clip you drag or trim sticks to the grid (its size is in the list next to this), to the playhead and to the edges of other clips, so they line up exactly. Hold Alt while dragging to place it freely. Click to turn snapping off.'
                : 'Snapping is off: clips go exactly where you drag or drop them. Click to turn it on (clips then stick to the grid, the playhead and other clips).'
            }
          >
            <Magnet size={15} />
          </button>
          <select
            className="ap-grid-select"
            value={String(s.grid)}
            onChange={(e) => setS({ ...s, snap: true, grid: e.target.value === 'bar' ? 'bar' : (Number(e.target.value) as MtGrid) })}
            aria-label="Snap grid"
            title="Grid size: the steps clips snap to, and that ← / → move a clip by. For a spot between the numbered bar lines pick a finer grid, or put the playhead there and use Move to playhead (P)."
          >
            {GRIDS.map((g) => <option key={String(g.value)} value={String(g.value)}>{g.label}</option>)}
          </select>
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" disabled={!past.length} onClick={undo} title="Undo (Ctrl+Z)">
            <Undo2 size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!future.length} onClick={redo} title="Redo (Ctrl+Y)">
            <Redo2 size={15} />
          </button>
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={split} title="Split at the playhead (S): cuts the selected clip, or every clip under the playhead, in two, so you can move, delete or fade the parts separately">
            <Scissors size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selected} onClick={toPlayhead} title="Move to playhead (P): the selected clip starts exactly at the playhead. Put the playhead where you want it first: click the ruler, or press ← / → with no clip selected.">
            <ArrowRightToLine size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selected} onClick={duplicate} title="Duplicate (Ctrl+D): puts a copy of the selected clip right after it">
            <Copy size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selected} onClick={del} title="Delete the selected clip (Del). Its file stays in Files.">
            <Trash2 size={15} />
          </button>
        </div>
        {selected && (
          <div className="ap-clip-props">
            <TimeField
              key={selected.c.id}
              label="Start"
              value={selected.c.start}
              onChange={(v) => setClip(selected.t.id, { ...selected.c, start: Math.max(0, v) })}
              title={`Where the selected clip starts (bar ${barBeat(s, selected.c.start)}). Type a time such as 1:23.456 or 83.456 (seconds) and press Enter; Esc cancels. ← / → nudge the clip (Shift: a bar, Alt: 1 ms).`}
            />
            <label className="ap-inline-field" title="Clip gain: makes this clip louder or quieter (in dB) without touching the track's fader">
              Gain
              <input type="number" step={0.5} min={-48} max={24} value={selected.c.gainDb} onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) setS({ ...s, tracks: s.tracks.map((t) => (t.id === selected.t.id ? { ...t, clips: t.clips.map((c) => (c.id === selected.c.id ? { ...c, gainDb: Math.max(-48, Math.min(24, v)) } : c)) } : t)) });
              }} />
              dB
            </label>
          </div>
        )}
        <span className="ap-spacer" />
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => setPps((v) => Math.max(2, v / 1.5))} title="Zoom out (or Ctrl + mouse wheel over the tracks)">
            <ZoomOut size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={() => setPps((v) => Math.min(2000, v * 1.5))} title="Zoom in, to place clips more finely (or Ctrl + mouse wheel over the tracks)">
            <ZoomIn size={15} />
          </button>
        </div>
        <button type="button" className={cx('ap-btn', showMixer && 'is-on')} aria-pressed={showMixer} aria-label="Mixer" onClick={() => setShowMixer((v) => !v)} title="Show or hide the mixer: a channel strip for each track (level, EQ, effects, pan) and the master">
          <SlidersVertical size={15} />
        </button>
        <button type="button" className="ap-btn ap-primary" disabled={!!busy} onClick={() => void bounce()} title="Bounce: render the whole mix (with its effects and the limiter) to a new file in Files, ready to edit or to export with Save as">
          <Download size={14} /> {busy ?? 'Bounce'}
        </button>
      </div>

      <div className="ap-mt-arrange">
        <div className="ap-mt-heads" style={{ width: HEAD_W }}>
          <div className="ap-mt-ruler-pad" style={{ height: RULER_H }} />
          {s.tracks.map((t) => (
            <div key={t.id} className="ap-mt-head" style={{ height: LANE_H, borderLeftColor: t.color }}>
              <input className="ap-mt-name" value={t.name} aria-label="Track name" title="Track name: click to rename" onChange={(e) => updTrack(t.id, { name: e.target.value })} />
              <div className="ap-mt-head-btns">
                <button type="button" className={cx('ap-ms', t.mute && 'is-mute')} aria-pressed={t.mute} onClick={() => updTrack(t.id, { mute: !t.mute })} title="Mute: silence this track">M</button>
                <button type="button" className={cx('ap-ms', t.solo && 'is-solo')} aria-pressed={t.solo} onClick={() => updTrack(t.id, { solo: !t.solo })} title="Solo: hear only the soloed tracks">S</button>
                <button type="button" className="ap-icon" aria-label={`Remove ${t.name}`} title="Remove this track and its clips (the files stay in Files)" onClick={() => removeTrack(t.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
          <button type="button" className="ap-btn ap-text ap-mt-add" onClick={addTrack} title="Add an empty track">
            <Plus size={13} /> Track
          </button>
        </div>
        <div
          className="ap-mt-lanes"
          ref={lanesRef}
          onWheel={onWheel}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-audio-pro-file')) e.preventDefault();
          }}
          onDrop={(e) => onDropFile(e, trackAt(e.clientY))}
        >
          <div className="ap-mt-ruler" style={{ height: RULER_H }} onPointerDown={onLaneDown} title="Bars at the session tempo. Click to move the playhead here.">
            {bars.map((b) => (
              <span key={b} className="ap-mt-bar" style={{ left: (b * barSec - scroll) * pps }}>
                {b + 1}
              </span>
            ))}
          </div>
          {s.tracks.map((t) => (
            <div key={t.id} className={cx('ap-mt-lane', (t.mute || (s.tracks.some((x) => x.solo) && !t.solo)) && 'is-muted')} style={{ height: LANE_H }} onPointerDown={onLaneDown}>
              {pps * beat >= 8 && <div className="ap-mt-grid" style={{ backgroundSize: `${beat * pps}px 100%`, backgroundPositionX: -scroll * pps }} />}
              {t.clips.map((c) => {
                const x = (c.start - scroll) * pps;
                const w = c.length * pps;
                if (x > laneW || x + w < 0) return null;
                const f = fileOf(c.fileId);
                return (
                  <div
                    key={c.id}
                    className={cx('ap-clip', sel === c.id && 'is-selected', !f && 'is-missing')}
                    style={{ left: x, width: Math.max(4, w), background: `${t.color}33`, borderColor: t.color }}
                    onPointerDown={(e) => onClipDown(e, t, c, 'body')}
                    onPointerMove={onClipMove}
                    onPointerUp={onClipUp}
                    onPointerCancel={onClipUp}
                    title={f ? `${f.name}: ${formatClock(c.length, 2)} long, starts at ${formatClock(c.start, 3)} (bar ${barBeat(s, c.start)})\nDrag to move it, also onto another track: it snaps to the grid, the playhead and other clips (hold Alt to place it freely). Click to select it, then ← / → nudge it, P moves it to the playhead. Drag its edges to trim it; drag the small handles at the top corners to fade it in or out.` : 'Missing file'}
                  >
                    {f && <ClipWave file={f} levels={store.pyramid(f)} offset={c.offset} length={c.length} width={Math.min(4000, Math.max(4, Math.round(w)))} height={LANE_H - 18} color={t.color} />}
                    <span className="ap-clip-name">{f?.name ?? 'Missing file'}{c.gainDb ? ` · ${dbText(c.gainDb)} dB` : ''}</span>
                    {c.fadeIn > 0 && <svg className="ap-fade" style={{ left: 0, width: c.fadeIn * pps }} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 10 L10 0 L0 0 Z" /></svg>}
                    {c.fadeOut > 0 && <svg className="ap-fade" style={{ right: 0, width: c.fadeOut * pps }} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0 L10 10 L10 0 Z" /></svg>}
                    <span className="ap-trim ap-trim-l" onPointerDown={(e) => onClipDown(e, t, c, 'trim-l')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Trim the start: drag right to cut off the beginning (drag back to restore it). Snaps like a move." />
                    <span className="ap-trim ap-trim-r" onPointerDown={(e) => onClipDown(e, t, c, 'trim-r')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Trim the end: drag left to cut off the ending (drag back to restore it). Snaps like a move." />
                    <span className="ap-fade-h ap-fade-h-l" style={{ left: c.fadeIn * pps - 5 }} onPointerDown={(e) => onClipDown(e, t, c, 'fade-in')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Fade in: drag right so the clip starts silent and rises to full volume" />
                    <span className="ap-fade-h ap-fade-h-r" style={{ right: c.fadeOut * pps - 5 }} onPointerDown={(e) => onClipDown(e, t, c, 'fade-out')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Fade out: drag left so the clip dies away to silence at its end" />
                  </div>
                );
              })}
            </div>
          ))}
          <div className="ap-mt-drop-lane" style={{ height: LANE_H }}>
            {s.tracks.every((t) => !t.clips.length) ? 'Drag files from the Files list onto a track' : 'Drop a file here for a new track'}
          </div>
          {s.tracks.every((t) => !t.clips.length) && (
            <div className="ap-mt-start">
              <b>Quick start</b>
              <ol>
                <li>Drag a file from Files (on the left) onto a track.</li>
                <li>Drag clips to arrange them. They snap to the grid, the playhead and each other; hold Alt to place one freely.</li>
                <li>Press Space to play, and set each track&apos;s level, EQ and effects in the mixer below.</li>
                <li>Bounce turns the mix into one new file.</li>
              </ol>
              <button type="button" className="ap-link" onClick={() => openGuide('audio-pro-multitrack')}>
                Step-by-step guide
              </button>
            </div>
          )}
          {dragTip?.guide != null && <div className="ap-mt-guide" style={{ transform: `translateX(${(dragTip.guide - scroll) * pps}px)` }} />}
          {dragTip && (
            <div className="ap-mt-dragtip" style={{ left: Math.max(0, Math.min(laneW - 190, (dragTip.at - scroll) * pps)) }}>
              {dragTip.text}
              {dragTip.guide != null && <b> · {!playing && Math.abs(dragTip.guide - playhead) < 1e-9 ? 'on the playhead' : dragTip.guide === 0 ? 'at the start' : 'on a clip edge'}</b>}
            </div>
          )}
          <div ref={headRef} className="ap-mt-playhead" style={{ transform: `translateX(${(playhead - scroll) * pps}px)` }} />
        </div>
      </div>
      <div className="ap-mt-scrollrow" style={{ paddingLeft: HEAD_W }}>
        <input
          type="range"
          className="ap-mt-scroll"
          min={0}
          max={Math.max(0, total - visible)}
          step={0.01}
          value={scroll}
          aria-label="Scroll the timeline"
          title="Scroll the timeline (or Shift + mouse wheel over the tracks)"
          onChange={(e) => setScroll(Number(e.target.value))}
        />
      </div>

      <div className="ap-console" aria-label="Mixer" hidden={!showMixer}>
        {s.tracks.map((t) => (
          <div key={t.id} className="ap-strip" style={{ borderTopColor: t.color }}>
            <span className="ap-strip-name" title={t.name}>{t.name}</span>
            <div className="ap-strip-knobs">
              <Knob label="Trim" value={t.trimDb} min={-24} max={24} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { trimDb: v })} format={dbFmt} size={28} help="The track's input level, before its EQ and effects: turn a quiet or loud file up or down to match the others." />
              <Knob label="Low cut" value={Math.max(20, t.lowCut)} min={20} max={500} reset={20} log onChange={(v) => updTrack(t.id, { lowCut: v <= 21 ? 0 : v })} format={hzFmt} size={28} help="Removes rumble below this frequency. 80–120 Hz cleans up voices and most instruments; leave it off for bass and kick drums." />
              <Knob label="High" value={t.eqHigh} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqHigh: v })} format={dbFmt} size={28} color="#5ee6d0" help="Treble: brightness and air. Turn up a little to make a dull track sparkle, down to tame harshness or hiss." />
              <Knob label="Mid" value={t.eqMid} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqMid: v })} format={dbFmt} size={28} color="#5ee6d0" help="The middle: the body and presence of voices and most instruments. Cut a little to make room for another track, boost to bring it forward." />
              <Knob label="Low" value={t.eqLow} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqLow: v })} format={dbFmt} size={28} color="#5ee6d0" help="Bass: weight and boom. Cut it to clear up a muddy mix, boost it for more punch." />
              <Knob label="Comp" value={t.comp} min={0} max={100} reset={0} step={1} onChange={(v) => updTrack(t.id, { comp: v })} format={(v) => `${Math.round(v)}`} size={28} color="#ffd166" help="Compressor: evens out loud and quiet moments so the track sits steadily in the mix. 20–40 is gentle; higher squashes it." />
              <Knob label="Reverb" value={t.reverb} min={0} max={1} reset={0} step={0.01} onChange={(v) => updTrack(t.id, { reverb: v })} format={pctFmt} size={28} color="#c792ea" help="Reverb send: how much of the track goes into the shared reverb, which sounds like a room or hall. Its size is Rev size on the Master strip." />
              <Knob label="Delay" value={t.delay} min={0} max={1} reset={0} step={0.01} onChange={(v) => updTrack(t.id, { delay: v })} format={pctFmt} size={28} color="#c792ea" help="Delay send: how much of the track goes into the shared echo, timed to the tempo. Its time and repeats are on the Master strip." />
              <Knob label="Pan" value={t.pan} min={-1} max={1} reset={0} step={0.01} bipolar onChange={(v) => updTrack(t.id, { pan: v })} format={panFmt} size={28} help="Where the track sits between the left and right speakers (C: the middle)." />
            </div>
            <div className="ap-strip-fader">
              <Fader label={`${t.name} volume`} value={t.volumeDb} min={-60} max={12} reset={0} step={0.1} onChange={(v) => updTrack(t.id, { volumeDb: v })} format={dbFmt} length={96} ticks={[0, -12, -24]} help="The track's volume in the mix (0 dB: as it is)." />
              <Meter height={96} handle={(h) => meters.current.set(t.id, h)} label={`${t.name} level`} />
            </div>
            <span className="ap-strip-db">{dbText(t.volumeDb)}</span>
            <div className="ap-mt-head-btns">
              <button type="button" className={cx('ap-ms', t.mute && 'is-mute')} aria-pressed={t.mute} onClick={() => updTrack(t.id, { mute: !t.mute })} title="Mute: silence this track">M</button>
              <button type="button" className={cx('ap-ms', t.solo && 'is-solo')} aria-pressed={t.solo} onClick={() => updTrack(t.id, { solo: !t.solo })} title="Solo: hear only the soloed tracks">S</button>
              <button type="button" className="ap-icon" aria-label={`Remove ${t.name}`} title="Remove this track and its clips (the files stay in Files)" onClick={() => removeTrack(t.id)}>
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
        <div className="ap-strip ap-master">
          <span className="ap-strip-name">Master</span>
          <div className="ap-strip-knobs">
            <Knob label="Rev size" value={s.reverbDecay} min={0.3} max={8} reset={2.2} step={0.1} onChange={(v) => setS({ ...s, reverbDecay: v })} format={(v) => `${v.toFixed(1)} s`} size={28} color="#c792ea" help="Reverb size (how long it rings) for every track's Reverb send: short is a small room, long a big hall." />
            <Knob label="Dly time" value={s.delayBeats} min={0.25} max={2} reset={0.75} step={0.25} onChange={(v) => setS({ ...s, delayBeats: v })} format={(v) => `${v} beat`} size={28} color="#c792ea" help="Time between echoes, in beats at the session tempo, for every track's Delay send." />
            <Knob label="Feedback" value={s.delayFeedback} min={0} max={90} reset={35} step={1} onChange={(v) => setS({ ...s, delayFeedback: v })} format={(v) => `${Math.round(v)}%`} size={28} color="#c792ea" help="How many times the echo repeats: low is one or two echoes, high keeps repeating." />
          </div>
          <label className="ap-check" title="Limiter: keeps the mix from going over −1 dB, so loud moments do not distort (clip). Leave it on unless you master the mix elsewhere.">
            <input type="checkbox" checked={s.limiter} onChange={(e) => setS({ ...s, limiter: e.target.checked })} /> Limiter −1 dB
          </label>
          <div className="ap-strip-fader">
            <Fader label="Master volume" value={s.masterDb} min={-60} max={12} reset={0} step={0.1} onChange={(v) => setS({ ...s, masterDb: v })} format={dbFmt} length={96} ticks={[0, -12, -24]} help="The level of the whole mix, and of a bounce." />
            <Meter height={96} handle={(h) => meters.current.set('master', h)} label="Master level" />
          </div>
          <span className="ap-strip-db">{dbText(s.masterDb)}</span>
        </div>
      </div>
    </div>
  );
}

/** A time to type ("1:23.456" or seconds): shows the value; Enter or leaving the field applies it, Esc cancels. */
function TimeField({ label, value, onChange, title }: { label: string; value: number; onChange: (v: number) => void; title: string }) {
  const [text, setText] = useState<string | null>(null);
  const cancelled = useRef(false);
  const apply = () => {
    if (text === null) return;
    const v = parseClock(text);
    setText(null);
    // only when it was edited: an unchanged field would round the time to the millisecond shown
    if (!cancelled.current && v !== null && text.trim() !== formatClock(value, 3)) onChange(v);
    cancelled.current = false;
  };
  return (
    <label className="ap-inline-field" title={title}>
      {label}
      <input
        className="ap-time-input"
        value={text ?? formatClock(value, 3)}
        aria-invalid={text !== null && parseClock(text) === null}
        onFocus={(e) => {
          setText(formatClock(value, 3));
          e.currentTarget.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

/** A clip's waveform (drawn when the clip's region, size or audio changes). */
const ClipWave = memo(function ClipWave({ file, levels, offset, length, width, height, color }: { file: AudioFile; levels: ReturnType<AudioStore['pyramid']>; offset: number; length: number; width: number; height: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    cv.width = width;
    cv.height = height;
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, width, height);
    const sr = file.data.sampleRate;
    const spp = (length * sr) / width;
    const mn = new Float32Array(width);
    const mx = new Float32Array(width);
    const lo = new Float32Array(width);
    const hi = new Float32Array(width);
    file.data.channels.forEach((ch, c) => {
      if (spp >= 1) columnPeaks(ch, levels[c], offset * sr, spp, width, mn, mx);
      else for (let x = 0; x < width; x++) mn[x] = mx[x] = ch[Math.floor(offset * sr + x * spp)] ?? 0;
      for (let x = 0; x < width; x++) {
        lo[x] = Math.min(lo[x], mn[x]);
        hi[x] = Math.max(hi[x], mx[x]);
      }
    });
    g.fillStyle = color;
    const mid = height / 2;
    for (let x = 0; x < width; x++) {
      const y0 = mid - Math.min(1, hi[x]) * (mid - 1);
      const y1 = mid - Math.max(-1, lo[x]) * (mid - 1);
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, levels, offset, length, width, height, color]);
  return <canvas ref={ref} className="ap-clip-wave" style={{ height }} />;
});
