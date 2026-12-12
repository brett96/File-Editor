/**
 * Track energy on a 1..10 scale (like Mixed In Key's energy level), for the DJ track library.
 *
 * Three things a DJ hears as "energy" are measured and blended: how loud the track is (average
 * level of the parts that are not silence), how busy it is (note and drum hits a second), and
 * how bright it is (the share of the sound that sits in the highs). A quiet, sparse, dull
 * ambient bed lands at 1-3, a mid-tempo pop or rock track around 5-6, a loud dense bright drop
 * at 8-10. Pure; one pass over the samples, well under 200 ms for four minutes of stereo.
 */
import type { AudioData } from '../studio/dsp';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp01 = (v: number, lo: number, hi: number) => clamp01((v - lo) / (hi - lo));

export interface EnergyFeatures {
  /** average level of the non-silent parts, dBFS (RMS) */
  loudnessDb: number;
  /** drum and note onsets a second */
  onsetsPerSec: number;
  /** high-frequency share of the signal: rms of the first difference over rms (about 0.03 dull .. 1+ hissy) */
  brightness: number;
}

/** The raw measurements behind `estimateEnergy` (exposed for tests and tuning). */
export function energyFeatures(a: AudioData): EnergyFeatures | null {
  const ch = a.channels;
  const n = ch.length ? ch[0].length : 0;
  const block = Math.max(64, Math.round(a.sampleRate * 0.0116));
  const nb = Math.floor(n / block);
  if (nb < 8) return null;
  const k = 1 / ch.length;
  const e = new Float32Array(nb); // block level, dB (power)
  const h = new Float32Array(nb); // block level of the first difference, dB
  let prev = 0;
  let sumP = 0;
  let sumD = 0;
  let counted = 0;
  for (let b = 0; b < nb; b++) {
    let p = 0;
    let d = 0;
    const end = (b + 1) * block;
    for (let i = b * block; i < end; i++) {
      let s = 0;
      for (let c = 0; c < ch.length; c++) s += ch[c][i];
      s *= k;
      const df = s - prev;
      prev = s;
      p += s * s;
      d += df * df;
    }
    p /= block;
    d /= block;
    e[b] = 10 * Math.log10(p + 1e-12);
    h[b] = 10 * Math.log10(d + 1e-12);
    if (e[b] > -55) {
      sumP += p;
      sumD += d;
      counted++;
    }
  }
  if (!counted) return null;
  // onsets: a block that jumps well above the few blocks before it, at most one per 58 ms
  let onsets = 0;
  let last = -10;
  for (let b = 4; b < nb; b++) {
    const lvl = (x: Float32Array) => (x[b - 1] + x[b - 2] + x[b - 3] + x[b - 4]) / 4;
    const flux = Math.max(e[b] - lvl(e), h[b] - lvl(h) - 1);
    if (flux > 5 && e[b] > -50 && b - last >= 5) {
      onsets++;
      last = b;
    }
  }
  const seconds = (nb * block) / a.sampleRate;
  return {
    loudnessDb: 10 * Math.log10(sumP / counted + 1e-12),
    onsetsPerSec: onsets / seconds,
    brightness: Math.sqrt(sumD / (sumP + 1e-20)),
  };
}

/** Energy level 1..10 (one decimal-free integer). Silence and very short clips give 1. */
export function estimateEnergy(a: AudioData): number {
  const f = energyFeatures(a);
  if (!f) return 1;
  const loud = lerp01(f.loudnessDb, -32, -9);
  const busy = lerp01(Math.log2(1 + f.onsetsPerSec), Math.log2(1.3), Math.log2(9));
  const bright = lerp01(Math.log10(Math.max(f.brightness, 1e-4)), Math.log10(0.04), Math.log10(0.6));
  const score = 0.4 * loud + 0.35 * busy + 0.25 * bright;
  return Math.max(1, Math.min(10, Math.round(1 + 9 * score)));
}
