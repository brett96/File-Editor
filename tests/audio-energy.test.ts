import { describe, expect, it } from 'vitest';
import type { AudioData } from '../src/core/studio/dsp';
import { energyFeatures, estimateEnergy } from '../src/core/audio/energy';

const SR = 44100;

/** Deterministic white noise in -1..1. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

/** `hits` a second: decaying bursts of `kind`, plus an optional steady bass tone. */
function music(seconds: number, hitsPerSec: number, amp: number, kind: 'sine' | 'noise', bass = 0, tone = 220): AudioData {
  const n = Math.round(seconds * SR);
  const l = new Float32Array(n);
  const r = rng(7);
  const period = hitsPerSec > 0 ? Math.round(SR / hitsPerSec) : n + 1;
  for (let i = 0; i < n; i++) {
    const t = (i % period) / SR;
    const env = hitsPerSec > 0 ? Math.exp(-t * 28) : 0;
    const body = kind === 'noise' ? r() : Math.sin((2 * Math.PI * tone * i) / SR);
    l[i] = amp * env * body + bass * Math.sin((2 * Math.PI * 55 * i) / SR);
  }
  return { sampleRate: SR, channels: [l, l.slice()] };
}

describe('estimateEnergy', () => {
  const quiet = music(30, 0.5, 0.05, 'sine');
  const pop = music(30, 4, 0.35, 'sine', 0.15, 330);
  const loud = music(30, 8, 0.9, 'noise', 0.35);

  it('orders quiet sparse < mid-tempo < loud busy bright', () => {
    const a = estimateEnergy(quiet);
    const b = estimateEnergy(pop);
    const c = estimateEnergy(loud);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });

  it('lands in the expected bands', () => {
    expect(estimateEnergy(quiet)).toBeLessThanOrEqual(3);
    expect(estimateEnergy(loud)).toBeGreaterThanOrEqual(8);
    const mid = estimateEnergy(pop);
    expect(mid).toBeGreaterThanOrEqual(3);
    expect(mid).toBeLessThanOrEqual(7);
  });

  it('always returns an integer from 1 to 10', () => {
    const silence: AudioData = { sampleRate: SR, channels: [new Float32Array(SR * 5)] };
    const tiny: AudioData = { sampleRate: SR, channels: [new Float32Array(100)] };
    const hot = music(10, 16, 1, 'noise', 1);
    for (const d of [silence, tiny, hot, quiet, pop, loud]) {
      const v = estimateEnergy(d);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(10);
    }
    expect(estimateEnergy(silence)).toBe(1);
    expect(estimateEnergy(hot)).toBe(10);
  });

  it('measures louder, busier and brighter signals as more of each', () => {
    const q = energyFeatures(quiet)!;
    const l = energyFeatures(loud)!;
    expect(l.loudnessDb).toBeGreaterThan(q.loudnessDb);
    expect(l.onsetsPerSec).toBeGreaterThan(q.onsetsPerSec);
    expect(l.brightness).toBeGreaterThan(q.brightness);
  });

  it('is fast enough for a four-minute stereo track', () => {
    const long = music(240, 4, 0.4, 'noise', 0.2);
    const t0 = performance.now();
    estimateEnergy(long);
    expect(performance.now() - t0).toBeLessThan(600);
  });
});
