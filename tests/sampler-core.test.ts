import { describe, expect, it } from 'vitest';
import { SamplerCore, type SamplerSound } from '../src/core/audio/sampler-core';

const SR = 48000;
const N = 128;

/** Renders `seconds`, returning the beat and pad outputs (left) and the context time reached. */
function run(core: SamplerCore, seconds: number, start = 0, onBlock?: (t: number) => void) {
  const blocks = Math.round((seconds * SR) / N);
  const beat = new Float32Array(blocks * N);
  const pads = new Float32Array(blocks * N);
  const bufs = [new Float32Array(N), new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  for (let k = 0; k < blocks; k++) {
    const t = start + (k * N) / SR;
    onBlock?.(t);
    core.render(bufs, N, t);
    beat.set(bufs[0], k * N);
    pads.set(bufs[2], k * N);
  }
  return { beat, pads, end: start + (blocks * N) / SR };
}

/** A loop of `beats` beats at `bpm` with 10 ms bursts of 1.0 at the given beats. */
function clicks(beats: number, bpm: number, at: number[], loop = true): SamplerSound {
  const len = Math.round(((beats * 60) / bpm) * SR);
  const L = new Float32Array(len);
  for (const b of at) {
    const i0 = Math.round(((b * 60) / bpm) * SR);
    for (let i = i0; i < Math.min(len, i0 + 480); i++) L[i] = 1;
  }
  return { L, R: L.slice(), rate: SR, loop, beats };
}

const level = (x: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let i = Math.max(0, Math.round(from)); i < Math.min(x.length, Math.round(to)); i++) m = Math.max(m, Math.abs(x[i]));
  return m;
};

describe('sampler clock', () => {
  it('runs at its own tempo', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    run(c, 1);
    expect(c.beat).toBeCloseTo(2, 2);
  });

  it('locks onto a followed deck: catches up small errors, jumps large ones', () => {
    const c = new SamplerCore(SR);
    // a deck at 132 BPM, at its beat 10.0 at t = 0; the clock starts 0.1 beat behind
    const bps = 2.2;
    c.setTempo(132);
    c.beat = 9.9;
    const deck = (t: number) => ({ beat: 10 + bps * t, bps, time: t });
    let next = 0;
    const r = run(c, 2.5, 0, (t) => {
      if (t >= next) {
        c.follow(deck(t));
        next = t + 0.02;
      }
    });
    expect(Math.abs(c.beat - deck(r.end).beat)).toBeLessThan(0.005);
    // the deck jumps (a hot cue): the clock is there within a block or two
    const jump = (t: number) => ({ beat: 50 + bps * (t - r.end), bps, time: t });
    run(c, 0.01, r.end, (t) => c.follow(jump(t)));
    expect(Math.abs(c.beat - jump(r.end + 0.01).beat)).toBeLessThan(0.01);
  });

  it('runs on at the tempo of the stopped deck', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    // following, 0.02 beat behind: it is catching up (a little faster than the deck)
    c.beat = -0.02;
    c.follow({ beat: 0, bps: 2, time: 0 });
    run(c, 0.1);
    expect(c.bps).toBeGreaterThan(2.01);
    run(c, 1, 0.1); // no more reports: the deck stopped
    expect(c.bps).toBe(2); // no catch-up left in
    // the tempo fader of the stopped deck still sets the tempo
    c.setTempo(150);
    run(c, 0.01, 1.1);
    expect(c.bps).toBe(2.5);
  });
});

describe('beat loop', () => {
  it('starts at once on a free clock and repeats in time', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setBeat(clicks(4, 120, [0, 2]));
    c.playBeat(true);
    const { beat } = run(c, 4.2);
    // hits at beats 0, 2, 4, 6, 8 = 0, 1, 2, 3, 4 s
    for (const s of [0, 1, 2, 3, 4]) expect(level(beat, s * SR + 200, s * SR + 400), `${s} s`).toBeGreaterThan(0.9);
    for (const s of [0.5, 1.5, 2.5, 3.5]) expect(level(beat, s * SR - 2000, s * SR + 2000), `${s} s`).toBe(0);
  });

  it('stays in time when the tempo changes (read faster)', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setBeat(clicks(4, 120, [0]));
    c.playBeat(true);
    run(c, 1); // at beat 2
    c.setTempo(240);
    // the next hit (beat 4) comes 2 beats later: 0.5 s at 240 BPM
    const { beat } = run(c, 0.8, 1);
    expect(level(beat, 0.5 * SR - 300, 0.5 * SR + 400)).toBeGreaterThan(0.9);
    expect(level(beat, 0.05 * SR, 0.45 * SR)).toBe(0);
  });

  it('joins in phase on the next beat when something is already playing', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setPad(0, clicks(4, 120, [], true));
    c.trigger(0, false); // something playing: the clock is not reset
    run(c, 0.7); // beat 1.4
    c.setBeat(clicks(4, 120, [0, 1, 2, 3]));
    c.playBeat(true);
    const { beat } = run(c, 1, 0.7);
    // silent until beat 2 (0.3 s from here), then the hit that belongs to beat 2
    expect(level(beat, 0, 0.29 * SR)).toBe(0);
    expect(level(beat, 0.3 * SR + 200, 0.3 * SR + 400)).toBeGreaterThan(0.9);
  });

  it('swaps a new version in without a jump', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    const len = SR * 2;
    const sine = (amp: number): SamplerSound => {
      const L = Float32Array.from({ length: len }, (_, i) => amp * Math.sin((2 * Math.PI * 4 * i) / len * 50));
      return { L, R: L.slice(), rate: SR, loop: true, beats: 4 };
    };
    c.setBeat(sine(0.8));
    c.playBeat(true);
    run(c, 0.3);
    c.setBeat(sine(0.4));
    const { beat } = run(c, 0.2, 0.3);
    let maxStep = 0;
    for (let i = 1; i < beat.length; i++) maxStep = Math.max(maxStep, Math.abs(beat[i] - beat[i - 1]));
    // a 100 Hz sine at 0.8 moves at most ~0.0105 a sample; a hard switch would not be worse, a jump would be
    expect(maxStep).toBeLessThan(0.02);
    expect(level(beat, 0.15 * SR, 0.2 * SR)).toBeCloseTo(0.4, 1);
  });
});

describe('pads', () => {
  it('a one-shot plays once, then its light goes out; pressing again restarts it', () => {
    const c = new SamplerCore(SR);
    const shot = { ...clicks(1, 120, [0], false), beats: 0 }; // 0.5 s, not tied to the tempo: plays at once
    c.setPad(3, shot);
    c.trigger(3);
    expect(c.state().pads).toBe(1 << 3);
    const a = run(c, 0.4);
    expect(level(a.pads, 200, 400)).toBeGreaterThan(0.9);
    run(c, 0.2, 0.4);
    expect(c.state().pads).toBe(0);
    c.trigger(3);
    const b = run(c, 0.05, 0.6);
    expect(level(b.pads, 200, 400)).toBeGreaterThan(0.9);
  });

  it('a loop pad waits for the next beat and stops when pressed again', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setPad(0, clicks(1, 120, [0]));
    run(c, 0.2); // beat 0.4
    c.trigger(0);
    const a = run(c, 0.6, 0.2);
    expect(level(a.pads, 0, 0.29 * SR)).toBe(0); // until beat 1 at 0.5 s
    expect(level(a.pads, 0.3 * SR + 200, 0.3 * SR + 400)).toBeGreaterThan(0.9);
    c.trigger(0);
    const b = run(c, 1, 0.8);
    expect(level(b.pads, 0.05 * SR, SR)).toBe(0);
  });

  it('plays a sound made at another sample rate at the right speed', () => {
    const c = new SamplerCore(SR);
    const L = new Float32Array(24000).fill(0.5); // 1 s at 24 kHz
    c.setPad(1, { L, R: L.slice(), rate: 24000, loop: false, beats: 0 });
    c.trigger(1);
    const a = run(c, 1.2);
    expect(level(a.pads, 0.9 * SR, 0.98 * SR)).toBeGreaterThan(0.45);
    expect(level(a.pads, 1.02 * SR, 1.2 * SR)).toBe(0);
  });

  it('a tempo-tied one-shot is read at the clock speed (a riser still ends on the drop)', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    // 4 beats made at 120 BPM, played at 150: it should last 4 beats = 1.6 s
    const L = new Float32Array(SR * 2).fill(0.5);
    c.setPad(2, { L, R: L.slice(), rate: SR, loop: false, beats: 4 });
    c.setTempo(150);
    c.trigger(2, false);
    const a = run(c, 2);
    expect(level(a.pads, 1.5 * SR, 1.58 * SR)).toBeGreaterThan(0.45);
    expect(level(a.pads, 1.62 * SR, 2 * SR)).toBe(0);
  });

  it('stop-all silences everything with a short fade', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setBeat(clicks(1, 120, [0, 0.25, 0.5, 0.75]));
    c.setPad(0, { L: new Float32Array(SR).fill(0.5), R: new Float32Array(SR).fill(0.5), rate: SR, loop: true, beats: 0 });
    c.playBeat(true);
    c.trigger(0, false);
    run(c, 0.1);
    c.stopAll();
    const { pads } = run(c, 0.1, 0.1);
    expect(level(pads, 0.05 * SR, 0.1 * SR)).toBe(0);
    expect(c.state()).toMatchObject({ beatOn: false, pads: 0 });
  });
});
