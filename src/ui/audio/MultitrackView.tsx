/**
 * Audio Pro ▸ Multitrack: arrange regions of the session's files, and note clips played by
 * built-in instruments, on tracks and mix them on a console (trim, low cut, 3-band EQ, one-knob
 * compressor, reverb and delay sends, pan, fader, meters, master limiter); draw automation lanes
 * (volume, pan, filters, wobble) under the tracks; then bounce the mix to a new file.
 * Non-destructive: clips point into the files, so trims and moves never change the audio itself.
 */
import { Fragment, memo, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { ArrowRightToLine, Copy, Download, FileMusic, Magnet, Pause, Piano, Play, Redo2, Scissors, SkipBack, SlidersVertical, Spline, Trash2, Undo2, Waves, ZoomIn, ZoomOut } from 'lucide-react';
import { cx } from '../components';
import { openGuide } from '../help/open';
import { columnPeaks } from '../../core/audio/analysis';
import { autoParam, valueAt, type AutoParam, type AutoPoint } from '../../core/audio/automation';
import { frames } from '../../core/audio/edit';
import { midiParts, midiTempo, parseMidi, writeMidi } from '../../core/audio/midi-file';
import {
  automated,
  bounceSession,
  buildMultitrack,
  clipBeats,
  clipEnd,
  clipSource,
  gridStep,
  isInstrument,
  laneOf,
  laneRest,
  lanesOf,
  mtId,
  newInstrumentTrack,
  newNoteClip,
  newSession,
  newTrack,
  nudgeTime,
  sessionDuration,
  snapClipStart,
  snapEdge,
  splitClip,
  wobbleOf,
  withBpm,
  type MixGraph,
  type MtClip,
  type MtGrid,
  type MtSession,
  type MtTrack,
  type MtWobble,
} from '../../core/audio/multitrack';
import { INSTRUMENTS, defaultInstrument, instrumentDef, regionNotes, renderKey, renderNotes, type InstrumentId, type InstrumentSettings, type MtNote, type RenderJob } from '../../core/audio/notes';
import { analyzeAudio } from './analyze';
import { ADD_H, AUTO_H, AddLaneRow, AutomationLaneView, LaneHead, type LaneEditor } from './AutomationLane';
import { Fader, Knob, Meter, useFrame, type MeterHandle } from './controls';
import { renderClip } from './instrument-client';
import { NoteClipView, PianoRoll } from './PianoRoll';
import { analyserPeakDb, dbText, formatClock, parseClock, useStore, type AudioFile, type AudioOut, type AudioStore } from './store';
import { capturePointer } from './touch';
import { WobblePanel } from './WobblePanel';
import './multitrack-pro.css';

const LANE_H = 76;
const HEAD_W = 168;
const RULER_H = 24;
/** note clips render at this rate (playback and the bounce resample it as needed) */
const RENDER_SR = 48000;
/** note previews while drawing: quick to render, and short */
const PREVIEW_SR = 32000;
/** rendered note clips that no clip plays any more (kept for undo and copies) are dropped once all renders pass this size */
const CACHE_BYTES = 256 * 1024 * 1024;
/** a note clip renders again this long after its last edit (a drag renders once, when it stops) */
const RENDER_DELAY_MS = 120;

const dbFmt = (v: number) => `${dbText(v)} dB`;
const panFmt = (v: number) => (Math.abs(v) < 0.01 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);
const hzFmt = (v: number) => (v < 21 ? 'Off' : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
const pctFmt = (v: number) => `${Math.round(v * 100)}%`;
const dbToGain = (db: number) => Math.pow(10, db / 20);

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

const isMidiFile = (f: File) => /\.(mid|midi|smf|kar)$/i.test(f.name) || f.type === 'audio/midi' || f.type === 'audio/mid' || f.type === 'audio/x-midi';

/** Stereo PCM in an AudioBuffer (made without a context, so rendering never has to wait for one). */
function toBuffer(ch: Float32Array[], sampleRate: number): AudioBuffer {
  const b = new AudioBuffer({ length: Math.max(1, ch[0].length), numberOfChannels: 2, sampleRate });
  b.copyToChannel(ch[0] as Float32Array<ArrayBuffer>, 0);
  b.copyToChannel((ch[1] ?? ch[0]) as Float32Array<ArrayBuffer>, 1);
  return b;
}

type DragState =
  | { kind: 'move'; clipId: string; fromTrack: string; x0: number; y0: number; start0: number; moved: boolean; before: MtSession }
  | { kind: 'trim-l' | 'trim-r' | 'fade-in' | 'fade-out'; clipId: string; trackId: string; x0: number; c0: MtClip; before: MtSession; moved: boolean };

export function MultitrackView({ store, out, onError, onInfo, active, registerStop, addFile }: {
  store: AudioStore;
  out: AudioOut;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  active: boolean;
  registerStop: (fn: () => void) => () => void;
  /** adds a file dropped from the desktop to Files (null if it could not be decoded) */
  addFile?: (f: File) => Promise<AudioFile | null>;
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
  /** what the bottom of the view shows: the mixer, the piano roll, or nothing (more room for the tracks) */
  const [panel, setPanel] = useState<'mixer' | 'notes' | null>('mixer');
  /** the note clip in the piano roll */
  const [editId, setEditId] = useState<string | null>(null);
  /** automation lanes whose pencil is on */
  const [pencils, setPencils] = useState<ReadonlySet<string>>(() => new Set());
  const [wobbleFor, setWobbleFor] = useState<{ trackId: string; rect: DOMRect } | null>(null);
  /** bumps when a note clip's render arrives (its new audio then plays) */
  const [renderTick, setRenderTick] = useState(0);
  const [rendering, setRendering] = useState(0);
  const [auditioning, setAuditioning] = useState<string | null>(null);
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
  /** a track was just added: scroll the track list to it (new tracks go at the end) */
  const arrangeRef = useRef<HTMLDivElement>(null);
  const revealNewTrack = useRef(false);
  useEffect(() => {
    if (!revealNewTrack.current) return;
    revealNewTrack.current = false;
    const el = arrangeRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [s.tracks.length]);
  /** renders by what they sound like (renderKey), so equal clips, undo and redo share them */
  const renderCache = useRef(new Map<string, AudioBuffer>());
  /** what each note clip plays now: its newest finished render (an older one while a newer renders) */
  const clipBufs = useRef(new Map<string, { key: string; buf: AudioBuffer }>());
  /** the render each note clip waits for */
  const pending = useRef(new Map<string, string>());
  const audition = useRef<{ src: AudioBufferSourceNode; gain: GainNode; t0: number; len: number; clipId: string; key: string } | null>(null);
  const previews = useRef(new Map<string, AudioBuffer>());
  const lastPreview = useRef<{ src: AudioBufferSourceNode; gain: GainNode } | null>(null);
  /** the session before a lane or piano-roll drag (the whole drag is one undo step) */
  const editBefore = useRef<MtSession | null>(null);
  const midiInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLaneW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The mixer's faders get the height that is left, so the view fits a short window without
  // scrolling (also when the toolbar wraps to a second row on a narrow one). Besides its fader a
  // channel strip takes ~234 px (name, knobs, buttons); the tracks keep at least 170 px, plus the
  // scrollbar row.
  const rootRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [consoleFader, setConsoleFader] = useState(96);
  useEffect(() => {
    const root = rootRef.current;
    const bar = toolbarRef.current;
    if (!root || !bar) return;
    const fit = () => {
      if (!root.clientHeight) return; // hidden (another view is showing)
      const free = root.clientHeight - bar.offsetHeight - 170 - 16 - 234;
      setConsoleFader(Math.round(Math.max(48, Math.min(96, free))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    ro.observe(bar);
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
  const mapTrack = (cur: MtSession, id: string, fn: (t: MtTrack) => MtTrack): MtSession => ({ ...cur, tracks: cur.tracks.map((t) => (t.id === id ? fn(t) : t)) });
  const beginEdit = () => {
    editBefore.current = sRef.current;
  };
  const endEdit = (changed: boolean) => {
    const before = editBefore.current;
    editBefore.current = null;
    if (changed && before) {
      setPast((p) => [...p.slice(-199), before]);
      setFuture([]);
    }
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
  const buffersOf = (cur: MtSession) => {
    const m = new Map<string, AudioBuffer>();
    for (const t of cur.tracks) {
      for (const c of t.clips) {
        if (c.notes) {
          const b = clipBufs.current.get(c.id);
          if (b) m.set(clipSource(c), b.buf);
          continue;
        }
        const f = fileOf(c.fileId);
        if (f && !m.has(f.id)) m.set(f.id, store.buffer(f));
      }
    }
    return m;
  };
  const buffers = () => buffersOf(s);
  // what needs a rebuild of the graph (clips, files, effect settings, a note clip's newest render, the wobble switching in or out);
  // faders, automation lanes and wobble settings do not (MixGraph.update follows them while playing)
  const structKey = JSON.stringify([
    s.tracks.map((t) => [t.id, wobbleOf(t).on, t.clips.map((c) => (c.notes ? [c.id, c.start, c.offset, c.length, c.gainDb, c.fadeIn, c.fadeOut, clipBufs.current.get(c.id)?.key ?? ''] : c))]),
    s.bpm,
    s.delayBeats,
    s.delayFeedback,
    s.reverbDecay,
    s.limiter,
    store.files.map((f) => f.rev),
  ]);

  const now = () => {
    const p = graph.current;
    return p && out.created ? p.from + (out.ctx.currentTime - p.t0) : playhead;
  };
  const stopAudition = () => {
    const a = audition.current;
    audition.current = null;
    if (a) {
      try {
        a.src.stop();
      } catch {
        /* not started */
      }
      a.src.disconnect();
      a.gain.disconnect();
    }
    setAuditioning(null);
  };
  const stop = () => {
    stopAudition();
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
    stopAudition();
    graph.current?.g.stop();
    const ctx = out.ctx;
    const t0 = ctx.currentTime + 0.05;
    const g = buildMultitrack(ctx, s, buffers(), from, t0, ctx.destination, true);
    graph.current = { g, t0, from, key: structKey };
    setPlaying(true);
  };
  const toggle = () => (playing ? stop() : start(playhead >= sessionDuration(s) ? 0 : playhead));
  useEffect(() => registerStop(stop));
  useEffect(
    () => () => {
      graph.current?.g.stop();
      try {
        audition.current?.src.stop();
      } catch {
        /* not started */
      }
    },
    [],
  );
  // live mix changes; structural changes (and a note clip's new render) restart from where it is
  useEffect(() => {
    const p = graph.current;
    if (!p) return;
    if (p.key !== structKey) start(Math.max(0, now()));
    else p.g.update(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, renderTick]);

  // ── note clips: rendered by their instrument off the main thread ──
  const jobOf = (t: MtTrack, c: MtClip, cur: MtSession): RenderJob => {
    const { from, to } = clipBeats(c, cur.bpm);
    return { inst: t.instrument ?? defaultInstrument('wub'), notes: regionNotes(c.notes ?? [], from, to), bpm: cur.bpm, sr: RENDER_SR, beat0: (c.start * cur.bpm) / 60 };
  };
  const cacheBuffer = (key: string, buf: AudioBuffer) => {
    const m = renderCache.current;
    m.delete(key);
    m.set(key, buf);
    const used = new Set([...clipBufs.current.values()].map((x) => x.key));
    let bytes = 0;
    for (const b of m.values()) bytes += b.length * b.numberOfChannels * 4;
    // oldest first; never one a clip plays
    for (const [k, b] of m) {
      if (bytes <= CACHE_BYTES) break;
      if (used.has(k) || k === key) continue;
      m.delete(k);
      bytes -= b.length * b.numberOfChannels * 4;
    }
  };
  /** Gives every note clip the render of its current notes: from the cache, or rendered in the background. */
  const syncRenders = (cur: MtSession) => {
    const live = new Set<string>();
    let changed = false;
    for (const t of cur.tracks) {
      for (const c of t.clips) {
        if (!c.notes) continue;
        live.add(c.id);
        const job = jobOf(t, c, cur);
        const key = renderKey(job);
        if (clipBufs.current.get(c.id)?.key === key) {
          pending.current.delete(c.id);
          continue;
        }
        const hit = renderCache.current.get(key);
        if (hit) {
          clipBufs.current.set(c.id, { key, buf: hit });
          pending.current.delete(c.id);
          changed = true;
          continue;
        }
        if (pending.current.get(c.id) === key) continue;
        pending.current.set(c.id, key);
        setRendering((n) => n + 1);
        renderClip(c.id, job)
          .then((ch) => {
            if (!ch) return;
            const buf = toBuffer(ch, RENDER_SR);
            cacheBuffer(key, buf);
            if (pending.current.get(c.id) !== key) return;
            pending.current.delete(c.id);
            clipBufs.current.set(c.id, { key, buf });
            setRenderTick((n) => n + 1);
          })
          .catch((err: unknown) => {
            if (pending.current.get(c.id) === key) pending.current.delete(c.id);
            onError(`The notes of a clip could not be turned into sound${err instanceof Error ? `: ${err.message}` : '.'}`);
          })
          .finally(() => setRendering((n) => n - 1));
      }
    }
    for (const id of [...clipBufs.current.keys()]) if (!live.has(id)) clipBufs.current.delete(id);
    for (const id of [...pending.current.keys()]) if (!live.has(id)) pending.current.delete(id);
    if (changed) setRenderTick((n) => n + 1);
  };
  useEffect(() => {
    const tm = setTimeout(() => syncRenders(sRef.current), RENDER_DELAY_MS);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);
  /** Every note clip's audio for the bounce, waiting for any render still due. */
  const renderedBuffers = async (cur: MtSession) => {
    for (const t of cur.tracks) {
      for (const c of t.clips) {
        if (!c.notes) continue;
        const job = jobOf(t, c, cur);
        const key = renderKey(job);
        if (clipBufs.current.get(c.id)?.key === key) continue;
        let buf = renderCache.current.get(key);
        if (!buf) {
          const ch = await renderClip(`bounce:${c.id}`, job);
          if (!ch) continue;
          buf = toBuffer(ch, RENDER_SR);
          cacheBuffer(key, buf);
        }
        clipBufs.current.set(c.id, { key, buf });
      }
    }
    return buffersOf(cur);
  };

  // ── the piano roll's sounds: one note while drawing, a clip on its own ──
  const previewNote = (inst: InstrumentSettings, pitch: number, velocity: number) => {
    const note: MtNote = { pitch, start: 0, length: 1, velocity };
    const key = renderKey({ inst, notes: [note], bpm: s.bpm, sr: PREVIEW_SR });
    let b = previews.current.get(key);
    if (!b) {
      b = toBuffer(renderNotes(inst, [note], s.bpm, PREVIEW_SR, { preview: true }), PREVIEW_SR);
      if (previews.current.size >= 64) previews.current.delete(previews.current.keys().next().value!);
      previews.current.set(key, b);
    }
    const ctx = out.ctx;
    const last = lastPreview.current;
    if (last) {
      // the previous note fades out quickly instead of clicking off
      last.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
      try {
        last.src.stop(ctx.currentTime + 0.06);
      } catch {
        /* ended */
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = b;
    const gain = ctx.createGain();
    gain.gain.value = 0.7;
    src.connect(gain).connect(ctx.destination);
    src.start();
    lastPreview.current = { src, gain };
  };
  /** The clip's audio from `phase` seconds into it, looping over the clip (its tail is cut where the loop comes round). */
  const playLoop = (clipId: string, phase: number) => {
    const hit = findClip(clipId);
    const b = clipBufs.current.get(clipId);
    if (!hit || !b) return null;
    const ctx = out.ctx;
    const len = Math.max(0.05, hit.c.length);
    let buf = b.buf;
    if (buf.duration < len) {
      // a render that ends before the clip does (its last notes end early): padded, so the loop keeps the clip's length
      const padded = new AudioBuffer({ length: Math.ceil(len * buf.sampleRate), numberOfChannels: 2, sampleRate: buf.sampleRate });
      for (let c = 0; c < 2; c++) padded.copyToChannel(buf.getChannelData(c), c);
      buf = padded;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = len;
    const gain = ctx.createGain();
    gain.gain.value = dbToGain(hit.c.gainDb);
    src.connect(gain).connect(ctx.destination);
    const at = ctx.currentTime + 0.03;
    const off = ((phase % len) + len) % len;
    src.start(at, off);
    return { src, gain, t0: at - off, len, clipId, key: b.key };
  };
  const toggleAudition = (clipId: string) => {
    if (audition.current?.clipId === clipId) return stopAudition();
    stop();
    const hit = findClip(clipId);
    if (!hit?.c.notes?.length) return onInfo('This clip has no notes yet: click in the piano roll\'s grid to draw some.');
    if (!clipBufs.current.has(clipId)) return onInfo('The clip\'s notes are still being turned into sound: press Play clip again in a moment.');
    const a = playLoop(clipId, 0);
    if (!a) return;
    audition.current = a;
    setAuditioning(clipId);
  };
  // the clip playing on its own follows its edits: the new render takes over at the same place in the loop
  useEffect(() => {
    const a = audition.current;
    if (!a) return;
    const hit = findClip(a.clipId);
    if (!hit) return stopAudition();
    const b = clipBufs.current.get(a.clipId);
    if (!b || (b.key === a.key && Math.abs(hit.c.length - a.len) < 1e-6)) return;
    const ctx = out.ctx;
    const next = playLoop(a.clipId, ctx.currentTime + 0.03 - a.t0);
    if (!next) return;
    try {
      a.src.stop(ctx.currentTime + 0.03);
    } catch {
      /* ended */
    }
    audition.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderTick, s]);

  const clockRef = useRef<HTMLSpanElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  useFrame(playing && active, () => {
    const p = graph.current;
    if (!p) return;
    const t = now();
    // note clips ring on past their end (their release), so a session with any plays on a little longer
    if (t > sessionDuration(s) + (s.tracks.some((x) => isInstrument(x)) ? 4 : 2)) {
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
    if (file.tempo) return setS((cur) => withBpm(cur, round(file.tempo!.bpm)));
    if (file.tempo === null) return;
    const before = s.bpm;
    analyzeAudio(file.data, { tempo: true })
      .then((r) => {
        if (r.tempo === undefined || file.tempo !== undefined) return;
        file.tempo = r.tempo;
        store.emit();
        if (r.tempo) setS((cur) => (cur.bpm === before ? withBpm(cur, round(r.tempo!.bpm)) : cur));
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
    if (c.notes && panel === 'notes') setEditId(c.id);
  };
  const addTrack = () => {
    revealNewTrack.current = true;
    commit({ ...s, tracks: [...s.tracks, newTrack(s.tracks.length)] });
  };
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

  // ── instrument tracks and note clips ──
  /** A new note clip of four bars on an instrument track, where `at` falls (on a bar line while snapping), opened in the piano roll. */
  const addNoteClip = (trackId: string, at: number) => {
    const bar = beat * s.beatsPerBar;
    const startAt = s.snap ? Math.floor(at / bar + 1e-6) * bar : at;
    const c = newNoteClip(startAt, s.beatsPerBar * 4, s.bpm);
    commit(mapTrack(s, trackId, (t) => ({ ...t, clips: [...t.clips, c] })));
    openNotes(c.id);
  };
  const addInstrumentTrack = (id: InstrumentId) => {
    const t = newInstrumentTrack(s.tracks.length, id);
    const bar = beat * s.beatsPerBar;
    const at = playing ? now() : playhead;
    const c = newNoteClip(s.snap ? Math.floor(at / bar + 1e-6) * bar : at, s.beatsPerBar * 4, s.bpm);
    revealNewTrack.current = true;
    commit({ ...s, tracks: [...s.tracks, { ...t, clips: [c] }] });
    openNotes(c.id);
  };
  /** the notes a clip plays (from its trimmed start, which becomes beat 0), as a .mid download */
  const exportClipMidi = (t: MtTrack, c: MtClip) => {
    const { from, to } = clipBeats(c, s.bpm);
    const notes = (c.notes ?? []).filter((n) => n.start >= from - 1e-6 && n.start < to - 1e-6).map((n) => ({ ...n, start: n.start - from }));
    if (!notes.length) return onInfo('This clip plays no notes, so there is nothing to save.');
    const drums = t.instrument?.id === 'drums';
    const bytes = writeMidi([{ name: t.name, channel: drums ? 9 : 0, notes }], s.bpm, s.beatsPerBar);
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'audio/midi' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${t.name.replace(/[\\/:*?"<>|]+/g, '_') || 'notes'}.mid`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    onInfo(`Saved ${notes.length} note${notes.length > 1 ? 's' : ''} of ${t.name} as a MIDI file at ${s.bpm} BPM.`);
  };
  const openNotes = (clipId: string) => {
    setSel(clipId);
    setEditId(clipId);
    setPanel('notes');
  };
  const setInstrument = (trackId: string, inst: InstrumentSettings, record: boolean) => {
    const next = mapTrack(sRef.current, trackId, (t) => ({ ...t, instrument: inst }));
    if (record) commit(next, sRef.current);
    else setS(next);
  };
  /** a clip's notes (and its length in beats, when they now run past its end: clips only grow here) */
  const withNotes = (cur: MtSession, clipId: string, notes: MtNote[], beats?: number): MtSession => ({
    ...cur,
    tracks: cur.tracks.map((t) =>
      t.clips.some((c) => c.id === clipId) ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, notes, length: beats !== undefined ? Math.max(c.length, (beats * 60) / cur.bpm) : c.length } : c)) } : t,
    ),
  });
  const togglePiano = () => {
    if (panel === 'notes') return setPanel(null);
    if (!findClip(editId)?.c.notes) {
      const picked = findClip(sel);
      const first = picked?.c.notes ? picked.c : s.tracks.flatMap((t) => t.clips).find((c) => c.notes);
      if (first) setEditId(first.id);
    }
    setPanel('notes');
  };

  // ── automation lanes and the wobble ──
  const withLanePoints = (cur: MtSession, trackId: string, laneId: string, points: AutoPoint[]) => mapTrack(cur, trackId, (t) => ({ ...t, lanes: lanesOf(t).map((l) => (l.id === laneId ? { ...l, points } : l)) }));
  const laneEditor = (trackId: string, laneId: string): LaneEditor => ({
    begin: beginEdit,
    preview: (points) => setS((cur) => withLanePoints(cur, trackId, laneId, points)),
    end: endEdit,
    commit: (points) => commit(withLanePoints(sRef.current, trackId, laneId, points), sRef.current),
  });
  /** a lane for `param` (a wobble lane switches the wobble insert on, or it would not be heard) */
  const addLane = (t: MtTrack, param: AutoParam) => {
    if (laneOf(t, param)) return;
    const wob = param === 'wobbleRate' || param === 'wobbleDepth';
    commit(mapTrack(s, t.id, (x) => ({ ...x, showLanes: true, lanes: [...lanesOf(x), { id: mtId('a'), param, points: [] }], wobble: wob ? { ...wobbleOf(x), on: true } : x.wobble })));
  };
  const removeLane = (t: MtTrack, laneId: string) => {
    commit(mapTrack(s, t.id, (x) => ({ ...x, lanes: lanesOf(x).filter((l) => l.id !== laneId) })));
    setPencils((p) => new Set([...p].filter((id) => id !== laneId)));
  };
  /** shows or hides a track's lanes (showing a track with none adds a Volume lane, the one most wanted) */
  const toggleLanes = (t: MtTrack) => {
    if (!t.showLanes && !lanesOf(t).length) return addLane(t, 'volume');
    setS(mapTrack(s, t.id, (x) => ({ ...x, showLanes: !x.showLanes })));
  };
  const togglePencil = (laneId: string) =>
    setPencils((p) => {
      const n = new Set(p);
      if (n.has(laneId)) n.delete(laneId);
      else n.add(laneId);
      return n;
    });
  const setWobble = (trackId: string, patch: Partial<MtWobble>, record: boolean) => {
    const next = mapTrack(sRef.current, trackId, (t) => ({ ...t, wobble: { ...wobbleOf(t), ...patch } }));
    if (record) commit(next, sRef.current);
    else setS(next);
  };
  /** where a lane point goes: snapped like a clip edge (grid, playhead, clip edges) unless snapping is off or Alt is held */
  const snapAuto = (t: number, free: boolean) => (s.snap && !free ? snapEdge(Math.max(0, t), snapTargets(s, null), SNAP_PX / pps, gridStep(s)).t : Math.max(0, t));

  // ── MIDI files ──
  /** One instrument track per part of the file (track or channel), from `at` (the playhead when null). */
  const importMidi = async (file: File, at: number | null) => {
    try {
      const m = parseMidi(new Uint8Array(await file.arrayBuffer()));
      const parts = midiParts(m);
      if (!parts.length) return onError(`${file.name} has no notes to import.`);
      const cur = sRef.current;
      const fresh = !cur.tracks.some((t) => t.clips.length);
      const fileBpm = midiTempo(m);
      let base = cur;
      if (fresh) {
        // a new session takes the file's tempo and time signature, and its empty tracks make way for the file's parts
        base = withBpm(cur, fileBpm);
        const ts = m.timeSignature;
        if (ts && ts.den === 4 && ts.num >= 2 && ts.num <= 7) base = { ...base, beatsPerBar: ts.num };
        base = { ...base, tracks: base.tracks.filter((t) => t.clips.length || lanesOf(t).length || t.wobble?.on || isInstrument(t) || !/^Track \d+$/.test(t.name)) };
      }
      const bar = (60 / base.bpm) * base.beatsPerBar;
      let startAt = fresh ? 0 : Math.max(0, at ?? (playing ? now() : playhead));
      if (!fresh && base.snap) startAt = Math.round(startAt / bar) * bar;
      const added = parts.map((p, i) => {
        const t = newInstrumentTrack(base.tracks.length + i, p.instrument, p.name);
        const end = Math.max(...p.notes.map((n) => n.start + n.length));
        const beats = Math.max(base.beatsPerBar, Math.ceil(end / base.beatsPerBar - 1e-6) * base.beatsPerBar);
        return { ...t, clips: [newNoteClip(startAt, beats, base.bpm, p.notes)] };
      });
      commit({ ...base, tracks: [...base.tracks, ...added] }, cur);
      const first = added[0].clips[0];
      setSel(first.id);
      setEditId(first.id);
      const tempo = fresh ? ` at its tempo, ${fileBpm} BPM` : Math.abs(fileBpm - cur.bpm) > 0.01 ? ` at the session's tempo (${cur.bpm} BPM; the file's is ${fileBpm})` : '';
      onInfo(`Imported ${parts.length} part${parts.length > 1 ? 's' : ''} from ${file.name}${tempo}: ${parts.map((p) => p.name).join(', ')}. Double-click a clip to see its notes in the piano roll; change a track's instrument in its header.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : `${file.name} could not be read as a MIDI file.`);
    }
  };
  // OS files dropped on this view (the workstation leaves them to it): MIDI files become instrument tracks;
  // audio (and video) files join Files and land where they were dropped, like a file dragged from Files
  const onRootDrop = (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    e.preventDefault();
    const midi = files.filter(isMidiFile);
    const audio = files.filter((f) => !isMidiFile(f));
    const inLanes = !!lanesRef.current && lanesRef.current.contains(e.target as Node);
    const at = inLanes ? Math.max(0, timeAt(e.clientX)) : null;
    for (const f of midi) void importMidi(f, at);
    if (!audio.length) return;
    if (!addFile) {
      onInfo('Audio files go into Files first: drop them on the Files list on the left, then drag them from there onto a track.');
      return;
    }
    const inArrange = !!arrangeRef.current && arrangeRef.current.contains(e.target as Node);
    const overId = inArrange ? (trackAt(e.clientY)?.id ?? null) : null;
    const free = e.altKey;
    void (async () => {
      const added: AudioFile[] = [];
      for (const f of audio) {
        const a = await addFile(f);
        if (a) added.push(a);
      }
      if (added.length) placeFiles(added, at, overId, free);
    })();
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
    const gone = (c: MtClip) => !c.notes && !store.file(c.fileId);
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
    if (wobbleFor?.trackId === id) setWobbleFor(null);
  };

  const bounce = async () => {
    stop();
    setBusy('Bouncing the mix…');
    await new Promise((r) => setTimeout(r, 16));
    try {
      const cur = sRef.current;
      const notes = cur.tracks.some((t) => t.clips.some((c) => c.notes));
      if (notes) setBusy('Rendering notes…');
      const bufs = await renderedBuffers(cur);
      setBusy('Bouncing the mix…');
      const rate = Math.max(44100, notes ? RENDER_SR : 0, ...cur.tracks.flatMap((t) => t.clips.map((c) => (c.notes ? 0 : (fileOf(c.fileId)?.data.sampleRate ?? 0)))));
      const data = await bounceSession(cur, bufs, Math.min(rate, 96000));
      const f = store.add('Mixdown.wav', data, { activate: false, dirty: true });
      if (cur.bpm) f.tempo = { bpm: cur.bpm, firstBeat: 0, confidence: 1 };
      onInfo(`Bounced to ${f.name} in Files: edit it in Edit, or export it with Save as.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Bounce failed.');
    } finally {
      setBusy(null);
    }
  };

  // ── layout: each track is its lane plus, when shown, its automation lanes and the row that adds one ──
  const rows: { t: MtTrack; y: number; h: number }[] = [];
  {
    let y = 0;
    for (const t of s.tracks) {
      const h = LANE_H + (t.showLanes ? lanesOf(t).length * AUTO_H + ADD_H : 0);
      rows.push({ t, y, h });
      y += h;
    }
  }

  // ── pointer: clips ──
  const drag = useRef<DragState | null>(null);
  const timeAt = (clientX: number) => {
    const r = lanesRef.current!.getBoundingClientRect();
    return scroll + (clientX - r.left) / pps;
  };
  const trackAt = (clientY: number): MtTrack | null => {
    const r = lanesRef.current!.getBoundingClientRect();
    const y = clientY - r.top - RULER_H;
    return rows.find((row) => y >= row.y && y < row.y + row.h)?.t ?? null;
  };
  const onClipDown = (e: RPointerEvent<HTMLElement>, t: MtTrack, c: MtClip, part: 'body' | 'trim-l' | 'trim-r' | 'fade-in' | 'fade-out') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // a double-click on a note clip opens its notes
    if (part === 'body' && c.notes && e.detail >= 2) {
      openNotes(c.id);
      return;
    }
    capturePointer(e.currentTarget as HTMLElement, e.pointerId);
    setSel(c.id);
    if (c.notes && panel === 'notes') setEditId(c.id);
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
      const home = cur.tracks.find((t) => t.clips.some((x) => x.id === d.clipId));
      const clip = home?.clips.find((x) => x.id === d.clipId);
      if (!home || !clip) return;
      // off the tracks it goes back to where it started; note clips stay on instrument tracks and clips of
      // files on audio tracks (over a track of the other kind it stays where it is)
      const over = trackAt(e.clientY);
      const target = !over ? (cur.tracks.find((t) => t.id === d.fromTrack) ?? home) : isInstrument(over) === !!clip.notes ? over : home;
      const stripped = cur.tracks.map((t) => (t.id === home.id ? { ...t, clips: t.clips.filter((x) => x.id !== d.clipId) } : t));
      const r = placeClip(cur, d.start0 + dt, clip.length, d.clipId, !snap);
      const moved: MtClip = { ...clip, start: r.start };
      setS({ ...cur, tracks: stripped.map((t) => (t.id === target.id ? { ...t, clips: [...t.clips, moved] } : t)) });
      setDragTip({ at: r.start, text: tipText(cur, 'Start', r.start), guide: r.guide });
      return;
    }
    const c0 = d.c0;
    const f = c0.notes ? null : fileOf(c0.fileId);
    // a note clip can be stretched as far as wanted (its notes, or silence); a file's clip stops at the file's end
    const fileLen = c0.notes ? Infinity : f ? frames(f.data) / f.data.sampleRate : c0.offset + c0.length;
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

  const onLaneDown = (e: RPointerEvent<HTMLDivElement>, track?: MtTrack) => {
    if (e.button !== 0) return;
    const t = Math.max(0, timeAt(e.clientX));
    // a double-click on an empty spot of an instrument track: a new note clip there
    if (track && isInstrument(track) && e.detail === 2) {
      addNoteClip(track.id, t);
      return;
    }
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

  const onDropFile = (e: React.DragEvent, over: MtTrack | null) => {
    const id = e.dataTransfer.getData('application/x-audio-pro-file');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const f = fileOf(id);
    if (!f) return;
    placeFiles([f], Math.max(0, timeAt(e.clientX)), over?.id ?? null, e.altKey);
  };
  /**
   * Puts files on the arrangement at a time (null: the playhead), snapped like a moved clip (free: exactly
   * there). The first goes on the track it was dropped on, unless that is an instrument track (which plays
   * notes) or there is none; the others each get a new audio track below, starting at the same time.
   */
  const placeFiles = (files: AudioFile[], time: number | null, overId: string | null, free: boolean) => {
    const before = sRef.current;
    const wasEmpty = !before.tracks.some((t) => t.clips.length);
    const t0 = time ?? (playing ? now() : playhead);
    let cur = before;
    let last = '';
    files.forEach((f, k) => {
      const len = frames(f.data) / f.data.sampleRate;
      const start = Math.max(0, placeClip(cur, t0, len, null, free).start);
      const c: MtClip = { id: mtId('c'), fileId: f.id, start, offset: 0, length: len, gainDb: 0, fadeIn: 0, fadeOut: 0 };
      const over = k === 0 && overId ? cur.tracks.find((t) => t.id === overId && !isInstrument(t)) : undefined;
      cur = over
        ? mapTrack(cur, over.id, (t) => ({ ...t, clips: [...t.clips, c] }))
        : { ...cur, tracks: [...cur.tracks, { ...newTrack(cur.tracks.length), name: f.name.replace(/\.[^.]+$/, ''), clips: [c] }] };
      if (!over) revealNewTrack.current = true;
      last = c.id;
    });
    commit(cur, before);
    setSel(last);
    if (wasEmpty) adoptTempo(files[0]);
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
  const editing = findClip(editId);
  const editHit = editing?.c.notes ? editing : null;
  const wobbleTrack = wobbleFor ? (s.tracks.find((t) => t.id === wobbleFor.trackId) ?? null) : null;
  /** the beat of the edited clip's content playing now (the arrangement or the clip on its own), for the piano roll's playhead */
  const clipClock = (): number | null => {
    const hit = findClip(editId);
    if (!hit) return null;
    const bps = s.bpm / 60;
    const a = audition.current;
    if (a && a.clipId === hit.c.id && out.created) {
      const into = Math.max(0, (((out.ctx.currentTime - a.t0) % a.len) + a.len) % a.len);
      return (hit.c.offset + into) * bps;
    }
    if (graph.current) {
      const t = now();
      return t >= hit.c.start && t < clipEnd(hit.c) ? (t - hit.c.start + hit.c.offset) * bps : null;
    }
    return null;
  };
  /** the trims and fade handles every clip has */
  const clipEdges = (t: MtTrack, c: MtClip) => (
    <>
      {c.fadeIn > 0 && <svg className="ap-fade" style={{ left: 0, width: c.fadeIn * pps }} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 10 L10 0 L0 0 Z" /></svg>}
      {c.fadeOut > 0 && <svg className="ap-fade" style={{ right: 0, width: c.fadeOut * pps }} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0 L10 10 L10 0 Z" /></svg>}
      <span className="ap-trim ap-trim-l" onPointerDown={(e) => onClipDown(e, t, c, 'trim-l')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Trim the start: drag right to cut off the beginning (drag back to restore it). Snaps like a move." />
      <span className="ap-trim ap-trim-r" onPointerDown={(e) => onClipDown(e, t, c, 'trim-r')} onPointerMove={onClipMove} onPointerUp={onClipUp} title={c.notes ? 'Trim the end: drag left to cut off the ending, or right to make the clip longer (room for more notes). Snaps like a move.' : 'Trim the end: drag left to cut off the ending (drag back to restore it). Snaps like a move.'} />
      <span className="ap-fade-h ap-fade-h-l" style={{ left: c.fadeIn * pps - 5 }} onPointerDown={(e) => onClipDown(e, t, c, 'fade-in')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Fade in: drag right so the clip starts silent and rises to full volume" />
      <span className="ap-fade-h ap-fade-h-r" style={{ right: c.fadeOut * pps - 5 }} onPointerDown={(e) => onClipDown(e, t, c, 'fade-out')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Fade out: drag left so the clip dies away to silence at its end" />
    </>
  );

  return (
    <div
      className="ap-mt"
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKey}
      data-file-drop
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={onRootDrop}
    >
      <div className="ap-toolbar" ref={toolbarRef}>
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
        <label className="ap-inline-field" title="Session tempo in beats per minute: it sets the bars and beats of the grid, snapping and the delay time. The first file you add sets it (its tempo is measured if need be); type another to match your music. Note clips keep their bars and beats (their notes play faster or slower); clips of files keep their time.">
          <input type="number" min={30} max={300} step={0.01} value={s.bpm} onChange={(e) => {
            const v = Number(e.target.value);
            if (v >= 30 && v <= 300) setS(withBpm(s, v));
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
                ? 'Snapping is on: a clip you drag or trim, and an automation point you add or move, sticks to the grid (its size is in the list next to this), to the playhead and to the edges of other clips, so they line up exactly. Hold Alt while dragging to place it freely. Click to turn snapping off.'
                : 'Snapping is off: clips and automation points go exactly where you drag or drop them. Click to turn it on (they then stick to the grid, the playhead and other clips).'
            }
          >
            <Magnet size={15} />
          </button>
          <select
            className="ap-grid-select"
            value={String(s.grid)}
            onChange={(e) => setS({ ...s, snap: true, grid: e.target.value === 'bar' ? 'bar' : (Number(e.target.value) as MtGrid) })}
            aria-label="Snap grid"
            title="Grid size: the steps clips and automation points snap to, and that ← / → move a clip by. For a spot between the numbered bar lines pick a finer grid, or put the playhead there and use Move to playhead (P)."
          >
            {GRIDS.map((g) => <option key={String(g.value)} value={String(g.value)}>{g.label}</option>)}
          </select>
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" disabled={!past.length} onClick={undo} title="Undo (Ctrl+Z): also undoes note and automation edits">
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
        {rendering > 0 && (
          <span className="ap-chip ap-mt-rendering" title="The instruments are turning notes into sound in the background. A note clip plays its newest notes as soon as this goes away (until then it plays what it had).">
            Preparing notes…
          </span>
        )}
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => setPps((v) => Math.max(2, v / 1.5))} title="Zoom out (or Ctrl + mouse wheel over the tracks)">
            <ZoomOut size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={() => setPps((v) => Math.min(2000, v * 1.5))} title="Zoom in, to place clips more finely (or Ctrl + mouse wheel over the tracks)">
            <ZoomIn size={15} />
          </button>
        </div>
        <div className="ap-group">
          <button type="button" className={cx('ap-btn', panel === 'mixer' && 'is-on')} aria-pressed={panel === 'mixer'} aria-label="Mixer" onClick={() => setPanel((p) => (p === 'mixer' ? null : 'mixer'))} title="Show or hide the mixer: a channel strip for each track (level, EQ, effects, pan) and the master">
            <SlidersVertical size={15} />
          </button>
          <button type="button" className={cx('ap-btn', panel === 'notes' && 'is-on')} aria-pressed={panel === 'notes'} aria-label="Piano roll" onClick={togglePiano} title="Show or hide the piano roll, where you write the notes of the selected note clip (double-click a note clip to open it there). It takes the mixer's place.">
            <Piano size={15} />
          </button>
        </div>
        <button type="button" className="ap-btn ap-text" onClick={() => midiInput.current?.click()} title="Open MIDI: brings in a MIDI file (.mid), for example a bass line or drum pattern exported from another music program. Each of its parts becomes an instrument track with a note clip, played by a built-in instrument (drums on channel 10 get the drum kit). You can also drop .mid files onto the tracks.">
          <FileMusic size={14} /> MIDI
        </button>
        <input
          ref={midiInput}
          type="file"
          accept=".mid,.midi,audio/midi"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importMidi(f, null);
          }}
        />
        <button type="button" className="ap-btn ap-primary" disabled={!!busy} onClick={() => void bounce()} title="Bounce: render the whole mix (with its effects, automation and the limiter) to a new file in Files, ready to edit or to export with Save as">
          <Download size={14} /> {busy ?? 'Bounce'}
        </button>
      </div>

      <div className="ap-mt-arrange" ref={arrangeRef}>
        <div className="ap-mt-heads" style={{ width: HEAD_W }}>
          <div className="ap-mt-ruler-pad" style={{ height: RULER_H }} />
          {s.tracks.map((t) => {
            const w = wobbleOf(t);
            const lanes = lanesOf(t);
            return (
              <Fragment key={t.id}>
                <div className={cx('ap-mt-head', isInstrument(t) && 'is-inst')} style={{ height: LANE_H, borderLeftColor: t.color }}>
                  <input className="ap-mt-name" value={t.name} aria-label="Track name" title="Track name: click to rename" onChange={(e) => updTrack(t.id, { name: e.target.value })} />
                  {isInstrument(t) && (
                    <select
                      className="ap-mt-inst"
                      value={instrumentDef(t.instrument?.id ?? 'wub').id}
                      aria-label="Instrument"
                      onChange={(e) => setInstrument(t.id, defaultInstrument(e.target.value as InstrumentId), true)}
                      title={`Instrument: what plays this track's notes. ${instrumentDef(t.instrument?.id ?? 'wub').description} Its settings are in the piano roll.`}
                    >
                      {INSTRUMENTS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="ap-mt-head-btns">
                    <button type="button" className={cx('ap-ms', t.mute && 'is-mute')} aria-pressed={t.mute} onClick={() => updTrack(t.id, { mute: !t.mute })} title="Mute: silence this track">M</button>
                    <button type="button" className={cx('ap-ms', t.solo && 'is-solo')} aria-pressed={t.solo} onClick={() => updTrack(t.id, { solo: !t.solo })} title="Solo: hear only the soloed tracks">S</button>
                    <button
                      type="button"
                      className={cx('ap-ms', 'ap-ms-icon', w.on && 'is-on')}
                      aria-pressed={wobbleFor?.trackId === t.id}
                      aria-label="Wobble insert"
                      data-wobble-for={t.id}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setWobbleFor((cur) => (cur?.trackId === t.id ? null : { trackId: t.id, rect }));
                      }}
                      title={`Wobble (${w.on ? 'on' : 'off'}): a filter that opens and closes in time with the beat, the dubstep "wub". Click to switch it on and set its speed, shape and depth.`}
                    >
                      <Waves size={12} />
                    </button>
                    <button
                      type="button"
                      className={cx('ap-ms', 'ap-ms-icon', t.showLanes && 'is-on')}
                      aria-pressed={!!t.showLanes}
                      aria-label="Automation lanes"
                      onClick={() => toggleLanes(t)}
                      title={`Automation${lanes.length ? ` (${lanes.length} lane${lanes.length > 1 ? 's' : ''})` : ''}: ${t.showLanes ? 'hide' : 'show'} the lanes under this track, where you draw how its volume, pan, filters or wobble change over time: fades, filter sweeps, a faster wobble in the drop.`}
                    >
                      <Spline size={12} />
                    </button>
                    <button type="button" className="ap-icon" aria-label={`Remove ${t.name}`} title={isInstrument(t) ? 'Remove this track and its note clips' : 'Remove this track and its clips (the files stay in Files)'} onClick={() => removeTrack(t.id)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {t.showLanes &&
                  lanes.map((l) => {
                    const spec = autoParam(l.param);
                    const v = l.points.length ? valueAt(l.points, playhead, spec.mode) : laneRest(t, l.param);
                    const wob = l.param === 'wobbleRate' || l.param === 'wobbleDepth';
                    return (
                      <LaneHead
                        key={l.id}
                        lane={l}
                        color={t.color}
                        value={playing ? null : spec.format(v)}
                        warn={wob && !w.on ? 'The Wobble insert of this track is off, so this lane is not heard. Turn it on with the track\'s Wobble button.' : null}
                        pencil={pencils.has(l.id)}
                        onPencil={() => togglePencil(l.id)}
                        onClear={() => commit(withLanePoints(s, t.id, l.id, []))}
                        onRemove={() => removeLane(t, l.id)}
                      />
                    );
                  })}
                {t.showLanes && <AddLaneRow color={t.color} used={lanes.map((l) => l.param)} onAdd={(p) => addLane(t, p)} />}
              </Fragment>
            );
          })}
          {/* one menu for both kinds of track, pinned to the bottom of the column so it is in view however many tracks there are */}
          <div className="ap-mt-adds">
            <select
              className="ap-mt-add-inst"
              value=""
              aria-label="Add a track"
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'audio') addTrack();
                else if (v) addInstrumentTrack(v as InstrumentId);
              }}
              title="Add a track. An audio track holds clips of the files in Files. An instrument track plays notes you write in the piano roll with a built-in instrument (Wub bass, Sub bass, Saw lead, Pluck, Pad or Drum kit); it starts with an empty four-bar note clip at the playhead."
            >
              <option value="">+ Add track…</option>
              <option value="audio">Audio track</option>
              <optgroup label="Instrument track">
                {INSTRUMENTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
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
          <div className="ap-mt-ruler" style={{ height: RULER_H }} onPointerDown={(e) => onLaneDown(e)} title="Bars at the session tempo. Click to move the playhead here.">
            {bars.map((b) => (
              <span key={b} className="ap-mt-bar" style={{ left: (b * barSec - scroll) * pps }}>
                {b + 1}
              </span>
            ))}
          </div>
          {s.tracks.map((t) => (
            <Fragment key={t.id}>
              <div
                className={cx('ap-mt-lane', (t.mute || (s.tracks.some((x) => x.solo) && !t.solo)) && 'is-muted')}
                style={{ height: LANE_H }}
                onPointerDown={(e) => onLaneDown(e, t)}
                title={isInstrument(t) ? 'Instrument track: double-click an empty spot to add a four-bar note clip there; double-click a note clip to write its notes in the piano roll.' : undefined}
              >
                {pps * beat >= 8 && <div className="ap-mt-grid" style={{ backgroundSize: `${beat * pps}px 100%`, backgroundPositionX: -scroll * pps }} />}
                {t.clips.map((c) => {
                  const x = (c.start - scroll) * pps;
                  const w = c.length * pps;
                  if (x > laneW || x + w < 0) return null;
                  const width = Math.min(4000, Math.max(4, Math.round(w)));
                  if (c.notes) {
                    const { from, to } = clipBeats(c, s.bpm);
                    const name = instrumentDef(t.instrument?.id ?? 'wub').name;
                    return (
                      <div
                        key={c.id}
                        className={cx('ap-clip', 'is-notes', sel === c.id && 'is-selected', panel === 'notes' && editId === c.id && 'is-editing')}
                        style={{ left: x, width: Math.max(4, w), background: `${t.color}26`, borderColor: t.color }}
                        onPointerDown={(e) => onClipDown(e, t, c, 'body')}
                        onPointerMove={onClipMove}
                        onPointerUp={onClipUp}
                        onPointerCancel={onClipUp}
                        title={`Note clip (${name}): ${c.notes.length} note${c.notes.length === 1 ? '' : 's'}, ${formatClock(c.length, 2)} long, starts at bar ${barBeat(s, c.start)}\nDouble-click to write its notes in the piano roll. Drag to move it (onto another instrument track too): it snaps to the grid, the playhead and other clips (hold Alt to place it freely). Drag its edges to shorten or lengthen it; drag the small handles at the top corners to fade it in or out.`}
                      >
                        <NoteClipView notes={c.notes} from={from} to={to} width={width} height={LANE_H - 18} color={t.color} />
                        <span className="ap-clip-name">
                          {name} · {c.notes.length} note{c.notes.length === 1 ? '' : 's'}
                          {c.gainDb ? ` · ${dbText(c.gainDb)} dB` : ''}
                          {pending.current.has(c.id) ? ' · preparing…' : ''}
                        </span>
                        {clipEdges(t, c)}
                      </div>
                    );
                  }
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
                      {f && <ClipWave file={f} levels={store.pyramid(f)} offset={c.offset} length={c.length} width={width} height={LANE_H - 18} color={t.color} />}
                      <span className="ap-clip-name">{f?.name ?? 'Missing file'}{c.gainDb ? ` · ${dbText(c.gainDb)} dB` : ''}</span>
                      {clipEdges(t, c)}
                    </div>
                  );
                })}
              </div>
              {t.showLanes &&
                lanesOf(t).map((l) => (
                  <AutomationLaneView
                    key={l.id}
                    lane={l}
                    rest={laneRest(t, l.param)}
                    scroll={scroll}
                    pps={pps}
                    width={laneW}
                    beat={beat}
                    snap={snapAuto}
                    grid={s.snap ? gridStep(s) : 0}
                    where={(x) => `bar ${barBeat(s, x)}`}
                    pencil={pencils.has(l.id)}
                    edit={laneEditor(t.id, l.id)}
                    trackName={t.name}
                  />
                ))}
              {t.showLanes && <div className="ap-mt-addrow" style={{ height: ADD_H }} />}
            </Fragment>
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
                <li>To write notes, pick an instrument in + Add track (under the track names), or open a MIDI file with the MIDI button.</li>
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

      {panel === 'notes' &&
        (editHit ? (
          <PianoRoll
            key={editHit.t.id}
            track={editHit.t}
            clip={editHit.c}
            bpm={s.bpm}
            beatsPerBar={s.beatsPerBar}
            clock={clipClock}
            running={playing || auditioning === editHit.c.id}
            auditioning={auditioning === editHit.c.id}
            onAudition={() => toggleAudition(editHit.c.id)}
            onExport={() => exportClipMidi(editHit.t, editHit.c)}
            onBegin={beginEdit}
            onPreview={(notes, beats) => setS((cur) => withNotes(cur, editHit.c.id, notes, beats))}
            onEnd={endEdit}
            onCommit={(notes, beats) => commit(withNotes(sRef.current, editHit.c.id, notes, beats), sRef.current)}
            onInstrument={(inst, record) => setInstrument(editHit.t.id, inst, record)}
            onNotePreview={(pitch, velocity) => previewNote(editHit.t.instrument ?? defaultInstrument('wub'), pitch, velocity)}
            onClose={() => setPanel(null)}
          />
        ) : (
          <div className="ap-pr ap-pr-empty">
            <div>
              <b>Piano roll</b>
              <br />
              Double-click a note clip to write its notes here. No note clip yet? Pick an instrument in + Add track (under the track names), or bring in a MIDI file with the MIDI button.
            </div>
          </div>
        ))}

      <div className="ap-console" aria-label="Mixer" hidden={panel !== 'mixer'}>
        {s.tracks.map((t) => {
          const auto = automated(t);
          return (
            <div key={t.id} className="ap-strip" style={{ borderTopColor: t.color }}>
              <span className="ap-strip-name" title={t.name}>{t.name}</span>
              <div className="ap-strip-knobs">
                <Knob label="Trim" value={t.trimDb} min={-24} max={24} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { trimDb: v })} format={dbFmt} size={28} help="The track's input level, before its EQ and effects: turn a quiet or loud file up or down to match the others." />
                <Knob label="Low cut" value={Math.max(20, t.lowCut)} min={20} max={500} reset={20} log disabled={auto.has('highpass')} onChange={(v) => updTrack(t.id, { lowCut: v <= 21 ? 0 : v })} format={hzFmt} size={28} help={auto.has('highpass') ? 'Drawn by this track\'s High-pass automation lane. Clear or remove that lane to set it here.' : 'Removes rumble below this frequency. 80–120 Hz cleans up voices and most instruments; leave it off for bass and kick drums.'} />
                <Knob label="High" value={t.eqHigh} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqHigh: v })} format={dbFmt} size={28} color="#5ee6d0" help="Treble: brightness and air. Turn up a little to make a dull track sparkle, down to tame harshness or hiss." />
                <Knob label="Mid" value={t.eqMid} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqMid: v })} format={dbFmt} size={28} color="#5ee6d0" help="The middle: the body and presence of voices and most instruments. Cut a little to make room for another track, boost to bring it forward." />
                <Knob label="Low" value={t.eqLow} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqLow: v })} format={dbFmt} size={28} color="#5ee6d0" help="Bass: weight and boom. Cut it to clear up a muddy mix, boost it for more punch." />
                <Knob label="Comp" value={t.comp} min={0} max={100} reset={0} step={1} onChange={(v) => updTrack(t.id, { comp: v })} format={(v) => `${Math.round(v)}`} size={28} color="#ffd166" help="Compressor: evens out loud and quiet moments so the track sits steadily in the mix. 20–40 is gentle; higher squashes it." />
                <Knob label="Reverb" value={t.reverb} min={0} max={1} reset={0} step={0.01} onChange={(v) => updTrack(t.id, { reverb: v })} format={pctFmt} size={28} color="#c792ea" help="Reverb send: how much of the track goes into the shared reverb, which sounds like a room or hall. Its size is Rev size on the Master strip." />
                <Knob label="Delay" value={t.delay} min={0} max={1} reset={0} step={0.01} onChange={(v) => updTrack(t.id, { delay: v })} format={pctFmt} size={28} color="#c792ea" help="Delay send: how much of the track goes into the shared echo, timed to the tempo. Its time and repeats are on the Master strip." />
                <Knob label="Pan" value={t.pan} min={-1} max={1} reset={0} step={0.01} bipolar disabled={auto.has('pan')} onChange={(v) => updTrack(t.id, { pan: v })} format={panFmt} size={28} help={auto.has('pan') ? 'Drawn by this track\'s Pan automation lane. Clear or remove that lane to set it here.' : 'Where the track sits between the left and right speakers (C: the middle).'} />
              </div>
              <div className="ap-strip-fader">
                <Fader label={`${t.name} volume`} value={t.volumeDb} min={-60} max={12} reset={0} step={0.1} onChange={(v) => updTrack(t.id, { volumeDb: v })} format={dbFmt} length={consoleFader} ticks={[0, -12, -24]} help={auto.has('volume') ? 'The track\'s volume in the mix (0 dB: as it is). Its Volume automation lane moves it up and down from here.' : 'The track\'s volume in the mix (0 dB: as it is).'} />
                <Meter height={consoleFader} handle={(h) => meters.current.set(t.id, h)} label={`${t.name} level`} />
              </div>
              <span className="ap-strip-db">{dbText(t.volumeDb)}</span>
              <div className="ap-mt-head-btns">
                <button type="button" className={cx('ap-ms', t.mute && 'is-mute')} aria-pressed={t.mute} onClick={() => updTrack(t.id, { mute: !t.mute })} title="Mute: silence this track">M</button>
                <button type="button" className={cx('ap-ms', t.solo && 'is-solo')} aria-pressed={t.solo} onClick={() => updTrack(t.id, { solo: !t.solo })} title="Solo: hear only the soloed tracks">S</button>
                <button type="button" className="ap-icon" aria-label={`Remove ${t.name}`} title={isInstrument(t) ? 'Remove this track and its note clips' : 'Remove this track and its clips (the files stay in Files)'} onClick={() => removeTrack(t.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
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
            <Fader label="Master volume" value={s.masterDb} min={-60} max={12} reset={0} step={0.1} onChange={(v) => setS({ ...s, masterDb: v })} format={dbFmt} length={consoleFader} ticks={[0, -12, -24]} help="The level of the whole mix, and of a bounce." />
            <Meter height={consoleFader} handle={(h) => meters.current.set('master', h)} label="Master level" />
          </div>
          <span className="ap-strip-db">{dbText(s.masterDb)}</span>
        </div>
      </div>

      {wobbleTrack && wobbleFor && (
        <WobblePanel
          track={wobbleTrack}
          anchor={wobbleFor.rect}
          bpm={s.bpm}
          onChange={(patch, record) => setWobble(wobbleTrack.id, patch, record)}
          onAutomate={(p) => addLane(wobbleTrack, p)}
          onClose={() => setWobbleFor(null)}
        />
      )}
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
