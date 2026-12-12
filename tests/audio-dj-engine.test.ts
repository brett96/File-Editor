import { describe, expect, it } from 'vitest';
import { DeckCore } from '../src/core/audio/deck-core';
import { SamplerCore, type SamplerSound } from '../src/core/audio/sampler-core';

const SR = 48000;
const N = 128;

/** Renders `blocks` blocks of the deck's left output. */
function play(d: DeckCore, blocks: number): Float32Array {
  const out = new Float32Array(blocks * N);
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let k = 0; k < blocks; k++) {
    d.render(L, R, N);
    out.set(L, k * N);
  }
  return out;
}

/** zero crossings per second, upwards: the frequency of a clean tone */
function frequencyOf(c: Float32Array): number {
  const a = Math.floor(c.length * 0.25);
  const b = Math.floor(c.length * 0.9);
  let first = -1;
  let last = -1;
  let n = 0;
  for (let i = a + 1; i < b; i++) {
    if (c[i - 1] < 0 && c[i] >= 0) {
      const t = i - 1 + -c[i - 1] / (c[i] - c[i - 1]);
      if (first < 0) first = t;
      else n++;
      last = t;
    }
  }
  return n > 0 ? (n * SR) / (last - first) : 0;
}

const tone = (hz: number, seconds: number, amp = 0.4) => {
  const c = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < c.length; i++) c[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return c;
};
const toInt16 = (x: Float32Array) => {
  const o = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) o[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 16384)));
  return o;
};

describe('DJ deck: stems', () => {
  // a "song" of three parts we know: a voice (440 Hz), drums (clicks), a bass (55 Hz), plus the rest (1 kHz)
  const len = 24000;
  const voice = tone(440, len / SR, 0.2);
  const bass = tone(55, len / SR, 0.2);
  const rest = tone(1000, len / SR, 0.1);
  const drums = new Float32Array(len);
  for (let b = 0; b < len; b += 4800) for (let i = b; i < Math.min(len, b + 200); i++) drums[i] = 0.3;
  const song = new Float32Array(len);
  for (let i = 0; i < len; i++) song[i] = voice[i] + bass[i] + rest[i] + drums[i];
  const stems = () => [toInt16(voice), toInt16(voice), toInt16(drums), toInt16(drums), toInt16(bass), toInt16(bass)];

  it('with every stem up, a deck with stems plays exactly what one without them plays', () => {
    const a = new DeckCore(SR);
    const b = new DeckCore(SR);
    a.load(song, song);
    b.load(song, song);
    b.addStems(0, stems());
    expect(b.stemsReady).toBe(len);
    a.play();
    b.play();
    const oa = play(a, 100);
    const ob = play(b, 100);
    for (let i = 0; i < oa.length; i++) expect(ob[i]).toBe(oa[i]);
  });

  it('muting the vocals takes the voice out and leaves the rest', () => {
    const d = new DeckCore(SR);
    d.load(song, song);
    d.addStems(0, stems());
    d.setStemLevels([0, 1, 1, 1]);
    d.play();
    const out = play(d, 120);
    // after the fade-in and the level's glide (a few blocks), it is the song without the voice
    let err = 0;
    for (let i = 40 * N; i < out.length; i++) err = Math.max(err, Math.abs(out[i] - (song[i] - voice[i])));
    expect(err).toBeLessThan(2e-4);
  });

  it('only the drums, then only the instruments (the rest is what the three stems leave)', () => {
    const d = new DeckCore(SR);
    d.load(song, song);
    d.addStems(0, stems());
    d.setStemLevels([0, 1, 0, 0]);
    d.play();
    let out = play(d, 60);
    let err = 0;
    for (let i = 40 * N; i < out.length; i++) err = Math.max(err, Math.abs(out[i] - drums[i]));
    expect(err).toBeLessThan(2e-4);
    d.setStemLevels([0, 0, 0, 1]);
    out = play(d, 60);
    err = 0;
    const off = 60 * N;
    for (let i = 30 * N; i < out.length; i++) err = Math.max(err, Math.abs(out[i] - rest[off + i]));
    expect(err).toBeLessThan(3e-4);
  });

  it('the part not split yet plays whole', () => {
    const d = new DeckCore(SR);
    const long = new Float32Array(300000);
    long.set(song);
    d.load(long, long);
    d.addStems(1, [new Int16Array(10), new Int16Array(10), new Int16Array(10), new Int16Array(10), new Int16Array(10), new Int16Array(10)]);
    // chunk 1 without chunk 0: nothing counts as split
    expect(d.stemsReady).toBe(0);
    d.setStemLevels([0, 0, 0, 0]);
    d.play();
    const out = play(d, 60);
    let peak = 0;
    for (let i = 30 * N; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    expect(peak).toBeGreaterThan(0.3);
  });
});

describe('DJ deck: slip, key shift', () => {
  const ramp = (n: number) => {
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = (i % 1000) / 1000 - 0.5;
    return c;
  };

  it('slip: after a loop the deck carries on where the track would have been', () => {
    const d = new DeckCore(SR);
    const c = ramp(SR * 4);
    d.load(c, c);
    d.play();
    play(d, 20);
    const at = d.heard();
    d.slipStart();
    expect(d.slipPos).not.toBeNull();
    d.setLoop({ start: Math.round(at), end: Math.round(at) + 3000 });
    play(d, 100);
    // looping: still inside the loop
    expect(d.position).toBeLessThan(at + 3000 + N);
    d.setLoop(null);
    d.slipEnd();
    play(d, 4);
    // 104 blocks after the slip started, as if it had played straight on
    expect(Math.abs(d.heard() - (at + 104 * N))).toBeLessThan(2 * N);
    expect(d.slipPos).toBeNull();
  });

  it('slip only starts on a playing deck', () => {
    const d = new DeckCore(SR);
    const c = ramp(SR);
    d.load(c, c);
    d.slipStart();
    expect(d.slipPos).toBeNull();
  });

  it('a key shift changes the pitch, not the tempo (with or without key lock)', () => {
    for (const keylock of [true, false]) {
      const d = new DeckCore(SR);
      const c = tone(440, 3);
      d.load(c, c);
      d.setKeylock(keylock);
      d.setPitch(7);
      d.play();
      const out = play(d, Math.round(SR / N));
      expect(Math.abs(frequencyOf(out) - 440 * 2 ** (7 / 12))).toBeLessThan(8);
      // one second of the track went by in one second
      expect(Math.abs(d.heard() / SR - 1)).toBeLessThan(0.06);
    }
  });

  it('a key shift down an octave halves the pitch at the same tempo', () => {
    const d = new DeckCore(SR);
    const c = tone(660, 3);
    d.load(c, c);
    d.setPitch(-12);
    d.play();
    const out = play(d, Math.round(SR / N));
    expect(Math.abs(frequencyOf(out) - 330)).toBeLessThan(6);
    expect(Math.abs(d.heard() / SR - 1)).toBeLessThan(0.06);
  });
});

describe('sampler pads: hold to play', () => {
  const run = (core: SamplerCore, blocks: number, t0 = 0) => {
    const out = new Float32Array(blocks * N);
    const bufs = [new Float32Array(N), new Float32Array(N), new Float32Array(N), new Float32Array(N)];
    for (let k = 0; k < blocks; k++) {
      core.render(bufs, N, t0 + (k * N) / SR);
      out.set(bufs[2], k * N);
    }
    return out;
  };
  const peak = (x: Float32Array, from: number, to: number) => {
    let m = 0;
    for (let i = from; i < Math.min(to, x.length); i++) m = Math.max(m, Math.abs(x[i]));
    return m;
  };
  /** 0.5 s: a 0.1 s attack, a 0.3 s sustain part, a 0.1 s tail */
  const horn = (): SamplerSound => {
    const L = tone(400, 0.5, 0.5);
    return { L, R: L.slice(), rate: SR, loop: false, beats: 0, sustain: { start: Math.round(0.1 * SR), end: Math.round(0.4 * SR) } };
  };

  it('a sustained sound lasts as long as the pad is held, then plays its tail and stops', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setPad(0, horn());
    c.trigger(0, false);
    // held for 2 s: four times the sound's own length, still sounding
    const held = run(c, Math.round((2 * SR) / N));
    expect(peak(held, held.length - 4800, held.length)).toBeGreaterThan(0.3);
    expect(c.state().pads & 1).toBe(1);
    c.release(0);
    const after = run(c, Math.round((0.3 * SR) / N), 2);
    // the tail (0.1 s) plays, then silence
    expect(peak(after, 0, 2400)).toBeGreaterThan(0.2);
    expect(peak(after, Math.round(0.15 * SR), after.length)).toBe(0);
    expect(c.state().pads & 1).toBe(0);
  });

  it('a tap is a short blast: straight to the tail', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    c.setPad(0, horn());
    c.trigger(0, false);
    run(c, 4);
    c.release(0);
    const out = run(c, Math.round((0.4 * SR) / N), 4 * (N / SR));
    expect(peak(out, Math.round(0.15 * SR), out.length)).toBe(0);
  });

  it('a one-shot without a sustain part fades out when let go', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    const L = tone(300, 2, 0.5);
    c.setPad(1, { L, R: L.slice(), rate: SR, loop: false, beats: 0 });
    c.trigger(1, false);
    run(c, 40);
    c.release(1);
    const out = run(c, Math.round((0.2 * SR) / N), 40 * (N / SR));
    expect(peak(out, Math.round(0.08 * SR), out.length)).toBe(0);
  });

  it('a loop ignores the release: a press starts it, the next press stops it', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    const L = tone(200, 2, 0.5);
    c.setPad(2, { L, R: L.slice(), rate: SR, loop: true, beats: 4 });
    c.trigger(2, false);
    run(c, 20);
    c.release(2);
    const out = run(c, 100, 20 * (N / SR));
    expect(peak(out, out.length - 2000, out.length)).toBeGreaterThan(0.3);
  });

  it('a tap shorter than the wait for the beat still sounds when the beat comes', () => {
    const c = new SamplerCore(SR);
    c.setTempo(120);
    const L = tone(300, 2, 0.5);
    // tempo-tied: with Quantize it waits for the next beat
    c.setPad(3, { L, R: L.slice(), rate: SR, loop: false, beats: 4 });
    run(c, 60);
    c.trigger(3, true);
    c.release(3);
    const out = run(c, Math.round((0.8 * SR) / N), 60 * (N / SR));
    expect(peak(out, 0, out.length)).toBeGreaterThan(0.3);
    // and stops soon after
    expect(peak(out, out.length - 2000, out.length)).toBe(0);
  });
});
