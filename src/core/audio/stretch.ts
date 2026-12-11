/**
 * Sample-rate conversion, varispeed, time stretching and pitch shifting. Pure.
 *
 * - Resampling is a polyphase windowed-sinc (Kaiser, 32 taps, 256 phases): flat to ~0.9 of
 *   Nyquist with > 90 dB image rejection, and low-passed when converting down so nothing aliases.
 * - Time stretching is WSOLA (waveform-similarity overlap-add): each ~46 ms grain is taken from
 *   near where it "should" come from, at the offset that best continues the previous grain, so
 *   transients and pitch survive. The same algorithm drives the DJ decks' key lock (`Wsola`).
 * - Pitch shifting = stretch by the pitch ratio, then resample back to the original length.
 */
import { frames, type AudioData } from '../studio/dsp';

// ── resampling ───────────────────────────────────────────────────────────

const TAPS = 32; // per side: 16
const PHASES = 256;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) * (x / (2 * k));
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

const tableCache = new Map<number, Float32Array>();

/** TAPS coefficients for each of PHASES fractional positions, for a cutoff (fraction of Nyquist). */
function sincTable(cutoff: number): Float32Array {
  const key = Math.round(cutoff * 10000);
  const hit = tableCache.get(key);
  if (hit) return hit;
  const beta = 8.6;
  const i0b = besselI0(beta);
  const half = TAPS / 2;
  const t = new Float32Array((PHASES + 1) * TAPS);
  for (let p = 0; p <= PHASES; p++) {
    const frac = p / PHASES;
    let sum = 0;
    for (let k = 0; k < TAPS; k++) {
      const x = k - half + 1 - frac; // distance from the sample to the output position
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
      const r = x / half;
      const w = Math.abs(r) >= 1 ? 0 : besselI0(beta * Math.sqrt(1 - r * r)) / i0b;
      const v = cutoff * sinc * w;
      t[p * TAPS + k] = v;
      sum += v;
    }
    // unity DC gain at every phase
    for (let k = 0; k < TAPS; k++) t[p * TAPS + k] /= sum;
  }
  tableCache.set(key, t);
  return t;
}

/** Resamples one channel by `ratio` (output rate / input rate) to `outLength` frames. */
function resampleChannel(src: Float32Array, ratio: number, outLength: number): Float32Array {
  const out = new Float32Array(outLength);
  const cutoff = Math.min(1, ratio) * 0.97;
  const table = sincTable(cutoff);
  const half = TAPS / 2;
  const n = src.length;
  const step = 1 / ratio;
  for (let j = 0; j < outLength; j++) {
    const pos = j * step;
    const i = Math.floor(pos);
    const frac = pos - i;
    const pf = frac * PHASES;
    const p0 = Math.floor(pf);
    const pt = pf - p0;
    const r0 = p0 * TAPS;
    const r1 = r0 + TAPS;
    let acc = 0;
    const base = i - half + 1;
    if (base >= 0 && base + TAPS <= n) {
      for (let k = 0; k < TAPS; k++) {
        const c = table[r0 + k] + (table[r1 + k] - table[r0 + k]) * pt;
        acc += src[base + k] * c;
      }
    } else {
      for (let k = 0; k < TAPS; k++) {
        const idx = base + k;
        if (idx < 0 || idx >= n) continue;
        acc += src[idx] * (table[r0 + k] + (table[r1 + k] - table[r0 + k]) * pt);
      }
    }
    out[j] = acc;
  }
  return out;
}

/** Converts to another sample rate (same duration, same pitch). */
export function resample(a: AudioData, toRate: number): AudioData {
  if (toRate === a.sampleRate) return a;
  const ratio = toRate / a.sampleRate;
  const len = Math.max(1, Math.round(frames(a) * ratio));
  return { sampleRate: toRate, channels: a.channels.map((c) => resampleChannel(c, ratio, len)) };
}

/**
 * Varispeed, like a turntable's pitch fader: `speed` 1.1 plays 10 % faster and higher.
 * Keeps the sample rate.
 */
export function varispeed(a: AudioData, speed: number): AudioData {
  if (speed === 1) return a;
  const ratio = 1 / speed;
  const len = Math.max(1, Math.round(frames(a) * ratio));
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => resampleChannel(c, ratio, len)) };
}

// ── WSOLA ────────────────────────────────────────────────────────────────

export interface WsolaParams {
  /** grain length in frames (even) */
  grain: number;
  /** how far (frames) a grain may move to line up with the previous one */
  tolerance: number;
}

export function wsolaParams(sampleRate: number): WsolaParams {
  const grain = 2 * Math.round((0.046 * sampleRate) / 2);
  return { grain, tolerance: Math.round(grain / 6) };
}

const hannCache = new Map<number, Float32Array>();
function hann(n: number): Float32Array {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float32Array(n);
    // periodic Hann: copies at 50 % overlap sum to exactly 1
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    hannCache.set(n, w);
  }
  return w;
}

/**
 * Finds the start (near `nominal`) whose first half-grain best matches `ref` (the natural
 * continuation of the previous grain). Coarse search on every 4th offset with a decimated
 * correlation, then a fine search around the winner: ~20 k multiply-adds per grain.
 */
export function bestOffset(read: (i: number) => number, ref: Float32Array, nominal: number, tolerance: number): number {
  const L = ref.length;
  const score = (start: number, dec: number) => {
    let s = 0;
    for (let i = 0; i < L; i += dec) s += read(start + i) * ref[i];
    return s;
  };
  let best = nominal;
  let bestS = -Infinity;
  for (let d = -tolerance; d <= tolerance; d += 4) {
    const v = score(nominal + d, 8);
    if (v > bestS) {
      bestS = v;
      best = nominal + d;
    }
  }
  const coarse = best;
  bestS = -Infinity;
  for (let d = -4; d <= 4; d++) {
    const v = score(coarse + d, 2);
    if (v > bestS) {
      bestS = v;
      best = coarse + d;
    }
  }
  return best;
}

/** Changes duration without changing pitch: `tempo` 1.25 plays 25 % faster (80 % as long). */
export function timeStretch(a: AudioData, tempo: number): AudioData {
  const n = frames(a);
  if (Math.abs(tempo - 1) < 1e-6 || n === 0) return a;
  const { grain: N, tolerance } = wsolaParams(a.sampleRate);
  const Hs = N / 2;
  const Ha = Hs * tempo;
  const outLen = Math.max(1, Math.round(n / tempo));
  const win = hann(N);
  const out = a.channels.map(() => new Float32Array(outLen + N));
  // similarity is judged on the sum of channels
  const mono = new Float32Array(n);
  for (const c of a.channels) for (let i = 0; i < n; i++) mono[i] += c[i];
  const read = (i: number) => (i >= 0 && i < n ? mono[i] : 0);
  const ref = new Float32Array(Hs);
  let prev = 0;
  for (let k = 0; k * Hs < outLen; k++) {
    const nominal = Math.round(k * Ha);
    let pos = nominal;
    if (k > 0) {
      for (let i = 0; i < Hs; i++) ref[i] = read(prev + Hs + i);
      pos = bestOffset(read, ref, nominal, tolerance);
    }
    const o = k * Hs;
    for (let c = 0; c < a.channels.length; c++) {
      const src = a.channels[c];
      const dst = out[c];
      for (let i = 0; i < N; i++) {
        const si = pos + i;
        if (si >= 0 && si < n) dst[o + i] += src[si] * win[i];
      }
    }
    prev = pos;
  }
  // the first half-grain had no partner: restore its level
  for (const c of out) for (let i = 0; i < Hs; i++) c[i] /= Math.max(1e-3, win[i]);
  return { sampleRate: a.sampleRate, channels: out.map((c) => c.slice(0, outLen)) };
}

/** Changes pitch by `semitones` without changing duration. */
export function pitchShift(a: AudioData, semitones: number): AudioData {
  if (Math.abs(semitones) < 1e-6) return a;
  const ratio = Math.pow(2, semitones / 12);
  const stretched = timeStretch(a, 1 / ratio); // longer by the ratio…
  const n = frames(a);
  // …then played faster by the ratio, back to the original length
  return { sampleRate: a.sampleRate, channels: stretched.channels.map((c) => resampleChannel(c, 1 / ratio, n)) };
}

/**
 * Streaming WSOLA for real-time key lock: produces output in arbitrary block sizes while the
 * caller moves the read position at any rate (including changing it every block). Reads
 * through a callback so the deck can wrap loops. Two channels.
 */
export class Wsola {
  readonly N: number;
  readonly Hs: number;
  readonly tolerance: number;
  private win: Float32Array;
  private olaL: Float32Array;
  private olaR: Float32Array;
  /** samples of the OLA buffer ready to output */
  private ready = 0;
  /** output samples made but not given out yet (the current grain's rest) */
  get buffered(): number {
    return this.ready;
  }
  private prev = -1;
  private ref: Float32Array;

  constructor(sampleRate: number) {
    const p = wsolaParams(sampleRate);
    this.N = p.grain;
    this.Hs = p.grain / 2;
    this.tolerance = p.tolerance;
    this.win = hann(this.N);
    this.olaL = new Float32Array(this.N * 2);
    this.olaR = new Float32Array(this.N * 2);
    this.ref = new Float32Array(this.Hs);
  }

  reset() {
    this.olaL.fill(0);
    this.olaR.fill(0);
    this.ready = 0;
    this.prev = -1;
  }

  /**
   * Fills out[offset, offset+count). `next()` returns where the next grain nominally starts
   * (and advances the caller's position by one analysis hop); `readL` / `readR` read the source.
   */
  render(outL: Float32Array, outR: Float32Array, offset: number, count: number, next: () => number, readL: (i: number) => number, readR: (i: number) => number, mono: (i: number) => number) {
    let written = 0;
    while (written < count) {
      if (this.ready === 0) this.grain(next(), readL, readR, mono);
      const take = Math.min(this.ready, count - written);
      outL.set(this.olaL.subarray(0, take), offset + written);
      outR.set(this.olaR.subarray(0, take), offset + written);
      // shift the overlap buffer
      this.olaL.copyWithin(0, take);
      this.olaR.copyWithin(0, take);
      this.olaL.fill(0, this.olaL.length - take);
      this.olaR.fill(0, this.olaR.length - take);
      this.ready -= take;
      written += take;
    }
  }

  private grain(nominal: number, readL: (i: number) => number, readR: (i: number) => number, mono: (i: number) => number) {
    const { N, Hs, win } = this;
    let pos = Math.round(nominal);
    if (this.prev >= 0) {
      for (let i = 0; i < Hs; i++) this.ref[i] = mono(this.prev + Hs + i);
      pos = bestOffset(mono, this.ref, pos, this.tolerance);
    }
    for (let i = 0; i < N; i++) {
      this.olaL[i] += readL(pos + i) * win[i];
      this.olaR[i] += readR(pos + i) * win[i];
    }
    this.prev = pos;
    this.ready = Hs;
  }
}
