/**
 * Audio Pro multitrack: a session of tracks holding clips (regions of the session's files, or
 * notes played by a built-in instrument), and the Web Audio graph that plays it live and renders
 * it offline — the same function builds both, so the bounce sounds like the playback.
 *
 *   clip   buffer source → clip gain (gain × fade in / out)
 *   track  → trim → low cut → low-pass → 3-band EQ → [wobble] → one-knob compressor
 *          → automation gain → pan → fader → meter → post-fader sends to the reverb and delay buses
 *   master → fader → limiter (playback: a fast compressor; bounce: the look-ahead limiter)
 *
 * Automation lanes move the automation gain, the pan, the low cut (high-pass) and low-pass
 * cutoffs and the wobble's depth as AudioParam automation scheduled from where playback starts,
 * and set the speed of the wobble's LFO, which plays as a beat-locked control signal.
 */
import { limit, frames, type AudioData } from '../studio/dsp';
import { roomImpulse } from './effects';
import type { LfoShape } from './synth';
import { applyEvents, gainToVol, hzToV, rateToV, reschedule, scheduleEvents, wobbleLfo, type AutoLane, type AutoParam, type AutoPoint, type WobbleRate } from './automation';
import { defaultInstrument, instrumentDef, type InstrumentId, type InstrumentSettings, type MtNote } from './notes';

export interface MtClip {
  id: string;
  /** the file it plays ('' for a note clip) */
  fileId: string;
  /** timeline position, seconds */
  start: number;
  /** where in the file (or a note clip's content) the clip starts, seconds */
  offset: number;
  /** seconds */
  length: number;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  /**
   * A note clip (instrument tracks): its notes, in beats from the start of its content. Its
   * track's instrument renders the notes inside its region (`offset` … `offset + length`), and
   * their release rings on past the clip's end.
   */
  notes?: MtNote[];
}

export type MtTrackKind = 'audio' | 'instrument';

/** The wobble insert: a resonant low-pass whose cutoff an LFO, locked to the tempo, opens and closes. */
export interface MtWobble {
  on: boolean;
  rate: WobbleRate;
  shape: LfoShape;
  /** 0 … 1: how far the filter opens on each wub (up to seven octaves above the cutoff) */
  depth: number;
  /** Hz: where the filter sits when the LFO is at its lowest */
  cutoff: number;
  /** 0 … 1 */
  resonance: number;
  /** 0 … 1: saturation after the filter */
  drive: number;
}

export interface MtTrack {
  id: string;
  name: string;
  color: string;
  volumeDb: number;
  /** −1 (left) … 1 (right) */
  pan: number;
  mute: boolean;
  solo: boolean;
  trimDb: number;
  lowCut: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  /** 0 = off … 100 = heavy */
  comp: number;
  /** post-fader sends, 0..1 */
  reverb: number;
  delay: number;
  clips: MtClip[];
  // Everything below came later and is optional, so sessions saved before still load as they were.
  /** absent: an audio track */
  kind?: MtTrackKind;
  /** instrument tracks: what plays their note clips */
  instrument?: InstrumentSettings;
  /** automation lanes (one per parameter) */
  lanes?: AutoLane[];
  /** its lanes are shown under it */
  showLanes?: boolean;
  /** absent: off */
  wobble?: MtWobble;
}

export interface MtSession {
  tracks: MtTrack[];
  bpm: number;
  beatsPerBar: number;
  masterDb: number;
  limiter: boolean;
  reverbDecay: number;
  /** delay time in beats */
  delayBeats: number;
  delayFeedback: number;
  /** snapping: clip moves and trims stick to the grid, the playhead and other clips' edges */
  snap: boolean;
  /** the grid's step */
  grid: MtGrid;
}

/** A bar, or a beat (1) divided by 2, 4, 8 or 16. */
export type MtGrid = 'bar' | 1 | 0.5 | 0.25 | 0.125 | 0.0625;

export const TRACK_COLORS = ['#4fb3ff', '#ff8a5b', '#7bd88f', '#c792ea', '#ffd166', '#5ee6d0', '#ff6b9a', '#a3b8ff'];

let seq = 1;
export const mtId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newTrack(index: number, name = `Track ${index + 1}`): MtTrack {
  return {
    id: mtId('t'),
    name,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    volumeDb: 0,
    pan: 0,
    mute: false,
    solo: false,
    trimDb: 0,
    lowCut: 0,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    comp: 0,
    reverb: 0,
    delay: 0,
    clips: [],
  };
}

/** A track whose note clips a built-in instrument plays. */
export function newInstrumentTrack(index: number, id: InstrumentId, name = instrumentDef(id).name): MtTrack {
  return { ...newTrack(index, name), kind: 'instrument', instrument: defaultInstrument(id) };
}

export function newSession(): MtSession {
  return { tracks: [0, 1, 2, 3].map((i) => newTrack(i)), bpm: 120, beatsPerBar: 4, masterDb: 0, limiter: true, reverbDecay: 2.2, delayBeats: 0.75, delayFeedback: 35, snap: true, grid: 1 };
}

export const clipEnd = (c: MtClip) => c.start + c.length;
export const isInstrument = (t: MtTrack) => t.kind === 'instrument';

/** A note clip `beats` long (at the session tempo) starting at `start` seconds. */
export function newNoteClip(start: number, beats: number, bpm: number, notes: MtNote[] = []): MtClip {
  return { id: mtId('c'), fileId: '', start: Math.max(0, start), offset: 0, length: (beats * 60) / bpm, gainDb: 0, fadeIn: 0, fadeOut: 0, notes };
}

/** The key of the audio a clip plays in the buffers map: its file, or (a note clip) its rendered notes. */
export const clipSource = (c: MtClip) => (c.notes ? `notes:${c.id}` : c.fileId);

/** The beats of a note clip's content that it plays. */
export function clipBeats(c: MtClip, bpm: number): { from: number; to: number } {
  const k = bpm / 60;
  return { from: c.offset * k, to: (c.offset + c.length) * k };
}

/**
 * The session at another tempo. Note clips keep their bars and beats (their notes are written in
 * beats, so they stretch with the tempo); clips of files keep their time, like the audio in them.
 */
export function withBpm(s: MtSession, bpm: number): MtSession {
  if (!(bpm > 0) || bpm === s.bpm) return s;
  const k = s.bpm / bpm;
  const has = s.tracks.some((t) => t.clips.some((c) => c.notes));
  if (!has) return { ...s, bpm };
  return {
    ...s,
    bpm,
    tracks: s.tracks.map((t) => (t.clips.some((c) => c.notes) ? { ...t, clips: t.clips.map((c) => (c.notes ? { ...c, start: c.start * k, offset: c.offset * k, length: c.length * k, fadeIn: c.fadeIn * k, fadeOut: c.fadeOut * k } : c)) } : t)),
  };
}

// ── automation and wobble ──

export const lanesOf = (t: MtTrack): AutoLane[] => t.lanes ?? [];
export const laneOf = (t: MtTrack, p: AutoParam): AutoLane | null => lanesOf(t).find((l) => l.param === p) ?? null;

/** The parameters a lane with points drives (their knobs step aside). */
export function automated(t: MtTrack): Set<AutoParam> {
  return new Set(lanesOf(t).filter((l) => l.points.length).map((l) => l.param));
}

export const DEFAULT_WOBBLE: MtWobble = { on: false, rate: '1/4', shape: 'sine', depth: 0.6, cutoff: 90, resonance: 0.45, drive: 0.2 };
export const wobbleOf = (t: MtTrack): MtWobble => ({ ...DEFAULT_WOBBLE, ...t.wobble });

/** Where a lane sits with no points: the track's own setting (for volume, the fader's level). */
export function laneRest(t: MtTrack, p: AutoParam): number {
  switch (p) {
    case 'volume':
      return gainToVol(1);
    case 'pan':
      return (t.pan + 1) / 2;
    case 'lowpass':
      return 1;
    case 'highpass':
      return t.lowCut > 21 ? hzToV(t.lowCut) : 0;
    case 'wobbleRate':
      return rateToV(wobbleOf(t).rate);
    case 'wobbleDepth':
      return wobbleOf(t).depth;
  }
}

/** how far the wobble's depth can open the filter: seven octaves, in cents (the filter's detune) */
export const WOB_CENTS = 8400;
/** the wobble LFO's control signal: a few thousand samples a second are plenty for a 30 Hz LFO */
const LFO_SR = 3000;

/** Seconds per grid step. */
export function gridStep(s: Pick<MtSession, 'bpm' | 'beatsPerBar' | 'grid'>): number {
  const beat = 60 / s.bpm;
  return s.grid === 'bar' ? beat * s.beatsPerBar : beat * s.grid;
}

/**
 * Where a clip dragged to `start` lands when snapping: if its start or its end comes within
 * `tol` seconds of a target (the playhead, another clip's start or end, the session start) it
 * sticks to the nearest such target; otherwise its start goes to the nearest grid line (`step`
 * seconds; 0 = no grid). `guide` is the target it stuck to, if any (drawn as a line).
 */
export function snapClipStart(start: number, length: number, targets: number[], tol: number, step: number): { start: number; guide: number | null } {
  let best: { start: number; guide: number; d: number } | null = null;
  for (const t of targets) {
    const ds = Math.abs(start - t);
    if (ds <= tol && (!best || ds < best.d)) best = { start: t, guide: t, d: ds };
    const de = Math.abs(start + length - t);
    if (de <= tol && t - length >= 0 && (!best || de < best.d)) best = { start: t - length, guide: t, d: de };
  }
  if (best) return { start: best.start, guide: best.guide };
  return { start: Math.max(0, step > 0 ? Math.round(start / step) * step : start), guide: null };
}

/** The same for one edge (a trim): the nearest target within `tol`, else the nearest grid line. */
export function snapEdge(t: number, targets: number[], tol: number, step: number): { t: number; guide: number | null } {
  let best: number | null = null;
  for (const x of targets) if (Math.abs(t - x) <= tol && (best === null || Math.abs(t - x) < Math.abs(t - best))) best = x;
  if (best !== null) return { t: best, guide: best };
  return { t: step > 0 ? Math.round(t / step) * step : t, guide: null };
}

/** Where a clip goes when nudged one step (`dir` ±1): with a grid, to the next grid line that way; without, by `step` seconds. */
export function nudgeTime(t: number, dir: 1 | -1, step: number, onGrid: boolean): number {
  if (!onGrid) return Math.max(0, t + dir * step);
  const k = t / step;
  // a time already on a line moves a whole step; one between lines goes to the next line
  const next = dir > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1;
  return Math.max(0, next * step);
}

export function sessionDuration(s: MtSession): number {
  let d = 0;
  for (const t of s.tracks) for (const c of t.clips) d = Math.max(d, clipEnd(c));
  return d;
}

/** Splits a clip at timeline time `at`; returns the track unchanged when `at` is outside it. */
export function splitClip(t: MtTrack, clipId: string, at: number): MtTrack {
  const c = t.clips.find((x) => x.id === clipId);
  if (!c || at <= c.start + 0.01 || at >= clipEnd(c) - 0.01) return t;
  const left: MtClip = { ...c, length: at - c.start, fadeOut: 0 };
  const right: MtClip = { ...c, id: mtId('c'), start: at, offset: c.offset + (at - c.start), length: clipEnd(c) - at, fadeIn: 0 };
  return { ...t, clips: t.clips.flatMap((x) => (x.id === clipId ? [left, right] : [x])) };
}

// ── loading saved sessions ──

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const AUTO_IDS: AutoParam[] = ['volume', 'pan', 'lowpass', 'highpass', 'wobbleRate', 'wobbleDepth'];

/**
 * A session read back from storage, whatever version wrote it: sessions from before instrument
 * tracks, automation and the wobble load as audio tracks without them, and damaged or unknown
 * values fall back to defaults instead of breaking playback.
 */
export function loadSession(raw: unknown): MtSession {
  const base = newSession();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const grid = ['bar', 1, 0.5, 0.25, 0.125, 0.0625].includes(r.grid as MtGrid) ? (r.grid as MtGrid) : base.grid;
  const tracks = Array.isArray(r.tracks) ? r.tracks.filter((t) => t && typeof t === 'object').map((t, i) => loadTrack(t as Record<string, unknown>, i)) : base.tracks;
  return {
    tracks,
    bpm: Math.max(30, Math.min(300, num(r.bpm, base.bpm))),
    beatsPerBar: Math.max(1, Math.min(16, Math.round(num(r.beatsPerBar, base.beatsPerBar)))),
    masterDb: num(r.masterDb, base.masterDb),
    limiter: bool(r.limiter, base.limiter),
    reverbDecay: num(r.reverbDecay, base.reverbDecay),
    delayBeats: num(r.delayBeats, base.delayBeats),
    delayFeedback: num(r.delayFeedback, base.delayFeedback),
    snap: bool(r.snap, base.snap),
    grid,
  };
}

function loadTrack(r: Record<string, unknown>, i: number): MtTrack {
  const d = newTrack(i);
  const t: MtTrack = {
    id: typeof r.id === 'string' && r.id ? r.id : d.id,
    name: typeof r.name === 'string' ? r.name : d.name,
    color: typeof r.color === 'string' ? r.color : d.color,
    volumeDb: num(r.volumeDb, 0),
    pan: Math.max(-1, Math.min(1, num(r.pan, 0))),
    mute: bool(r.mute, false),
    solo: bool(r.solo, false),
    trimDb: num(r.trimDb, 0),
    lowCut: num(r.lowCut, 0),
    eqLow: num(r.eqLow, 0),
    eqMid: num(r.eqMid, 0),
    eqHigh: num(r.eqHigh, 0),
    comp: num(r.comp, 0),
    reverb: num(r.reverb, 0),
    delay: num(r.delay, 0),
    clips: Array.isArray(r.clips) ? r.clips.filter((c) => c && typeof c === 'object').map((c) => loadClip(c as Record<string, unknown>)) : [],
  };
  if (r.kind === 'instrument') {
    t.kind = 'instrument';
    const inst = r.instrument as InstrumentSettings | undefined;
    t.instrument = inst && typeof inst.id === 'string' ? { id: instrumentDef(inst.id).id, values: inst.values && typeof inst.values === 'object' ? { ...inst.values } : {} } : defaultInstrument('wub');
  }
  if (Array.isArray(r.lanes)) {
    const lanes = (r.lanes as AutoLane[]).filter((l) => l && AUTO_IDS.includes(l.param) && Array.isArray(l.points));
    t.lanes = lanes.map((l) => ({
      id: typeof l.id === 'string' ? l.id : mtId('a'),
      param: l.param,
      points: l.points.filter((p: AutoPoint) => p && Number.isFinite(p.t) && Number.isFinite(p.v)).map((p) => ({ t: Math.max(0, p.t), v: Math.max(0, Math.min(1, p.v)) })).sort((a, b) => a.t - b.t),
    }));
  }
  if (typeof r.showLanes === 'boolean') t.showLanes = r.showLanes;
  if (r.wobble && typeof r.wobble === 'object') t.wobble = { ...DEFAULT_WOBBLE, ...(r.wobble as Partial<MtWobble>) };
  return t;
}

function loadClip(r: Record<string, unknown>): MtClip {
  const c: MtClip = {
    id: typeof r.id === 'string' && r.id ? r.id : mtId('c'),
    fileId: typeof r.fileId === 'string' ? r.fileId : '',
    start: Math.max(0, num(r.start, 0)),
    offset: Math.max(0, num(r.offset, 0)),
    length: Math.max(0.001, num(r.length, 1)),
    gainDb: num(r.gainDb, 0),
    fadeIn: Math.max(0, num(r.fadeIn, 0)),
    fadeOut: Math.max(0, num(r.fadeOut, 0)),
  };
  if (Array.isArray(r.notes)) c.notes = (r.notes as MtNote[]).filter((n) => n && Number.isFinite(n.pitch) && Number.isFinite(n.start) && Number.isFinite(n.length) && n.length > 0).map((n) => ({ pitch: n.pitch, start: n.start, length: n.length, velocity: num(n.velocity, 100) }));
  return c;
}

// ── the graph ──

const dbToGain = (db: number) => Math.pow(10, db / 20);

export interface MixGraph {
  stop(): void;
  /** per track id, post-fader */
  meters: Map<string, AnalyserNode>;
  master: AnalyserNode;
  /** live changes without rebuilding (fader, pan, mute, automation edits, wobble settings while playing) */
  update(s: MtSession): void;
}

interface WobbleNodes {
  filter: BiquadFilterNode;
  shaper: WaveShaperNode;
  /** LFO (0 … 1) × depth in cents → the filter's detune */
  depth: GainNode;
  lfo: AudioBufferSourceNode | null;
  lfoKey: string;
  drive: number;
}

interface TrackNodes {
  trim: GainNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  cut: BiquadFilterNode;
  lp: BiquadFilterNode;
  comp: DynamicsCompressorNode;
  makeup: GainNode;
  /** the volume lane (on top of the fader, so mute, solo and the fader keep working) */
  vol: GainNode;
  pan: StereoPannerNode;
  fader: GainNode;
  rev: GainNode;
  dly: GainNode;
  wob: WobbleNodes | null;
  /** what each automated param was last scheduled from ('' = not automated) */
  auto: Map<AutoParam, string>;
}

/** the params a lane schedules directly (the wobble rate plays through the LFO instead) */
const SCHEDULED: AutoParam[] = ['volume', 'pan', 'lowpass', 'highpass', 'wobbleDepth'];

const curves = new Map<number, Float32Array<ArrayBuffer>>();
/** Saturation for the wobble's drive: tanh, scaled so quiet parts get a little louder and peaks a little quieter. */
function driveCurve(drive: number): Float32Array<ArrayBuffer> | null {
  const k = Math.round(Math.max(0, Math.min(1, drive)) * 100) / 100;
  if (k < 0.01) return null;
  let c = curves.get(k);
  if (!c) {
    const amt = 1 + k * 7;
    c = new Float32Array(1024);
    for (let i = 0; i < c.length; i++) c[i] = Math.tanh(((i / (c.length - 1)) * 2 - 1) * amt) / Math.sqrt(amt);
    curves.set(k, c);
  }
  return c;
}

function setTrack(n: TrackNodes, t: MtTrack, audible: boolean, auto: Set<AutoParam>) {
  n.trim.gain.value = dbToGain(t.trimDb);
  // a param a lane drives is left to its automation: setting .value would cut into the scheduled curve
  if (!auto.has('highpass')) n.cut.frequency.value = Math.max(10, t.lowCut);
  n.low.gain.value = t.eqLow;
  n.mid.gain.value = t.eqMid;
  n.high.gain.value = t.eqHigh;
  const k = t.comp / 100;
  n.comp.threshold.value = -k * 36;
  n.comp.ratio.value = 1 + k * 7;
  n.makeup.gain.value = dbToGain(k * 10);
  if (!auto.has('pan')) n.pan.pan.value = t.pan;
  n.fader.gain.value = audible ? dbToGain(t.volumeDb) : 0;
  n.rev.gain.value = t.reverb;
  n.dly.gain.value = t.delay;
  if (n.wob) {
    const w = wobbleOf(t);
    n.wob.filter.frequency.value = Math.max(20, w.cutoff);
    n.wob.filter.Q.value = w.resonance * 15;
    if (!auto.has('wobbleDepth')) n.wob.depth.gain.value = w.depth * WOB_CENTS;
    if (n.wob.drive !== w.drive) {
      n.wob.shaper.curve = driveCurve(w.drive);
      n.wob.drive = w.drive;
    }
  }
}

const audibleOf = (s: MtSession, t: MtTrack) => !t.mute && (!s.tracks.some((x) => x.solo) || t.solo);

/** what changes the wobble's LFO signal (speed, shape, its lane, the tempo) */
const lfoKey = (t: MtTrack, bpm: number) => {
  const w = wobbleOf(t);
  return JSON.stringify([w.rate, w.shape, bpm, laneOf(t, 'wobbleRate')?.points ?? []]);
};

/** A mono control-signal buffer at a low sample rate (falling back to higher ones where a low one is refused). */
function controlBuffer(ctx: BaseAudioContext, make: (sr: number) => Float32Array): AudioBuffer {
  let err: unknown = null;
  for (const sr of [LFO_SR, 8000, ctx.sampleRate]) {
    try {
      const data = make(sr);
      const b = ctx.createBuffer(1, data.length, sr);
      b.getChannelData(0).set(data);
      return b;
    } catch (e) {
      err = e;
    }
  }
  throw err instanceof Error ? err : new Error('The wobble could not be made.');
}

/**
 * Builds the session's graph into `dest`, starting playback of timeline time `from` at context
 * time `when`. `liveLimiter`: a fast compressor on the master for playback.
 */
export function buildMultitrack(ctx: BaseAudioContext, s: MtSession, buffers: Map<string, AudioBuffer>, from: number, when: number, dest: AudioNode, liveLimiter: boolean): MixGraph {
  const sources: AudioBufferSourceNode[] = [];
  const lfos: AudioBufferSourceNode[] = [];
  const meters = new Map<string, AnalyserNode>();
  const masterFader = ctx.createGain();
  masterFader.gain.value = dbToGain(s.masterDb);
  const masterMeter = ctx.createAnalyser();
  masterMeter.fftSize = 2048;
  if (liveLimiter && s.limiter) {
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -1.5;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.08;
    masterFader.connect(lim).connect(masterMeter);
  } else masterFader.connect(masterMeter);
  masterMeter.connect(dest);

  // shared effect returns
  const revIn = ctx.createGain();
  const conv = ctx.createConvolver();
  conv.buffer = roomImpulse(ctx, s.reverbDecay, 8000);
  revIn.connect(conv).connect(masterFader);
  const dlyIn = ctx.createGain();
  const d = ctx.createDelay(4);
  d.delayTime.value = Math.min(3.9, (60 / Math.max(20, s.bpm)) * s.delayBeats);
  const fb = ctx.createGain();
  fb.gain.value = s.delayFeedback / 100;
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 6000;
  dlyIn.connect(d);
  d.connect(tone).connect(fb).connect(d);
  d.connect(masterFader);

  /** the wobble's LFO for a track, from timeline time `tl` at context time `at`, until a few seconds past the session's end */
  const startLfo = (t: MtTrack, cur: MtSession, w: WobbleNodes, at: number, tl: number) => {
    const ws = wobbleOf(t);
    const lane = laneOf(t, 'wobbleRate');
    const seconds = Math.max(1, sessionDuration(cur) - tl + 4);
    const buf = controlBuffer(ctx, (sr) => wobbleLfo({ bpm: cur.bpm, shape: ws.shape, rate: ws.rate, lane: lane && lane.points.length ? lane.points : null, from: tl, seconds, sr }));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(w.depth);
    src.start(at);
    lfos.push(src);
    w.lfo = src;
    w.lfoKey = lfoKey(t, cur.bpm);
  };
  const paramOf = (n: TrackNodes, p: AutoParam): AudioParam | null => {
    switch (p) {
      case 'volume':
        return n.vol.gain;
      case 'pan':
        return n.pan.pan;
      case 'lowpass':
        return n.lp.frequency;
      case 'highpass':
        return n.cut.frequency;
      case 'wobbleDepth':
        return n.wob?.depth.gain ?? null;
      default:
        return null;
    }
  };
  /** a param's value with no lane: the track's setting (the low-pass wide open at Nyquist, where it passes everything unchanged) */
  const restOf = (t: MtTrack, p: AutoParam): number => {
    switch (p) {
      case 'volume':
        return 1;
      case 'pan':
        return t.pan;
      case 'lowpass':
        return ctx.sampleRate / 2;
      case 'highpass':
        return Math.max(10, t.lowCut);
      default:
        return wobbleOf(t).depth * WOB_CENTS;
    }
  };
  const mapOf = (p: AutoParam) => (p === 'wobbleDepth' ? (v: number) => v * WOB_CENTS : undefined);
  const pointsKey = (t: MtTrack, p: AutoParam) => {
    const lane = laneOf(t, p);
    return lane && lane.points.length ? JSON.stringify(lane.points) : '';
  };

  const nodes = new Map<string, TrackNodes>();
  for (const t of s.tracks) {
    const w = wobbleOf(t);
    const n: TrackNodes = {
      trim: ctx.createGain(),
      cut: ctx.createBiquadFilter(),
      lp: ctx.createBiquadFilter(),
      low: ctx.createBiquadFilter(),
      mid: ctx.createBiquadFilter(),
      high: ctx.createBiquadFilter(),
      comp: ctx.createDynamicsCompressor(),
      makeup: ctx.createGain(),
      vol: ctx.createGain(),
      pan: ctx.createStereoPanner(),
      fader: ctx.createGain(),
      rev: ctx.createGain(),
      dly: ctx.createGain(),
      wob: w.on ? { filter: ctx.createBiquadFilter(), shaper: ctx.createWaveShaper(), depth: ctx.createGain(), lfo: null, lfoKey: '', drive: -1 } : null,
      auto: new Map(),
    };
    n.cut.type = 'highpass';
    n.lp.type = 'lowpass';
    n.lp.frequency.value = ctx.sampleRate / 2;
    n.lp.Q.value = 1;
    n.low.type = 'lowshelf';
    n.low.frequency.value = 120;
    n.mid.type = 'peaking';
    n.mid.frequency.value = 1000;
    n.mid.Q.value = 0.8;
    n.high.type = 'highshelf';
    n.high.frequency.value = 8000;
    n.comp.knee.value = 8;
    n.comp.attack.value = 0.01;
    n.comp.release.value = 0.15;
    if (n.wob) {
      n.wob.filter.type = 'lowpass';
      n.wob.shaper.oversample = '2x';
      // the LFO opens the filter through its detune: cents are octaves, so the sweep sounds even
      n.wob.depth.connect(n.wob.filter.detune);
    }
    const auto = automated(t);
    setTrack(n, t, audibleOf(s, t), auto);
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    n.trim.connect(n.cut).connect(n.lp).connect(n.low).connect(n.mid).connect(n.high);
    if (n.wob) n.high.connect(n.wob.filter).connect(n.wob.shaper).connect(n.comp);
    else n.high.connect(n.comp);
    n.comp.connect(n.makeup).connect(n.vol).connect(n.pan).connect(n.fader);
    n.fader.connect(meter);
    n.fader.connect(masterFader);
    n.fader.connect(n.rev).connect(revIn);
    n.fader.connect(n.dly).connect(dlyIn);
    meters.set(t.id, meter);
    nodes.set(t.id, n);

    // automation from where playback starts (in the middle of a ramp too)
    for (const p of SCHEDULED) {
      const key = pointsKey(t, p);
      n.auto.set(p, key);
      const param = paramOf(n, p);
      if (key && param) applyEvents(param, scheduleEvents(laneOf(t, p)!.points, p, from, mapOf(p)), from, when);
    }
    if (n.wob) startLfo(t, s, n.wob, when, from);

    for (const c of t.clips) {
      const buf = buffers.get(clipSource(c));
      if (!buf) continue;
      // a note clip's render starts where the clip does and holds its notes' release past the
      // clip's end (heard unless the clip fades out); a file's clip plays its region of the file
      const ring = c.notes && c.fadeOut <= 0 ? Math.max(0, buf.duration - c.length) : 0;
      if (clipEnd(c) + ring <= from) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      const cg = dbToGain(c.gainDb);
      const skip = Math.max(0, from - c.start);
      const at = when + Math.max(0, c.start - from);
      const dur = c.length + ring - skip;
      if (dur <= 0) continue;
      // fades as gain automation in context time
      const t0 = when + (c.start - from);
      g.gain.setValueAtTime(c.fadeIn > 0 && skip < c.fadeIn ? cg * (skip / c.fadeIn) : cg, at);
      if (c.fadeIn > 0 && skip < c.fadeIn) g.gain.linearRampToValueAtTime(cg, t0 + c.fadeIn);
      if (c.fadeOut > 0) {
        const fs = t0 + c.length - c.fadeOut;
        if (fs > at) g.gain.setValueAtTime(cg, fs);
        g.gain.linearRampToValueAtTime(0, t0 + c.length);
      }
      src.connect(g).connect(n.trim);
      src.start(at, (c.notes ? 0 : c.offset) + skip, dur);
      sources.push(src);
    }
  }

  const lfoTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let latest = s;
  return {
    meters,
    master: masterMeter,
    stop() {
      for (const tm of lfoTimers.values()) clearTimeout(tm);
      lfoTimers.clear();
      for (const src of [...sources, ...lfos]) {
        try {
          src.stop();
        } catch {
          /* not started */
        }
        src.disconnect();
      }
      masterMeter.disconnect();
    },
    update(next: MtSession) {
      latest = next;
      masterFader.gain.value = dbToGain(next.masterDb);
      // edits take effect now (or where playback starts, if it has not yet), at the timeline time playing then
      const at = Math.max(when, ctx.currentTime + 0.01);
      const tl = from + (at - when);
      for (const t of next.tracks) {
        const n = nodes.get(t.id);
        if (!n) continue;
        // a lane edited while it plays: cancel what it had scheduled and follow the new curve from here
        for (const p of SCHEDULED) {
          const key = pointsKey(t, p);
          if ((n.auto.get(p) ?? '') === key) continue;
          n.auto.set(p, key);
          const param = paramOf(n, p);
          if (param) reschedule(param, key ? scheduleEvents(laneOf(t, p)!.points, p, tl, mapOf(p)) : [], at, restOf(t, p));
        }
        setTrack(n, t, audibleOf(next, t), automated(t));
        const wob = n.wob;
        if (wob && lfoKey(t, next.bpm) !== wob.lfoKey && !lfoTimers.has(t.id)) {
          // a new speed, shape or rate lane: a fresh LFO takes over (a moment later, so dragging a
          // rate point does not remake the whole signal on every pointer move)
          lfoTimers.set(
            t.id,
            setTimeout(() => {
              lfoTimers.delete(t.id);
              const cur = latest.tracks.find((x) => x.id === t.id);
              if (!cur || lfoKey(cur, latest.bpm) === wob.lfoKey) return;
              const at2 = Math.max(when, ctx.currentTime + 0.02);
              const old = wob.lfo;
              startLfo(cur, latest, wob, at2, from + (at2 - when));
              try {
                old?.stop(at2);
              } catch {
                /* already stopped */
              }
            }, 60),
          );
        }
      }
    },
  };
}

/** Renders the whole session to stereo PCM ("bounce"), limited to −1 dBFS when the limiter is on. */
export async function bounceSession(s: MtSession, buffers: Map<string, AudioBuffer>, sampleRate = 48000): Promise<AudioData> {
  const dur = sessionDuration(s);
  if (dur <= 0) throw new Error('The session is empty: drag files from the Files list onto a track first.');
  // let reverb and echo tails ring out, and the release of the last notes
  let tail = s.tracks.some((t) => t.reverb > 0 || t.delay > 0) ? Math.min(6, s.reverbDecay + 1) : 0.05;
  for (const t of s.tracks) {
    for (const c of t.clips) {
      const b = c.notes && c.fadeOut <= 0 ? buffers.get(clipSource(c)) : undefined;
      if (b) tail = Math.max(tail, Math.min(8, clipEnd(c) + b.duration - c.length - dur));
    }
  }
  const len = Math.ceil((dur + tail) * sampleRate);
  const ctx = new OfflineAudioContext(2, len, sampleRate);
  buildMultitrack(ctx, s, buffers, 0, 0, ctx.destination, false);
  const out = await ctx.startRendering();
  const data: AudioData = { sampleRate, channels: [out.getChannelData(0).slice(), out.getChannelData(1).slice()] };
  return s.limiter ? limit(data, -1, 5, 80) : data;
}

export const sessionFrames = (a: AudioData) => frames(a);
