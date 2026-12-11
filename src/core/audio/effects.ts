/**
 * Audio Pro's effects. Each is plain data (parameters with ranges and defaults) plus one
 * `processEffect` that renders a selection offline: Web Audio nodes in an OfflineAudioContext
 * for filters, dynamics and space (the browser's optimized native DSP), pure DSP for the rest.
 *
 * The preview plays the *same* rendering of a few seconds of the selection, so what you hear
 * before Apply is exactly what Apply writes. (Real-time preview through live nodes would react
 * faster to a knob, but could differ from the result: pitch, stretch, limiter and noise
 * reduction have no live-node equivalent.)
 */
import { gateRange, integratedLoudness, limit, reduceNoise, frames, type AudioData } from '../studio/dsp';
import { fade, gain, normalizePeak, type FadeCurve } from './edit';
import { pitchShift, timeStretch, varispeed } from './stretch';

export type EffectId =
  | 'amplify'
  | 'normalize'
  | 'fade-in'
  | 'fade-out'
  | 'eq'
  | 'filter'
  | 'compressor'
  | 'limiter'
  | 'gate'
  | 'noise-reduction'
  | 'reverb'
  | 'delay'
  | 'chorus'
  | 'flanger'
  | 'tremolo'
  | 'distortion'
  | 'stereo'
  | 'pitch'
  | 'tempo'
  | 'speed';

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  default: number;
  /** a choice instead of a number: value is the option's index */
  options?: string[];
  /** logarithmic slider (frequencies) */
  log?: boolean;
}

export interface EffectDef {
  id: EffectId;
  label: string;
  group: 'Amplitude' | 'EQ & filters' | 'Dynamics' | 'Restoration' | 'Reverb & delay' | 'Modulation' | 'Time & pitch';
  description: string;
  params: ParamSpec[];
  /** the result is longer or shorter than the selection */
  changesLength?: boolean;
  /** needs a captured noise print */
  needsNoiseProfile?: boolean;
}

const hz = (key: string, label: string, def: number, min = 20, max = 20000): ParamSpec => ({ key, label, min, max, step: 1, unit: 'Hz', default: def, log: true });
const db = (key: string, label: string, def: number, min = -24, max = 24, step = 0.1): ParamSpec => ({ key, label, min, max, step, unit: 'dB', default: def });
const pct = (key: string, label: string, def: number, min = 0, max = 100): ParamSpec => ({ key, label, min, max, step: 1, unit: '%', default: def });
const ms = (key: string, label: string, def: number, min: number, max: number, step = 1): ParamSpec => ({ key, label, min, max, step, unit: 'ms', default: def });

export const FADE_CURVES: FadeCurve[] = ['equal-power', 'linear', 's-curve', 'logarithmic', 'exponential'];
const FADE_LABELS = ['Equal power', 'Linear', 'S-curve', 'Fast start (log)', 'Slow start (exp)'];
/** a fade-out runs the same curves backwards: the log curve holds the level and drops late, the exp one drops early */
const FADE_OUT_LABELS = ['Equal power', 'Linear', 'S-curve', 'Slow start (log)', 'Fast start (exp)'];

export const EFFECTS: EffectDef[] = [
  { id: 'amplify', label: 'Amplify', group: 'Amplitude', description: 'Raise or lower the level by a fixed amount.', params: [db('gain', 'Gain', 3, -48, 24)] },
  {
    id: 'normalize',
    label: 'Normalize',
    group: 'Amplitude',
    description: 'Bring the loudest peak, or the integrated loudness (LUFS, as streaming services measure it), to a target.',
    params: [
      { key: 'mode', label: 'Measure', min: 0, max: 1, step: 1, default: 0, options: ['Peak (dBFS)', 'Loudness (LUFS)'] },
      { key: 'target', label: 'Target', min: -40, max: 0, step: 0.1, unit: 'dB / LUFS', default: -1 },
      { key: 'independent', label: 'Channels', min: 0, max: 1, step: 1, default: 0, options: ['Linked', 'Each on its own'] },
    ],
  },
  { id: 'fade-in', label: 'Fade in', group: 'Amplitude', description: 'Fade the selection up from silence.', params: [{ key: 'curve', label: 'Curve', min: 0, max: 4, step: 1, default: 0, options: FADE_LABELS }] },
  { id: 'fade-out', label: 'Fade out', group: 'Amplitude', description: 'Fade the selection down to silence.', params: [{ key: 'curve', label: 'Curve', min: 0, max: 4, step: 1, default: 0, options: FADE_OUT_LABELS }] },
  {
    id: 'eq',
    label: 'Parametric EQ',
    group: 'EQ & filters',
    description: 'High-pass, low shelf, two bell bands, high shelf and low-pass.',
    params: [
      hz('hpf', 'High-pass (0 = off)', 0, 0, 1000),
      hz('lowFreq', 'Low shelf', 100, 20, 1000),
      db('lowGain', 'Low gain', 0),
      hz('mid1Freq', 'Bell 1', 400, 40, 16000),
      db('mid1Gain', 'Bell 1 gain', 0),
      { key: 'mid1Q', label: 'Bell 1 Q', min: 0.1, max: 18, step: 0.1, default: 1 },
      hz('mid2Freq', 'Bell 2', 2500, 40, 16000),
      db('mid2Gain', 'Bell 2 gain', 0),
      { key: 'mid2Q', label: 'Bell 2 Q', min: 0.1, max: 18, step: 0.1, default: 1 },
      hz('highFreq', 'High shelf', 8000, 1000, 20000),
      db('highGain', 'High gain', 0),
      hz('lpf', 'Low-pass (0 = off)', 0, 0, 20000),
    ],
  },
  {
    id: 'filter',
    label: 'Filter',
    group: 'EQ & filters',
    description: 'One resonant filter.',
    params: [
      { key: 'type', label: 'Type', min: 0, max: 3, step: 1, default: 0, options: ['Low-pass', 'High-pass', 'Band-pass', 'Notch'] },
      hz('freq', 'Frequency', 1000),
      { key: 'q', label: 'Resonance (Q)', min: 0.1, max: 30, step: 0.1, default: 0.7 },
    ],
  },
  {
    id: 'compressor',
    label: 'Compressor',
    group: 'Dynamics',
    description: 'Evens out the level: everything louder than the threshold is turned down by the ratio.',
    params: [
      db('threshold', 'Threshold', -18, -60, 0),
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, step: 0.1, unit: ': 1', default: 4 },
      db('knee', 'Knee', 6, 0, 40),
      ms('attack', 'Attack', 10, 0, 1000, 0.5),
      ms('release', 'Release', 150, 10, 1000),
      db('makeup', 'Make-up gain', 4, 0, 30),
    ],
  },
  {
    id: 'limiter',
    label: 'Limiter',
    group: 'Dynamics',
    description: 'Look-ahead brick-wall limiter: raise the level without any sample passing the ceiling.',
    params: [db('input', 'Input gain', 3, 0, 24), db('ceiling', 'Ceiling', -1, -12, 0), ms('release', 'Release', 80, 5, 1000)],
  },
  {
    id: 'gate',
    label: 'Noise gate',
    group: 'Dynamics',
    description: 'Silences the pauses between phrases (breaths, room noise, headphone bleed).',
    params: [db('threshold', 'Threshold', -45, -90, 0), ms('attack', 'Attack', 2, 0.1, 100, 0.1), ms('hold', 'Hold', 60, 0, 1000), ms('release', 'Release', 120, 5, 2000)],
  },
  {
    id: 'noise-reduction',
    label: 'Noise reduction',
    group: 'Restoration',
    description: 'Removes steady background noise (hiss, hum, air conditioning). Select a moment of noise alone and Capture noise print first.',
    params: [pct('strength', 'Reduction', 60)],
    needsNoiseProfile: true,
  },
  {
    id: 'reverb',
    label: 'Reverb',
    group: 'Reverb & delay',
    description: 'Puts the sound in a room, from a small booth to a cathedral.',
    params: [
      { key: 'size', label: 'Decay', min: 0.2, max: 8, step: 0.1, unit: 's', default: 1.8 },
      ms('predelay', 'Pre-delay', 20, 0, 200),
      hz('damping', 'Damping (high cut)', 7000, 500, 20000),
      pct('mix', 'Wet', 25),
    ],
  },
  {
    id: 'delay',
    label: 'Delay / echo',
    group: 'Reverb & delay',
    description: 'Repeats of the sound, optionally bouncing between the speakers.',
    params: [
      ms('time', 'Time', 375, 1, 2000),
      pct('feedback', 'Feedback', 35, 0, 95),
      pct('mix', 'Wet', 30),
      hz('tone', 'Repeats high cut', 6000, 500, 20000),
      { key: 'pingpong', label: 'Stereo', min: 0, max: 1, step: 1, default: 1, options: ['Straight', 'Ping-pong'] },
    ],
  },
  {
    id: 'chorus',
    label: 'Chorus',
    group: 'Modulation',
    description: 'Thickens the sound with slightly detuned, delayed copies.',
    params: [{ key: 'rate', label: 'Rate', min: 0.05, max: 8, step: 0.05, unit: 'Hz', default: 0.8 }, ms('depth', 'Depth', 4, 0.1, 20, 0.1), ms('delay', 'Delay', 18, 1, 50, 0.5), pct('mix', 'Wet', 45)],
  },
  {
    id: 'flanger',
    label: 'Flanger',
    group: 'Modulation',
    description: 'The sweeping jet-plane comb of two copies drifting against each other.',
    params: [{ key: 'rate', label: 'Rate', min: 0.02, max: 5, step: 0.01, unit: 'Hz', default: 0.25 }, ms('depth', 'Depth', 2.5, 0.1, 10, 0.1), ms('delay', 'Delay', 2, 0.1, 15, 0.1), pct('feedback', 'Feedback', 50, 0, 95), pct('mix', 'Wet', 50)],
  },
  {
    id: 'tremolo',
    label: 'Tremolo',
    group: 'Modulation',
    description: 'Rhythmic volume wobble.',
    params: [{ key: 'rate', label: 'Rate', min: 0.1, max: 20, step: 0.1, unit: 'Hz', default: 5 }, pct('depth', 'Depth', 50)],
  },
  {
    id: 'distortion',
    label: 'Saturation',
    group: 'Modulation',
    description: 'Warm tape-style saturation up to hard distortion.',
    params: [db('drive', 'Drive', 12, 0, 48), hz('tone', 'Tone (high cut)', 9000, 500, 20000), pct('mix', 'Wet', 100)],
  },
  {
    id: 'stereo',
    label: 'Stereo width & pan',
    group: 'Modulation',
    description: 'Narrow to mono, widen with mid/side, or move the sound left and right.',
    params: [pct('width', 'Width', 100, 0, 200), { key: 'pan', label: 'Pan', min: -100, max: 100, step: 1, unit: 'L / R', default: 0 }],
  },
  {
    id: 'pitch',
    label: 'Pitch shift',
    group: 'Time & pitch',
    description: 'Change the key without changing the tempo.',
    params: [{ key: 'semitones', label: 'Semitones', min: -12, max: 12, step: 1, default: 0 }, { key: 'cents', label: 'Cents', min: -100, max: 100, step: 1, default: 0 }],
  },
  {
    id: 'tempo',
    label: 'Change tempo',
    group: 'Time & pitch',
    description: 'Faster or slower without changing the pitch. Enter a target BPM or a percentage.',
    params: [{ key: 'percent', label: 'Tempo', min: 25, max: 400, step: 0.1, unit: '%', default: 100 }],
    changesLength: true,
  },
  {
    id: 'speed',
    label: 'Change speed (varispeed)',
    group: 'Time & pitch',
    description: 'Like a turntable: faster is also higher.',
    params: [{ key: 'percent', label: 'Speed', min: 25, max: 400, step: 0.1, unit: '%', default: 100 }],
    changesLength: true,
  },
];

export const effectDef = (id: EffectId) => EFFECTS.find((e) => e.id === id)!;

export function defaultParams(id: EffectId): Record<string, number> {
  return Object.fromEntries(effectDef(id).params.map((p) => [p.key, p.default]));
}

// ── Web Audio rendering ──────────────────────────────────────────────────

type Build = (ctx: BaseAudioContext, input: AudioNode) => AudioNode;

/** Renders `a` through a node graph offline (same channel count; `tail` extra seconds are cut). */
async function renderGraph(a: AudioData, build: Build): Promise<AudioData> {
  const n = Math.max(1, frames(a));
  const ch = Math.max(1, a.channels.length);
  const ctx = new OfflineAudioContext(ch, n, a.sampleRate);
  const buf = ctx.createBuffer(ch, n, a.sampleRate);
  a.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const out = build(ctx, src);
  out.connect(ctx.destination);
  src.start();
  const rendered = await ctx.startRendering();
  return { sampleRate: a.sampleRate, channels: Array.from({ length: ch }, (_, i) => rendered.getChannelData(i).slice()) };
}

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, f: number, g = 0, q = 0.707): BiquadFilterNode {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.gain.value = g;
  b.Q.value = q;
  return b;
}

/** Wet/dry mix: input → dry gain and input → wet chain → wet gain, summed. */
function wetDry(ctx: BaseAudioContext, input: AudioNode, wetChain: (from: AudioNode) => AudioNode, wet: number): AudioNode {
  const sum = ctx.createGain();
  const dry = ctx.createGain();
  dry.gain.value = 1 - wet;
  input.connect(dry).connect(sum);
  const w = ctx.createGain();
  w.gain.value = wet;
  wetChain(input).connect(w).connect(sum);
  return sum;
}

const impulseCache = new Map<string, AudioBuffer>();

/** A synthetic room: decorrelated stereo noise with an exponential decay and progressive damping. */
export function roomImpulse(ctx: BaseAudioContext, decaySec: number, dampingHz: number): AudioBuffer {
  const key = `${ctx.sampleRate}:${decaySec.toFixed(2)}:${Math.round(dampingHz)}`;
  const hit = impulseCache.get(key);
  if (hit && hit.sampleRate === ctx.sampleRate) return hit;
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.round(sr * Math.min(10, decaySec * 1.2)));
  const b = ctx.createBuffer(2, len, sr);
  let seed = 0x13579bd;
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223 + c * 7919) >>> 0;
      const noise = (seed / 4294967296) * 2 - 1;
      const t = i / sr;
      // RT60: −60 dB at `decaySec`
      const env = Math.pow(10, (-3 * t) / decaySec);
      // high frequencies die sooner: the low-pass closes as the tail goes on
      const cutoff = dampingHz * Math.pow(0.25, t / decaySec);
      const k = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
      lp += (noise - lp) * k;
      d[i] = lp * env;
    }
  }
  impulseCache.set(key, b);
  return b;
}

function lfoDelay(ctx: BaseAudioContext, input: AudioNode, rate: number, depthMs: number, delayMs: number, feedback: number, phase: number): AudioNode {
  const d = ctx.createDelay(0.1);
  d.delayTime.value = delayMs / 1000;
  const osc = ctx.createOscillator();
  osc.frequency.value = rate;
  // phase offset between channels widens the image
  const amt = ctx.createGain();
  amt.gain.value = depthMs / 1000 / 2;
  osc.connect(amt).connect(d.delayTime);
  osc.start(phase * (1 / Math.max(0.01, rate)));
  input.connect(d);
  if (feedback > 0) {
    const fb = ctx.createGain();
    fb.gain.value = feedback;
    d.connect(fb).connect(d);
  }
  return d;
}

function graphFor(id: EffectId, p: Record<string, number>, channels: number): Build | null {
  switch (id) {
    case 'eq':
      return (ctx, input) => {
        let node: AudioNode = input;
        const add = (b: BiquadFilterNode) => {
          node.connect(b);
          node = b;
        };
        if (p.hpf > 0) add(biquad(ctx, 'highpass', p.hpf));
        if (p.lowGain) add(biquad(ctx, 'lowshelf', p.lowFreq, p.lowGain));
        if (p.mid1Gain) add(biquad(ctx, 'peaking', p.mid1Freq, p.mid1Gain, p.mid1Q));
        if (p.mid2Gain) add(biquad(ctx, 'peaking', p.mid2Freq, p.mid2Gain, p.mid2Q));
        if (p.highGain) add(biquad(ctx, 'highshelf', p.highFreq, p.highGain));
        if (p.lpf > 0) add(biquad(ctx, 'lowpass', p.lpf));
        return node;
      };
    case 'filter':
      return (ctx, input) => input.connect(biquad(ctx, (['lowpass', 'highpass', 'bandpass', 'notch'] as const)[p.type] ?? 'lowpass', p.freq, 0, p.q));
    case 'compressor':
      return (ctx, input) => {
        const c = ctx.createDynamicsCompressor();
        c.threshold.value = p.threshold;
        c.ratio.value = p.ratio;
        c.knee.value = p.knee;
        c.attack.value = p.attack / 1000;
        c.release.value = p.release / 1000;
        const g = ctx.createGain();
        g.gain.value = Math.pow(10, p.makeup / 20);
        return input.connect(c).connect(g);
      };
    case 'reverb':
      return (ctx, input) =>
        wetDry(
          ctx,
          input,
          (from) => {
            const pre = ctx.createDelay(1);
            pre.delayTime.value = p.predelay / 1000;
            const conv = ctx.createConvolver();
            conv.buffer = roomImpulse(ctx, p.size, p.damping);
            const toCh = ctx.createGain();
            toCh.channelCount = channels;
            toCh.channelCountMode = 'explicit';
            return from.connect(pre).connect(conv).connect(toCh);
          },
          p.mix / 100,
        );
    case 'delay':
      return (ctx, input) =>
        wetDry(
          ctx,
          input,
          (from) => {
            const t = p.time / 1000;
            const tone = biquad(ctx, 'lowpass', p.tone);
            const out = ctx.createGain();
            if (p.pingpong && channels >= 2) {
              // mono into the left delay; each repeat crosses to the other side
              const split = ctx.createChannelSplitter(2);
              const merge = ctx.createChannelMerger(2);
              const monoIn = ctx.createGain();
              const dl = ctx.createDelay(2.5);
              const dr = ctx.createDelay(2.5);
              dl.delayTime.value = t;
              dr.delayTime.value = t;
              const fbL = ctx.createGain();
              const fbR = ctx.createGain();
              fbL.gain.value = p.feedback / 100;
              fbR.gain.value = p.feedback / 100;
              from.connect(split);
              split.connect(monoIn, 0);
              split.connect(monoIn, 1);
              monoIn.gain.value = 0.5;
              monoIn.connect(tone).connect(dl);
              dl.connect(fbL).connect(dr);
              dr.connect(fbR).connect(dl);
              dl.connect(merge, 0, 0);
              dr.connect(merge, 0, 1);
              return merge.connect(out);
            }
            const d = ctx.createDelay(2.5);
            d.delayTime.value = t;
            const fb = ctx.createGain();
            fb.gain.value = p.feedback / 100;
            from.connect(d);
            d.connect(tone).connect(fb).connect(d);
            return d.connect(out);
          },
          p.mix / 100,
        );
    case 'chorus':
    case 'flanger':
      return (ctx, input) =>
        wetDry(
          ctx,
          input,
          (from) => {
            const fbk = id === 'flanger' ? p.feedback / 100 : 0;
            if (channels < 2) return lfoDelay(ctx, from, p.rate, p.depth, p.delay, fbk, 0);
            const split = ctx.createChannelSplitter(2);
            const merge = ctx.createChannelMerger(2);
            from.connect(split);
            const l = ctx.createGain();
            const r = ctx.createGain();
            split.connect(l, 0);
            split.connect(r, 1);
            lfoDelay(ctx, l, p.rate, p.depth, p.delay, fbk, 0).connect(merge, 0, 0);
            lfoDelay(ctx, r, p.rate, p.depth, p.delay, fbk, 0.25).connect(merge, 0, 1);
            return merge;
          },
          p.mix / 100,
        );
    case 'tremolo':
      return (ctx, input) => {
        const g = ctx.createGain();
        const depth = p.depth / 100;
        g.gain.value = 1 - depth / 2;
        const osc = ctx.createOscillator();
        osc.frequency.value = p.rate;
        const amt = ctx.createGain();
        amt.gain.value = depth / 2;
        osc.connect(amt).connect(g.gain);
        osc.start();
        return input.connect(g);
      };
    case 'distortion':
      return (ctx, input) =>
        wetDry(
          ctx,
          input,
          (from) => {
            const ws = ctx.createWaveShaper();
            const k = Math.pow(10, p.drive / 20);
            const curve = new Float32Array(4096);
            const norm = Math.tanh(k);
            for (let i = 0; i < curve.length; i++) {
              const x = (i / (curve.length - 1)) * 2 - 1;
              curve[i] = Math.tanh(k * x) / norm;
            }
            ws.curve = curve;
            ws.oversample = '4x';
            return from.connect(ws).connect(biquad(ctx, 'lowpass', p.tone));
          },
          p.mix / 100,
        );
    default:
      return null;
  }
}

/** Renders an effect over `a` (the selection). `noiseProfile` is needed by noise reduction. */
export async function processEffect(id: EffectId, p: Record<string, number>, a: AudioData, noiseProfile?: Float64Array | null): Promise<AudioData> {
  const graph = graphFor(id, p, a.channels.length);
  if (graph) return renderGraph(a, graph);
  const n = frames(a);
  switch (id) {
    case 'amplify':
      return gain(a, p.gain);
    case 'normalize': {
      if (p.mode === 1) {
        const l = integratedLoudness(a);
        return Number.isFinite(l) ? gain(a, p.target - l) : a;
      }
      return normalizePeak(a, p.target, p.independent === 1);
    }
    case 'fade-in':
      return fade(a, 'in', FADE_CURVES[p.curve] ?? 'equal-power');
    case 'fade-out':
      return fade(a, 'out', FADE_CURVES[p.curve] ?? 'equal-power');
    case 'limiter':
      return limit(gain(a, p.input), p.ceiling, 5, p.release);
    case 'gate':
      return gateRange(a, 0, n, p.threshold, p.attack, p.hold, p.release);
    case 'noise-reduction':
      if (!noiseProfile) throw new Error('Capture a noise print first: select a moment where there is only the noise, then Capture noise print.');
      return reduceNoise(a, noiseProfile, p.strength);
    case 'stereo': {
      if (a.channels.length < 2) return a;
      const [L, R] = a.channels;
      const w = p.width / 100;
      const pan = p.pan / 100;
      // constant-power pan law on the balance
      const gl = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
      const gr = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
      const outL = new Float32Array(n);
      const outR = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const m = (L[i] + R[i]) / 2;
        const s = ((L[i] - R[i]) / 2) * w;
        outL[i] = (m + s) * gl;
        outR[i] = (m - s) * gr;
      }
      return { sampleRate: a.sampleRate, channels: [outL, outR, ...a.channels.slice(2)] };
    }
    case 'pitch':
      return pitchShift(a, p.semitones + p.cents / 100);
    case 'tempo':
      return timeStretch(a, p.percent / 100);
    case 'speed':
      return varispeed(a, p.percent / 100);
    default:
      return a;
  }
}

/** Frequency response (dB) of the EQ at `freqs`, for drawing its curve. */
export function eqResponse(p: Record<string, number>, freqs: Float32Array, sampleRate = 48000): Float32Array {
  const ctx = new OfflineAudioContext(1, 1, sampleRate);
  const total = new Float32Array(freqs.length);
  const mag = new Float32Array(freqs.length);
  const phase = new Float32Array(freqs.length);
  const f32 = freqs as Float32Array<ArrayBuffer>;
  const add = (b: BiquadFilterNode) => {
    b.getFrequencyResponse(f32, mag as Float32Array<ArrayBuffer>, phase as Float32Array<ArrayBuffer>);
    for (let i = 0; i < freqs.length; i++) total[i] += 20 * Math.log10(Math.max(1e-6, mag[i]));
  };
  if (p.hpf > 0) add(biquad(ctx, 'highpass', p.hpf));
  if (p.lowGain) add(biquad(ctx, 'lowshelf', p.lowFreq, p.lowGain));
  if (p.mid1Gain) add(biquad(ctx, 'peaking', p.mid1Freq, p.mid1Gain, p.mid1Q));
  if (p.mid2Gain) add(biquad(ctx, 'peaking', p.mid2Freq, p.mid2Gain, p.mid2Q));
  if (p.highGain) add(biquad(ctx, 'highshelf', p.highFreq, p.highGain));
  if (p.lpf > 0) add(biquad(ctx, 'lowpass', p.lpf));
  return total;
}
