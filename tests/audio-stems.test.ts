import { describe, expect, it } from 'vitest';
import { STEM_SCALE, separate, separateAll, type StemChunk } from '../src/core/audio/stems';

const SR = 44100;

type Stereo = [Float32Array, Float32Array];

/** Deterministic noise in -1..1. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

/** Parts of a song we know: a sung line and a bass in the centre, clicks, and a wide pad. */
function sources(seconds: number, sampleRate = SR) {
  const n = Math.round(seconds * sampleRate);
  const voice = new Float32Array(n);
  const bass = new Float32Array(n);
  const clicks = new Float32Array(n);
  const padL = new Float32Array(n);
  const padR = new Float32Array(n);
  // notes of half a second with vibrato and harmonics
  const notes = [294, 330, 392, 440, 392, 330];
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const k = Math.floor(t / 0.5);
    const tt = t - k * 0.5;
    ph += (notes[k % notes.length] * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t))) / sampleRate;
    let x = 0;
    for (let h = 1; h <= 8; h++) x += Math.sin(2 * Math.PI * h * ph) / h;
    voice[i] = 0.12 * x * Math.min(1, tt / 0.03, (0.5 - tt) / 0.03);
    bass[i] = 0.3 * Math.sin(2 * Math.PI * 55 * t);
    padL[i] = 0.05 * (Math.sin(2 * Math.PI * 523 * t) + Math.sin(2 * Math.PI * 784 * t));
    padR[i] = 0.05 * (Math.sin(2 * Math.PI * 659 * t) + Math.sin(2 * Math.PI * 988 * t));
  }
  const noise = rng(5);
  for (let s = Math.round(0.1 * sampleRate); s < n; s += Math.round(sampleRate / 4)) {
    for (let i = 0; i < 0.02 * sampleRate && s + i < n; i++) clicks[s + i] += 0.5 * noise() * Math.exp(-i / sampleRate / 0.004);
  }
  return { voice: [voice, voice] as Stereo, bass: [bass, bass] as Stereo, clicks: [clicks, clicks] as Stereo, pad: [padL, padR] as Stereo };
}

const mixOf = (...parts: Stereo[]): Stereo =>
  [0, 1].map((c) => {
    const m = new Float32Array(parts[0][c].length);
    for (const p of parts) for (let i = 0; i < m.length; i++) m[i] += p[c][i];
    return m;
  }) as Stereo;

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** How much of a source a stem holds: its projection onto the source (1 = all of it). */
const share = (stem: Stereo, src: Stereo) => (dot(stem[0], src[0]) + dot(stem[1], src[1])) / (dot(src[0], src[0]) + dot(src[1], src[1]));

/** Runs `separate`, keeping its chunks (each comes with arrays of its own) and progress reports. */
function collect(L: Float32Array, R: Float32Array, sampleRate: number, chunkFrames?: number) {
  const chunks: StemChunk[] = [];
  const progress: number[] = [];
  separate(L, R, sampleRate, (c) => chunks.push(c), (f) => progress.push(f), chunkFrames);
  return { chunks, progress };
}

describe('stem separation', () => {
  const src = sources(10);
  const mix = mixOf(src.voice, src.bass, src.clicks, src.pad);
  const stems = separateAll(mix[0], mix[1], SR);

  it('puts each part in its stem', () => {
    expect(share(stems.vocals, src.voice)).toBeGreaterThan(0.8);
    expect(share(stems.bass, src.bass)).toBeGreaterThan(0.95);
    expect(share(stems.drums, src.clicks)).toBeGreaterThan(0.9);
    expect(share(stems.instruments, src.pad)).toBeGreaterThan(0.9);
    // and little elsewhere
    expect(share(stems.drums, src.voice)).toBeLessThan(0.05);
    expect(share(stems.vocals, src.bass)).toBeLessThan(0.02);
    expect(share(stems.bass, src.clicks)).toBeLessThan(0.02);
    expect(share(stems.vocals, src.pad)).toBeLessThan(0.15);
  });

  it('adds back up to the original', () => {
    let worst = 0;
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < mix[c].length; i++) {
        const sum = stems.vocals[c][i] + stems.drums[c][i] + stems.bass[c][i] + stems.instruments[c][i];
        worst = Math.max(worst, Math.abs(sum - mix[c][i]));
      }
    }
    expect(worst).toBeLessThan(1e-5);
  });

  it('streams contiguous int16 chunks from the start, matching the float stems', () => {
    const { chunks, progress } = collect(mix[0], mix[1], SR, 5000);
    let next = 0;
    let worst = 0;
    for (const c of chunks) {
      expect(c.offset).toBe(next);
      expect(c.length).toBeGreaterThan(0);
      expect(c.length).toBeLessThanOrEqual(5000);
      expect(c.data.length).toBe(6);
      for (let k = 0; k < 6; k++) {
        expect(c.data[k].length).toBe(c.length);
        const ref = [stems.vocals, stems.drums, stems.bass][k >> 1][k & 1];
        for (let i = 0; i < c.length; i++) worst = Math.max(worst, Math.abs(c.data[k][i] - ref[c.offset + i] * STEM_SCALE));
      }
      next += c.length;
    }
    expect(next).toBe(mix[0].length);
    expect(worst).toBeLessThanOrEqual(0.5 + 1e-3);
    expect(progress.length).toBeGreaterThan(10);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThan(progress[i - 1]);
    expect(progress[progress.length - 1]).toBe(1);
  });

  it('separates a mono track (the same channel twice)', () => {
    const mono = mixOf(src.voice, src.bass, src.clicks)[0];
    const s = separateAll(mono, mono, SR);
    expect(share(s.vocals, src.voice)).toBeGreaterThan(0.9);
    expect(share(s.bass, src.bass)).toBeGreaterThan(0.95);
    expect(share(s.drums, src.clicks)).toBeGreaterThan(0.9);
    for (let i = 0; i < mono.length; i += 997) expect(s.vocals[0][i]).toBe(s.vocals[1][i]);
  });

  it('turns silence into silence, and very short audio into one chunk', () => {
    const quiet = new Float32Array(SR * 2);
    for (const c of collect(quiet, quiet, SR).chunks) for (const d of c.data) expect(d.every((v) => v === 0)).toBe(true);
    const short = collect(mix[0].slice(0, 100), mix[1].slice(0, 100), SR).chunks;
    expect(short.map((c) => [c.offset, c.length])).toEqual([[0, 100]]);
  });

  it('clips loud stems at the int16 limits instead of wrapping around', () => {
    const loud = new Float32Array(SR * 2);
    for (let i = 0; i < loud.length; i++) loud[i] = 2.5 * Math.sin((2 * Math.PI * 55 * i) / SR);
    const { chunks } = collect(loud, loud, SR);
    let top = 0;
    let bottom = 0;
    for (const c of chunks) {
      const bass = c.data[4];
      for (let i = 0; i < c.length; i++) {
        top = Math.max(top, bass[i]);
        bottom = Math.min(bottom, bass[i]);
        // past the attack, the stem has the input's sign wherever the input is loud
        const x = loud[c.offset + i];
        if (c.offset + i > SR / 2 && Math.abs(x) > 1) expect(Math.sign(bass[i])).toBe(Math.sign(x));
      }
    }
    expect(top).toBe(32767);
    expect(bottom).toBe(-32768);
  });

  it('runs well faster than real time (30 s of stereo at 48 kHz)', () => {
    const s = sources(30, 48000);
    const m = mixOf(s.voice, s.bass, s.clicks, s.pad);
    const t0 = performance.now();
    let frames = 0;
    separate(m[0], m[1], 48000, (c) => (frames += c.length));
    const seconds = (performance.now() - t0) / 1000;
    console.log(`separate: 30 s in ${seconds.toFixed(2)} s, ${(30 / seconds).toFixed(1)}× real time`);
    expect(frames).toBe(m[0].length);
    expect(30 / seconds).toBeGreaterThan(5);
  });
});
