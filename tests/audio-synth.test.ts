import { describe, expect, it } from 'vitest';
import { bassRoot, parseBass, parseRates, renderBass, stepFrame, type BassLane } from '../src/core/audio/bass';
import { BEAT_PRESETS, clonePattern, newRow, parseSteps, patternSeconds, presetById, renderBeat, renderBeatLoop, sanitizePattern, setBars, setTonic } from '../src/core/audio/beats';
import { DRUM_VOICES, KITS, drumHit } from '../src/core/audio/drums';
import { SOUNDS, cleanValues, renderSound, soundById } from '../src/core/audio/sounds';
import { Svf, crossfadeLoop, foldLoop, peakOf, rng } from '../src/core/audio/synth';

const finite = (chs: Float32Array[]) => chs.every((c) => c.every((x) => Number.isFinite(x)));
const rms = (c: Float32Array, a = 0, b = c.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += c[i] * c[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
/** loudness of the change between samples (high frequencies) over a window */
const edge = (c: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = Math.max(1, a); i < b; i++) s += (c[i] - c[i - 1]) ** 2;
  return Math.sqrt(s / Math.max(1, b - a));
};

describe('synth building blocks', () => {
  it('seeded noise repeats exactly and stays in range', () => {
    const a = rng(5);
    const b = rng(5);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(rng(6)()).not.toBe(rng(5)());
  });

  it('the state-variable filter passes lows and cuts highs', () => {
    const sr = 48000;
    const tone = (hz: number) => {
      const f = new Svf().set(500, 0.707, sr);
      let peak = 0;
      for (let i = 0; i < sr / 4; i++) {
        const y = f.run(Math.sin((2 * Math.PI * hz * i) / sr));
        if (i > sr / 8) peak = Math.max(peak, Math.abs(y));
      }
      return peak;
    };
    expect(tone(100)).toBeGreaterThan(0.9);
    expect(tone(8000)).toBeLessThan(0.01);
  });

  it('folding and cross-fading make loops without a seam', () => {
    const ch = Float32Array.from({ length: 150 }, (_, i) => (i >= 100 ? 1 : 0));
    const f = foldLoop(ch, 100);
    expect(f.length).toBe(100);
    expect(f[0]).toBe(1);
    expect(f[49]).toBe(1);
    expect(f[50]).toBe(0);
    const ramp = Float32Array.from({ length: 120 }, (_, i) => i);
    const x = crossfadeLoop(ramp, 100, 20);
    // the start continues where the end leaves off
    expect(Math.abs(x[0] - 100)).toBeLessThan(5);
    expect(x[50]).toBe(50);
  });
});

describe('drum voices', () => {
  it('every voice of every kit renders a clean hit that starts at once', () => {
    for (const kit of KITS) {
      for (const v of DRUM_VOICES) {
        const hit = drumHit(v.id, { kit: kit.id }, 32000);
        expect(finite(hit), `${kit.id} ${v.id}`).toBe(true);
        expect(peakOf(hit)).toBeCloseTo(Math.pow(10, -0.9 / 20), 2);
        // the attack is in the first 20 ms
        expect(rms(hit[0], 0, 640), `${kit.id} ${v.id}`).toBeGreaterThan(0.02);
      }
    }
  });

  it('decay lengthens a hit and tuning changes it', () => {
    const short = drumHit('kick', { kit: '808', decay: 0.5 }, 32000)[0];
    const long = drumHit('kick', { kit: '808', decay: 2 }, 32000)[0];
    expect(long.length).toBeGreaterThan(short.length * 1.5);
    const low = drumHit('tom', { kit: '808', tune: -12 }, 32000)[0];
    const high = drumHit('tom', { kit: '808', tune: 12 }, 32000)[0];
    expect(edge(high, 0, 4000)).toBeGreaterThan(edge(low, 0, 4000) * 2);
  });
});

describe('beat patterns', () => {
  it('parses step strings: velocities, ghosts and rolls', () => {
    const { steps, rolls } = parseSteps('X.x.|o.3.');
    expect(steps).toEqual([1, 0, 0.8, 0, 0.5, 0, 0.75, 0]);
    expect(rolls).toEqual([1, 1, 1, 1, 1, 1, 3, 1]);
    expect(parseBass('0 - ~3 . 5! -2')).toEqual([
      { note: 0, accent: false },
      { note: 0, tie: true, accent: false },
      { note: 3, tie: true, accent: false },
      null,
      { note: 5, accent: true },
      { note: -2, accent: false },
    ]);
    expect(parseRates('1/4 1/8T nonsense')).toEqual(['1/4', '1/8T', 'off']);
  });

  it('swing delays the off-beat sixteenths (66 % = a triplet feel)', () => {
    expect(stepFrame(2, 120, 66, 48000)).toBe(12000);
    expect(stepFrame(1, 120, 50, 48000)).toBe(6000);
    expect(stepFrame(1, 120, 66, 48000)).toBe(Math.round((0.125 + 0.04) * 48000));
  });

  it('every preset renders a loop exactly its bars long, loud but not clipping', () => {
    const sr = 24000;
    for (const p of BEAT_PRESETS) {
      const [L, R] = renderBeatLoop(p, sr);
      expect(L.length, p.id).toBe(Math.round(patternSeconds(p) * sr));
      expect(finite([L, R]), p.id).toBe(true);
      expect(peakOf([L, R]), p.id).toBeLessThanOrEqual(1);
      expect(rms(L), p.id).toBeGreaterThan(0.02);
      for (const r of p.rows) {
        expect(r.steps.length, `${p.id} ${r.voice}`).toBe(p.bars * 16);
        expect(r.rolls.length).toBe(p.bars * 16);
      }
      if (p.bass) {
        expect(p.bass.steps.length, p.id).toBe(p.bars * 16);
        expect(p.bass.rates.length, p.id).toBe(p.bars * 4);
      }
    }
  });

  it('puts the house kick on every beat', () => {
    const sr = 24000;
    const p = presetById('house')!;
    const [L] = renderBeatLoop(p, sr);
    const beat = (60 / p.bpm) * sr;
    for (let b = 0; b < 4; b++) {
      const on = rms(L, Math.round(b * beat), Math.round(b * beat + 0.03 * sr));
      const between = rms(L, Math.round(b * beat - 0.04 * sr + (b ? 0 : beat * 4 - 1)), Math.round(b * beat - 0.01 * sr + (b ? 0 : beat * 4 - 1)));
      expect(on, `beat ${b}`).toBeGreaterThan(between * 1.5);
    }
  });

  it('a mute row is silent, and an empty pattern renders silence', () => {
    const p = clonePattern(presetById('techno')!);
    p.rows.forEach((r) => (r.mute = true));
    const [L, R] = renderBeatLoop(p, 16000);
    expect(peakOf([L, R])).toBe(0);
  });

  it('repeats to longer files seamlessly and changes bars and key', () => {
    const p = presetById('dembow')!;
    const one = renderBeatLoop(p, 16000)[0];
    const four = renderBeat(p, 16000, 4).channels[0];
    expect(four.length).toBe(one.length * 4);
    expect(four[one.length * 2 + 100]).toBe(one[100]);
    const two = setBars(p, 2);
    expect(two.rows[0].steps.length).toBe(32);
    expect(two.rows[1].steps.slice(16)).toEqual(p.rows[1].steps);
    const d = presetById('dubstep')!;
    expect(d.bass!.root).toBe(bassRoot(5));
    expect(setTonic(d, 7).bass!.root).toBe(bassRoot(7));
  });

  it('reads a saved pattern back safely and rejects junk', () => {
    const p = clonePattern(presetById('trap')!);
    const back = sanitizePattern(JSON.parse(JSON.stringify(p)))!;
    expect(back.rows.map((r) => r.voice)).toEqual(p.rows.map((r) => r.voice));
    expect(back.rows[2].rolls).toEqual(p.rows[2].rolls);
    expect(back.bass!.steps).toEqual(p.bass!.steps.map((s) => (s ? { note: s.note, tie: !!s.tie, accent: !!s.accent } : null)));
    expect(sanitizePattern({ id: 'x', name: 'y', bpm: 9999, bars: 1, rows: [] })).toBeNull();
    expect(sanitizePattern('nope')).toBeNull();
    const odd = sanitizePattern({ id: 'x', name: 'Mine', bpm: 120, bars: 1, rows: [{ voice: 'kick', steps: [1, 'a', 7] }, { voice: 'bogus', steps: [] }] })!;
    expect(odd.rows).toHaveLength(1);
    expect(odd.rows[0].steps.slice(0, 3)).toEqual([1, 0, 0]);
    expect(odd.rows[0].steps).toHaveLength(16);
    expect(newRow('hat', 2).steps).toHaveLength(32);
  });
});

describe('bass lane', () => {
  const lane = (o: Partial<BassLane>): BassLane => ({
    sound: 'wobble',
    root: bassRoot(5),
    steps: parseBass(`0 ${'- '.repeat(15)}`),
    rates: parseRates('1/4 1/4 1/4 1/4'),
    shape: 'sine',
    cutoff: 0.7,
    resonance: 0.4,
    drive: 0.4,
    level: 0,
    mute: false,
    ...o,
  });

  it('a 1/4 wobble opens and closes once a beat', () => {
    const sr = 24000;
    const out = renderBass(lane({}), 120, 50, 1, sr);
    expect(out.length).toBe(48000);
    const beat = 0.5 * sr;
    for (let b = 1; b < 4; b++) {
      const closed = edge(out, Math.round(b * beat - 0.03 * sr), Math.round(b * beat + 0.03 * sr));
      const open = edge(out, Math.round((b + 0.5) * beat - 0.03 * sr), Math.round((b + 0.5) * beat + 0.03 * sr));
      expect(open, `beat ${b}`).toBeGreaterThan(closed * 2);
    }
  });

  it('every bass sound renders, and rests are silent', () => {
    for (const sound of ['wobble', 'growl', 'reese', 'sub', '808', 'acid'] as const) {
      const out = renderBass(lane({ sound, steps: parseBass('0 - - - - - - - . . . . . . . .') }), 120, 50, 1, 16000);
      expect(finite([out]), sound).toBe(true);
      expect(rms(out, 0, 4000), sound).toBeGreaterThan(0.05);
      // the note ends at step 8 (1 s at 16 kHz = frame 16000); after its release it is quiet
      expect(rms(out, 20000, 30000), sound).toBeLessThan(0.01);
    }
  });
});

describe('sound library', () => {
  it('every sound renders cleanly at its defaults', () => {
    const sr = 22050;
    for (const def of SOUNDS) {
      const data = renderSound(def, { bpm: 140, tonic: 5, mode: 'minor', values: {} }, sr);
      expect(finite(data.channels), def.id).toBe(true);
      expect(data.channels).toHaveLength(2);
      expect(peakOf(data.channels), def.id).toBeCloseTo(Math.pow(10, (def.peakDb ?? -1) / 20), 2);
      expect(rms(data.channels[0]), def.id).toBeGreaterThan(0.005);
      if (def.loop) {
        // loops are whole bars at the tempo
        const beats = (data.channels[0].length / sr) * (140 / 60);
        expect(Math.abs(beats - Math.round(beats)), def.id).toBeLessThan(0.01);
        expect(Math.round(beats) % 4, def.id).toBe(0);
      }
    }
  });

  it('one-shots end where they fall silent (no long inaudible tails)', () => {
    const sr = 16000;
    // (a held sound's release is cut to length instead, and checked below)
    for (const def of SOUNDS.filter((d) => !d.loop && !renderSound(d, { bpm: 128, tonic: 9, mode: 'minor', values: {} }, 8000).sustain)) {
      const chs = renderSound(def, { bpm: 128, tonic: 9, mode: 'minor', values: {} }, sr).channels;
      // the last 12 ms (before the 3 ms fade) still has something in it, in one channel or the other
      const n = chs[0].length;
      const tail = chs.flatMap((c) => Array.from(c.subarray(Math.max(0, n - Math.round(0.012 * sr)), n - Math.round(0.004 * sr)), Math.abs));
      expect(Math.max(...tail), def.id).toBeGreaterThan(0.0005);
    }
  });

  it('every one-shot at its defaults is short and concise', () => {
    const sr = 22050;
    // longest default length, seconds (the tempo-tied ones at 90 and 140 BPM)
    const max: Record<string, number> = { subdrop: 1.6, airhorn: 0.9, siren: 1.6, riser: 2.8, snareroll: 5.5, downlifter: 1.9, impact: 1.5, revcymbal: 1.4, laser: 0.45, glitch: 0.9, modem: 1.2, powerup: 1.8, powerdown: 0.9 };
    for (const def of SOUNDS.filter((d) => !d.loop)) {
      expect(max[def.id], `${def.id} needs a limit`).toBeGreaterThan(0);
      for (const bpm of [90, 140]) {
        const data = renderSound(def, { bpm, tonic: 5, mode: 'minor', values: {} }, sr);
        expect(data.channels[0].length / sr, `${def.id} @${bpm}`).toBeLessThanOrEqual(max[def.id]);
      }
    }
  });

  it('held sounds loop a steady, click-free sustain and release within 0.35 s', () => {
    const sr = 22050;
    const held = SOUNDS.filter((d) => !d.loop && renderSound(d, { bpm: 120, tonic: 0, mode: 'minor', values: {} }, sr).sustain);
    expect(held.map((d) => d.id)).toEqual(expect.arrayContaining(['airhorn', 'siren', 'modem']));
    for (const def of held) {
      for (const bpm of [90, 140]) {
        const data = renderSound(def, { bpm, tonic: 0, mode: 'minor', values: {} }, sr);
        const { start, end } = data.sustain!;
        const n = data.channels[0].length;
        expect(start, def.id).toBeGreaterThan(0);
        expect(end, def.id).toBeGreaterThan(start);
        expect(end, def.id).toBeLessThanOrEqual(n);
        expect((n - end) / sr, `${def.id} release`).toBeLessThanOrEqual(0.35);
        expect((end - start) / sr, `${def.id} loop`).toBeGreaterThan(0.2);
        for (const c of data.channels) {
          const loop = c.subarray(start, end);
          const diffs = Array.from({ length: loop.length - 1 }, (_, i) => Math.abs(loop[i + 1] - loop[i])).sort((a, b) => a - b);
          const p999 = diffs[Math.floor(diffs.length * 0.999)];
          // the step across the wrap is an ordinary step
          expect(Math.abs(c[start] - c[end - 1]), `${def.id} seam`).toBeLessThanOrEqual(p999 * 1.5 + 1e-4);
          // the level holds steady along the loop
          const w = Math.round(0.04 * sr);
          const levels = Array.from({ length: Math.floor(loop.length / w) }, (_, k) => rms(loop, k * w, (k + 1) * w));
          const mid = [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 2)];
          for (const l of levels) {
            expect(l, `${def.id} level`).toBeGreaterThan(mid * 0.5);
            expect(l, `${def.id} level`).toBeLessThan(mid * 1.6);
          }
          // the release dies away
          expect(rms(c, end, n), def.id).toBeLessThan(rms(loop) * 0.8);
        }
      }
    }
    // sounds that are not held say so
    expect(renderSound(soundById('impact')!, { bpm: 120, tonic: 0, mode: 'minor', values: {} }, sr).sustain).toBeUndefined();
  });

  it('the air horn is a single blast: no pattern, and its echo only sounds in the release', () => {
    const def = soundById('airhorn')!;
    expect(def.params.some((p) => p.id === 'pattern')).toBe(false);
    const sr = 22050;
    const dry = renderSound(def, { bpm: 120, tonic: 0, mode: 'minor', values: { echo: 0 } }, sr);
    const wet = renderSound(def, { bpm: 120, tonic: 0, mode: 'minor', values: { echo: 1 } }, sr);
    const { start, end } = wet.sustain!;
    expect(start).toBe(dry.sustain!.start);
    expect(end).toBe(dry.sustain!.end);
    expect(wet.channels[0].length / sr).toBeGreaterThan(0.55);
    expect(wet.channels[0].length / sr).toBeLessThan(0.9);
    // the held part has the same shape with and without echo (only the overall level differs)
    const a = dry.channels[0].subarray(start, end);
    const b = wet.channels[0].subarray(start, end);
    const k = rms(a) / rms(b);
    let worst = 0;
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i] * k));
    expect(worst).toBeLessThan(0.02);
  });

  it('a riser lasts exactly its bars and gets louder', () => {
    const sr = 16000;
    const data = renderSound(soundById('riser')!, { bpm: 120, tonic: 0, mode: 'minor', values: { bars: '2' } }, sr);
    expect(data.channels[0].length).toBe(4 * sr);
    expect(rms(data.channels[0], 3 * sr, 4 * sr)).toBeGreaterThan(rms(data.channels[0], 0, sr) * 4);
  });

  it('wind strength changes the sound itself, not only its (levelled) volume', () => {
    const sr = 16000;
    const wind = (strength: number) => renderSound(soundById('wind')!, { bpm: 120, tonic: 0, mode: 'minor', values: { bars: '4', strength } }, sr).channels[0];
    const calm = wind(0);
    const gale = wind(1);
    const zc = (c: Float32Array) => c.reduce((n, v, i) => n + (i && (v >= 0) !== (c[i - 1] >= 0) ? 1 : 0), 0) / c.length;
    // brighter: more zero crossings
    expect(zc(gale)).toBeGreaterThan(zc(calm) * 1.15);
    // gustier: quarter-second loudness swings further between lulls and gusts
    const swing = (c: Float32Array) => {
      const w = sr / 4;
      const levels = Array.from({ length: Math.floor(c.length / w) }, (_, k) => rms(c, k * w, (k + 1) * w));
      return Math.max(...levels) / Math.max(1e-9, Math.min(...levels));
    };
    expect(swing(gale)).toBeGreaterThan(swing(calm));
  });

  it('the wub loops without a click at the seam', () => {
    const sr = 22050;
    const c = renderSound(soundById('wub')!, { bpm: 140, tonic: 5, mode: 'minor', values: {} }, sr).channels[0];
    const diffs = Array.from({ length: c.length - 1 }, (_, i) => Math.abs(c[i + 1] - c[i])).sort((a, b) => a - b);
    const p999 = diffs[Math.floor(diffs.length * 0.999)];
    expect(Math.abs(c[0] - c[c.length - 1])).toBeLessThanOrEqual(p999);
  });

  it('keeps only valid parameter values', () => {
    const def = soundById('wub')!;
    const v = cleanValues(def, { rate: '1/8T', shape: 'bogus', drive: 7, extra: 1 });
    expect(v.rate).toBe('1/8T');
    expect(v.shape).toBe('sine');
    expect(v.drive).toBe(1);
    expect('extra' in v).toBe(false);
  });

  it('follows the key: a higher tonic gives a higher wub', () => {
    const sr = 16000;
    const lo = renderSound(soundById('808')!, { bpm: 120, tonic: 4, mode: 'minor', values: { slide: 'none' } }, sr).channels[0];
    const hi = renderSound(soundById('808')!, { bpm: 120, tonic: 11, mode: 'minor', values: { slide: 'none' } }, sr).channels[0];
    const crossings = (c: Float32Array) => {
      let n = 0;
      for (let i = 2000; i < 6000; i++) if (c[i - 1] < 0 && c[i] >= 0) n++;
      return n;
    };
    expect(crossings(hi)).toBeGreaterThan(crossings(lo));
  });
});
