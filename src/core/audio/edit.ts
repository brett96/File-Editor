/**
 * Audio Pro editing model: PCM in memory (32-bit float, any channel count), every edit a
 * *splice* — frames [start, start + removed) replaced by `inserted`. Cut, paste, an effect on a
 * selection, a fade: all are splices, so undo stores only the region that changed (not the
 * whole file) and history is capped by bytes, not by a step count.
 *
 * Pure (no Web Audio, no DOM): runs in the browser, in workers and in tests.
 */
import { frames, type AudioData } from '../studio/dsp';

export type { AudioData };
export { frames };

export interface Splice {
  label: string;
  start: number;
  removed: AudioData;
  inserted: AudioData;
}

export const bytesOf = (a: AudioData) => a.channels.reduce((n, c) => n + c.byteLength, 0);

export function emptyLike(a: AudioData, length = 0): AudioData {
  return { sampleRate: a.sampleRate, channels: a.channels.map(() => new Float32Array(length)) };
}

export function clampFrames(a: AudioData, s: number, e: number): [number, number] {
  const n = frames(a);
  const a0 = Math.max(0, Math.min(n, Math.round(Math.min(s, e))));
  const b0 = Math.max(a0, Math.min(n, Math.round(Math.max(s, e))));
  return [a0, b0];
}

export function slice(a: AudioData, s: number, e: number): AudioData {
  const [x, y] = clampFrames(a, s, e);
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => c.slice(x, y)) };
}

/** `b` with exactly `count` channels (mono is repeated; extra channels are folded in). */
export function matchChannels(b: AudioData, count: number): AudioData {
  if (b.channels.length === count) return b;
  if (b.channels.length === 1) return { sampleRate: b.sampleRate, channels: Array.from({ length: count }, () => b.channels[0].slice()) };
  if (count === 1) return toMono(b);
  return { sampleRate: b.sampleRate, channels: Array.from({ length: count }, (_, i) => b.channels[Math.min(i, b.channels.length - 1)].slice()) };
}

/**
 * Replaces frames [s, e) of `a` with `ins`. A different sample rate or channel layout replaces
 * the whole file (resampling, stereo → mono).
 */
export function replaceRange(a: AudioData, s: number, e: number, ins: AudioData): AudioData {
  if (ins.sampleRate !== a.sampleRate || ins.channels.length !== a.channels.length) return ins;
  const [x, y] = clampFrames(a, s, e);
  const n = frames(a);
  const len = frames(ins);
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c, i) => {
      const out = new Float32Array(n - (y - x) + len);
      out.set(c.subarray(0, x), 0);
      out.set(ins.channels[i], x);
      out.set(c.subarray(y), x + len);
      return out;
    }),
  };
}

/** Applies a splice: frames [start, start + removed) become `inserted`. */
export function applySplice(a: AudioData, sp: Splice): AudioData {
  if (sp.inserted.sampleRate !== a.sampleRate || sp.inserted.channels.length !== a.channels.length) return sp.inserted;
  return replaceRange(a, sp.start, sp.start + frames(sp.removed), sp.inserted);
}

export function invertSplice(sp: Splice): Splice {
  return { label: sp.label, start: sp.start, removed: sp.inserted, inserted: sp.removed };
}

/** Builds the splice that turns `a` into `next` over [s, e) (or the whole file when the format changes). */
export function makeSplice(label: string, a: AudioData, s: number, e: number, inserted: AudioData): Splice {
  if (inserted.sampleRate !== a.sampleRate || inserted.channels.length !== a.channels.length) {
    return { label, start: 0, removed: a, inserted };
  }
  const [x, y] = clampFrames(a, s, e);
  return { label, start: x, removed: slice(a, x, y), inserted };
}

/**
 * Undo / redo of splices, bounded by memory. The default budget leaves room for the decoded
 * files themselves; the oldest steps go first.
 */
export class EditHistory {
  private past: Splice[] = [];
  private future: Splice[] = [];
  constructor(private budgetBytes = 768 * 1024 * 1024) {}

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  get undoLabel() {
    return this.past.at(-1)?.label ?? null;
  }
  get redoLabel() {
    return this.future.at(-1)?.label ?? null;
  }
  /** the step Undo would revert (callers keep their own extras on it, such as markers) */
  peekUndo(): Splice | null {
    return this.past.at(-1) ?? null;
  }
  peekRedo(): Splice | null {
    return this.future.at(-1) ?? null;
  }

  /** Records `sp` and returns the audio after it. */
  apply(a: AudioData, sp: Splice): AudioData {
    this.past.push(sp);
    this.future = [];
    this.trim();
    return applySplice(a, sp);
  }

  undo(a: AudioData): AudioData {
    const sp = this.past.pop();
    if (!sp) return a;
    this.future.push(sp);
    return applySplice(a, invertSplice(sp));
  }

  redo(a: AudioData): AudioData {
    const sp = this.future.pop();
    if (!sp) return a;
    this.past.push(sp);
    return applySplice(a, sp);
  }

  private trim() {
    const size = (s: Splice) => bytesOf(s.removed) + bytesOf(s.inserted);
    let total = this.past.reduce((n, s) => n + size(s), 0);
    while (this.past.length > 1 && total > this.budgetBytes) total -= size(this.past.shift()!);
  }
}

// ── range operations: each takes a selection's audio and returns its replacement ──

export type FadeCurve = 'linear' | 'equal-power' | 'exponential' | 'logarithmic' | 's-curve';

/** Gain of a fade-in at t ∈ [0, 1] (a fade-out uses 1 − t). */
export function fadeGain(t: number, curve: FadeCurve): number {
  const x = Math.min(1, Math.max(0, t));
  switch (curve) {
    case 'linear':
      return x;
    case 'equal-power':
      return Math.sin((x * Math.PI) / 2);
    case 'exponential':
      // slow start, fast finish (sounds natural for fade-ins of music)
      return x * x * x;
    case 'logarithmic':
      return 1 - Math.pow(1 - x, 3);
    case 's-curve':
      return x * x * (3 - 2 * x);
  }
}

export function fade(a: AudioData, dir: 'in' | 'out', curve: FadeCurve): AudioData {
  const n = frames(a);
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) : 1;
        out[i] = c[i] * fadeGain(dir === 'in' ? t : 1 - t, curve);
      }
      return out;
    }),
  };
}

export function gain(a: AudioData, db: number): AudioData {
  const g = Math.pow(10, db / 20);
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => c.map((v) => v * g)) };
}

export function peakOf(a: AudioData): number {
  let p = 0;
  for (const c of a.channels) for (let i = 0; i < c.length; i++) {
    const v = Math.abs(c[i]);
    if (v > p) p = v;
  }
  return p;
}

/** Peak normalization to `targetDb` dBFS (each channel by the same gain unless `independent`). */
export function normalizePeak(a: AudioData, targetDb: number, independent = false): AudioData {
  const target = Math.pow(10, targetDb / 20);
  if (!independent) {
    const p = peakOf(a);
    return p > 0 ? gain(a, 20 * Math.log10(target / p)) : a;
  }
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c) => {
      let p = 0;
      for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
      const g = p > 0 ? target / p : 1;
      return c.map((v) => v * g);
    }),
  };
}

export const silence = (a: AudioData): AudioData => emptyLike(a, frames(a));

export function reverse(a: AudioData): AudioData {
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => c.slice().reverse()) };
}

/** Polarity inversion. */
export function invert(a: AudioData): AudioData {
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => c.map((v) => -v)) };
}

/** Removes a constant (DC) offset per channel. */
export function removeDc(a: AudioData): AudioData {
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c) => {
      let sum = 0;
      for (let i = 0; i < c.length; i++) sum += c[i];
      const m = c.length ? sum / c.length : 0;
      return c.map((v) => v - m);
    }),
  };
}

export function toMono(a: AudioData): AudioData {
  const n = frames(a);
  const out = new Float32Array(n);
  const k = 1 / Math.max(1, a.channels.length);
  for (const c of a.channels) for (let i = 0; i < n; i++) out[i] += c[i] * k;
  return { sampleRate: a.sampleRate, channels: [out] };
}

export function toStereo(a: AudioData): AudioData {
  if (a.channels.length === 2) return a;
  if (a.channels.length === 1) return { sampleRate: a.sampleRate, channels: [a.channels[0].slice(), a.channels[0].slice()] };
  return { sampleRate: a.sampleRate, channels: [a.channels[0].slice(), a.channels[1].slice()] };
}

export function swapChannels(a: AudioData): AudioData {
  if (a.channels.length < 2) return a;
  return { sampleRate: a.sampleRate, channels: [a.channels[1].slice(), a.channels[0].slice(), ...a.channels.slice(2).map((c) => c.slice())] };
}

/** Adds `b` on top of `a` from frame 0 (paste-mix / overdub); the result is as long as the longer. */
export function mixInto(a: AudioData, b: AudioData, bGainDb = 0): AudioData {
  const bb = matchChannels(b, a.channels.length);
  const n = Math.max(frames(a), frames(bb));
  const g = Math.pow(10, bGainDb / 20);
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c, i) => {
      const out = new Float32Array(n);
      out.set(c);
      const src = bb.channels[i];
      for (let k = 0; k < src.length; k++) out[k] += src[k] * g;
      return out;
    }),
  };
}

/** Moves a selection edge to the nearest zero crossing within `radius` frames (no click at the cut). */
export function nearestZeroCrossing(a: AudioData, at: number, radius = 2048): number {
  const n = frames(a);
  const x = Math.max(0, Math.min(n - 1, Math.round(at)));
  const v = (i: number) => a.channels.reduce((s, c) => s + c[i], 0);
  for (let d = 0; d <= radius; d++) {
    for (const i of [x - d, x + d]) {
      if (i <= 0 || i >= n) continue;
      const p = v(i - 1);
      const q = v(i);
      if (p === 0 || (p < 0) !== (q < 0)) return i;
    }
  }
  return x;
}

// ── generators ─────────────────────────────────────────────────────────

export type ToneShape = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'white-noise' | 'pink-noise';

export function generate(shape: ToneShape, sampleRate: number, channels: number, seconds: number, freq = 440, db = -12): AudioData {
  const n = Math.max(0, Math.round(seconds * sampleRate));
  const amp = Math.pow(10, db / 20);
  const out = new Float32Array(n);
  let seed = 0x1234567;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  // pink noise: Paul Kellet's economy filter
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < n; i++) {
    const ph = ((i * freq) / sampleRate) % 1;
    let v: number;
    switch (shape) {
      case 'sine':
        v = Math.sin(2 * Math.PI * ph);
        break;
      case 'square':
        v = ph < 0.5 ? 1 : -1;
        break;
      case 'sawtooth':
        v = 2 * ph - 1;
        break;
      case 'triangle':
        v = 1 - 4 * Math.abs(ph - 0.5);
        break;
      case 'white-noise':
        v = rnd();
        break;
      case 'pink-noise': {
        const w = rnd();
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        v = (b0 + b1 + b2 + w * 0.1848) * 0.25;
        break;
      }
    }
    out[i] = v * amp;
  }
  return { sampleRate, channels: Array.from({ length: channels }, (_, c) => (c === 0 ? out : out.slice())) };
}
