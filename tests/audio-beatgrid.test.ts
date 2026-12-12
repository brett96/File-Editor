import { describe, expect, it } from 'vitest';
import type { AudioData } from '../src/core/studio/dsp';
import {
  barPhase,
  beatAt,
  bpmAt,
  fixedGrid,
  scaleGrid,
  setDownbeatAt,
  shiftGrid,
  snapTime,
  timeAt,
  trackBeats,
  type BeatGrid,
} from '../src/core/audio/beatgrid';

const SR = 44100;

/** Deterministic noise in -1..1. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

interface Hit {
  t: number;
  kind: 'kick' | 'snare' | 'hat';
  amp?: number;
}

/** Renders drum hits over a quiet held chord (so it is not clicks over silence). */
function render(hits: Hit[], seconds: number, channels = 2, sr = SR): AudioData {
  const n = Math.round(seconds * sr);
  const c = new Float32Array(n);
  const noise = rng(3);
  for (const { t, kind, amp = 1 } of hits) {
    const s = Math.round(t * sr);
    if (kind === 'kick') {
      // a pitch drop from 140 to 50 Hz
      let ph = 0;
      for (let i = 0; i < 0.3 * sr && s + i < n; i++) {
        const tt = i / sr;
        ph += (50 + 90 * Math.exp(-tt / 0.03)) / sr;
        c[s + i] += amp * 0.8 * Math.sin(2 * Math.PI * ph) * Math.exp(-tt / 0.08);
      }
    } else if (kind === 'snare') {
      let lp = 0;
      for (let i = 0; i < 0.2 * sr && s + i < n; i++) {
        const tt = i / sr;
        lp += (noise() - lp) * 0.5;
        c[s + i] += amp * 0.35 * (lp * Math.exp(-tt / 0.06) + 0.5 * Math.sin(2 * Math.PI * 190 * tt) * Math.exp(-tt / 0.04));
      }
    } else {
      let prev = 0;
      let hp = 0;
      for (let i = 0; i < 0.05 * sr && s + i < n; i++) {
        const x = noise();
        hp = 0.7 * (hp + x - prev);
        prev = x;
        c[s + i] += amp * 0.15 * hp * Math.exp(-i / sr / 0.015);
      }
    }
  }
  for (let i = 0; i < n; i++) c[i] += 0.03 * Math.sin((2 * Math.PI * 220 * i) / sr) + 0.02 * Math.sin((2 * Math.PI * 330 * i) / sr);
  return { sampleRate: sr, channels: Array.from({ length: channels }, (_, k) => (k ? c.slice() : c)) };
}

/** A kick on every beat (louder on bar starts: beats 0, 4, 8…) and a hi-hat between beats. */
const fourOnTheFloor = (beats: number[]): Hit[] =>
  beats.flatMap((t, k) => [
    { t, kind: 'kick' as const, amp: k % 4 === 0 ? 1 : 0.55 },
    ...(k + 1 < beats.length ? [{ t: (t + beats[k + 1]) / 2, kind: 'hat' as const }] : []),
  ]);

/** A rock beat: kick on 1 and 3, snare on 2 and 4, hi-hats on every eighth note. */
const rockBeat = (beats: number[]): Hit[] =>
  beats.flatMap((t, k) => [
    { t, kind: k % 2 ? ('snare' as const) : ('kick' as const) },
    { t, kind: 'hat' as const, amp: 0.6 },
    ...(k + 1 < beats.length ? [{ t: (t + beats[k + 1]) / 2, kind: 'hat' as const, amp: 0.6 }] : []),
  ]);

/** Beat times following a tempo curve, from `first` to the end. */
function beatTimes(bpm: (t: number) => number, seconds: number, first = 0.5): number[] {
  const out: number[] = [];
  for (let t = first; t < seconds - 0.3; t += 60 / bpm(t)) out.push(t);
  return out;
}

/** The worst distance (s) from a true beat to the grid's nearest beat. */
function worstError(g: BeatGrid, truth: number[]): number {
  let worst = 0;
  for (const t of truth) worst = Math.max(worst, Math.abs(timeAt(g, Math.round(beatAt(g, t))) - t));
  return worst;
}

/** Which beat of its bar (0–3) the grid beat nearest t is. */
const beatOfBar = (g: BeatGrid, t: number) => (((Math.round(beatAt(g, t)) - g.downbeat) % 4) + 4) % 4;

const expectNear = (value: number, want: number, tolerance: number) => expect(Math.abs(value - want)).toBeLessThan(tolerance);

describe('trackBeats', () => {
  it('gives a steady track an exactly steady grid, on the beat, with the bar start on the accent', () => {
    const truth = beatTimes(() => 128, 30, 0.37);
    const g = trackBeats(render(fourOnTheFloor(truth), 30))!;
    expect(g.dynamic).toBe(false);
    expect(g.bpm).toBeCloseTo(128, 6);
    for (let i = 1; i < g.beats.length; i++) expect(g.beats[i] - g.beats[i - 1]).toBeCloseTo(60 / 128, 9);
    expect(worstError(g, truth)).toBeLessThan(0.01);
    // truth[0] is accented, so it starts a bar
    expect(beatOfBar(g, truth[0])).toBe(0);
    expect(beatOfBar(g, truth[1])).toBe(1);
    expect(g.beats[0]).toBeGreaterThanOrEqual(0);
    expect(g.beats[g.beats.length - 1]).toBeLessThanOrEqual(30);
  });

  it('follows a tempo ramp (120 → 140 BPM)', () => {
    const truth = beatTimes((t) => 120 + (20 * t) / 30, 30, 0.42);
    const g = trackBeats(render(fourOnTheFloor(truth), 30))!;
    expect(g.dynamic).toBe(true);
    expect(worstError(g, truth)).toBeLessThan(0.015);
    expectNear(bpmAt(g, 5), 123.3, 1.5);
    expectNear(bpmAt(g, 25), 136.7, 1.5);
  });

  it('follows a tempo step (a slow intro jumping to a fast march, 90 → 150 BPM)', () => {
    const truth = beatTimes((t) => (t < 15 ? 90 : 150), 30, 0.3);
    const g = trackBeats(render(fourOnTheFloor(truth), 30))!;
    expect(g.dynamic).toBe(true);
    expect(worstError(g, truth)).toBeLessThan(0.015);
    expectNear(bpmAt(g, 7), 90, 1.5);
    expectNear(bpmAt(g, 23), 150, 1.5);
  });

  it("follows a live drummer's drift and looseness", () => {
    const loose = rng(11);
    const truth = beatTimes((t) => 121 + 3 * Math.sin((2 * Math.PI * t) / 25), 40, 0.4).map((t) => t + loose() * 0.008);
    const g = trackBeats(render(fourOnTheFloor(truth), 40))!;
    expect(g.dynamic).toBe(true);
    expect(worstError(g, truth)).toBeLessThan(0.015);
  });

  it('counts rock beats at the right tempo, not double or half, across 70–180 BPM', () => {
    for (const bpm of [72, 85, 100, 120, 140, 160, 175]) {
      const truth = beatTimes(() => bpm, 20, 0.25);
      const g = trackBeats(render(rockBeat(truth), 20, 1))!;
      expect({ bpm, got: Math.round(g.bpm * 10) / 10 }).toEqual({ bpm, got: bpm });
      expect(g.dynamic).toBe(false);
      expect(worstError(g, truth)).toBeLessThan(0.01);
    }
  });

  it('respects a tempo range', () => {
    const truth = beatTimes(() => 150, 20, 0.25);
    const g = trackBeats(render(rockBeat(truth), 20, 1), { minBpm: 60, maxBpm: 100 })!;
    expect(g.bpm).toBeCloseTo(75, 1);
  });

  it('gives no grid for silence or very short audio', () => {
    expect(trackBeats({ sampleRate: SR, channels: [new Float32Array(SR * 10)] })).toBeNull();
    expect(trackBeats(render(fourOnTheFloor([0.1, 0.6, 1.1]), 2))).toBeNull();
  });

  it('keeps a 10-minute track exactly steady, in a couple of seconds', () => {
    // 22.05 kHz analyses the same as 44.1 kHz (both decimate to ~11 kHz), with half the memory
    const truth = beatTimes(() => 124, 600, 0.2);
    const a = render(fourOnTheFloor(truth), 600, 1, 22050);
    const t0 = performance.now();
    const g = trackBeats(a)!;
    const ms = performance.now() - t0;
    console.log(`trackBeats: 10 min in ${ms.toFixed(0)} ms`);
    expect(g.dynamic).toBe(false);
    expect(g.bpm).toBe(124);
    expect(worstError(g, truth)).toBeLessThan(0.01);
    expect(ms).toBeLessThan(10000);
  });
});

describe('beat grid queries', () => {
  // an uneven grid: gaps 0.5, 0.6, 0.4, 0.5, 0.7
  const g: BeatGrid = { beats: [1, 1.5, 2.1, 2.5, 3, 3.7], downbeat: 1, bpm: 120, dynamic: true };

  it('beatAt and timeAt are inverses, inside and beyond the beats', () => {
    for (const x of [-3.25, -0.5, 0, 0.3, 1, 2.5, 4.99, 5, 6.5]) expect(beatAt(g, timeAt(g, x))).toBeCloseTo(x, 9);
    for (const t of [-1, 0, 1.2, 2.1, 3.69, 3.7, 9]) expect(timeAt(g, beatAt(g, t))).toBeCloseTo(t, 9);
    expect(beatAt(g, 1.8)).toBeCloseTo(1.5, 9);
    // beyond the ends, the edge tempo continues: the first four gaps average 0.5 s, the last four 0.55 s
    expect(timeAt(g, -1)).toBeCloseTo(0.5, 9);
    expect(timeAt(g, 6)).toBeCloseTo(4.25, 9);
  });

  it('bpmAt reads the local tempo', () => {
    const f = fixedGrid(125, 0.2, 60);
    for (const t of [0, 10.3, 59]) expect(bpmAt(f, t)).toBeCloseTo(125, 6);
    // 2.3 s is beat 2.5; beats 0.5 and 4.5 are at 1.25 s and 3.35 s
    expect(bpmAt(g, 2.3)).toBeCloseTo(240 / (3.35 - 1.25), 6);
  });

  it('snaps to beats, beat subdivisions and bars (aligned to the downbeat)', () => {
    const f = fixedGrid(120, 0.5, 30); // beats every 0.5 s from 0; bars start at 0.5, 2.5, 4.5…
    expect(f.beats[f.downbeat]).toBeCloseTo(0.5, 9);
    expect(snapTime(f, 1.2, 1, 'round')).toBeCloseTo(1, 9);
    expect(snapTime(f, 1.2, 1, 'floor')).toBeCloseTo(1, 9);
    expect(snapTime(f, 1.2, 1, 'ceil')).toBeCloseTo(1.5, 9);
    expect(snapTime(f, 1.2, 0.5, 'round')).toBeCloseTo(1.25, 9);
    expect(snapTime(f, 1.2, 4, 'round')).toBeCloseTo(0.5, 9);
    expect(snapTime(f, 1.6, 4, 'round')).toBeCloseTo(2.5, 9);
    expect(snapTime(f, 1.6, 4, 'floor')).toBeCloseTo(0.5, 9);
    expect(snapTime(f, 0.2, 4, 'floor')).toBeCloseTo(-1.5, 9);
    // a time on a line stays there
    for (const mode of ['round', 'floor', 'ceil'] as const) {
      expect(snapTime(f, 2.5, 4, mode)).toBeCloseTo(2.5, 9);
      expect(snapTime(f, 1.5, 1, mode)).toBeCloseTo(1.5, 9);
    }
    // on an uneven grid a half beat is halfway between its beats
    expect(snapTime(g, 1.82, 0.5, 'round')).toBeCloseTo(1.8, 9);
  });

  it('barPhase counts beats since the bar start', () => {
    const f = fixedGrid(120, 0.5, 30);
    expect(barPhase(f, 0.5)).toBeCloseTo(0, 9);
    expect(barPhase(f, 1.75)).toBeCloseTo(2.5, 9);
    expect(barPhase(f, 0)).toBeCloseTo(3, 9);
    expect(barPhase(f, -0.25)).toBeCloseTo(2.5, 9);
  });

  it('setDownbeatAt makes the nearest beat a bar start', () => {
    const f = setDownbeatAt(fixedGrid(120, 0.5, 30), 1.1);
    expect(f.downbeat).toBe(2);
    expect(barPhase(f, 1)).toBeCloseTo(0, 9);
    expect(barPhase(f, 3)).toBeCloseTo(0, 9);
    expect(setDownbeatAt(g, 3.6).downbeat).toBe(1);
  });

  it('scaleGrid doubles or halves the tempo and keeps the bar start', () => {
    const d = scaleGrid(g, 2);
    const doubled = [1, 1.25, 1.5, 1.8, 2.1, 2.3, 2.5, 2.75, 3, 3.35, 3.7];
    expect(d.beats.length).toBe(doubled.length);
    d.beats.forEach((t, i) => expect(t).toBeCloseTo(doubled[i], 9));
    expect(d.bpm).toBe(240);
    expect(barPhase(d, 1.5)).toBeCloseTo(0, 9);
    const h = scaleGrid(g, 0.5);
    expect(h.beats).toEqual([1.5, 2.5, 3.7]);
    expect(h.bpm).toBe(60);
    expect(barPhase(h, 1.5)).toBeCloseTo(0, 9);
    // halving keeps the downbeat's beats even when the downbeat is odd and late in the bar
    const f = fixedGrid(100, 0, 20);
    const late = scaleGrid({ ...f, downbeat: 3 }, 0.5);
    expect(barPhase(late, f.beats[3])).toBeCloseTo(0, 9);
    expect(scaleGrid(scaleGrid(f, 2), 0.5).beats).toEqual(f.beats);
  });

  it('shiftGrid moves every beat', () => {
    const s = shiftGrid(g, -0.02);
    expect(s.beats[0]).toBeCloseTo(0.98, 9);
    expect(s.beats[5]).toBeCloseTo(3.68, 9);
    expect(s.downbeat).toBe(1);
    expect(barPhase(s, s.beats[1])).toBe(0);
  });

  it('fixedGrid covers the track from 0, with the first beat starting a bar', () => {
    const f = fixedGrid(120, 1.25, 10);
    expect(f.beats[0]).toBeCloseTo(0.25, 9);
    expect(f.beats[f.downbeat]).toBeCloseTo(1.25, 9);
    expect(f.beats[f.beats.length - 1]).toBeLessThanOrEqual(10);
    expect(f.beats[f.beats.length - 1]).toBeGreaterThan(9.5);
    expect(f.dynamic).toBe(false);
    // a first beat before 0 (a pickup cut off): the next bar start is a whole bar later
    const n = fixedGrid(120, -0.3, 10);
    expect(n.beats[0]).toBeCloseTo(0.2, 9);
    expect(n.beats[n.downbeat]).toBeCloseTo(1.7, 9);
    // a first beat exactly on 0, and very short audio: still at least two beats
    expect(fixedGrid(120, 0, 10).beats[0]).toBe(0);
    expect(fixedGrid(120, 0.25, 0.1).beats.length).toBe(2);
    expect(fixedGrid(60, 0, 0).beats).toEqual([0, 1]);
  });
});
