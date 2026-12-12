/**
 * Beat grids that follow the music: a list of beat times rather than one BPM and a first beat, so
 * a live drummer's drift and a song's tempo changes (a slow intro that jumps to a fast march) stay
 * on the grid. Pure. The queries are binary searches: they run every animation frame for four
 * decks.
 *
 * Tracking: an onset-strength envelope (log spectral flux every ~6 ms) → a local tempo every half
 * second (autocorrelation over 6 s windows, then the best path through the tempo states, which
 * allows real changes but resists octave flips) → beats by dynamic programming with that
 * time-varying period (Ellis 2007) → a check, per section between tempo jumps, that the beats are
 * not twice or half the music's pulse (and tracking again if they are) → the bar start: the beat
 * phase (mod 4) with the strongest kicks, where chords and bass notes change. A track whose beats
 * fit one tempo gets an exactly steady grid.
 */
import { monoDecimated } from './analysis';
import { fft, type AudioData } from '../studio/dsp';

export interface BeatGrid {
  /** beat times in seconds, ascending, covering the music (JSON-friendly: it is saved in a library) */
  beats: number[];
  /** index into beats of a bar's first beat (bars are 4 beats) */
  downbeat: number;
  /** typical (median) tempo, BPM */
  bpm: number;
  /** the beats follow a moving tempo (live drummer, tempo changes); false: evenly spaced at bpm */
  dynamic: boolean;
}

// ── queries ──────────────────────────────────────────────────────────────

/** Seconds per beat at the start or the end: the mean of up to four edge intervals. */
function edgePeriod(g: BeatGrid, end: boolean): number {
  const b = g.beats;
  const n = b.length;
  if (n < 2) return 60 / g.bpm;
  const k = Math.min(4, n - 1);
  return end ? (b[n - 1] - b[n - 1 - k]) / k : (b[k] - b[0]) / k;
}

/** fractional beat index at time t (0 = beats[0]); before the first / after the last beat it extrapolates with the edge tempo */
export function beatAt(g: BeatGrid, t: number): number {
  const b = g.beats;
  const n = b.length;
  if (n < 2 || t < b[0]) return (t - b[0]) / edgePeriod(g, false);
  if (t >= b[n - 1]) return n - 1 + (t - b[n - 1]) / edgePeriod(g, true);
  // the last beat at or before t
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (b[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo + (t - b[lo]) / (b[lo + 1] - b[lo]);
}

/** inverse of beatAt */
export function timeAt(g: BeatGrid, x: number): number {
  const b = g.beats;
  const n = b.length;
  if (n < 2 || x <= 0) return b[0] + x * edgePeriod(g, false);
  if (x >= n - 1) return b[n - 1] + (x - n + 1) * edgePeriod(g, true);
  const i = Math.floor(x);
  return b[i] + (x - i) * (b[i + 1] - b[i]);
}

/** local tempo around t, smoothed over a few beats */
export function bpmAt(g: BeatGrid, t: number): number {
  const x = beatAt(g, t);
  return 240 / (timeAt(g, x + 2) - timeAt(g, x - 2));
}

/** nearest / previous / next grid line at a resolution of `step` beats (1, 0.5, 0.25 subdivide between beats; 4 = bars, aligned to the downbeat) */
export function snapTime(g: BeatGrid, t: number, step: number, mode: 'round' | 'floor' | 'ceil'): number {
  const q = (beatAt(g, t) - g.downbeat) / step;
  // a time already on a line stays there, whatever the rounding error
  const k = mode === 'round' ? Math.round(q) : mode === 'floor' ? Math.floor(q + 1e-6) : Math.ceil(q - 1e-6);
  return timeAt(g, g.downbeat + k * step);
}

/** beats since the last bar start, 0 ≤ x < 4 */
export function barPhase(g: BeatGrid, t: number): number {
  const x = (beatAt(g, t) - g.downbeat) % 4;
  const p = x < 0 ? x + 4 : x;
  return p < 4 ? p : 0;
}

/** makes the beat nearest t a bar start */
export function setDownbeatAt(g: BeatGrid, t: number): BeatGrid {
  const i = Math.round(beatAt(g, t));
  return { ...g, downbeat: ((i % 4) + 4) % 4 };
}

/** ×2 inserts the midpoints; ×0.5 drops every other beat (keeping the downbeat) — for a detected tempo that is double/half the real one */
export function scaleGrid(g: BeatGrid, k: 0.5 | 2): BeatGrid {
  const b = g.beats;
  if (k === 2) {
    const beats: number[] = [];
    for (let i = 0; i < b.length; i++) {
      if (i) beats.push((b[i - 1] + b[i]) / 2);
      beats.push(b[i]);
    }
    return { beats, downbeat: (2 * g.downbeat) % 4, bpm: g.bpm * 2, dynamic: g.dynamic };
  }
  const first = g.downbeat % 2;
  return { beats: b.filter((_, i) => i % 2 === first), downbeat: ((g.downbeat - first) / 2) % 4, bpm: g.bpm / 2, dynamic: g.dynamic };
}

/** moves every beat by dt seconds */
export function shiftGrid(g: BeatGrid, dt: number): BeatGrid {
  return { ...g, beats: g.beats.map((t) => t + dt) };
}

/** a constant grid (electronic music; or from an existing bpm + first beat), covering [0, duration]; the beat at firstBeat starts a bar */
export function fixedGrid(bpm: number, firstBeat: number, duration: number): BeatGrid {
  const p = 60 / bpm;
  const k0 = Math.ceil(-firstBeat / p - 1e-9);
  const k1 = Math.max(k0 + 1, Math.floor((duration - firstBeat) / p + 1e-9));
  const beats: number[] = [];
  for (let k = k0; k <= k1; k++) beats.push(firstBeat + k * p);
  return { beats, downbeat: ((-k0 % 4) + 4) % 4, bpm, dynamic: false };
}

// ── tracking ─────────────────────────────────────────────────────────────

/** Onset analysis at ~11 kHz: 46 ms frames every 64 samples (~5.8 ms). */
const N = 512;
const HOP = 64;
/** Where in its frame an onset makes the flux peak (measured: as it enters the last ~70 samples of the window). */
const ONSET_AT = 440;
/** Low band for the bar start (kick drums), Hz. */
const LOW_HZ = 150;
/** Local tempo: autocorrelation over WINDOW_SEC, every STEP_SEC, on tempo states 0.5 % apart. */
const WINDOW_SEC = 6;
const STEP_SEC = 0.5;
const STATE_RATIO = 1.005;
/** Cost of a tempo change per octave, in units of log evidence of one window. */
const JUMP_COST = 6;
/** Beat-tracking tightness: the penalty for an interval off the local period (Ellis's α). */
const TIGHTNESS = 400;
/** A tempo jump of more than this starts a new section, whose metrical level is judged on its own. */
const SECTION_JUMP = 1.15;
/** Metrical level: midpoints this strong against the beats mean the beats are twice as fast… */
const DOUBLE_RATIO = 0.6;
/** …and alternate beats this weak against the others mean they are half as fast. */
const HALVE_RATIO = 0.5;
/** Bar-to-bar change of the sound (squared log band levels, summed) below which it fades out as a cue for the bar start. */
const CHANGE_FLOOR = 0.5;
/** Steady: this share of the beats within STEADY_TOL of one constant tempo, those within STEADY_RMS. */
const STEADY_SHARE = 0.9;
const STEADY_TOL = 0.03;
const STEADY_RMS = 0.012;

interface Onsets {
  /** onset strength per frame, local mean removed */
  env: Float32Array;
  /** positive flux of the low band per frame */
  low: Float32Array;
  /** log band levels, `bands` per frame: the sound between beats (chords, bass notes) */
  levels: Float32Array;
  bands: number;
  fps: number;
  /** time (s) of frame 0's onset position */
  offset: number;
}

/**
 * Positive log spectral flux in third-octave bands (each band counts the same, so a kick's few
 * low bins weigh as much as a hi-hat's hundreds), full range and lows. Two frames share one
 * complex FFT (one in the real part, the next in the imaginary).
 */
function onsets(a: AudioData): Onsets {
  const { data, rate } = monoDecimated(a);
  // frame f covers samples [f·HOP − N, f·HOP): silence before the start, so a hit at 0 is timed too
  const count = Math.floor(data.length / HOP) + 1;
  const raw = new Float32Array(count);
  const low = new Float32Array(count);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  // band of each bin: third-octave edges from 30 Hz, at least one bin wide
  const band = new Int32Array(N / 2);
  let bands = 0;
  let lowBands = 0;
  for (let k = 1, edge = 30; k < N / 2; k++) {
    const f = (k * rate) / N;
    if (f >= edge) {
      bands++;
      while (edge <= f) edge *= 2 ** (1 / 3);
      if (f < LOW_HZ) lowBands = bands;
    }
    band[k] = Math.max(0, bands - 1);
  }
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const levels = new Float32Array(count * bands);
  let prev = new Float64Array(bands);
  let e1 = new Float64Array(bands);
  let e2 = new Float64Array(bands);
  const flux = (cur: Float64Array, before: Float64Array, f: number) => {
    let all = 0;
    let lo = 0;
    for (let b = 0; b < bands; b++) {
      const d = cur[b] - before[b];
      if (d > 0) {
        all += d;
        if (b < lowBands) lo += d;
      }
    }
    raw[f] = all;
    low[f] = lo;
  };
  const at = (i: number) => (i >= 0 && i < data.length ? data[i] : 0);
  for (let f = 0; f < count; f += 2) {
    const o = f * HOP - N;
    const pair = f + 1 < count;
    for (let i = 0; i < N; i++) {
      re[i] = at(o + i) * win[i];
      im[i] = pair ? at(o + HOP + i) * win[i] : 0;
    }
    fft(re, im);
    e1.fill(0);
    e2.fill(0);
    for (let k = 1; k < N / 2; k++) {
      const j = N - k;
      const ar = re[k] + re[j];
      const ai = im[k] - im[j];
      const br = im[k] + im[j];
      const bi = re[j] - re[k];
      e1[band[k]] += ar * ar + ai * ai;
      e2[band[k]] += br * br + bi * bi;
    }
    for (let b = 0; b < bands; b++) {
      e1[b] = Math.log1p(500 * Math.sqrt(e1[b]));
      e2[b] = Math.log1p(500 * Math.sqrt(e2[b]));
    }
    levels.set(e1, f * bands);
    if (pair) levels.set(e2, (f + 1) * bands);
    // the first frame has nothing before it
    if (f > 0) flux(e1, prev, f);
    if (pair) flux(e2, e1, f + 1);
    [prev, e1, e2] = pair ? [e2, prev, e1] : [e1, e2, prev];
  }
  // keep the peaks: remove the local mean over ±0.5 s
  const fps = rate / HOP;
  const w = Math.max(1, Math.round(fps * 0.5));
  const prefix = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + raw[i];
  const env = new Float32Array(count);
  for (let c = 0; c < count; c++) {
    const lo = Math.max(0, c - w);
    const hi = Math.min(count, c + w + 1);
    env[c] = Math.max(0, raw[c] - (prefix[hi] - prefix[lo]) / (hi - lo));
  }
  return { env, low, levels, bands, fps, offset: (ONSET_AT - N) / rate };
}

/**
 * The local beat period (frames) at every frame: autocorrelation of the onset envelope over a
 * sliding window scores each tempo state (with the beat's double period, and a prior for tempos
 * near 120 BPM, as in detectTempo), then a Viterbi path picks one state per window, paying
 * JUMP_COST per octave of change.
 */
function localPeriod(env: Float32Array, fps: number, minBpm: number, maxBpm: number): { period: Float64Array; cuts: number[] } {
  const states = Math.max(1, Math.floor(Math.log(maxBpm / minBpm) / Math.log(STATE_RATIO)) + 1);
  const bpmOf = (j: number) => minBpm * STATE_RATIO ** j;
  const len = Math.round(WINDOW_SEC * fps);
  const step = Math.max(1, Math.round(STEP_SEC * fps));
  const maxLag = Math.ceil((120 * fps) / minBpm) + 2;
  let size = 1;
  while (size < len + maxLag) size <<= 1;
  const hann = new Float64Array(len);
  for (let i = 0; i < len; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / len);
  // the window's own autocorrelation: dividing by it unbiases long lags
  const norm = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < len; i++) s += hann[i] * hann[i + lag];
    norm[lag] = s;
  }
  const prior = Float64Array.from({ length: states }, (_, j) => Math.exp(-0.5 * (Math.log2(bpmOf(j) / 120) / 0.9) ** 2));
  const count = Math.max(1, Math.ceil(env.length / step));
  const score = new Float64Array(count * states);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const acf = (lag: number) => {
    const i = Math.floor(lag);
    if (i + 1 > maxLag) return 0;
    const v0 = re[i] / norm[i];
    return v0 + (re[i + 1] / norm[i + 1] - v0) * (lag - i);
  };
  const best = new Float64Array(count);
  for (let w = 0; w < count; w++) {
    const start = w * step - (len >> 1);
    let sw = 0;
    let sx = 0;
    for (let i = 0; i < len; i++) {
      const f = start + i;
      if (f >= 0 && f < env.length) {
        sw += hann[i];
        sx += hann[i] * env[f];
      }
    }
    const mean = sw > 0 ? sx / sw : 0;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < len; i++) {
      const f = start + i;
      if (f >= 0 && f < env.length) re[i] = (env[f] - mean) * hann[i];
    }
    fft(re, im);
    for (let k = 0; k < size; k++) {
      re[k] = re[k] * re[k] + im[k] * im[k];
      im[k] = 0;
    }
    fft(re, im, true);
    for (let j = 0; j < states; j++) {
      const lag = (60 * fps) / bpmOf(j);
      const v = Math.max(0, acf(lag) + 0.5 * acf(2 * lag) + 0.5 * acf(lag / 2)) * prior[j];
      score[w * states + j] = v;
      if (v > best[w]) best[w] = v;
    }
  }
  // evidence relative to a typical window, so quiet passages (breakdowns) don't vote
  const ref = Array.from(best).sort((x, y) => x - y)[count >> 1] || 1;
  for (let i = 0; i < score.length; i++) score[i] = Math.log(0.1 + score[i] / ref);
  // Viterbi with an L1 cost on the state change: the best predecessor of every state in O(states)
  const cost = JUMP_COST * Math.log2(STATE_RATIO);
  const total = new Float64Array(states);
  const back = new Int32Array(count * states);
  const reach = new Float64Array(states);
  const from = new Int32Array(states);
  total.set(score.subarray(0, states));
  for (let w = 1; w < count; w++) {
    for (let j = 0; j < states; j++) {
      if (j > 0 && reach[j - 1] - cost > total[j]) {
        reach[j] = reach[j - 1] - cost;
        from[j] = from[j - 1];
      } else {
        reach[j] = total[j];
        from[j] = j;
      }
    }
    for (let j = states - 2; j >= 0; j--) {
      if (reach[j + 1] - cost > reach[j]) {
        reach[j] = reach[j + 1] - cost;
        from[j] = from[j + 1];
      }
    }
    for (let j = 0; j < states; j++) {
      back[w * states + j] = from[j];
      total[j] = reach[j] + score[w * states + j];
    }
  }
  const path = new Int32Array(count);
  let j = 0;
  for (let s = 1; s < states; s++) if (total[s] > total[j]) j = s;
  for (let w = count - 1; w >= 0; w--) {
    path[w] = j;
    j = back[w * states + j];
  }
  // per frame, interpolated between window centres
  const period = new Float64Array(env.length);
  for (let f = 0; f < env.length; f++) {
    const x = Math.min(count - 1, f / step);
    const w0 = Math.floor(x);
    const w1 = Math.min(count - 1, w0 + 1);
    const bpm = bpmOf(path[w0]) + (bpmOf(path[w1]) - bpmOf(path[w0])) * (x - w0);
    period[f] = (60 * fps) / bpm;
  }
  // sudden tempo changes (a slow intro jumping to a fast march), between window centres
  const cuts: number[] = [];
  for (let w = 1; w < count; w++) {
    if (Math.abs(path[w] - path[w - 1]) * Math.log(STATE_RATIO) > Math.log(SECTION_JUMP)) cuts.push(Math.round((w - 0.5) * step));
  }
  return { period, cuts };
}

/**
 * Beat frames by dynamic programming (Ellis 2007): onsets, with intervals close to the local
 * period. An interval may match the period at either of its beats, so at a sudden tempo change
 * both the old and the new tempo's intervals are free.
 */
function trackFrames(env: Float32Array, period: Float64Array): number[] {
  const n = env.length;
  let longest = 0;
  for (let f = 0; f < n; f++) longest = Math.max(longest, period[f]);
  const logGap = Float64Array.from({ length: Math.ceil(2 * longest) + 2 }, (_, d) => Math.log(d));
  const logPeriod = period.map(Math.log);
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let f = 0; f < n; f++) {
    const p = period[f];
    let best = 0;
    for (let t = Math.max(0, f - Math.round(2 * p)); t <= f - Math.round(p / 2); t++) {
      const a = logGap[f - t] - logPeriod[f];
      const b = logGap[f - t] - logPeriod[t];
      const v = score[t] - TIGHTNESS * Math.min(a * a, b * b);
      if (v > best) {
        best = v;
        back[f] = t;
      }
    }
    // no good predecessor: a new run of beats starts here
    score[f] = env[f] + best;
  }
  let f = Math.max(0, n - Math.round(period[n - 1] || 1));
  for (let i = f; i < n; i++) if (score[i] > score[f]) f = i;
  const beats: number[] = [];
  for (; f >= 0; f = back[f]) beats.push(f);
  return beats.reverse();
}

/** Moves a beat frame onto the onset peak within ±2 frames and refines it between frames (parabola). */
function refine(env: Float32Array, f: number): number {
  let p = f;
  for (let i = Math.max(1, f - 2); i <= Math.min(env.length - 2, f + 2); i++) if (env[i] > env[p]) p = i;
  if (p < 1 || p >= env.length - 1 || !(env[p] > 0)) return f;
  const a = env[p - 1];
  const b = env[p];
  const c = env[p + 1];
  const den = a - 2 * b + c;
  return den < 0 ? p + (0.5 * (a - c)) / den : p;
}

/** Strongest onset within ±`r` frames of a (fractional) frame. */
function onsetNear(env: Float32Array, f: number, r = 2): number {
  let v = 0;
  for (let i = Math.max(0, Math.round(f) - r); i <= Math.min(env.length - 1, Math.round(f) + r); i++) v = Math.max(v, env[i]);
  return v;
}

/** All of the onset within ±4 frames of a frame: unlike the peak, it does not depend on where the frames fall. */
function onsetAround(env: Float32Array, f: number): number {
  let v = 0;
  for (let i = Math.max(0, f - 4); i <= Math.min(env.length - 1, f + 4); i++) v += env[i];
  return v;
}

const median = (x: number[]) => [...x].sort((p, q) => p - q)[x.length >> 1] ?? 0;

/**
 * Whether tracked beats are at the wrong metrical level: as much onset between the beats as on them
 * means the beats are twice as fast (a rock beat's snares between its kicks: 2); alternate beats far
 * weaker than the others mean they are half as fast (eighth-note hi-hats taken for beats: 0.5).
 * Medians, so a loud first hit or a fill does not decide.
 */
function metricalLevel(env: Float32Array, frames: number[]): 2 | 1 | 0.5 {
  const on = frames.map((f) => onsetNear(env, f));
  const mid = frames.slice(1).map((f, i) => onsetNear(env, (frames[i] + f) / 2, 3));
  if (median(mid) >= DOUBLE_RATIO * median(on)) return 2;
  const even = median(on.filter((_, i) => i % 2 === 0));
  const odd = median(on.filter((_, i) => i % 2 === 1));
  return Math.min(even, odd) <= HALVE_RATIO * Math.max(even, odd) ? 0.5 : 1;
}

/**
 * The beat grid of a track, its tempo within minBpm–maxBpm (default 70–180): exactly steady
 * (fixedGrid) when the beats fit one tempo, else the tracked beats (dynamic). Null for silence or
 * audio under 4 s.
 */
export function trackBeats(a: AudioData, opts: { minBpm?: number; maxBpm?: number } = {}): BeatGrid | null {
  const minBpm = opts.minBpm ?? 70;
  const maxBpm = opts.maxBpm ?? 180;
  const { env, low, levels, bands, fps, offset } = onsets(a);
  if (env.length < fps * 4) return null;
  let sd = 0;
  for (let i = 0; i < env.length; i++) sd += env[i] * env[i];
  sd = Math.sqrt(sd / env.length);
  if (!(sd > 0)) return null;
  const o = env.map((v) => v / sd);
  const { period, cuts } = localPeriod(o, fps, minBpm, maxBpm);
  let frames = trackFrames(o, period);
  if (frames.length < 8) return null;
  // beats at twice or half the music's tempo: track again with the period corrected, per section
  const bounds = [0, ...cuts, o.length];
  let corrected = false;
  for (let k = 1; k < bounds.length; k++) {
    const from = bounds[k - 1];
    const to = bounds[k];
    const part = frames.filter((f) => f >= from && f < to);
    if (part.length < 8) continue;
    const level = metricalLevel(o, part);
    const bpm = (60 * fps) / median(Array.from(period.subarray(from, to)));
    if ((level === 2 && bpm * 2 <= maxBpm) || (level === 0.5 && bpm / 2 >= minBpm)) {
      for (let f = from; f < to; f++) period[f] /= level;
      corrected = true;
    }
  }
  if (corrected) frames = trackFrames(o, period);
  const beats = frames.map((f) => refine(o, f) / fps + offset);
  const n = beats.length;
  const duration = (a.channels[0]?.length ?? 0) / a.sampleRate;

  // one steady tempo? Number the beats by their spacing (a skipped beat counts two, so it does not
  // shift the rest; counting from one beat with the median gap would drift over a long track), then
  // a least-squares line through the beats near a first one
  const gap = median(beats.slice(1).map((t, i) => t - beats[i]));
  const index = [0];
  for (let i = 1; i < n; i++) index.push(index[i - 1] + Math.max(1, Math.round((beats[i] - beats[i - 1]) / gap)));
  const fit = (use: (i: number) => boolean, slope?: number) => {
    let c = 0;
    let mk = 0;
    let mt = 0;
    beats.forEach((t, i) => {
      if (!use(i)) return;
      c++;
      mk += index[i];
      mt += t;
    });
    mk /= c;
    mt /= c;
    let sxy = 0;
    let sxx = 0;
    beats.forEach((t, i) => {
      if (!use(i)) return;
      sxy += (index[i] - mk) * (t - mt);
      sxx += (index[i] - mk) ** 2;
    });
    const p = slope ?? sxy / sxx;
    return { p, t0: mt - mk * p };
  };
  const first = fit(() => true);
  const near = (i: number) => Math.abs(beats[i] - (first.t0 + index[i] * first.p)) < STEADY_TOL;
  let line = fit(near);
  // most produced music sits on a whole BPM
  const whole = 60 / Math.round(60 / line.p);
  if (Math.abs(60 / line.p - 60 / whole) < 0.05) line = fit(near, whole);
  let inside = 0;
  let sq = 0;
  beats.forEach((t, i) => {
    const r = t - (line.t0 + index[i] * line.p);
    if (Math.abs(r) < STEADY_TOL) {
      inside++;
      sq += r * r;
    }
  });
  const steady = inside >= STEADY_SHARE * n && Math.sqrt(sq / inside) < STEADY_RMS;

  // the bar start: the phase (mod 4) whose beats have the strongest kicks, and where the chords and
  // bass notes change: 4-beat windows cut at the bar line differ most from one window to the next
  // (a drum pattern that repeats every bar adds the same to every window, at any phase)
  const phaseOf = (i: number) => (((steady ? index[i] : i) % 4) + 4) % 4;
  const sound = frames.map((f, i) => {
    const to = Math.min(env.length, i + 1 < n ? frames[i + 1] : f + Math.round((gap * fps) / 2));
    const mean = new Float64Array(bands);
    for (let g = f; g < to; g++) for (let b = 0; b < bands; b++) mean[b] += levels[g * bands + b] / Math.max(1, to - f);
    return mean;
  });
  const bar = (i: number) => {
    const mean = new Float64Array(bands);
    for (let j = i; j < i + 4; j++) for (let b = 0; b < bands; b++) mean[b] += sound[j][b] / 4;
    return mean;
  };
  const kick = [0, 0, 0, 0];
  const onset = [0, 0, 0, 0];
  const change = [0, 0, 0, 0];
  const hits = [0, 0, 0, 0];
  const bars = [0, 0, 0, 0];
  frames.forEach((f, i) => {
    const k = phaseOf(i);
    kick[k] += onsetAround(low, f);
    onset[k] += onsetAround(o, f);
    hits[k]++;
    // (the last beat is cut short by the end of the track)
    if (i >= 4 && i + 4 < n) {
      const now = bar(i);
      const before = bar(i - 4);
      let d = 0;
      for (let b = 0; b < bands; b++) d += (now[b] - before[b]) ** 2;
      change[k] += d;
      bars[k]++;
    }
  });
  // each cue relative to its mean over the phases; a change too small to hear counts for little
  const cue = (x: number[], count: number[], floor = 0) => {
    const per = x.map((v, k) => v / Math.max(1, count[k]));
    const mean = per.reduce((s, v) => s + v, 0) / 4;
    return per.map((v) => (mean + floor > 0 ? v / (mean + floor) : 0));
  };
  const kicks = cue(kick, hits);
  const onsetsAt = cue(onset, hits);
  const changes = cue(change, bars, CHANGE_FLOOR);
  const score = kicks.map((v, k) => v + 0.25 * onsetsAt[k] + changes[k]);
  let down = 0;
  for (let k = 1; k < 4; k++) if (score[k] > score[down]) down = k;
  if (steady) return fixedGrid(60 / line.p, line.t0 + down * line.p, duration);
  return { beats, downbeat: down, bpm: 60 / gap, dynamic: true };
}
