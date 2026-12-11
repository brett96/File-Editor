/**
 * Audio Pro multitrack: a session of tracks holding clips (regions of the session's files),
 * and the Web Audio graph that plays it live and renders it offline — the same function
 * builds both, so the bounce sounds like the playback.
 *
 *   clip   buffer source → clip gain (gain × fade in / out)
 *   track  → trim → low cut → 3-band EQ → one-knob compressor → pan → fader → meter
 *          → post-fader sends to the reverb and delay buses
 *   master → fader → limiter (playback: a fast compressor; bounce: the look-ahead limiter)
 */
import { limit, frames, type AudioData } from '../studio/dsp';
import { roomImpulse } from './effects';

export interface MtClip {
  id: string;
  fileId: string;
  /** timeline position, seconds */
  start: number;
  /** where in the file the clip starts, seconds */
  offset: number;
  /** seconds */
  length: number;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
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

export function newSession(): MtSession {
  return { tracks: [0, 1, 2, 3].map((i) => newTrack(i)), bpm: 120, beatsPerBar: 4, masterDb: 0, limiter: true, reverbDecay: 2.2, delayBeats: 0.75, delayFeedback: 35, snap: true, grid: 1 };
}

export const clipEnd = (c: MtClip) => c.start + c.length;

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

const dbToGain = (db: number) => Math.pow(10, db / 20);

export interface MixGraph {
  stop(): void;
  /** per track id, post-fader */
  meters: Map<string, AnalyserNode>;
  master: AnalyserNode;
  /** live changes without rebuilding (fader, pan, mute while playing) */
  update(s: MtSession): void;
}

interface TrackNodes {
  trim: GainNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  cut: BiquadFilterNode;
  comp: DynamicsCompressorNode;
  makeup: GainNode;
  pan: StereoPannerNode;
  fader: GainNode;
  rev: GainNode;
  dly: GainNode;
}

function setTrack(n: TrackNodes, t: MtTrack, audible: boolean) {
  n.trim.gain.value = dbToGain(t.trimDb);
  n.cut.frequency.value = Math.max(10, t.lowCut);
  n.low.gain.value = t.eqLow;
  n.mid.gain.value = t.eqMid;
  n.high.gain.value = t.eqHigh;
  const k = t.comp / 100;
  n.comp.threshold.value = -k * 36;
  n.comp.ratio.value = 1 + k * 7;
  n.makeup.gain.value = dbToGain(k * 10);
  n.pan.pan.value = t.pan;
  n.fader.gain.value = audible ? dbToGain(t.volumeDb) : 0;
  n.rev.gain.value = t.reverb;
  n.dly.gain.value = t.delay;
}

const audibleOf = (s: MtSession, t: MtTrack) => !t.mute && (!s.tracks.some((x) => x.solo) || t.solo);

/**
 * Builds the session's graph into `dest`, starting playback of timeline time `from` at context
 * time `when`. `liveLimiter`: a fast compressor on the master for playback.
 */
export function buildMultitrack(ctx: BaseAudioContext, s: MtSession, buffers: Map<string, AudioBuffer>, from: number, when: number, dest: AudioNode, liveLimiter: boolean): MixGraph {
  const sources: AudioBufferSourceNode[] = [];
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

  const nodes = new Map<string, TrackNodes>();
  for (const t of s.tracks) {
    const n: TrackNodes = {
      trim: ctx.createGain(),
      cut: ctx.createBiquadFilter(),
      low: ctx.createBiquadFilter(),
      mid: ctx.createBiquadFilter(),
      high: ctx.createBiquadFilter(),
      comp: ctx.createDynamicsCompressor(),
      makeup: ctx.createGain(),
      pan: ctx.createStereoPanner(),
      fader: ctx.createGain(),
      rev: ctx.createGain(),
      dly: ctx.createGain(),
    };
    n.cut.type = 'highpass';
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
    setTrack(n, t, audibleOf(s, t));
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    n.trim.connect(n.cut).connect(n.low).connect(n.mid).connect(n.high).connect(n.comp).connect(n.makeup).connect(n.pan).connect(n.fader);
    n.fader.connect(meter);
    n.fader.connect(masterFader);
    n.fader.connect(n.rev).connect(revIn);
    n.fader.connect(n.dly).connect(dlyIn);
    meters.set(t.id, meter);
    nodes.set(t.id, n);

    for (const c of t.clips) {
      const buf = buffers.get(c.fileId);
      if (!buf || clipEnd(c) <= from) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      const cg = dbToGain(c.gainDb);
      const skip = Math.max(0, from - c.start);
      const at = when + Math.max(0, c.start - from);
      const dur = c.length - skip;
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
      src.start(at, c.offset + skip, dur);
      sources.push(src);
    }
  }

  return {
    meters,
    master: masterMeter,
    stop() {
      for (const src of sources) {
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
      masterFader.gain.value = dbToGain(next.masterDb);
      for (const t of next.tracks) {
        const n = nodes.get(t.id);
        if (n) setTrack(n, t, audibleOf(next, t));
      }
    },
  };
}

/** Renders the whole session to stereo PCM ("bounce"), limited to −1 dBFS when the limiter is on. */
export async function bounceSession(s: MtSession, buffers: Map<string, AudioBuffer>, sampleRate = 48000): Promise<AudioData> {
  const dur = sessionDuration(s);
  if (dur <= 0) throw new Error('The session is empty: drag files from the Files list onto a track first.');
  // let reverb and echo tails ring out
  const tail = s.tracks.some((t) => t.reverb > 0 || t.delay > 0) ? Math.min(6, s.reverbDecay + 1) : 0.05;
  const len = Math.ceil((dur + tail) * sampleRate);
  const ctx = new OfflineAudioContext(2, len, sampleRate);
  buildMultitrack(ctx, s, buffers, 0, 0, ctx.destination, false);
  const out = await ctx.startRendering();
  const data: AudioData = { sampleRate, channels: [out.getChannelData(0).slice(), out.getChannelData(1).slice()] };
  return s.limiter ? limit(data, -1, 5, 80) : data;
}

export const sessionFrames = (a: AudioData) => frames(a);
