import { describe, expect, it } from 'vitest';
import type { AudioData } from '../src/core/studio/dsp';
import { EditHistory, applySplice, fadeGain, generate, makeSplice, mixInto, nearestZeroCrossing, normalizePeak, peakOf, replaceRange, slice, toMono } from '../src/core/audio/edit';
import { pitchShift, resample, timeStretch, varispeed } from '../src/core/audio/stretch';
import { bandWaveform, columnPeaks, compatibleKeys, detectKey, detectTempo, keyFromChroma, levelStats, peakPyramid, truePeak } from '../src/core/audio/analysis';
import { encodeWavPro, readWavMarkers } from '../src/core/audio/wav';
import { DeckCore } from '../src/core/audio/deck-core';

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5, sr = SR, channels = 1): AudioData {
  const n = Math.round(seconds * sr);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return { sampleRate: sr, channels: Array.from({ length: channels }, () => c.slice()) };
}

/** Estimated frequency from upward zero crossings in the middle of the signal. */
function frequencyOf(c: Float32Array, sr: number): number {
  const a = Math.floor(c.length * 0.2);
  const b = Math.floor(c.length * 0.8);
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = a + 1; i < b; i++) {
    if (c[i - 1] < 0 && c[i] >= 0) {
      const t = i - 1 + -c[i - 1] / (c[i] - c[i - 1]);
      if (first < 0) first = t;
      else count++;
      last = t;
    }
  }
  return count > 0 ? (count * sr) / (last - first) : 0;
}

/** A four-on-the-floor click track: a short decaying burst on every beat. */
function clickTrack(bpm: number, seconds: number, offset = 0.1): AudioData {
  const n = Math.round(seconds * SR);
  const c = new Float32Array(n);
  const period = (60 / bpm) * SR;
  for (let b = 0; ; b++) {
    const start = Math.round(offset * SR + b * period);
    if (start >= n) break;
    for (let i = 0; i < 2000 && start + i < n; i++) c[start + i] += Math.sin((2 * Math.PI * 60 * i) / SR) * Math.exp(-i / 300) * 0.9;
  }
  return { sampleRate: SR, channels: [c, c.slice()] };
}

describe('Audio Pro editing model', () => {
  it('splices, undoes and redoes exactly', () => {
    const a = generate('white-noise', SR, 2, 1);
    const h = new EditHistory();
    const cut = makeSplice('Delete', a, 1000, 5000, { sampleRate: SR, channels: [new Float32Array(0), new Float32Array(0)] });
    const b = h.apply(a, cut);
    expect(b.channels[0].length).toBe(a.channels[0].length - 4000);
    expect(b.channels[1][1000]).toBe(a.channels[1][5000]);
    const c = h.undo(b);
    expect(Array.from(c.channels[0])).toEqual(Array.from(a.channels[0]));
    const d = h.redo(c);
    expect(d.channels[0].length).toBe(b.channels[0].length);
    expect(h.undoLabel).toBe('Delete');
  });

  it('caps the history by memory, keeping the newest steps', () => {
    const a = generate('sine', SR, 1, 1);
    const h = new EditHistory(SR * 4 * 3); // room for ~1.5 one-second splices
    let cur = a;
    for (let i = 0; i < 5; i++) cur = h.apply(cur, makeSplice(`Step ${i}`, cur, 0, SR, slice(cur, 0, SR)));
    let undos = 0;
    while (h.canUndo) {
      cur = h.undo(cur);
      undos++;
    }
    expect(undos).toBeGreaterThanOrEqual(1);
    expect(undos).toBeLessThan(5);
  });

  it('replaces the whole file when the format changes', () => {
    const a = generate('sine', SR, 2, 0.1);
    const mono = toMono(a);
    expect(replaceRange(a, 0, 10, mono)).toBe(mono);
    const sp = makeSplice('Mono', a, 0, 0, mono);
    expect(applySplice(a, sp).channels.length).toBe(1);
  });

  it('fade curves start at 0 and end at 1', () => {
    for (const c of ['linear', 'equal-power', 'exponential', 'logarithmic', 's-curve'] as const) {
      expect(fadeGain(0, c)).toBeCloseTo(0, 6);
      expect(fadeGain(1, c)).toBeCloseTo(1, 6);
    }
  });

  it('normalizes peaks and mixes', () => {
    const a = sine(440, 0.2, 0.25);
    expect(peakOf(normalizePeak(a, -6))).toBeCloseTo(Math.pow(10, -6 / 20), 3);
    const m = mixInto(a, sine(440, 0.4, 0.25));
    expect(m.channels[0].length).toBe(Math.round(0.4 * SR));
    expect(peakOf(m)).toBeCloseTo(0.5, 2);
  });

  it('snaps to a zero crossing', () => {
    const a = sine(100, 0.1);
    const z = nearestZeroCrossing(a, 200);
    expect(Math.abs(a.channels[0][z])).toBeLessThan(0.02);
  });
});

describe('resampling and time / pitch', () => {
  it('resamples keeping pitch and duration', () => {
    const a = sine(1000, 1);
    const b = resample(a, 48000);
    expect(b.sampleRate).toBe(48000);
    expect(b.channels[0].length).toBe(48000);
    expect(frequencyOf(b.channels[0], 48000)).toBeCloseTo(1000, 0);
    // no gain change in the pass band
    expect(peakOf(slice(b, 4800, 43200))).toBeCloseTo(0.5, 2);
  });

  it('varispeed raises pitch and shortens', () => {
    const b = varispeed(sine(440, 1), 2);
    expect(b.channels[0].length).toBe(SR / 2);
    expect(frequencyOf(b.channels[0], SR)).toBeCloseTo(880, -1);
  });

  it('time-stretches without changing pitch', () => {
    const b = timeStretch(sine(440, 2), 1.25);
    expect(b.channels[0].length).toBe(Math.round((2 * SR) / 1.25));
    expect(Math.abs(frequencyOf(b.channels[0], SR) - 440)).toBeLessThan(5);
    const slow = timeStretch(sine(440, 1), 0.8);
    expect(slow.channels[0].length).toBe(Math.round(SR / 0.8));
    expect(Math.abs(frequencyOf(slow.channels[0], SR) - 440)).toBeLessThan(5);
  });

  it('pitch-shifts without changing duration', () => {
    const b = pitchShift(sine(440, 1.5), 12);
    expect(b.channels[0].length).toBe(Math.round(1.5 * SR));
    expect(Math.abs(frequencyOf(b.channels[0], SR) - 880)).toBeLessThan(12);
    const down = pitchShift(sine(440, 1.5), -5);
    expect(Math.abs(frequencyOf(down.channels[0], SR) - 440 * Math.pow(2, -5 / 12))).toBeLessThan(8);
  });
});

describe('analysis', () => {
  it('finds the tempo and the first beat of a click track', () => {
    for (const bpm of [96, 124, 128, 140]) {
      const t = detectTempo(clickTrack(bpm, 30, 0.25));
      expect(t, `${bpm} BPM`).not.toBeNull();
      expect(Math.abs(t!.bpm - bpm), `${bpm} BPM → ${t!.bpm}`).toBeLessThan(0.15);
      const period = 60 / bpm;
      const phase = ((t!.firstBeat - 0.25) % period + period) % period;
      expect(Math.min(phase, period - phase), 'beat phase').toBeLessThan(0.03);
    }
  });

  it('names keys and their Camelot codes', () => {
    // A minor: A C E with some D and G (the scale's strong degrees)
    const am = new Array(12).fill(0.1);
    am[9] = 1;
    am[0] = 0.8;
    am[4] = 0.8;
    am[2] = 0.3;
    am[7] = 0.3;
    const k = keyFromChroma(am)!;
    expect(k.name).toBe('A minor');
    expect(k.camelot).toBe('8A');
    expect(k.openKey).toBe('1m');
    expect(compatibleKeys('8A').sort()).toEqual(['7A', '8A', '8B', '9A']);
    expect(compatibleKeys('12B')).toContain('1B');
  });

  it('hears a C major chord as C major', () => {
    const notes = [261.63, 329.63, 392.0, 523.25];
    const parts = notes.map((f) => sine(f, 6, 0.2));
    let mix = parts[0];
    for (const p of parts.slice(1)) mix = mixInto(mix, p);
    expect(detectKey(mix)!.name).toBe('C major');
  });

  it('measures levels, true peak and clipping', () => {
    // fs/4 sine at 45° phase: samples sit at 0.707 of the real peak
    const n = 4096;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = Math.sin((Math.PI / 2) * i + Math.PI / 4);
    const a = { sampleRate: SR, channels: [c] };
    expect(peakOf(a)).toBeCloseTo(Math.SQRT1_2, 3);
    expect(truePeak(a)).toBeGreaterThan(0.95);
    const s = levelStats(sine(1000, 2, 0.5));
    expect(s.peakDb).toBeCloseTo(-6.02, 1);
    expect(s.rmsDb).toBeCloseTo(-9.03, 1);
    expect(s.clippedRuns).toBe(0);
    const clipped = sine(100, 0.5, 2);
    for (const ch of clipped.channels) for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-1, Math.min(1, ch[i]));
    expect(levelStats(clipped).clippedRuns).toBeGreaterThan(10);
  });

  it('pyramid columns match a direct scan', () => {
    const a = generate('white-noise', SR, 1, 3);
    const c = a.channels[0];
    const levels = peakPyramid(c);
    for (const spp of [10, 64, 300, 2000]) {
      const px = 50;
      const mn = new Float32Array(px);
      const mx = new Float32Array(px);
      columnPeaks(c, levels, 1000, spp, px, mn, mx);
      for (let x = 0; x < px; x += 7) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = Math.floor(1000 + x * spp); i < Math.ceil(1000 + (x + 1) * spp); i++) {
          lo = Math.min(lo, c[i]);
          hi = Math.max(hi, c[i]);
        }
        // the pyramid may look a little wider (bucket edges), never narrower
        expect(mx[x]).toBeGreaterThanOrEqual(hi - 1e-6);
        expect(mn[x]).toBeLessThanOrEqual(lo + 1e-6);
      }
    }
  });

  it('colours bass low and hiss high', () => {
    const bass = bandWaveform(sine(60, 1, 0.8)).data;
    const hiss = bandWaveform(sine(8000, 1, 0.8)).data;
    const mid = (d: Float32Array, k: number) => d[Math.floor(d.length / 8) * 4 + k];
    expect(mid(bass, 1)).toBeGreaterThan(mid(bass, 3));
    expect(mid(hiss, 3)).toBeGreaterThan(mid(hiss, 1));
  });
});

describe('WAV', () => {
  it('writes 16, 24 and 32-bit float with markers that read back', () => {
    const a = sine(440, 0.1, 0.5, SR, 2);
    const markers = [
      { frame: 100, label: 'Intro' },
      { frame: 2000, label: 'Drop' },
    ];
    for (const depth of [16, 24, 32] as const) {
      const bytes = encodeWavPro(a, { depth, markers });
      const v = new DataView(bytes.buffer);
      expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
      expect(v.getUint32(4, true)).toBe(bytes.length - 8);
      expect(v.getUint16(20, true)).toBe(depth === 32 ? 3 : 1);
      expect(v.getUint16(34, true)).toBe(depth);
      expect(readWavMarkers(bytes)).toEqual(markers);
    }
    const plain = encodeWavPro(a, { depth: 24, dither: false });
    // first data sample of a sine is 0, the next is positive
    expect(readWavMarkers(plain)).toEqual([]);
  });
});

describe('DJ deck engine', () => {
  const ramp = (n: number) => {
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = i / n;
    return c;
  };

  it('plays forward at the tempo and stops at the end', () => {
    const d = new DeckCore(SR);
    d.load(ramp(SR), ramp(SR));
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    d.play();
    d.tempo = 1.08;
    for (let i = 0; i < 100; i++) d.render(L, R, 128);
    expect(d.position).toBeCloseTo(12800 * 1.08, -1);
    for (let i = 0; i < 400 && d.playing; i++) d.render(L, R, 128);
    expect(d.playing).toBe(false);
    expect(d.ended).toBe(true);
  });

  it('loops sample-accurately and scratches backwards', () => {
    const d = new DeckCore(SR);
    d.load(ramp(SR), ramp(SR));
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    d.setLoop({ start: 1000, end: 5000 });
    d.seek(1000);
    d.play();
    for (let i = 0; i < 200; i++) {
      d.render(L, R, 128);
      expect(d.position).toBeGreaterThanOrEqual(1000);
      expect(d.position).toBeLessThan(5000);
    }
    d.setLoop(null);
    d.seek(20000);
    d.render(L, R, 128);
    d.scratch = -1;
    for (let i = 0; i < 40; i++) d.render(L, R, 128);
    expect(d.position).toBeLessThan(20000);
  });

  it('key lock keeps pitch at a faster tempo', () => {
    const tone = sine(440, 3).channels[0];
    const d = new DeckCore(SR);
    d.load(tone, tone);
    d.setKeylock(true);
    d.tempo = 1.2;
    d.play();
    const out = new Float32Array(SR);
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    for (let o = 0; o + 128 <= out.length; o += 128) {
      d.render(L, R, 128);
      out.set(L, o);
    }
    expect(Math.abs(frequencyOf(out, SR) - 440)).toBeLessThan(6);
    // ~1.2 s of the track went by in 1 s
    expect(d.position / SR).toBeGreaterThan(1.1);
    expect(d.position / SR).toBeLessThan(1.3);
  });

  it('with key lock, the heard position moves smoothly while the read position jumps a grain at a time', () => {
    const tone = sine(220, 4).channels[0];
    const d = new DeckCore(SR);
    d.load(tone, tone);
    d.setKeylock(true);
    d.tempo = 1.1;
    d.play();
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    let worst = 0;
    let stepped = 0;
    let last = d.heard();
    let lastPos = d.position;
    for (let k = 0; k < 400; k++) {
      d.render(L, R, 128);
      const h = d.heard();
      if (k > 0) worst = Math.max(worst, Math.abs(h - last - 128 * 1.1));
      if (d.position - lastPos > 128 * 1.1 * 2) stepped++;
      last = h;
      lastPos = d.position;
    }
    expect(stepped).toBeGreaterThan(10); // the read position moves in grains…
    expect(worst).toBeLessThan(0.01); // …what is heard moves 128 × tempo every block
    // pausing and playing again carries on from what was heard, not from the read position
    d.pause();
    d.render(L, R, 128);
    const at = d.heard();
    d.play();
    expect(d.position).toBeCloseTo(at, 3);
    // at the end of the track, play starts it again from the top
    d.seek(d.length - 1000);
    for (let k = 0; k < 40 && d.playing; k++) d.render(L, R, 128);
    expect(d.ended).toBe(true);
    d.play();
    expect(d.position).toBe(0);
  });

  it('a scheduled start begins on the frame asked for, the same for two decks; pause cancels it', () => {
    const ones = new Float32Array(SR).fill(0.5);
    const firstSound = (d: DeckCore, blocks: number) => {
      const L = new Float32Array(128);
      const R = new Float32Array(128);
      for (let b = 0; b < blocks; b++) {
        d.render(L, R, 128);
        const i = L.findIndex((v) => v !== 0);
        if (i >= 0) return b * 128 + i;
      }
      return -1;
    };
    const a = new DeckCore(SR);
    const b = new DeckCore(SR);
    a.load(ones, ones);
    b.load(ones, ones);
    a.playIn(300.4);
    expect(a.armed).toBe(true);
    expect(a.playing).toBe(false);
    // starts within block 3 (frames 256…383), at frame 300; it fades in from 0, so the first
    // non-zero sample is the one after
    expect(firstSound(a, 10)).toBe(301);
    expect(a.armed).toBe(false);
    expect(a.playing).toBe(true);
    // a second deck scheduled for the same moment, but told one block later, starts on the same frame
    const c = new DeckCore(SR);
    c.load(ones, ones);
    c.playIn(300.4);
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    b.render(L, R, 128);
    b.playIn(300.4 - 128);
    expect(firstSound(b, 10) + 128).toBe(firstSound(c, 10));
    // pause before the start cancels it
    const d = new DeckCore(SR);
    d.load(ones, ones);
    d.playIn(1000);
    d.pause();
    expect(d.armed).toBe(false);
    expect(firstSound(d, 20)).toBe(-1);
    // a start that is already due plays at once
    d.playIn(0);
    expect(d.playing).toBe(true);
  });
});
