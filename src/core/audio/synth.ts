/**
 * Synthesis building blocks for Audio Pro's built-in beats and sounds: band-limited oscillators,
 * a state-variable filter that can move every sample, a vowel (formant) filter, noise, envelopes,
 * saturation, an algorithmic reverb and an echo — written as plain sample loops.
 *
 * Pure (no Web Audio) and deterministic (noise comes from a seeded generator), so a sound renders
 * the same in a worker, in a test and in an exported file, and a beat edited while it plays
 * re-renders identically except where it was changed.
 */
import type { AudioData } from '../studio/dsp';

export const TAU = Math.PI * 2;

/** MIDI note → Hz (69 = A4 = 440 Hz). */
export const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const dbGain = (db: number) => Math.pow(10, db / 20);
export const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const noteName = (m: number) => NOTE_NAMES[((Math.round(m) % 12) + 12) % 12];
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** A seeded pseudo-random generator (mulberry32): 0 ≤ r() < 1. */
export function rng(seed: number): () => number {
  let a = Math.imul(Math.floor(seed) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** PolyBLEP: the correction that removes most of the aliasing of a hard edge. */
function blep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** An oscillator; call one shape per sample with dt = frequency / sample rate. */
export class Osc {
  constructor(public phase = 0) {}
  private adv(dt: number): number {
    const p = this.phase;
    let q = p + dt;
    if (q >= 1) q -= Math.floor(q);
    this.phase = q;
    return p;
  }
  sine(dt: number): number {
    return Math.sin(TAU * this.adv(dt));
  }
  /** band-limited sawtooth */
  saw(dt: number): number {
    const p = this.adv(dt);
    return 2 * p - 1 - blep(p, dt);
  }
  /** band-limited pulse (width 0.5 = square) */
  square(dt: number, width = 0.5): number {
    const p = this.adv(dt);
    let v = p < width ? 1 : -1;
    v += blep(p, dt);
    let q = p - width;
    if (q < 0) q += 1;
    return v - blep(q, dt);
  }
  tri(dt: number): number {
    const p = this.adv(dt);
    return 1 - 4 * Math.abs(p - 0.5);
  }
}

/**
 * State-variable filter (Simper's trapezoidal SVF): stays stable while its cutoff moves every
 * sample, which wobble basses and sweeps need. One run() gives low-, band- and high-pass at once.
 */
export class Svf {
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 1;
  private a2 = 0;
  private a3 = 0;
  private k = Math.SQRT2;
  lp = 0;
  /** band-pass, peak gain 1 */
  bp = 0;
  hp = 0;
  /** q: 0.5 (soft) … 20 (ringing) */
  set(hz: number, q: number, sr: number): this {
    const g = Math.tan((Math.PI * clamp(hz, 4, sr * 0.49)) / sr);
    this.k = 1 / Math.max(0.05, q);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }
  run(v0: number): number {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2;
    this.bp = this.k * v1;
    this.hp = v0 - this.k * v1 - v2;
    return v2;
  }
}

/** One-pole low-pass (and its high-pass complement). */
export class OnePole {
  y = 0;
  private a = 1;
  set(hz: number, sr: number): this {
    this.a = 1 - Math.exp((-TAU * hz) / sr);
    return this;
  }
  lp(x: number): number {
    return (this.y += this.a * (x - this.y));
  }
  hp(x: number): number {
    return x - this.lp(x);
  }
}

/** White, pink and brown noise from a seeded generator. */
export class Noise {
  readonly r: () => number;
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private br = 0;
  constructor(seed: number) {
    this.r = rng(seed);
  }
  white(): number {
    return this.r() * 2 - 1;
  }
  /** Paul Kellet's economy pink filter */
  pink(): number {
    const w = this.white();
    this.b0 = 0.99765 * this.b0 + w * 0.099046;
    this.b1 = 0.963 * this.b1 + w * 0.2965164;
    this.b2 = 0.57 * this.b2 + w * 1.0526913;
    return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.22;
  }
  brown(): number {
    this.br = (this.br + 0.02 * this.white()) / 1.02;
    return this.br * 3.5;
  }
}

/** Saturation: tanh scaled so that full scale stays full scale; more drive, more grit. */
export function sat(x: number, drive: number): number {
  if (drive <= 0.05) return x;
  return Math.tanh(x * drive) / Math.tanh(drive);
}

/** Bit reduction to `bits` bits. */
export function crush(x: number, bits: number): number {
  const q = Math.pow(2, bits - 1);
  return Math.round(x * q) / q;
}

/** Linear attack, then exponential decay (time constant tau), in seconds. */
export function ad(t: number, attack: number, tau: number): number {
  if (t < 0) return 0;
  if (t < attack) return t / attack;
  return Math.exp(-(t - attack) / tau);
}

export type LfoShape = 'sine' | 'tri' | 'saw' | 'square';

/** 0…1 over a phase: sine and triangle rise and fall (the classic wub), saw opens at once then closes, square gates. */
export function lfoValue(shape: LfoShape, phase: number): number {
  const p = phase - Math.floor(phase);
  switch (shape) {
    case 'sine':
      return 0.5 - 0.5 * Math.cos(TAU * p);
    case 'tri':
      return 1 - Math.abs(2 * p - 1);
    case 'saw':
      return 1 - p;
    case 'square':
      return p < 0.5 ? 1 : 0;
  }
}

/** Vowel formants, dark to bright: u, o, a, e, i — [Hz, gain] for the first three. */
const VOWELS: [number, number][][] = [
  [[350, 1], [600, 0.5], [2700, 0.16]],
  [[420, 1], [820, 0.6], [2600, 0.2]],
  [[720, 1], [1150, 0.62], [2700, 0.3]],
  [[460, 1], [1800, 0.5], [2600, 0.3]],
  [[300, 1], [2200, 0.45], [3000, 0.3]],
];

/** Three band-passes at a vowel's formants: a buzz through it "talks" (growls, robots, yoi). */
export class Formant {
  private f = [new Svf(), new Svf(), new Svf()];
  private g = [1, 0.5, 0.2];
  /** pos: 0 = u, 1 = o, 2 = a, 3 = e, 4 = i (in between: a blend) */
  set(pos: number, sr: number, q = 7): this {
    const p = clamp(pos, 0, 4);
    const i = Math.min(3, Math.floor(p));
    const t = p - i;
    for (let k = 0; k < 3; k++) {
      const a = VOWELS[i][k];
      const b = VOWELS[i + 1][k];
      this.g[k] = a[1] + (b[1] - a[1]) * t;
      this.f[k].set(a[0] * Math.pow(b[0] / a[0], t), q * (k === 0 ? 0.8 : 1.25), sr);
    }
    return this;
  }
  run(x: number): number {
    let y = 0;
    for (let k = 0; k < 3; k++) {
      this.f[k].run(x);
      y += this.f[k].bp * this.g[k];
    }
    return y;
  }
}

// ── buffers ──

export const frameCount = (seconds: number, sr: number) => Math.max(1, Math.round(seconds * sr));

/** Adds `src × gain` into `dst` from frame `at`. */
export function addInto(dst: Float32Array, src: Float32Array, at: number, gain = 1) {
  const end = Math.min(src.length, dst.length - at);
  for (let i = Math.max(0, -at); i < end; i++) dst[at + i] += src[i] * gain;
}

/** Equal-power pan gains for −1 (left) … 1 (right); 1 each at the centre. */
export function panGains(pan: number): [number, number] {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(a) * Math.SQRT2, Math.sin(a) * Math.SQRT2];
}

/** Folds everything past `len` back onto the start: what the loop sounds like playing forever. */
export function foldLoop(ch: Float32Array, len: number): Float32Array {
  const out = new Float32Array(len);
  out.set(ch.subarray(0, Math.min(len, ch.length)));
  for (let i = len; i < ch.length; i++) out[i % len] += ch[i];
  return out;
}

/**
 * Makes a sound rendered `len + fade` frames long loop over `len` without a seam: its overrun
 * cross-fades (equal power) into the start. For noise beds and pads, whose start and end differ.
 */
export function crossfadeLoop(ch: Float32Array, len: number, fade: number): Float32Array {
  const out = ch.slice(0, len);
  const n = Math.min(fade, ch.length - len, len);
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * (Math.PI / 2);
    out[i] = out[i] * Math.sin(t) + ch[len + i] * Math.cos(t);
  }
  return out;
}

export function peakOf(chs: Float32Array[]): number {
  let p = 0;
  for (const c of chs) {
    for (let i = 0; i < c.length; i++) {
      const v = c[i] < 0 ? -c[i] : c[i];
      if (v > p) p = v;
    }
  }
  return p;
}

/** Scales to the peak level `db` (dBFS). Silence stays silent. */
export function normalize(chs: Float32Array[], db: number): void {
  const p = peakOf(chs);
  if (p < 1e-9) return;
  const g = dbGain(db) / p;
  for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= g;
}

/** One past the last sample louder than `floor` in any channel (0 for silence). */
export function audibleEnd(chs: Float32Array[], floor: number): number {
  let end = 0;
  for (const c of chs) {
    for (let i = c.length - 1; i >= end; i--) {
      if (c[i] > floor || c[i] < -floor) {
        end = i + 1;
        break;
      }
    }
  }
  return end;
}

/** Short fades at the ends (no click where a one-shot starts or is cut). */
export function fadeEnds(ch: Float32Array, sr: number, inMs: number, outMs: number): void {
  const a = Math.min(ch.length, Math.round((inMs / 1000) * sr));
  const b = Math.min(ch.length, Math.round((outMs / 1000) * sr));
  for (let i = 0; i < a; i++) ch[i] *= i / a;
  for (let i = 0; i < b; i++) ch[ch.length - 1 - i] *= i / b;
}

export function toData(chs: Float32Array[], sr: number): AudioData {
  return { sampleRate: sr, channels: chs.length === 1 ? [chs[0], chs[0].slice()] : chs };
}

/** A gentle soft clip: unchanged up to 0.7, then rounds off towards 1. */
export function softClip(x: number): number {
  const a = x < 0 ? -x : x;
  if (a <= 0.7) return x;
  const y = 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3);
  return x < 0 ? -y : y;
}

// ── effects ──

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];

class Comb {
  private buf: Float32Array;
  private i = 0;
  private store = 0;
  constructor(n: number) {
    this.buf = new Float32Array(Math.max(1, n));
  }
  run(x: number, fb: number, damp: number): number {
    const y = this.buf[this.i];
    this.store = y * (1 - damp) + this.store * damp;
    this.buf[this.i] = x + this.store * fb;
    if (++this.i >= this.buf.length) this.i = 0;
    return y;
  }
}

class Allpass {
  private buf: Float32Array;
  private i = 0;
  constructor(n: number) {
    this.buf = new Float32Array(Math.max(1, n));
  }
  run(x: number): number {
    const b = this.buf[this.i];
    this.buf[this.i] = x + b * 0.5;
    if (++this.i >= this.buf.length) this.i = 0;
    return b - x;
  }
}

/**
 * Freeverb-style stereo reverb (8 damped combs + 4 all-passes per side). Returns new channels
 * `tail` seconds longer than the input.
 */
export function reverb(chs: Float32Array[], sr: number, o: { size: number; damp: number; wet: number; dry?: number; width?: number; tail?: number }): [Float32Array, Float32Array] {
  const inL = chs[0];
  const inR = chs[1] ?? chs[0];
  const n = inL.length;
  const total = n + Math.round((o.tail ?? 2) * sr);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const scale = sr / 44100;
  const combsL = COMBS.map((c) => new Comb(Math.round(c * scale)));
  const combsR = COMBS.map((c) => new Comb(Math.round((c + 23) * scale)));
  const apL = ALLPASSES.map((c) => new Allpass(Math.round(c * scale)));
  const apR = ALLPASSES.map((c) => new Allpass(Math.round((c + 23) * scale)));
  const fb = 0.7 + clamp(o.size, 0, 1) * 0.28;
  const damp = clamp(o.damp, 0, 1) * 0.4;
  const width = o.width ?? 1;
  const wet1 = o.wet * 3 * (width / 2 + 0.5);
  const wet2 = o.wet * 3 * ((1 - width) / 2);
  const dry = o.dry ?? 1;
  for (let i = 0; i < total; i++) {
    const xl = i < n ? inL[i] : 0;
    const xr = i < n ? inR[i] : 0;
    const input = (xl + xr) * 0.015;
    let ol = 0;
    let or = 0;
    for (let k = 0; k < 8; k++) {
      ol += combsL[k].run(input, fb, damp);
      or += combsR[k].run(input, fb, damp);
    }
    for (let k = 0; k < 4; k++) {
      ol = apL[k].run(ol);
      or = apR[k].run(or);
    }
    L[i] = ol * wet1 + or * wet2 + xl * dry;
    R[i] = or * wet1 + ol * wet2 + xr * dry;
  }
  return [L, R];
}

/**
 * Feedback echo, darker with every repeat; `pingpong` bounces the repeats between the sides.
 * Returns new channels long enough for the echoes to die away (at most 8 s more).
 */
export function echo(chs: Float32Array[], sr: number, o: { time: number; feedback: number; wet: number; pingpong?: boolean; tone?: number }): [Float32Array, Float32Array] {
  const inL = chs[0];
  const inR = chs[1] ?? chs[0];
  const n = inL.length;
  const fb = clamp(o.feedback, 0, 0.95);
  const repeats = fb > 0.001 ? Math.ceil(Math.log(0.001) / Math.log(fb)) : 1;
  const total = n + Math.round(Math.min(8, o.time * (repeats + 1)) * sr);
  const d = Math.max(1, Math.round(o.time * sr));
  const bufL = new Float32Array(d);
  const bufR = new Float32Array(d);
  const toneL = new OnePole().set(o.tone ?? 5000, sr);
  const toneR = new OnePole().set(o.tone ?? 5000, sr);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  let j = 0;
  for (let i = 0; i < total; i++) {
    const xl = i < n ? inL[i] : 0;
    const xr = i < n ? inR[i] : 0;
    const dl = bufL[j];
    const dr = bufR[j];
    if (o.pingpong) {
      bufL[j] = (xl + xr) * 0.5 + toneR.lp(dr) * fb;
      bufR[j] = toneL.lp(dl) * fb;
    } else {
      bufL[j] = xl + toneL.lp(dl) * fb;
      bufR[j] = xr + toneR.lp(dr) * fb;
    }
    if (++j >= d) j = 0;
    L[i] = xl + dl * o.wet;
    R[i] = xr + dr * o.wet;
  }
  return [L, R];
}
