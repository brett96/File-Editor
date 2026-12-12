/**
 * Track analysis for Audio Pro: tempo and beat grid, musical key (with Camelot codes for
 * harmonic mixing), loudness and peak statistics, and the data behind the waveforms (a min/max
 * pyramid for zooming, and per-band energy for frequency-coloured DJ waveforms). Pure.
 */
import { fft, frames, integratedLoudness, type AudioData } from '../studio/dsp';

const dbOf = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/** Mono at about 11 kHz (averaging decimation): plenty for onsets and pitch classes. */
export function monoDecimated(a: AudioData): { data: Float32Array; rate: number } {
  const n = frames(a);
  const factor = Math.max(1, Math.round(a.sampleRate / 11025));
  const len = Math.floor(n / factor);
  const out = new Float32Array(len);
  const k = 1 / (factor * Math.max(1, a.channels.length));
  for (const c of a.channels) {
    for (let j = 0, i = 0; j < len; j++) {
      let s = 0;
      for (let f = 0; f < factor; f++, i++) s += c[i];
      out[j] += s * k;
    }
  }
  return { data: out, rate: a.sampleRate / factor };
}

// ── tempo ────────────────────────────────────────────────────────────────

export interface TempoResult {
  bpm: number;
  /** time of the first beat of the grid, seconds */
  firstBeat: number;
  /** 0..1: how clearly the beat stands out */
  confidence: number;
}

/** Onset strength (positive spectral flux on a log-magnitude spectrogram), `fps` frames a second. */
export function onsetEnvelope(a: AudioData): { env: Float32Array; fps: number; offsetSec: number } {
  const { data, rate } = monoDecimated(a);
  const N = 512;
  const hop = 128;
  const count = Math.max(0, Math.floor((data.length - N) / hop));
  const env = new Float32Array(count);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  let prev = new Float64Array(N / 2);
  let cur = new Float64Array(N / 2);
  for (let f = 0; f < count; f++) {
    const o = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = data[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    for (let b = 1; b < N / 2; b++) {
      const m = Math.log1p(1000 * Math.hypot(re[b], im[b]));
      cur[b] = m;
      const d = m - prev[b];
      if (d > 0) flux += d;
    }
    env[f] = flux;
    [prev, cur] = [cur, prev];
  }
  // remove the slowly varying part (local mean over ~1 s), keep the peaks
  const fps = rate / hop;
  const w = Math.max(1, Math.round(fps * 0.5));
  // frame f is centred N/2 samples after its start
  const prefix = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + env[i];
  const out = new Float32Array(count);
  for (let c = 0; c < count; c++) {
    const lo = Math.max(0, c - w);
    const hi = Math.min(count, c + w + 1);
    out[c] = Math.max(0, env[c] - (prefix[hi] - prefix[lo]) / (hi - lo));
  }
  return { env: out, fps, offsetSec: N / 2 / rate };
}

/** Value of the onset envelope at a fractional frame (linear interpolation). */
const envAt = (env: Float32Array, x: number) => {
  const i = Math.floor(x);
  if (i < 0 || i + 1 >= env.length) return 0;
  return env[i] + (env[i + 1] - env[i]) * (x - i);
};

/**
 * Tempo by autocorrelation of the onset envelope (weighted towards 120 BPM, as listeners hear
 * tempo), folded into [minBpm, maxBpm), then refined to 0.01 BPM and phase-aligned with a comb
 * over the whole track.
 */
export function detectTempo(a: AudioData, minBpm = 70, maxBpm = 180): TempoResult | null {
  const { env, fps, offsetSec } = onsetEnvelope(a);
  if (env.length < fps * 4) return null;
  const minLag = Math.floor((60 * fps) / 220);
  const maxLag = Math.ceil((60 * fps) / 50);
  const acf = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    acf[lag] = s / (env.length - lag);
  }
  let bestLag = 0;
  let bestScore = 0;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    // a beat period is also reinforced at twice its lag
    const v = (acf[lag] + 0.5 * (2 * lag <= maxLag ? acf[2 * lag] : 0)) * prior;
    if (v > bestScore && acf[lag] >= acf[lag - 1] && acf[lag] >= acf[lag + 1]) {
      bestScore = v;
      bestLag = lag;
    }
  }
  if (!bestLag) return null;
  let bpm = (60 * fps) / bestLag;
  while (bpm < minBpm) bpm *= 2;
  while (bpm >= maxBpm) bpm /= 2;

  // refine: comb score over the whole track for tempos within ±3 % and 48 phases each
  const combScore = (b: number) => {
    const period = (60 * fps) / b;
    let best = -1;
    let bestPhase = 0;
    for (let p = 0; p < 48; p++) {
      const phase = (p / 48) * period;
      let s = 0;
      let count = 0;
      for (let x = phase; x < env.length; x += period) {
        s += envAt(env, x);
        count++;
      }
      s /= Math.max(1, count);
      if (s > best) {
        best = s;
        bestPhase = phase;
      }
    }
    return { score: best, phase: bestPhase };
  };
  let refined = bpm;
  let top = combScore(bpm);
  for (let d = -0.03; d <= 0.03; d += 0.0015) {
    const b = bpm * (1 + d);
    const r = combScore(b);
    if (r.score > top.score) {
      top = r;
      refined = b;
    }
  }
  // fine pass at 0.01 BPM
  const coarse = refined;
  for (let b = coarse - 0.1; b <= coarse + 0.1; b += 0.01) {
    const r = combScore(b);
    if (r.score > top.score) {
      top = r;
      refined = b;
    }
  }
  // most produced music sits on a whole BPM
  const whole = Math.round(refined);
  if (Math.abs(refined - whole) < 0.04) {
    const r = combScore(whole);
    if (r.score >= top.score * 0.98) {
      refined = whole;
      top = r;
    }
  }
  let mean = 0;
  for (let i = 0; i < env.length; i++) mean += env[i];
  mean /= env.length;
  const confidence = Math.max(0, Math.min(1, (top.score / Math.max(1e-9, mean) - 1) / 2));
  // the grid's first beat: the phase moved to the frame centre, then back by whole beats to the start
  const period = 60 / refined;
  let first = top.phase / fps + offsetSec;
  first -= Math.floor(first / period) * period;
  return { bpm: Math.round(refined * 100) / 100, firstBeat: first, confidence };
}

// ── key ──────────────────────────────────────────────────────────────────

const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
// Krumhansl–Kessler key profiles
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
/** Camelot wheel numbers by tonic pitch class. */
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

export interface KeyResult {
  /** "A minor", "E♭ major" */
  name: string;
  /** Camelot code for harmonic mixing ("8A") */
  camelot: string;
  /** Open Key notation ("1m") */
  openKey: string;
  tonic: number;
  mode: 'major' | 'minor';
  confidence: number;
}

/** 12-bin pitch-class profile of the whole track (55 Hz – 2 kHz). */
export function chroma(a: AudioData): Float64Array {
  const { data, rate } = monoDecimated(a);
  const N = 4096;
  const hop = 2048;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const binClass = new Int8Array(N / 2).fill(-1);
  for (let b = 1; b < N / 2; b++) {
    const f = (b * rate) / N;
    if (f < 55 || f > 2000) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    binClass[b] = ((Math.round(midi) % 12) + 12) % 12;
  }
  const c = new Float64Array(12);
  const frame = new Float64Array(12);
  for (let o = 0; o + N <= data.length; o += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = data[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    frame.fill(0);
    for (let b = 1; b < N / 2; b++) {
      const k = binClass[b];
      if (k >= 0) frame[k] += Math.hypot(re[b], im[b]);
    }
    // each frame counts equally (loud passages don't decide alone)
    const total = frame.reduce((x, y) => x + y, 0);
    if (total > 1e-6) for (let k = 0; k < 12; k++) c[k] += Math.sqrt(frame[k] / total);
  }
  return c;
}

function correlation(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = 12;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

export function keyFromChroma(c: ArrayLike<number>): KeyResult | null {
  if (Array.from(c).every((v) => v === 0)) return null;
  let best = { r: -2, tonic: 0, mode: 'major' as 'major' | 'minor' };
  let second = -2;
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      const prof = mode === 'major' ? MAJOR : MINOR;
      const rotated = Array.from({ length: 12 }, (_, i) => prof[(i - tonic + 12) % 12]);
      const r = correlation(c, rotated);
      if (r > best.r) {
        second = best.r;
        best = { r, tonic, mode };
      } else if (r > second) second = r;
    }
  }
  return { ...keyOf(best.tonic, best.mode), confidence: Math.max(0, Math.min(1, (best.r - second) * 5)) };
}

/** Names a key (pitch class 0 = C) in standard, Camelot and Open Key notation. */
export function keyOf(tonic: number, mode: 'major' | 'minor'): KeyResult {
  const t = ((Math.round(tonic) % 12) + 12) % 12;
  const num = mode === 'major' ? CAMELOT_MAJOR[t] : CAMELOT_MINOR[t];
  const open = ((num + 4) % 12) + 1;
  return {
    name: `${NOTE_NAMES[t]} ${mode}`,
    camelot: `${num}${mode === 'major' ? 'B' : 'A'}`,
    openKey: `${open}${mode === 'major' ? 'd' : 'm'}`,
    tonic: t,
    mode,
    confidence: 1,
  };
}

export const detectKey = (a: AudioData): KeyResult | null => keyFromChroma(chroma(a));

/** Camelot codes that mix harmonically with `code`: same, ±1 on the wheel, and the relative key. */
export function compatibleKeys(code: string): string[] {
  const m = /^(\d{1,2})([AB])$/.exec(code);
  if (!m) return [];
  const n = Number(m[1]);
  const l = m[2];
  const wrap = (x: number) => ((x - 1 + 12) % 12) + 1;
  return [`${n}${l}`, `${wrap(n - 1)}${l}`, `${wrap(n + 1)}${l}`, `${n}${l === 'A' ? 'B' : 'A'}`];
}

// ── levels ───────────────────────────────────────────────────────────────

export interface LevelStats {
  peakDb: number;
  /** inter-sample peak (4× oversampled, ITU-R BS.1770), dBTP */
  truePeakDb: number;
  rmsDb: number;
  lufs: number;
  /** largest DC offset of any channel, percent of full scale */
  dcOffsetPct: number;
  /** runs of 3+ samples at full scale (likely clipping) */
  clippedRuns: number;
  durationSec: number;
}

/** 4× oversampling FIR phases (windowed sinc, 12 taps each) for true-peak measurement. */
const TP_TAPS = 12;
const TP_PHASES: Float32Array[] = (() => {
  const out: Float32Array[] = [];
  for (let p = 1; p < 4; p++) {
    const f = new Float32Array(TP_TAPS);
    let sum = 0;
    for (let k = 0; k < TP_TAPS; k++) {
      const x = k - TP_TAPS / 2 + 1 - p / 4;
      const s = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TP_TAPS / 2 + 1));
      f[k] = s * w;
      sum += f[k];
    }
    for (let k = 0; k < TP_TAPS; k++) f[k] /= sum;
    out.push(f);
  }
  return out;
})();

export function truePeak(a: AudioData): number {
  let tp = 0;
  for (const c of a.channels) {
    let sp = 0;
    for (let i = 0; i < c.length; i++) sp = Math.max(sp, Math.abs(c[i]));
    tp = Math.max(tp, sp);
    // only the neighbourhood of large samples can hold a larger inter-sample peak
    const gate = sp * 0.6;
    const half = TP_TAPS / 2;
    for (let i = half; i < c.length - half; i++) {
      if (Math.abs(c[i]) < gate && Math.abs(c[i + 1]) < gate) continue;
      for (const f of TP_PHASES) {
        let acc = 0;
        const base = i - half + 1;
        for (let k = 0; k < TP_TAPS; k++) acc += c[base + k] * f[k];
        const v = Math.abs(acc);
        if (v > tp) tp = v;
      }
    }
  }
  return tp;
}

export function levelStats(a: AudioData): LevelStats {
  const n = frames(a);
  let peak = 0;
  let sq = 0;
  let dc = 0;
  let clipped = 0;
  for (const c of a.channels) {
    let sum = 0;
    let run = 0;
    for (let i = 0; i < n; i++) {
      const v = c[i];
      const m = Math.abs(v);
      if (m > peak) peak = m;
      sq += v * v;
      sum += v;
      if (m >= 0.99995) {
        run++;
        if (run === 3) clipped++;
      } else run = 0;
    }
    dc = Math.max(dc, Math.abs(n ? sum / n : 0));
  }
  const rms = Math.sqrt(sq / Math.max(1, n * a.channels.length));
  return {
    peakDb: dbOf(peak),
    truePeakDb: dbOf(truePeak(a)),
    rmsDb: dbOf(rms),
    lufs: integratedLoudness(a),
    dcOffsetPct: dc * 100,
    clippedRuns: clipped,
    durationSec: n / a.sampleRate,
  };
}

// ── waveform data ────────────────────────────────────────────────────────

/** One level of the min/max pyramid: `size` frames per bucket. */
export interface PeakLevel {
  size: number;
  min: Float32Array;
  max: Float32Array;
}

/**
 * Min/max pyramid of one channel: buckets of 64 frames, then ×4 per level. Drawing any zoom
 * reads the coarsest level finer than a pixel, so a one-hour file redraws in a millisecond.
 */
export function peakPyramid(c: Float32Array, base = 64): PeakLevel[] {
  const levels: PeakLevel[] = [];
  let size = base;
  let count = Math.ceil(c.length / size);
  let min = new Float32Array(count);
  let max = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    let lo = Infinity;
    let hi = -Infinity;
    const end = Math.min(c.length, (b + 1) * size);
    for (let i = b * size; i < end; i++) {
      const v = c[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo === Infinity ? 0 : lo;
    max[b] = hi === -Infinity ? 0 : hi;
  }
  levels.push({ size, min, max });
  while (count > 1) {
    const nc = Math.ceil(count / 4);
    const nmin = new Float32Array(nc);
    const nmax = new Float32Array(nc);
    for (let b = 0; b < nc; b++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = b * 4; k < Math.min(count, b * 4 + 4); k++) {
        if (min[k] < lo) lo = min[k];
        if (max[k] > hi) hi = max[k];
      }
      nmin[b] = lo;
      nmax[b] = hi;
    }
    size *= 4;
    count = nc;
    min = nmin;
    max = nmax;
    levels.push({ size, min, max });
  }
  return levels;
}

/**
 * Min/max for `pixels` columns starting at frame `start`, `spp` frames per pixel. Below the
 * pyramid's finest level the samples themselves are read.
 */
export function columnPeaks(c: Float32Array, levels: PeakLevel[], start: number, spp: number, pixels: number, outMin: Float32Array, outMax: Float32Array): void {
  let level: PeakLevel | null = null;
  for (const l of levels) if (l.size <= spp) level = l;
  for (let x = 0; x < pixels; x++) {
    const a = start + x * spp;
    const b = a + spp;
    let lo = Infinity;
    let hi = -Infinity;
    if (!level) {
      const i0 = Math.max(0, Math.floor(a));
      const i1 = Math.min(c.length, Math.max(i0 + 1, Math.ceil(b)));
      for (let i = i0; i < i1; i++) {
        const v = c[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    } else {
      const k0 = Math.max(0, Math.floor(a / level.size));
      const k1 = Math.min(level.min.length, Math.max(k0 + 1, Math.ceil(b / level.size)));
      for (let k = k0; k < k1; k++) {
        if (level.min[k] < lo) lo = level.min[k];
        if (level.max[k] > hi) hi = level.max[k];
      }
    }
    outMin[x] = lo === Infinity ? 0 : lo;
    outMax[x] = hi === -Infinity ? 0 : hi;
  }
}

/**
 * Per-bucket loudness of the lows (< 200 Hz), mids and highs (> 2.5 kHz), for frequency-
 * coloured DJ waveforms: kicks and bass show warm, hats and vocals cool. Four floats per bucket
 * (peak, low, mid, high), each 0..1.
 */
export function bandWaveform(a: AudioData, bucketsPerSecond = 150): { data: Float32Array; buckets: number; bucketSec: number } {
  const n = frames(a);
  const sr = a.sampleRate;
  const size = Math.max(1, Math.round(sr / bucketsPerSecond));
  const buckets = Math.ceil(n / size);
  const data = new Float32Array(buckets * 4);
  const kl = 1 - Math.exp((-2 * Math.PI * 200) / sr);
  const kh = 1 - Math.exp((-2 * Math.PI * 2500) / sr);
  let lp = 0;
  let lp2 = 0;
  let hpState = 0;
  const chs = a.channels;
  const inv = 1 / Math.max(1, chs.length);
  let maxPeak = 1e-9;
  let maxL = 1e-9;
  let maxM = 1e-9;
  let maxH = 1e-9;
  for (let b = 0; b < buckets; b++) {
    let pk = 0;
    let el = 0;
    let em = 0;
    let eh = 0;
    const end = Math.min(n, (b + 1) * size);
    for (let i = b * size; i < end; i++) {
      let x = 0;
      for (const c of chs) x += c[i];
      x *= inv;
      lp += (x - lp) * kl;
      lp2 += (lp - lp2) * kl; // 12 dB/oct low band
      hpState += (x - hpState) * kh;
      const high = x - hpState;
      const mid = x - lp2 - high;
      const ax = Math.abs(x);
      if (ax > pk) pk = ax;
      el += lp2 * lp2;
      em += mid * mid;
      eh += high * high;
    }
    const cnt = Math.max(1, end - b * size);
    const o = b * 4;
    data[o] = pk;
    data[o + 1] = Math.sqrt(el / cnt);
    data[o + 2] = Math.sqrt(em / cnt);
    data[o + 3] = Math.sqrt(eh / cnt);
    if (pk > maxPeak) maxPeak = pk;
    if (data[o + 1] > maxL) maxL = data[o + 1];
    if (data[o + 2] > maxM) maxM = data[o + 2];
    if (data[o + 3] > maxH) maxH = data[o + 3];
  }
  for (let b = 0; b < buckets; b++) {
    const o = b * 4;
    data[o] /= maxPeak;
    data[o + 1] /= maxL;
    data[o + 2] /= maxM;
    data[o + 3] /= maxH;
  }
  return { data, buckets, bucketSec: size / sr };
}

/** Magnitude spectrum in dB of `N` frames at `start` (mono sum), for the spectrogram. */
export function spectrumDb(a: AudioData, start: number, N: number, re: Float64Array, im: Float64Array, win: Float64Array, out: Float32Array): void {
  const n = frames(a);
  for (let i = 0; i < N; i++) {
    const j = start + i;
    let v = 0;
    if (j >= 0 && j < n) for (const c of a.channels) v += c[j];
    re[i] = v * win[i];
    im[i] = 0;
  }
  fft(re, im);
  const norm = 2 / (N * Math.max(1, a.channels.length) * 0.5);
  for (let b = 0; b < N / 2; b++) out[b] = 20 * Math.log10(Math.hypot(re[b], im[b]) * norm + 1e-12);
}
