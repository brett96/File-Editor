import { describe, expect, it } from 'vitest';
import {
  AUTO_PARAMS,
  WOBBLE_RATES,
  applyEvents,
  autoParam,
  gainToVol,
  hzToV,
  insertPoint,
  moveIndices,
  paintStroke,
  pointsInBox,
  rateToV,
  removeIndices,
  reschedule,
  scheduleEvents,
  simplify,
  valueAt,
  volGain,
  vToHz,
  vToRate,
  wobbleLfo,
  type AutoPoint,
  type ParamLike,
} from '../src/core/audio/automation';
import { buildMultitrack, laneRest, loadSession, newSession, newTrack, WOB_CENTS, type MtSession, type MtTrack } from '../src/core/audio/multitrack';

const UNITY = gainToVol(1);

// ── a stand-in for Web Audio that records what is scheduled ──

class FakeParam implements ParamLike {
  events: { m: string; v?: number; t: number }[] = [];
  constructor(public value = 0) {}
  setValueAtTime(v: number, t: number) {
    this.events.push({ m: 'set', v, t });
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push({ m: 'lin', v, t });
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.events.push({ m: 'exp', v, t });
  }
  cancelScheduledValues(t: number) {
    this.events.push({ m: 'cancel', t });
  }
  cancelAndHoldAtTime(t: number) {
    this.events.push({ m: 'hold', t });
  }
}

class FakeNode {
  out: FakeNode[] = [];
  type = '';
  buffer: { duration: number; getChannelData(c: number): Float32Array } | null = null;
  started: number[][] = [];
  [k: string]: unknown;
  constructor(public kind: string, params: Record<string, number> = {}) {
    for (const [k, v] of Object.entries(params)) this[k] = new FakeParam(v);
  }
  connect<T>(x: T): T {
    this.out.push(x as unknown as FakeNode);
    return x;
  }
  disconnect() {}
  start(...a: number[]) {
    this.started.push(a);
  }
  stop() {}
  p(name: string) {
    return this[name] as FakeParam;
  }
}

function fakeCtx(sampleRate = 48000) {
  const made: FakeNode[] = [];
  const mk = (kind: string, params: Record<string, number> = {}) => {
    const n = new FakeNode(kind, params);
    made.push(n);
    return n;
  };
  const ctx = {
    made,
    sampleRate,
    currentTime: 0,
    createGain: () => mk('gain', { gain: 1 }),
    createAnalyser: () => mk('analyser'),
    createDynamicsCompressor: () => mk('comp', { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 }),
    createConvolver: () => mk('conv'),
    createDelay: () => mk('delay', { delayTime: 0 }),
    createBiquadFilter: () => mk('biquad', { frequency: 350, Q: 1, gain: 0, detune: 0 }),
    createStereoPanner: () => mk('pan', { pan: 0 }),
    createWaveShaper: () => mk('shaper'),
    createBufferSource: () => mk('source', { playbackRate: 1 }),
    createBuffer: (ch: number, len: number, sr: number) => {
      const data = Array.from({ length: ch }, () => new Float32Array(len));
      return { numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, getChannelData: (c: number) => data[c] };
    },
  };
  return ctx;
}

/** The nodes of a one-track session's track, found by following the connections. */
function trackNodes(made: FakeNode[]) {
  const pan = made.find((n) => n.kind === 'pan')!;
  const vol = made.find((n) => n.kind === 'gain' && n.out.includes(pan))!;
  const cut = made.find((n) => n.kind === 'biquad' && n.type === 'highpass')!;
  const lp = cut.out[0];
  const shaper = made.find((n) => n.kind === 'shaper') ?? null;
  const wobFilter = shaper ? made.find((n) => n.kind === 'biquad' && n.out.includes(shaper))! : null;
  const depth = wobFilter ? made.find((n) => n.kind === 'gain' && n.out.includes(wobFilter.p('detune') as unknown as FakeNode))! : null;
  return { pan, vol, cut, lp, shaper, wobFilter, depth };
}

const session = (t: Partial<MtTrack>): MtSession => ({ ...newSession(), tracks: [{ ...newTrack(0), ...t }] });

describe('automation curves', () => {
  const ps: AutoPoint[] = [
    { t: 1, v: 0.2 },
    { t: 3, v: 0.6 },
    { t: 3, v: 0.9 },
    { t: 5, v: 0.1 },
  ];

  it('a ramp lane is a straight line between points, held before the first and after the last', () => {
    expect(valueAt(ps, 0, 'ramp')).toBe(0.2);
    expect(valueAt(ps, 2, 'ramp')).toBeCloseTo(0.4, 9);
    // two points at one time: a jump, and at that instant it has already happened
    expect(valueAt(ps, 3, 'ramp')).toBe(0.9);
    expect(valueAt(ps, 4, 'ramp')).toBeCloseTo(0.5, 9);
    expect(valueAt(ps, 9, 'ramp')).toBe(0.1);
    expect(valueAt([], 1, 'ramp')).toBeNaN();
  });

  it('a step lane holds each value until the next point', () => {
    expect(valueAt(ps, 2.99, 'step')).toBe(0.2);
    expect(valueAt(ps, 3, 'step')).toBe(0.9);
    expect(valueAt(ps, 4.5, 'step')).toBe(0.9);
  });

  it('adds, moves, finds and removes points without breaking their order', () => {
    const a = insertPoint(ps, { t: 2, v: 0.5 });
    expect(a.index).toBe(1);
    expect(a.points.map((p) => p.t)).toEqual([1, 2, 3, 3, 5]);
    // a point added where others are goes after them
    expect(insertPoint(ps, { t: 3, v: 0 }).index).toBe(3);
    // values stay on the lane
    expect(insertPoint(ps, { t: 6, v: 1.4 }).points[4].v).toBe(1);
    // a point moves only as far as its neighbours, and stops at the top
    const moved = moveIndices(ps, new Set([0]), 10, 0.95);
    expect(moved[0]).toEqual({ t: 3, v: 1 });
    expect(moveIndices(ps, new Set([0]), -5, 0)[0].t).toBe(0);
    // a group moves together: the last of it stops at the next unmoving point
    const g = moveIndices(ps, new Set([1, 2]), 3, 0);
    expect(g.map((p) => p.t)).toEqual([1, 5, 5, 5]);
    // the last point has nothing after it to stop at
    expect(moveIndices(ps, new Set([2, 3]), 3, 0).map((p) => p.t)).toEqual([1, 3, 6, 8]);
    expect(pointsInBox(ps, 0.5, 3.5, 0.5, 1)).toEqual([1, 2]);
    expect(removeIndices(ps, [1, 2]).map((p) => p.t)).toEqual([1, 5]);
  });

  it('simplifies a painted stroke to the points that shape it', () => {
    const line = Array.from({ length: 101 }, (_, i) => ({ t: i / 10, v: i / 100 }));
    expect(simplify(line, 0.01)).toEqual([line[0], line[100]]);
    const vee = Array.from({ length: 101 }, (_, i) => ({ t: i / 10, v: Math.abs(i - 50) / 50 }));
    const s = simplify(vee, 0.01);
    expect(s.map((p) => p.t)).toEqual([0, 5, 10]);
    // a wavy stroke keeps its shape within the tolerance
    const wave = Array.from({ length: 400 }, (_, i) => ({ t: i / 100, v: 0.5 + 0.4 * Math.sin(i / 20) }));
    const w = simplify(wave, 0.02);
    expect(w.length).toBeLessThan(60);
    for (const p of wave) expect(Math.abs(valueAt(w, p.t, 'ramp') - p.v)).toBeLessThanOrEqual(0.02 + 1e-9);
  });

  it('painting replaces the points under the stroke and keeps the rest', () => {
    const base: AutoPoint[] = [
      { t: 0, v: 0.5 },
      { t: 2, v: 0.5 },
      { t: 4, v: 0.5 },
      { t: 8, v: 0.5 },
    ];
    const stroke = Array.from({ length: 31 }, (_, i) => ({ t: 1 + i / 10, v: 0.9 }));
    const out = paintStroke(base, stroke, 'ramp');
    expect(out).toEqual([{ t: 0, v: 0.5 }, { t: 1, v: 0.9 }, { t: 4, v: 0.9 }, { t: 8, v: 0.5 }]);
    // on a step lane repeated values go: only the changes are left
    const steps = paintStroke([], [0, 1, 2, 3, 4, 5].map((t) => ({ t, v: t < 3 ? rateToV('1/4') : rateToV('1/16') })), 'step');
    expect(steps.map((p) => p.t)).toEqual([0, 3]);
  });
});

describe('parameters', () => {
  it('the volume lane has a fader taper: 0 dB at about 80 %, +6 dB at the top, silence at the bottom', () => {
    expect(volGain(UNITY)).toBeCloseTo(1, 9);
    expect(UNITY).toBeGreaterThan(0.78);
    expect(UNITY).toBeLessThan(0.81);
    expect(20 * Math.log10(volGain(1))).toBeCloseTo(6.02, 1);
    expect(volGain(0)).toBe(0);
    expect(autoParam('volume').format(UNITY)).toBe('0.0 dB');
    expect(autoParam('volume').format(0)).toBe('−∞ dB');
  });

  it('filter lanes run 20 Hz … 20 kHz evenly per octave', () => {
    expect(vToHz(0)).toBeCloseTo(20, 6);
    expect(vToHz(1)).toBeCloseTo(20000, 3);
    expect(vToHz(0.5)).toBeCloseTo(Math.sqrt(20 * 20000), 3);
    expect(hzToV(632.4555)).toBeCloseTo(0.5, 4);
    expect(autoParam('lowpass').format(1)).toBe('Open (20 kHz)');
    expect(autoParam('highpass').format(0)).toBe('Off (20 Hz)');
  });

  it('the wobble rate lane steps through note values, triplets included', () => {
    expect(WOBBLE_RATES.map((r) => r.id)).toEqual(['1/1', '1/2', '1/2T', '1/4', '1/4T', '1/8', '1/8T', '1/16', '1/16T', '1/32']);
    const spec = autoParam('wobbleRate');
    expect(spec.mode).toBe('step');
    expect(vToRate(rateToV('1/8T')).id).toBe('1/8T');
    // a height between two speeds snaps to one of them
    expect(spec.format(spec.quantize(rateToV('1/4') + 0.02))).toBe('1/4');
    expect(spec.value(rateToV('1/16'))).toBe(4);
    for (const p of AUTO_PARAMS) expect(p.help.length).toBeGreaterThan(40);
  });

  it('a lane with no points rests at the track\'s own setting', () => {
    const t = { ...newTrack(0), pan: -0.5, lowCut: 200, wobble: { on: true, rate: '1/8' as const, shape: 'sine' as const, depth: 0.3, cutoff: 100, resonance: 0.4, drive: 0 } };
    expect(laneRest(t, 'volume')).toBeCloseTo(UNITY, 9);
    expect(laneRest(t, 'pan')).toBe(0.25);
    expect(vToHz(laneRest(t, 'highpass'))).toBeCloseTo(200, 6);
    expect(laneRest(t, 'lowpass')).toBe(1);
    expect(vToRate(laneRest(t, 'wobbleRate')).id).toBe('1/8');
    expect(laneRest(t, 'wobbleDepth')).toBe(0.3);
  });
});

describe('scheduling automation', () => {
  it('starting in the middle of a ramp begins at the value there', () => {
    const ps = [
      { t: 2, v: 0.2 },
      { t: 6, v: 0.6 },
    ];
    const ev = scheduleEvents(ps, 'pan', 4);
    expect(ev[0]).toEqual({ t: 4, kind: 'set', value: expect.closeTo(-0.2, 9) });
    expect(ev[1]).toEqual({ t: 6, kind: 'linear', value: expect.closeTo(0.2, 9) });
    expect(ev.length).toBe(2);
    // before the first point: its value, held until it
    const early = scheduleEvents(ps, 'pan', 0);
    expect(early.map((e) => [e.t, e.kind])).toEqual([[0, 'set'], [2, 'linear'], [6, 'linear']]);
    expect(early[0].value).toBeCloseTo(-0.6, 9);
    // past the last point: just its value
    expect(scheduleEvents(ps, 'pan', 9)).toEqual([{ t: 9, kind: 'set', value: expect.closeTo(0.2, 9) }]);
    expect(scheduleEvents([], 'pan', 0)).toEqual([]);
  });

  it('a volume fade follows the taper in short pieces and ends exactly at its target', () => {
    const ev = scheduleEvents([{ t: 0, v: UNITY }, { t: 2, v: 0 }], 'volume', 0);
    expect(ev[0]).toEqual({ t: 0, kind: 'set', value: expect.closeTo(1, 9) });
    expect(ev.length).toBeGreaterThan(30);
    expect(ev.at(-1)).toEqual({ t: 2, kind: 'linear', value: 0 });
    for (let i = 1; i < ev.length; i++) {
      expect(ev[i].t).toBeGreaterThan(ev[i - 1].t);
      expect(ev[i].value).toBeLessThan(ev[i - 1].value);
    }
    // halfway down the lane is well below half the gain (−18 dB): the taper, not a straight gain line
    const mid = ev.find((e) => Math.abs(e.t - 1) < 1e-9)!;
    expect(mid.value).toBeCloseTo(volGain(UNITY / 2), 9);
  });

  it('filters ramp exponentially; the wobble rate steps', () => {
    const lp = scheduleEvents([{ t: 1, v: 1 }, { t: 3, v: 0.3 }], 'lowpass', 0);
    expect(lp.map((e) => e.kind)).toEqual(['set', 'exp', 'exp']);
    expect(lp[2].value).toBeCloseTo(vToHz(0.3), 6);
    const rate = scheduleEvents([{ t: 0, v: rateToV('1/4') }, { t: 2, v: rateToV('1/16') }], 'wobbleRate', 1);
    expect(rate.map((e) => [e.t, e.kind, e.value])).toEqual([[1, 'set', 1], [2, 'set', 4]]);
    const depth = scheduleEvents([{ t: 0, v: 0.5 }], 'wobbleDepth', 0, (v) => v * WOB_CENTS);
    expect(depth[0].value).toBe(WOB_CENTS / 2);
  });

  it('timeline times land at context time when + (t − from)', () => {
    const p = new FakeParam();
    applyEvents(p, scheduleEvents([{ t: 2, v: 0.2 }, { t: 6, v: 0.6 }], 'pan', 4), 4, 10);
    expect(p.events).toEqual([
      { m: 'set', v: expect.closeTo(-0.2, 9), t: 10 },
      { m: 'lin', v: expect.closeTo(0.2, 9), t: 12 },
    ]);
  });

  it('an edit while playing holds where the param is, then follows the new curve; no points goes back to rest', () => {
    const p = new FakeParam();
    reschedule(p, scheduleEvents([{ t: 0, v: 0 }, { t: 10, v: 1 }], 'pan', 5), 20, 0);
    expect(p.events[0]).toEqual({ m: 'hold', t: 20 });
    expect(p.events[1]).toEqual({ m: 'set', v: expect.closeTo(0, 9), t: 20 });
    expect(p.events[2]).toEqual({ m: 'lin', v: 1, t: 25 });
    const q = new FakeParam();
    reschedule(q, [], 3, 0.25);
    expect(q.events).toEqual([{ m: 'hold', t: 3 }, { m: 'set', v: 0.25, t: 3 }]);
    // without cancelAndHoldAtTime: cancel from then on
    const r = new FakeParam() as ParamLike & { events: FakeParam['events'] };
    (r as { cancelAndHoldAtTime?: unknown }).cancelAndHoldAtTime = undefined;
    reschedule(r, [], 3, 0.5);
    expect(r.events[0]).toEqual({ m: 'cancel', t: 3 });
  });
});

describe('the wobble LFO', () => {
  const sr = 3000;
  it('is locked to the beat: the same wherever playback starts', () => {
    const a = wobbleLfo({ bpm: 140, shape: 'sine', rate: '1/8T', lane: null, from: 0, seconds: 6, sr });
    const b = wobbleLfo({ bpm: 140, shape: 'sine', rate: '1/8T', lane: null, from: 2.5, seconds: 3, sr });
    // after the smoother settles (a few ms), identical
    for (let i = 60; i < b.length; i += 7) expect(b[i]).toBeCloseTo(a[i + 2.5 * sr], 6);
    expect(Math.min(...a)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...a)).toBeLessThanOrEqual(1);
  });

  it('starts each beat closed (sine) and is open halfway through a cycle', () => {
    const bpm = 120;
    const a = wobbleLfo({ bpm, shape: 'sine', rate: '1/4', lane: null, from: 0, seconds: 4, sr, smoothHz: 1e6 });
    const beat = 0.5 * sr;
    expect(a[Math.round(beat * 2)]).toBeLessThan(0.01);
    expect(a[Math.round(beat * 2.5)]).toBeGreaterThan(0.99);
  });

  it('steps to a rate lane\'s speeds at its points', () => {
    const bpm = 120;
    const lane = [
      { t: 0, v: rateToV('1/4') },
      { t: 2, v: rateToV('1/16') },
    ];
    const a = wobbleLfo({ bpm, shape: 'square', rate: '1/4', lane, from: 0, seconds: 4, sr, smoothHz: 1e6 });
    const rises = (from: number, to: number) => {
      let n = 0;
      for (let i = Math.round(from * sr) + 1; i < Math.round(to * sr); i++) if (a[i] > 0.5 && a[i - 1] <= 0.5) n++;
      return n;
    };
    // 1/4 at 120 BPM: 2 cycles a second; 1/16: 8
    expect(rises(0.01, 1.99)).toBe(3);
    expect(rises(2.01, 3.99)).toBe(15);
  });
});

describe('the multitrack graph schedules lanes from the play position', () => {
  it('an old session (no lanes, kinds or wobble) builds as before, with no automation', () => {
    const old = JSON.parse(JSON.stringify({ ...newSession(), tracks: [newTrack(0)] }));
    const s = loadSession(old);
    expect(s.tracks[0].kind).toBeUndefined();
    const ctx = fakeCtx();
    buildMultitrack(ctx as unknown as BaseAudioContext, s, new Map(), 0, 0, new FakeNode('dest') as unknown as AudioNode, true);
    const n = trackNodes(ctx.made);
    expect(n.vol.p('gain').events).toEqual([]);
    expect(n.pan.p('pan').events).toEqual([]);
    expect(n.shaper).toBeNull();
    // the low-pass waits wide open at Nyquist, where it passes everything unchanged
    expect(n.lp.p('frequency').value).toBe(24000);
  });

  it('volume, pan and filter lanes become AudioParam automation starting mid-envelope', () => {
    const s = session({
      pan: 0.3,
      lanes: [
        { id: 'a1', param: 'volume', points: [{ t: 2, v: UNITY }, { t: 6, v: 0 }] },
        { id: 'a2', param: 'pan', points: [{ t: 0, v: 0 }, { t: 8, v: 1 }] },
        { id: 'a3', param: 'lowpass', points: [{ t: 0, v: 1 }, { t: 10, v: 0.5 }] },
      ],
    });
    const ctx = fakeCtx();
    buildMultitrack(ctx as unknown as BaseAudioContext, s, new Map(), 4, 10, new FakeNode('dest') as unknown as AudioNode, true);
    const n = trackNodes(ctx.made);
    const vol = n.vol.p('gain').events;
    expect(vol[0]).toEqual({ m: 'set', v: expect.closeTo(volGain(UNITY / 2), 9), t: 10 });
    expect(vol.at(-1)).toEqual({ m: 'lin', v: 0, t: 12 });
    const pan = n.pan.p('pan').events;
    expect(pan[0]).toEqual({ m: 'set', v: expect.closeTo(0, 9), t: 10 });
    expect(pan[1]).toEqual({ m: 'lin', v: 1, t: 14 });
    // the pan knob's own value is not written over the lane
    expect(n.pan.p('pan').value).toBe(0);
    const lp = n.lp.p('frequency').events;
    expect(lp[0].m).toBe('set');
    expect(lp[0].v).toBeCloseTo(vToHz(0.8), 6);
    expect(lp[1]).toEqual({ m: 'exp', v: expect.closeTo(vToHz(0.5), 6), t: 16 });
  });

  it('a lane edited while playing is re-timed from now; a removed lane goes back to the knob', () => {
    const s = session({ pan: 0.3, lanes: [{ id: 'a2', param: 'pan', points: [{ t: 0, v: 0 }, { t: 8, v: 1 }] }] });
    const ctx = fakeCtx();
    const g = buildMultitrack(ctx as unknown as BaseAudioContext, s, new Map(), 0, 1, new FakeNode('dest') as unknown as AudioNode, true);
    const n = trackNodes(ctx.made);
    const pan = n.pan.p('pan');
    pan.events.length = 0;
    ctx.currentTime = 3; // two seconds into the timeline
    g.update({ ...s, tracks: [{ ...s.tracks[0], lanes: [{ id: 'a2', param: 'pan', points: [{ t: 0, v: 1 }, { t: 4, v: 0 }] }] }] });
    expect(pan.events[0]).toEqual({ m: 'hold', t: 3.01 });
    expect(pan.events[1].m).toBe('set');
    expect(pan.events[1].t).toBe(3.01);
    expect(pan.events[1].v).toBeCloseTo(1 - 2.01 / 2, 6);
    expect(pan.events[2]).toEqual({ m: 'lin', v: -1, t: 5 });
    // an unchanged lane is left alone
    pan.events.length = 0;
    g.update({ ...s, tracks: [{ ...s.tracks[0], lanes: [{ id: 'a2', param: 'pan', points: [{ t: 0, v: 1 }, { t: 4, v: 0 }] }] }] });
    expect(pan.events).toEqual([]);
    g.update({ ...s, tracks: [{ ...s.tracks[0], lanes: [] }] });
    expect(pan.events).toEqual([{ m: 'hold', t: 3.01 }, { m: 'set', v: 0.3, t: 3.01 }]);
  });

  it('the wobble insert: a low-pass swept through its detune by a beat-locked LFO', () => {
    const s = session({
      wobble: { on: true, rate: '1/8', shape: 'sine', depth: 0.5, cutoff: 120, resonance: 0.4, drive: 0.3 },
      lanes: [{ id: 'a4', param: 'wobbleDepth', points: [{ t: 0, v: 0 }, { t: 4, v: 1 }] }],
    });
    const ctx = fakeCtx();
    buildMultitrack(ctx as unknown as BaseAudioContext, s, new Map(), 1, 0.5, new FakeNode('dest') as unknown as AudioNode, true);
    const n = trackNodes(ctx.made);
    expect(n.shaper).not.toBeNull();
    expect(n.wobFilter!.type).toBe('lowpass');
    expect(n.wobFilter!.p('frequency').value).toBe(120);
    expect(n.wobFilter!.p('Q').value).toBeCloseTo(6, 9);
    expect(n.shaper!.curve).toBeInstanceOf(Float32Array);
    // the depth lane, scaled to cents
    const depth = n.depth!.p('gain').events;
    expect(depth[0]).toEqual({ m: 'set', v: expect.closeTo(WOB_CENTS / 4, 6), t: 0.5 });
    expect(depth[1]).toEqual({ m: 'lin', v: WOB_CENTS, t: 3.5 });
    // the LFO plays from where playback starts, in step with the beat
    const lfo = ctx.made.find((x) => x.kind === 'source' && x.out.includes(n.depth!))!;
    expect(lfo.started[0]).toEqual([0.5]);
    const data = lfo.buffer!.getChannelData(0);
    const ref = wobbleLfo({ bpm: 120, shape: 'sine', rate: '1/8', lane: null, from: 1, seconds: 4, sr: 3000 });
    expect(data[300]).toBeCloseTo(ref[300], 6);
  });

  it('a note clip plays its render from the clip\'s start, letting the release ring on', () => {
    const clip = { id: 'c1', fileId: '', start: 2, offset: 4, length: 2, gainDb: 0, fadeIn: 0, fadeOut: 0, notes: [{ pitch: 40, start: 0, length: 1, velocity: 100 }] };
    const s = session({ kind: 'instrument', clips: [clip] });
    const ctx = fakeCtx();
    const buf = { duration: 2.5, getChannelData: () => new Float32Array(1) };
    buildMultitrack(ctx as unknown as BaseAudioContext, s, new Map([['notes:c1', buf as unknown as AudioBuffer]]), 3, 0, new FakeNode('dest') as unknown as AudioNode, true);
    const src = ctx.made.find((x) => x.kind === 'source')!;
    // one second into the clip, at the render's own second 1 (not the content offset), for the rest of the clip and its 0.5 s ring-out
    expect(src.started[0]).toEqual([0, 1, 1.5]);
  });
});

describe('saved sessions', () => {
  it('load whatever version wrote them, falling back to defaults for damaged values', () => {
    const s = loadSession({
      bpm: 'fast',
      grid: 0.25,
      tracks: [
        { id: 't1', name: 'Drums', clips: [{ id: 'c1', fileId: 'f1', start: 1, offset: 0, length: 3, gainDb: -2, fadeIn: 0, fadeOut: 0.5 }] },
        { id: 't2', kind: 'instrument', instrument: { id: 'pad', values: { attack: 1 } }, clips: [{ id: 'c2', start: 0, length: 2, notes: [{ pitch: 60, start: 0, length: 1, velocity: 90 }, { pitch: 'x' }] }], lanes: [{ id: 'l', param: 'pan', points: [{ t: 3, v: 2 }, { t: 1, v: 0.5 }] }, { param: 'bogus', points: [] }] },
      ],
    });
    expect(s.bpm).toBe(120);
    expect(s.grid).toBe(0.25);
    expect(s.tracks[0].clips[0]).toMatchObject({ fileId: 'f1', start: 1, gainDb: -2, fadeOut: 0.5 });
    expect(s.tracks[0].kind).toBeUndefined();
    expect(s.tracks[1].kind).toBe('instrument');
    expect(s.tracks[1].instrument).toEqual({ id: 'pad', values: { attack: 1 } });
    expect(s.tracks[1].clips[0].notes).toEqual([{ pitch: 60, start: 0, length: 1, velocity: 90 }]);
    expect(s.tracks[1].lanes).toEqual([{ id: 'l', param: 'pan', points: [{ t: 1, v: 0.5 }, { t: 3, v: 1 }] }]);
    expect(loadSession(null).tracks.length).toBe(4);
  });
});
