/**
 * Audio Pro's sound library: basses and wubs, DJ effects and transitions, "computer" sounds and
 * background beds — all synthesized from parameters, so each one follows the tempo and key it
 * is rendered at, and its character can be changed (speed, shape, brightness, length …).
 *
 * They are original sounds in the styles DJs and producers use (a dubstep wub, an air horn, a
 * riser, a robot voice, vinyl crackle); none reproduces a particular record or a trademarked
 * sound.
 */
import { bassRoot, LFO_RATES, parseBass, parseRates, renderBass, type BassLane, type BassSound, type LfoRate } from './bass';
import { drumHit } from './drums';
import { Formant, Noise, OnePole, Osc, Svf, TAU, ad, audibleEnd, clamp, crossfadeLoop, crush, echo, fadeEnds, foldLoop, midiHz, normalize, panGains, reverb, rng, sat, toData, type LfoShape } from './synth';
import type { AudioData } from '../studio/dsp';

export type SoundCategory = 'bass' | 'fx' | 'computer' | 'background';

export const SOUND_CATEGORIES: { id: SoundCategory; name: string; description: string }[] = [
  { id: 'bass', name: 'Bass & wubs', description: 'Wobbles, growls, reese, 808s and sub drops in the key and tempo you set' },
  { id: 'fx', name: 'FX & transitions', description: 'Air horn, sirens, risers, impacts, lasers: the DJ toolbox' },
  { id: 'computer', name: 'Computer sounds', description: 'Bleeps, 8-bit arpeggios, glitches, data noise, robot voices' },
  { id: 'background', name: 'Backgrounds', description: 'Beds to play under a mix: vinyl crackle, rain, wind, waves, pads, arpeggios' },
];

export interface SoundParam {
  id: string;
  label: string;
  /** number: a knob; choice: a row of buttons */
  kind: 'number' | 'choice';
  min?: number;
  max?: number;
  step?: number;
  unit?: '%' | 'st' | 's' | '';
  choices?: { value: string; label: string }[];
  default: number | string;
}

export interface SoundSettings {
  bpm: number;
  /** pitch class of the key, 0 = C */
  tonic: number;
  mode: 'minor' | 'major';
  values: Record<string, number | string>;
}

interface Ctx {
  s: SoundSettings;
  sr: number;
  /** seconds per beat */
  beat: number;
  v: (id: string) => number;
  c: (id: string) => string;
}

export interface SoundDef {
  id: string;
  name: string;
  category: SoundCategory;
  description: string;
  /** a seamless loop of whole bars (DJ pads loop it) */
  loop: boolean;
  /** its timing follows the tempo */
  synced: boolean;
  /** its pitch follows the key */
  tonal: boolean;
  /** peak level, dBFS (beds sit lower) */
  peakDb?: number;
  params: SoundParam[];
  render(x: Ctx): Float32Array[] | Held;
}

/** A holdable sound as a definition renders it: `sustain` in frames of the rendered rate. */
interface Held {
  channels: Float32Array[];
  sustain: { start: number; end: number };
}

/** What a sound renders to: audio, and for sounds that can last as long as a pad is held, the loop inside it. */
export interface RenderedSound extends AudioData {
  /** a sound that can last as long as a pad is held: frames [start, end) loop seamlessly (steady level, no click at the seam); after `end` comes a short release tail (≤ 0.35 s) that plays once the pad is let go; before `start`, the attack */
  sustain?: { start: number; end: number };
}

const knob = (id: string, label: string, def: number, min = 0, max = 1, step = 0.01, unit: SoundParam['unit'] = '%'): SoundParam => ({ id, label, kind: 'number', min, max, step, unit, default: def });
const choice = (id: string, label: string, def: string, values: (string | [string, string])[]): SoundParam => ({
  id,
  label,
  kind: 'choice',
  default: def,
  choices: values.map((v) => (Array.isArray(v) ? { value: v[0], label: v[1] } : { value: v, label: v })),
});
/** The longest release tail of a held sound, seconds. */
export const MAX_TAIL = 0.35;
const barsP = (def: string, opts = ['1', '2', '4']) => choice('bars', 'Bars', def, opts);
const beatsP = (def: string, opts = ['1', '2', '4', '8']) => choice('beats', 'Beats', def, opts);
const seedP = () => knob('seed', 'Variation', 1, 1, 16, 1, '');

const triad = (mode: 'minor' | 'major') => (mode === 'minor' ? [0, 3, 7] : [0, 4, 7]);
const penta = (mode: 'minor' | 'major') => (mode === 'minor' ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]);
const stereo = (n: number): [Float32Array, Float32Array] => [new Float32Array(n), new Float32Array(n)];
const mono2 = (m: Float32Array): Float32Array[] => [m, m.slice()];
const cyc = <T>(a: T[], n: number): T[] => Array.from({ length: n }, (_, i) => a[i % a.length]);

function lane(sound: BassSound, root: number, bars: number, steps: string, rates: string, o: Partial<BassLane>): BassLane {
  return { sound, root, shape: 'sine', cutoff: 0.6, resonance: 0.45, drive: 0.5, level: 0, mute: false, ...o, steps: cyc(parseBass(steps), bars * 16), rates: cyc(parseRates(rates), bars * 4) };
}
const holdSteps = (bars: number) => `0 ${'- '.repeat(bars * 16 - 1)}`;
const rateRow = (r: string) => `${r} ${r} ${r} ${r}`;

/** The noise riser (also under the snare roll). */
function riserLayer(n: number, sr: number, tonic: number, tone: number, bright: number): Float32Array[] {
  const [L, R] = stereo(n);
  const nzL = new Noise(1);
  const nzR = new Noise(2);
  const bpL = new Svf();
  const bpR = new Svf();
  const lpT = new Svf();
  const o = [new Osc(), new Osc(0.3), new Osc(0.6)];
  const top = 3000 + bright * 9000;
  const base = 48 + tonic;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    if (i % 8 === 0) {
      const fc = 250 * Math.pow(top / 250, Math.pow(u, 1.3));
      bpL.set(fc, 1.1, sr);
      bpR.set(fc * 1.04, 1.1, sr);
      lpT.set(300 + 7700 * u, 0.8, sr);
    }
    bpL.run(nzL.white());
    bpR.run(nzR.white());
    const dt = midiHz(base + 24 * Math.pow(u, 1.5)) / sr;
    const synth = lpT.run((o[0].saw(dt) + o[1].saw(dt * 1.006) + o[2].saw(dt * 0.994)) / 3) * tone * Math.pow(u, 1.6);
    const amp = 0.04 + 0.96 * Math.pow(u, 1.6);
    L[i] = (bpL.bp * 0.9 + synth * 0.6) * amp;
    R[i] = (bpR.bp * 0.9 + synth * 0.6) * amp;
  }
  return reverb([L, R], sr, { size: 0.6, damp: 0.4, wet: 0.15, tail: 0 });
}

/** Adds a (mono or stereo) sound into stereo buffers at frame `at`, panned. */
function place(L: Float32Array, R: Float32Array, src: Float32Array[], at: number, gain: number, pan = 0) {
  const [pl, pr] = panGains(pan);
  const sl = src[0];
  const sr2 = src[1] ?? src[0];
  const end = Math.min(sl.length, L.length - at);
  for (let i = Math.max(0, -at); i < end; i++) {
    L[at + i] += sl[i] * gain * pl;
    R[at + i] += sr2[i] * gain * pr;
  }
}

/**
 * Makes a held sound out of a steady source: frames [start, start+len) of the result loop
 * seamlessly, and after them comes a release tail. `src` must stay steady from `start - fade`
 * on and be at least `start + max(len, tail)` long. The loop's last `fade` frames glide into the
 * frames before `start` (equal power), so the wrap has no seam; the tail carries on from `start`
 * (where the wrap leads) and dies away. `tailFx` colours the tail only (an echo, say).
 */
function holdable(src: Float32Array[], sr: number, o: { start: number; len: number; tail: number; fade: number; tailFx?: (t: Float32Array[]) => Float32Array[] }): Held {
  const { start, len, tail, fade } = o;
  const end = start + len;
  const tau = tail / 4;
  const out: Float32Array[] = src.map((ch) => {
    const r = new Float32Array(end + tail);
    r.set(ch.subarray(0, end));
    for (let i = 0; i < fade; i++) {
      const a = ((i + 0.5) / fade) * (Math.PI / 2);
      r[end - fade + i] = ch[end - fade + i] * Math.cos(a) + ch[start - fade + i] * Math.sin(a);
    }
    return r;
  });
  let rel: Float32Array[] = src.map((ch) => Float32Array.from({ length: tail }, (_, i) => ch[start + i] * Math.exp(-i / tau)));
  if (o.tailFx) rel = o.tailFx(rel);
  const dead = Math.round(0.04 * sr);
  for (let k = 0; k < out.length; k++) {
    for (let i = 0; i < tail; i++) out[k][end + i] = rel[k][i] * Math.min(1, (tail - i) / dead);
  }
  return { channels: out, sustain: { start, end } };
}

export const SOUNDS: SoundDef[] = [
  // ── bass & wubs ──
  {
    id: 'wub',
    name: 'Classic wub',
    category: 'bass',
    description: 'One held note with a filter opening and closing in time: the sound of dubstep. Speed 1/4 is one wub a beat, 1/16 four.',
    loop: true,
    synced: true,
    tonal: true,
    params: [
      choice('rate', 'Speed', '1/4', ['1/2', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32']),
      choice('shape', 'Shape', 'sine', [['sine', 'Smooth'], ['tri', 'Triangle'], ['saw', 'Opening'], ['square', 'Choppy']]),
      barsP('1'),
      knob('cutoff', 'Cutoff', 0.6),
      knob('resonance', 'Resonance', 0.45),
      knob('drive', 'Drive', 0.5),
    ],
    render: ({ s, sr, v, c }) => {
      const bars = Number(c('bars'));
      const l = lane('wobble', bassRoot(s.tonic), bars, holdSteps(1), rateRow(c('rate')), { shape: c('shape') as LfoShape, cutoff: v('cutoff'), resonance: v('resonance'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 50, bars, sr));
    },
  },
  {
    id: 'wobble-riff',
    name: 'Wobble riff',
    category: 'bass',
    description: 'Two bars of wobble bass that change speed every beat (wub, wub-wub, wubwubwub) and move between notes of the key.',
    loop: true,
    synced: true,
    tonal: true,
    params: [choice('riff', 'Riff', 'A', ['A', 'B', 'C']), choice('shape', 'Shape', 'sine', [['sine', 'Smooth'], ['saw', 'Opening'], ['square', 'Choppy']]), knob('cutoff', 'Cutoff', 0.6), knob('resonance', 'Resonance', 0.45), knob('drive', 'Drive', 0.55)],
    render: ({ s, sr, v, c }) => {
      const riffs: Record<string, [string, string]> = {
        A: ['0 - - - - - - - - - - - - - - - 3 - - - - - - - -2 - - - - - 0 -', '1/4 1/8 1/8T 1/16 1/4 1/8 1/16T 1/32'],
        B: ['0 - - - . . 0 - 0 - - - . . 7 - 5 - - - . . 3 - 3 - - - 0 - - -', '1/8 1/8 1/16 1/8T 1/8 1/8 1/16T 1/32'],
        C: ['0 - - - - - - - . . . . 0 - 0 - -5 - - - - - - - 0 - - - ~3 - ~0 -', '1/2 1/4 1/8T 1/16 1/4 1/8 1/8T 1/16T'],
      };
      const [steps, rates] = riffs[c('riff')] ?? riffs.A;
      const l = lane('wobble', bassRoot(s.tonic), 2, steps, rates, { shape: c('shape') as LfoShape, cutoff: v('cutoff'), resonance: v('resonance'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 50, 2, sr));
    },
  },
  {
    id: 'growl',
    name: 'Yoi growl',
    category: 'bass',
    description: 'A talking, vowel-shaped bass ("yoi"): FM through a moving vowel filter, the brostep and riddim growl.',
    loop: true,
    synced: true,
    tonal: true,
    params: [choice('rate', 'Speed', '1/8', ['1/4', '1/8', '1/8T', '1/16']), barsP('1', ['1', '2']), knob('cutoff', 'Brightness', 0.6), knob('resonance', 'Vowel', 0.5), knob('drive', 'Drive', 0.6)],
    render: ({ s, sr, v, c }) => {
      const bars = Number(c('bars'));
      const l = lane('growl', bassRoot(s.tonic), bars, '0 - - - - - - - - - - - ~3 - ~0 -', rateRow(c('rate')), { cutoff: v('cutoff'), resonance: v('resonance'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 50, bars, sr));
    },
  },
  {
    id: 'riddim',
    name: 'Riddim wub',
    category: 'bass',
    description: 'The choppy, repetitive triplet wobble of riddim, with gaps for the drums.',
    loop: true,
    synced: true,
    tonal: true,
    params: [choice('rate', 'Speed', '1/8T', ['1/8', '1/8T', '1/16', '1/16T']), barsP('1', ['1', '2']), knob('cutoff', 'Cutoff', 0.5), knob('drive', 'Drive', 0.7)],
    render: ({ s, sr, v, c }) => {
      const bars = Number(c('bars'));
      const l = lane('wobble', bassRoot(s.tonic), bars, '0 - - - . . . . 0 - - - 0 - . .', rateRow(c('rate')), { shape: 'square', resonance: 0.2, cutoff: v('cutoff'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 50, bars, sr));
    },
  },
  {
    id: 'reese',
    name: 'Reese bass',
    category: 'bass',
    description: 'Three detuned saws beating against each other: the dark, rolling drum & bass bass.',
    loop: true,
    synced: true,
    tonal: true,
    params: [barsP('2'), choice('rate', 'Movement', '1/2', [['off', 'Off'], ['1/1', 'Slow'], ['1/2', 'Medium'], ['1/4', 'Fast']]), knob('cutoff', 'Cutoff', 0.45), knob('resonance', 'Resonance', 0.3), knob('drive', 'Detune', 0.5)],
    render: ({ s, sr, v, c }) => {
      const bars = Number(c('bars'));
      const l = lane('reese', bassRoot(s.tonic), bars, '0 - - - - - - - - - - - - - - - -2 - - - - - - - -5 - - - ~-3 - - -', rateRow(c('rate')), { cutoff: v('cutoff'), resonance: v('resonance'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 50, bars, sr));
    },
  },
  {
    id: 'subdrop',
    name: 'Sub drop',
    category: 'bass',
    description: 'A deep sine falling into the sub: the "boom" under a drop.',
    loop: false,
    synced: true,
    tonal: true,
    params: [beatsP('2', ['1', '2', '4']), choice('from', 'From', 'high', [['high', '2 octaves up'], ['mid', '1 octave up']]), knob('drive', 'Drive', 0.3)],
    render: ({ s, sr, v, c, beat }) => {
      // a boom, not a drone: never longer than 1.5 s, whatever the tempo
      const T = Math.min(1.5, Number(c('beats')) * beat);
      const n = Math.round(T * sr);
      const root = bassRoot(s.tonic);
      const f0 = midiHz(root + (c('from') === 'high' ? 24 : 12));
      const f1 = midiHz(root - 7);
      const out = new Float32Array(n);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const u = i / n;
        ph += (f0 * Math.pow(f1 / f0, Math.pow(u, 0.6))) / sr;
        const amp = Math.min(1, i / (0.004 * sr)) * (u < 0.4 ? 1 : Math.pow(1 - (u - 0.4) / 0.6, 1.5));
        out[i] = sat(Math.sin(TAU * ph) * amp, 1 + v('drive') * 4);
      }
      return mono2(out);
    },
  },
  {
    id: '808',
    name: '808 slide',
    category: 'bass',
    description: 'A long, punchy 808 bass that glides between notes, as in trap and drill.',
    loop: true,
    synced: true,
    tonal: true,
    params: [choice('slide', 'Slide', 'down', [['down', 'Down'], ['up', 'Up'], ['wiggle', 'Wiggle'], ['none', 'None']]), barsP('1', ['1', '2']), knob('cutoff', 'Decay', 0.6), knob('drive', 'Drive', 0.5)],
    render: ({ s, sr, v, c }) => {
      const bars = Number(c('bars'));
      const lines: Record<string, string> = {
        down: '12 - ~0 - - - - - - - - - - - - -',
        up: '0 - - - - - - - ~12 - - - - - - -',
        wiggle: '0 - - ~3 - ~0 - - ~-2 - ~0 - - - - -',
        none: '0 - - - - - - - 0 - - - - - - -',
      };
      const l = lane('808', bassRoot(s.tonic), bars, lines[c('slide')] ?? lines.down, 'off', { cutoff: v('cutoff'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 50, bars, sr));
    },
  },
  {
    id: 'acid',
    name: 'Acid line',
    category: 'bass',
    description: 'A squelchy resonant bass line with accents and slides: acid house and techno.',
    loop: true,
    synced: true,
    tonal: true,
    params: [choice('riff', 'Riff', 'A', ['A', 'B']), choice('wave', 'Wave', 'saw', [['saw', 'Saw'], ['square', 'Square']]), knob('cutoff', 'Cutoff', 0.35), knob('resonance', 'Resonance', 0.75), knob('drive', 'Drive', 0.4)],
    render: ({ s, sr, v, c }) => {
      const steps = c('riff') === 'B' ? '0 . 0 12! 0 . 3 . 0 0 . 7! . 5 ~3 .' : '0 0! 12 0 . 0 ~3 . 0 . 10! 0 . 7 ~0 .';
      const l = lane('acid', bassRoot(s.tonic) + 12, 1, steps, 'off', { shape: c('wave') === 'square' ? 'square' : 'saw', cutoff: v('cutoff'), resonance: v('resonance'), drive: v('drive') });
      return mono2(renderBass(l, s.bpm, 54, 1, sr));
    },
  },

  // ── FX & transitions ──
  {
    id: 'airhorn',
    name: 'Air horn',
    category: 'fx',
    description: 'The sound-system air horn: one bright, distorted blast that lasts as long as the pad is held, then dies away with an echo. Tap the pad for a "baap", or tap out your own pattern.',
    loop: false,
    synced: false,
    tonal: false,
    params: [knob('pitch', 'Pitch', 0, -7, 7, 1, 'st'), knob('echo', 'Echo', 0.35)],
    render: ({ sr, v }) => {
      const f0 = 466.16 * Math.pow(2, v('pitch') / 12);
      const start = Math.round(0.1 * sr);
      const fade = Math.round(0.03 * sr);
      const tail = Math.round(0.3 * sr);
      // the loop holds a whole number of cycles of every layer (detunes included), so it is exactly periodic
      const cycles = Math.max(2, Math.round(0.28 * f0));
      const len = Math.round((cycles * sr) / f0);
      const f = (cycles * sr) / len;
      const n = start + len + tail;
      const out = new Float32Array(n);
      const o = [new Osc(), new Osc(0.21), new Osc(0.57), new Osc(0.8)];
      const bp = new Svf().set(1400, 0.9, sr);
      const lp = new OnePole().set(6500, sr);
      const hp = new OnePole().set(250, sr);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const env = Math.min(1, t / 0.012);
        const scoop = 1 - 0.09 * Math.exp(-t / 0.025);
        const ff = (f * scoop * (1 + 0.004 * Math.sin((TAU * 2 * i) / len))) / sr;
        let x = (o[0].saw(ff) + o[1].saw(ff * (1 + 1 / cycles)) + o[2].saw(ff * (1 - 1 / cycles))) / 3 + o[3].square(ff * (2 + 2 / cycles)) * 0.25;
        x = sat(x * 2.5, 4);
        bp.run(x);
        out[i] = lp.lp(bp.bp * 0.8 + hp.hp(x) * 0.35) * env;
      }
      // the echo lives in the release only, so the held blast stays steady
      return holdable(mono2(out), sr, { start, len, tail, fade, tailFx: (t) => echo(t, sr, { time: 0.1, feedback: 0.4, wet: v('echo'), pingpong: true, tone: 4000 }) });
    },
  },
  {
    id: 'siren',
    name: 'Dub siren',
    category: 'fx',
    description: 'The sound-system siren: a square wave swept up, down or between two notes in time. It keeps sweeping while the pad is held, then dies away into a dub echo.',
    loop: false,
    synced: true,
    tonal: false,
    params: [
      choice('sweep', 'Sweep', 'rise', [['rise', 'Rise'], ['fall', 'Fall'], ['wail', 'Wee-woo'], ['wobble', 'Wobble']]),
      choice('rate', 'Speed', '1/4', ['1/2', '1/4', '1/8', '1/16']),
      knob('pitch', 'Pitch', 0, -12, 12, 1, 'st'),
      knob('echo', 'Echo', 0.45),
    ],
    render: ({ sr, v, c, beat }) => {
      const per = LFO_RATES[c('rate') as LfoRate] || 1;
      // the held part is whole sweeps (at least a quarter second), so it repeats exactly
      const cyc = beat / per;
      const len = Math.round(Math.ceil(0.25 / cyc) * cyc * sr);
      const start = Math.round(0.06 * sr);
      const fade = Math.round(0.025 * sr);
      const tail = Math.round(0.34 * sr);
      const n = start + len + tail;
      const out = new Float32Array(n);
      const o1 = new Osc();
      const o2 = new Osc();
      const lp = new Svf().set(3500, 0.8, sr);
      const sm = new OnePole().set(60, sr);
      const sweep = c('sweep');
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const ph = (t * per) / beat;
        const u = ph - Math.floor(ph);
        const semis = sweep === 'fall' ? 12 * (1 - u) : sweep === 'wail' ? (u < 0.5 ? 0 : 7) : sweep === 'wobble' ? 5 * Math.sin(TAU * ph) : 12 * u;
        const dt = (523.25 * Math.pow(2, (v('pitch') + sm.lp(semis)) / 12)) / sr;
        const x = o1.square(dt) * 0.5 + o2.sine(dt) * 0.5;
        out[i] = sat(lp.run(x) * 1.2, 1.5) * Math.min(1, t / 0.01);
      }
      return holdable(mono2(out), sr, { start, len, tail, fade, tailFx: (t) => echo(t, sr, { time: 0.12, feedback: 0.5, wet: v('echo'), pingpong: true, tone: 3500 }) });
    },
  },
  {
    id: 'riser',
    name: 'Riser',
    category: 'fx',
    description: 'White noise and a synth climbing for the length you choose, ending exactly on the drop.',
    loop: false,
    synced: true,
    tonal: true,
    params: [barsP('1', ['1', '2', '4', '8']), knob('tone', 'Synth', 0.5), knob('bright', 'Brightness', 0.7)],
    render: ({ s, sr, v, c, beat }) => riserLayer(Math.round(Number(c('bars')) * 4 * beat * sr), sr, s.tonic, v('tone'), v('bright')),
  },
  {
    id: 'snareroll',
    name: 'Snare roll build-up',
    category: 'fx',
    description: 'The build before a drop: snare hits speeding up from quarter notes to 32nds, rising in pitch, over a noise riser.',
    loop: false,
    synced: true,
    tonal: false,
    params: [barsP('2', ['1', '2', '4']), knob('rise', 'Pitch rise', 7, 0, 12, 1, 'st'), knob('riser', 'Noise riser', 0.5)],
    render: ({ s, sr, v, c, beat }) => {
      const B = Number(c('bars')) * 4;
      const n = Math.round(B * beat * sr);
      const [L, R] = stereo(n);
      for (let b = 0; b < B; b++) {
        const u0 = b / B;
        const per = u0 < 0.5 ? 1 : u0 < 0.75 ? 2 : u0 < 0.875 ? 4 : 8;
        for (let j = 0; j < per; j++) {
          const u = (b + j / per) / B;
          const hit = drumHit('snare', { kit: 'heavy', tune: Math.round(v('rise') * u * 2) / 2, decay: 0.55 }, sr);
          place(L, R, hit, Math.round((b + j / per) * beat * sr), 0.35 + 0.65 * u);
        }
      }
      // the roll thins out from below as it climbs
      const hpL = new Svf();
      const hpR = new Svf();
      for (let i = 0; i < n; i++) {
        if (i % 16 === 0) {
          const f = 70 * Math.pow(1200 / 70, Math.pow(i / n, 2));
          hpL.set(f, 0.7, sr);
          hpR.set(f, 0.7, sr);
        }
        hpL.run(L[i]);
        hpR.run(R[i]);
        L[i] = hpL.hp;
        R[i] = hpR.hp;
      }
      if (v('riser') > 0) {
        const r = riserLayer(n, sr, s.tonic, 0, 0.6);
        normalize(r, -6);
        normalize([L, R], -1);
        place(L, R, r, 0, v('riser'));
      }
      return [L, R];
    },
  },
  {
    id: 'downlifter',
    name: 'Downlifter',
    category: 'fx',
    description: 'A falling noise sweep: the release after a drop or between sections.',
    loop: false,
    synced: true,
    tonal: false,
    params: [beatsP('2', ['1', '2', '4']), knob('bright', 'Brightness', 0.6)],
    render: ({ sr, v, c, beat }) => {
      const T = Number(c('beats')) * beat;
      const n = Math.round(T * sr);
      const [L, R] = stereo(n);
      const nzL = new Noise(5);
      const nzR = new Noise(6);
      const bpL = new Svf();
      const bpR = new Svf();
      const o = new Osc();
      const top = 4000 + v('bright') * 6000;
      for (let i = 0; i < n; i++) {
        const u = i / n;
        if (i % 8 === 0) {
          const fc = top * Math.pow(150 / top, Math.pow(u, 0.7));
          bpL.set(fc, 1.2, sr);
          bpR.set(fc * 1.05, 1.2, sr);
        }
        bpL.run(nzL.white());
        bpR.run(nzR.white());
        const amp = Math.pow(1 - u, 1.4) * Math.min(1, i / (0.005 * sr));
        const tone = o.sine((880 * Math.pow(55 / 880, u)) / sr) * 0.25 * (1 - u) * (1 - u);
        L[i] = (bpL.bp + tone) * amp;
        R[i] = (bpR.bp + tone) * amp;
      }
      return reverb([L, R], sr, { size: 0.6, damp: 0.4, wet: 0.2, tail: 0.35 });
    },
  },
  {
    id: 'impact',
    name: 'Impact',
    category: 'fx',
    description: 'A big hit for the downbeat of a drop: a sub thump, a burst of noise and a crash in a large room.',
    loop: false,
    synced: false,
    tonal: false,
    params: [knob('size', 'Size', 0.6), knob('pitch', 'Pitch', 0, -12, 12, 1, 'st'), knob('bright', 'Brightness', 0.5)],
    render: ({ sr, v }) => {
      const size = v('size');
      // a hit, not a wash: at most 1.4 s with its room, ending in a short fade
      const T = 0.8 + size * 0.6;
      const n = Math.round((T - 0.3) * sr);
      const [L, R] = stereo(n);
      const k = Math.pow(2, v('pitch') / 12);
      const nz = new Noise(9);
      const lp = new OnePole().set(2000 + v('bright') * 8000, sr);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        ph += ((42 + 140 * Math.exp(-t / 0.045)) * k) / sr;
        const thump = sat(Math.sin(TAU * ph) * Math.exp(-t / (0.15 + size * 0.25)) * 1.5, 2);
        const burst = lp.lp(nz.white()) * Math.exp(-t / 0.12) * 0.5;
        L[i] = R[i] = thump + burst;
      }
      place(L, R, drumHit('crash', { kit: 'heavy', tune: v('pitch'), decay: 0.6 }, sr), 0, v('bright') * 0.35);
      const room = reverb([L, R], sr, { size: 0.6 + size * 0.2, damp: 0.4, wet: 0.2 + size * 0.2, tail: 0.3 });
      for (const ch of room) fadeEnds(ch, sr, 0, 150);
      return room;
    },
  },
  {
    id: 'revcymbal',
    name: 'Reverse cymbal',
    category: 'fx',
    description: 'A cymbal played backwards, swelling into the next downbeat.',
    loop: false,
    synced: true,
    tonal: false,
    params: [beatsP('2', ['1', '2', '4'])],
    render: ({ sr, c, beat }) => {
      const T = Number(c('beats')) * beat;
      const n = Math.round(T * sr);
      const crashHit = drumHit('crash', { kit: '909', decay: clamp(T / 2.5 / 1.1, 0.1, 4) }, sr);
      const [rl, rr] = reverb(crashHit, sr, { size: 0.7, damp: 0.3, wet: 0.25, tail: 0 });
      const [L, R] = stereo(n);
      for (let i = 0; i < n; i++) {
        const j = n - 1 - i;
        L[i] = j < rl.length ? rl[j] : 0;
        R[i] = j < rr.length ? rr[j] : 0;
      }
      return [L, R];
    },
  },
  {
    id: 'laser',
    name: 'Laser zap',
    category: 'fx',
    description: 'Sci-fi "pew": a square wave diving in pitch. One shot, three, or a burst of eight.',
    loop: false,
    synced: false,
    tonal: false,
    params: [choice('count', 'Shots', '1', [['1', '1'], ['3', '3'], ['8', '8 (burst)']]), knob('pitch', 'Pitch', 0, -12, 12, 1, 'st'), knob('echo', 'Echo', 0.2)],
    render: ({ sr, v, c, beat }) => {
      const count = Number(c('count'));
      const gap = count === 8 ? beat / 4 : beat / 2;
      const d = 0.16;
      const n = Math.round(((count - 1) * gap + d + 0.02) * sr);
      const [L, R] = stereo(n);
      const k = Math.pow(2, v('pitch') / 12);
      for (let s = 0; s < count; s++) {
        const zap = new Float32Array(Math.round(d * sr));
        const o = new Osc();
        const f = new Svf();
        for (let i = 0; i < zap.length; i++) {
          const t = i / sr;
          const hz = 2800 * k * Math.exp((-t * Math.log(20)) / d);
          if (i % 4 === 0) f.set(Math.min(hz * 3, 12000), 4, sr);
          zap[i] = f.run(o.square(hz / sr, 0.35)) * ad(t, 0.001, 0.09);
        }
        place(L, R, [zap], Math.round(s * gap * sr), 1, count > 1 ? (s % 2 ? 0.6 : -0.6) : 0);
      }
      // a short slap echo, cut to the last zap plus a moment
      const e = echo([L, R], sr, { time: 0.09, feedback: 0.3, wet: v('echo'), pingpong: true, tone: 5000 });
      const keep = Math.min(e[0].length, Math.round(((count - 1) * gap + 0.3) * sr));
      const cut = e.map((ch) => ch.slice(0, keep));
      for (const ch of cut) fadeEnds(ch, sr, 0, 40);
      return cut;
    },
  },

  // ── computer sounds ──
  {
    id: 'bleeps',
    name: 'Computer bleeps',
    category: 'computer',
    description: 'A busy computer "thinking": random blips on the notes of the key, in time, bouncing left and right.',
    loop: true,
    synced: true,
    tonal: true,
    params: [barsP('1'), knob('density', 'Density', 0.6), choice('range', 'Range', 'mid', [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']]), seedP()],
    render: ({ s, sr, v, c, beat }) => {
      const bars = Number(c('bars'));
      const n = Math.round(bars * 4 * beat * sr);
      const [L, R] = stereo(n + sr);
      const r = rng(v('seed') * 7919 + 17);
      const scale = penta(s.mode);
      const base = ({ low: 60, mid: 72, high: 84 } as Record<string, number>)[c('range')] ?? 72;
      const stepLen = beat / 4;
      for (let k = 0; k < bars * 16; k++) {
        if (r() > v('density')) continue;
        const split = r() < 0.25 ? 2 : 1;
        for (let j = 0; j < split; j++) {
          const note = base + s.tonic + scale[Math.floor(r() * 5)] + (r() < 0.3 ? 12 : 0);
          const len = (stepLen / split) * (0.3 + r() * 0.6);
          const sq = r() < 0.5;
          const chirp = r() < 0.2 ? 0.5 : 0;
          const [pl, pr] = panGains(r() * 1.6 - 0.8);
          const at = Math.round((k + j / split) * stepLen * sr);
          const o = new Osc();
          const m = Math.round(len * sr);
          for (let i = 0; i < m; i++) {
            const t = i / sr;
            const dt = (midiHz(note) * (1 + (chirp * t) / len)) / sr;
            const env = Math.min(1, t / 0.001) * Math.min(1, (len - t) / 0.003);
            const x = (sq ? o.square(dt) * 0.6 : o.sine(dt)) * env * 0.5;
            L[at + i] += x * pl;
            R[at + i] += x * pr;
          }
        }
      }
      const [eL, eR] = echo([L, R], sr, { time: 0.75 * beat, feedback: 0.35, wet: 0.25, pingpong: true, tone: 6000 });
      return [foldLoop(eL, n), foldLoop(eR, n)];
    },
  },
  {
    id: 'chiptune',
    name: '8-bit arpeggio',
    category: 'computer',
    description: 'Video-game music: fast pulse-wave arpeggios over a triangle bass, low-fi on purpose.',
    loop: true,
    synced: true,
    tonal: true,
    params: [barsP('2'), choice('speed', 'Speed', '1/16', ['1/16', '1/32']), choice('chords', 'Chords', 'four', [['one', 'One chord'], ['four', 'Four chords']]), choice('duty', 'Pulse', '25', [['12.5', '12.5%'], ['25', '25%'], ['50', '50%']])],
    render: ({ s, sr, c, beat }) => {
      const bars = Number(c('bars'));
      const n = Math.round(bars * 4 * beat * sr);
      const lead = new Float32Array(n);
      const bass = new Float32Array(n);
      const prog: [number, 'minor' | 'major'][] = s.mode === 'minor' ? [[0, 'minor'], [8, 'major'], [3, 'major'], [10, 'major']] : [[0, 'major'], [7, 'major'], [9, 'minor'], [5, 'major']];
      const per = c('speed') === '1/32' ? 8 : 4;
      const stepLen = beat / per;
      const duty = Number(c('duty')) / 100;
      const lo = new Osc();
      const bo = new Osc();
      for (let b = 0; b < bars; b++) {
        const [root, q] = c('chords') === 'one' ? prog[0] : prog[b % 4];
        const notes = [...triad(q), 12].map((x) => 72 + s.tonic + root + x - (s.tonic + root > 6 ? 12 : 0));
        for (let k = 0; k < per * 4; k++) {
          const at = Math.round((b * 4 * beat + k * stepLen) * sr);
          const m = Math.round(stepLen * sr);
          const dt = midiHz(notes[k % 4]) / sr;
          for (let i = 0; i < m && at + i < n; i++) {
            const t = i / sr;
            const env = Math.min(1, t / 0.0005) * (0.7 + 0.3 * Math.exp(-t / 0.03)) * Math.min(1, (m - i) / (0.002 * sr));
            lead[at + i] = lo.square(dt, duty) * env;
          }
        }
        for (let k = 0; k < 8; k++) {
          const at = Math.round((b * 4 + k / 2) * beat * sr);
          const m = Math.round(beat * 0.42 * sr);
          const dt = midiHz(48 + ((s.tonic + root) % 12)) / sr;
          for (let i = 0; i < m && at + i < n; i++) bass[at + i] = bo.tri(dt) * Math.min(1, (m - i) / (0.002 * sr));
        }
      }
      const hold = Math.max(1, Math.round(sr / 12000));
      const out = new Float32Array(n);
      let held = 0;
      for (let i = 0; i < n; i++) {
        if (i % hold === 0) held = crush(lead[i], 5) * 0.5 + crush(bass[i], 6) * 0.6;
        out[i] = held;
      }
      return mono2(out);
    },
  },
  {
    id: 'glitch',
    name: 'Glitch stutter',
    category: 'computer',
    description: 'A buffer-roll fill: a slice repeating faster and faster (1/8 → 1/64), pitched and bit-crushed.',
    loop: false,
    synced: true,
    tonal: true,
    params: [beatsP('1', ['1', '2', '4']), knob('crush', 'Crush', 0.5), seedP()],
    render: ({ s, sr, v, c, beat }) => {
      const T = Number(c('beats')) * beat;
      const n = Math.round(T * sr);
      const r = rng(v('seed') * 104729 + 3);
      // the source: one beat of a chord with a noisy hit on top
      const srcN = Math.round(beat * sr);
      const src = new Float32Array(srcN);
      const notes = [...triad(s.mode), 12].map((x) => 48 + s.tonic + x);
      const oscs = notes.map((_, i) => new Osc(i / 5));
      const lp = new Svf().set(2500, 0.9, sr);
      const nz = new Noise(13);
      for (let i = 0; i < srcN; i++) {
        const t = i / sr;
        let x = 0;
        for (let j = 0; j < notes.length; j++) x += oscs[j].saw(midiHz(notes[j]) / sr) / notes.length;
        src[i] = lp.run(x) * 0.8 + nz.white() * Math.exp(-t / 0.05) * 0.6;
      }
      const [L, R] = stereo(n);
      const sections: [number, number][] = [[0.5, 1 / 8], [0.75, 1 / 16], [0.875, 1 / 32], [1, 1 / 64]];
      const bits = 16 - v('crush') * 12;
      const hold = 1 + Math.round(v('crush') * 7);
      let start = 0;
      let held = 0;
      for (const [endU, frac] of sections) {
        const end = Math.round(endU * n);
        const slice = Math.max(16, Math.round(frac * beat * sr));
        const off = Math.floor(r() * Math.max(1, srcN - slice));
        const pitch = [0.5, 1, 1, 1.5, 2][Math.floor(r() * 5)];
        const [pl, pr] = panGains(r() * 1.2 - 0.6);
        const edge = Math.min(64, slice / 4);
        for (let i = start; i < end; i++) {
          const local = (i - start) % slice;
          const p = (off + local * pitch) % srcN;
          const win = Math.min(1, local / edge, (slice - local) / edge);
          if (i % hold === 0) held = crush(src[Math.floor(p)] * win, bits);
          L[i] = held * pl;
          R[i] = held * pr;
        }
        start = end;
      }
      return [L, R];
    },
  },
  {
    id: 'modem',
    name: 'Data transfer',
    category: 'computer',
    description: 'Old-school data screech: an answer tone and chirps, then hiss through a telephone-line filter that carries on while the pad is held.',
    loop: false,
    synced: false,
    tonal: false,
    params: [seedP()],
    render: ({ sr, v }) => {
      const start = Math.round(0.4 * sr);
      const len = Math.round(0.3 * sr);
      const fade = Math.round(0.03 * sr);
      const tail = Math.round(0.25 * sr);
      const n = start + len + tail;
      const out = new Float32Array(n);
      const r = rng(v('seed') * 31 + 5);
      const nz = new Noise(v('seed') * 3 + 1);
      const o = new Osc();
      const o2 = new Osc();
      const bp = new Svf().set(1800, 0.8, sr);
      const hp = new Svf().set(300, 0.7, sr);
      const lp = new Svf().set(3400, 0.7, sr);
      let f = 2100;
      let f2 = 0;
      let am = 1;
      let nextSym = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let x = 0;
        if (t < 0.08) x = o.sine(2100 / sr) * 0.8;
        else if (t < 0.18) {
          if (i >= nextSym) {
            f = r() < 0.5 ? 1270 : 1070;
            nextSym = i + sr / 300;
          }
          x = o.sine(f / sr) * 0.8;
        } else if (t < 0.28) {
          if (i >= nextSym) {
            f = r() < 0.5 ? 1200 : 2400;
            f2 = r() < 0.5 ? 600 : 1800;
            nextSym = i + sr / 600;
          }
          x = o.sine(f / sr) * 0.5 + o2.sine(f2 / sr) * 0.3 + nz.white() * 0.25;
        } else {
          // the data hiss: steady in level, so it can be held
          if (i >= nextSym) {
            am = 0.3 + 0.7 * r();
            nextSym = i + sr / 100;
          }
          bp.run(nz.white());
          x = bp.bp * am * 1.4 + o.sine(1800 / sr) * 0.2 + (r() < 0.0004 ? 0.8 : 0);
        }
        hp.run(x);
        out[i] = sat(lp.run(hp.hp), 1.3) * Math.min(1, t / 0.01);
      }
      return holdable(mono2(out), sr, { start, len, tail, fade });
    },
  },
  {
    id: 'robot',
    name: 'Robot voice',
    category: 'computer',
    description: 'A computer "talking": buzzing syllables through vowel filters, ring-modulated into a robot.',
    loop: true,
    synced: true,
    tonal: true,
    params: [barsP('1', ['1', '2']), knob('pitch', 'Pitch', 0, -12, 12, 1, 'st'), seedP()],
    render: ({ s, sr, v, c, beat }) => {
      const bars = Number(c('bars'));
      const n = Math.round(bars * 4 * beat * sr);
      const out = new Float32Array(n + sr);
      const r = rng(v('seed') * 6007 + 11);
      const nz = new Noise(21);
      const hpN = new OnePole().set(3000, sr);
      for (let k = 0; k < bars * 8; k++) {
        if (r() < 0.2) continue;
        const split = r() < 0.2 ? 2 : 1;
        for (let j = 0; j < split; j++) {
          const at = Math.round((k + j / split) * (beat / 2) * sr);
          const len = (beat / 2 / split) * 0.85;
          const semi = [0, 0, 0, 2, 5, -3, 7][Math.floor(r() * 7)];
          const f0 = midiHz(48 + s.tonic + v('pitch') + semi);
          const form = new Formant().set(Math.floor(r() * 5), sr, 9);
          const consonant = r() < 0.6;
          const o = new Osc();
          const m = Math.round(len * sr);
          for (let i = 0; i < m; i++) {
            const t = i / sr;
            const env = Math.min(1, t / 0.004) * Math.min(1, (len - t) / 0.015);
            let y = form.run(o.square(f0 / sr, 0.15)) * 2;
            if (consonant && t < 0.012) y += hpN.hp(nz.white()) * 0.4 * (1 - t / 0.012);
            const ring = Math.sin((TAU * 45 * (at + i)) / sr);
            out[at + i] += (y * 0.4 + y * ring * 0.6) * env;
          }
        }
      }
      const loop = foldLoop(out, n);
      for (let i = 0; i < n; i++) loop[i] = crush(loop[i], 8);
      return mono2(loop);
    },
  },
  {
    id: 'powerup',
    name: 'Power up',
    category: 'computer',
    description: 'A rising arpeggio that lands on a bright chime on the next downbeat.',
    loop: false,
    synced: true,
    tonal: true,
    params: [beatsP('1', ['1', '2', '4'])],
    render: ({ s, sr, c, beat }) => {
      const T = Number(c('beats')) * beat;
      const n = Math.round((T + 0.5) * sr);
      const out = new Float32Array(n);
      const step = beat / 8;
      const S = Math.max(1, Math.round(T / step));
      const tri = [0, 4, 7];
      const o = new Osc();
      const lp = new Svf();
      for (let k = 0; k < S; k++) {
        const idx = Math.floor((k / S) * 9);
        const note = 48 + s.tonic + tri[idx % 3] + 12 * Math.floor(idx / 3);
        const at = Math.round(k * step * sr);
        const m = Math.round(step * sr);
        const amp = 0.4 + 0.6 * (k / S);
        lp.set(800 + 6000 * (k / S), 0.9, sr);
        for (let i = 0; i < m; i++) out[at + i] += lp.run(o.square(midiHz(note) / sr, 0.25)) * amp * Math.min(1, (m - i) / (0.001 * sr)) * 0.6;
      }
      const ding = [0, 4, 7, 12].map((x) => midiHz(84 + s.tonic + x));
      const dOsc = ding.map(() => new Osc());
      const at = Math.round(T * sr);
      for (let i = 0; at + i < n; i++) {
        const t = i / sr;
        let x = 0;
        for (let j = 0; j < 4; j++) x += dOsc[j].sine(ding[j] / sr) / 4;
        out[at + i] += x * ad(t, 0.002, 0.15) * 1.2;
      }
      return reverb([out], sr, { size: 0.5, damp: 0.4, wet: 0.12, tail: 0.3 });
    },
  },
  {
    id: 'powerdown',
    name: 'Power down',
    category: 'computer',
    description: 'A chord slowing to a stop like a machine switching off (or a tape stopping).',
    loop: false,
    synced: true,
    tonal: true,
    params: [beatsP('1', ['1', '2', '4'])],
    render: ({ s, sr, c, beat }) => {
      const T = Number(c('beats')) * beat;
      const n = Math.round(T * sr);
      const out = new Float32Array(n);
      const notes = [...triad(s.mode), 12].map((x) => midiHz(57 + s.tonic + x - (s.tonic > 6 ? 12 : 0)));
      const oscs = notes.map((_, i) => new Osc(i / 4));
      const lp = new Svf();
      for (let i = 0; i < n; i++) {
        const u = i / n;
        const rate = Math.pow(1 - u, 1.6);
        if (i % 8 === 0) lp.set(6000 * rate + 80, 0.8, sr);
        let x = 0;
        for (let j = 0; j < notes.length; j++) x += oscs[j].saw((notes[j] * rate) / sr) / notes.length;
        out[i] = lp.run(x) * Math.pow(1 - u, 0.5);
      }
      return mono2(out);
    },
  },
  {
    id: 'scanner',
    name: 'Sci-fi scanner',
    category: 'computer',
    description: 'High pings in time over a slowly sweeping beam, with a wide echo: a scanner, a radar, a control room.',
    loop: true,
    synced: true,
    tonal: true,
    params: [barsP('1'), choice('speed', 'Pings', '1/8', ['1/4', '1/8'])],
    render: ({ s, sr, c, beat }) => {
      const bars = Number(c('bars'));
      const T = bars * 4 * beat;
      const n = Math.round(T * sr);
      const [L, R] = stereo(n + sr);
      const per = c('speed') === '1/4' ? 1 : 2;
      for (let k = 0; k < bars * 4 * per; k++) {
        const at = Math.round((k / per) * beat * sr);
        const f = midiHz(96 + s.tonic + (k % 2 ? 7 : 0) - 12);
        const o = new Osc();
        const m = Math.round(0.5 * sr);
        const [pl, pr] = panGains(k % 2 ? 0.5 : -0.5);
        for (let i = 0; i < m; i++) {
          const x = o.sine(f / sr) * ad(i / sr, 0.001, 0.12) * 0.6;
          L[at + i] += x * pl;
          R[at + i] += x * pr;
        }
      }
      const beam = new Osc();
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const m = 72 + s.tonic + 12 * (0.5 - 0.5 * Math.cos((TAU * t) / T));
        const x = beam.sine((midiHz(m) * (1 + 0.003 * Math.sin(TAU * 6 * t))) / sr) * 0.12;
        L[i] += x;
        R[i] += x;
      }
      const [eL, eR] = echo([L, R], sr, { time: 0.75 * beat, feedback: 0.45, wet: 0.35, pingpong: true, tone: 5000 });
      return [foldLoop(eL, n), foldLoop(eR, n)];
    },
  },

  // ── backgrounds ──
  {
    id: 'vinyl',
    name: 'Vinyl crackle',
    category: 'background',
    description: 'Clicks, pops, hiss and rumble of an old record. Put it under a beat for the lo-fi sound.',
    loop: true,
    synced: true,
    tonal: false,
    peakDb: -9,
    params: [barsP('8', ['4', '8', '16']), knob('crackle', 'Crackle', 0.5), knob('hiss', 'Hiss', 0.35), knob('rumble', 'Rumble', 0.3)],
    render: ({ sr, v, c, beat }) => {
      const D = Number(c('bars')) * 4 * beat;
      const fade = Math.round(0.15 * sr);
      const n = Math.round(D * sr);
      const [L, R] = stereo(n + fade);
      const nz = new Noise(41);
      const r = rng(43);
      const rate = 8 + v('crackle') * 50;
      for (let t = 0; ; ) {
        t += -Math.log(1 - r()) / rate;
        const at = Math.round(t * sr);
        if (at >= n + fade) break;
        const big = r() < 0.1;
        const a = big ? 0.3 + 0.5 * r() : 0.03 + 0.25 * Math.pow(r(), 3);
        const len = Math.max(2, Math.round((big ? 0.003 : 0.0003 + 0.001 * r()) * sr));
        const bal = 0.6 + 0.4 * r();
        const left = r() < 0.5;
        const sign = r() < 0.5 ? -1 : 1;
        for (let j = 0; j < len && at + j < L.length; j++) {
          const x = big ? sign * a * Math.sin((Math.PI * j) / len) : nz.white() * a * Math.exp((-3 * j) / len);
          L[at + j] += x * (left ? 1 : bal);
          R[at + j] += x * (left ? bal : 1);
        }
      }
      const pinkL = new Noise(44);
      const pinkR = new Noise(45);
      const hL = new OnePole().set(3000, sr);
      const hR = new OnePole().set(3000, sr);
      const rum = new OnePole().set(45, sr);
      for (let i = 0; i < L.length; i++) {
        const rm = rum.lp(nz.brown()) * 0.2 * v('rumble');
        L[i] += hL.hp(pinkL.pink()) * 0.03 * v('hiss') * 4 + rm;
        R[i] += hR.hp(pinkR.pink()) * 0.03 * v('hiss') * 4 + rm;
      }
      return [crossfadeLoop(L, n, fade), crossfadeLoop(R, n, fade)];
    },
  },
  {
    id: 'rain',
    name: 'Rain',
    category: 'background',
    description: 'Steady rain: a soft wash of noise with individual drops.',
    loop: true,
    synced: true,
    tonal: false,
    peakDb: -9,
    params: [barsP('8', ['4', '8', '16']), knob('intensity', 'Intensity', 0.5), seedP()],
    render: ({ sr, v, c, beat }) => {
      const D = Number(c('bars')) * 4 * beat;
      const fade = Math.round(0.3 * sr);
      const n = Math.round(D * sr);
      const total = n + fade;
      const [L, R] = stereo(total);
      const seed = v('seed');
      const nzL = new Noise(seed * 13 + 1);
      const nzR = new Noise(seed * 13 + 2);
      const lpL = new Svf().set(6000, 0.7, sr);
      const lpR = new Svf().set(6000, 0.7, sr);
      const hpL = new Svf().set(250, 0.7, sr);
      const hpR = new Svf().set(250, 0.7, sr);
      const r = rng(seed * 101 + 7);
      const mod = new OnePole().set(0.5, sr);
      let target = 1;
      const bed = 0.35 + 0.25 * v('intensity');
      for (let i = 0; i < total; i++) {
        if (i % Math.round(0.5 * sr) === 0) target = 0.8 + 0.2 * r();
        const m = mod.lp(target) * bed;
        hpL.run(lpL.run(nzL.pink()));
        hpR.run(lpR.run(nzR.pink()));
        L[i] = hpL.hp * m;
        R[i] = hpR.hp * m;
      }
      const rate = 40 + v('intensity') * 300;
      for (let t = 0; ; ) {
        t += -Math.log(1 - r()) / rate;
        const at = Math.round(t * sr);
        if (at >= total) break;
        const f0 = 1500 + r() * 3500;
        const dur = 0.004 + r() * 0.008;
        const a = 0.02 + 0.12 * Math.pow(r(), 3);
        const [pl, pr] = panGains(r() * 2 - 1);
        const m = Math.round(dur * sr * 2);
        let ph = 0;
        for (let j = 0; j < m && at + j < total; j++) {
          const tt = j / sr;
          ph += (f0 * (1 + (0.8 * tt) / dur)) / sr;
          const x = Math.sin(TAU * ph) * a * Math.exp(-tt / (dur / 3));
          L[at + j] += x * pl;
          R[at + j] += x * pr;
        }
      }
      return [crossfadeLoop(L, n, fade), crossfadeLoop(R, n, fade)];
    },
  },
  {
    id: 'wind',
    name: 'Wind',
    category: 'background',
    description: 'Gusting wind with a faint whistle.',
    loop: true,
    synced: true,
    tonal: false,
    peakDb: -9,
    params: [barsP('8', ['4', '8', '16']), knob('strength', 'Strength', 0.5), seedP()],
    render: ({ sr, v, c, beat }) => {
      const D = Number(c('bars')) * 4 * beat;
      const fade = Math.round(0.5 * sr);
      const n = Math.round(D * sr);
      const total = n + fade;
      const [L, R] = stereo(total);
      const seed = v('seed');
      const nzL = new Noise(seed * 17 + 3);
      const nzR = new Noise(seed * 17 + 4);
      const bpL = new Svf();
      const bpR = new Svf();
      const wL = new Svf();
      const wR = new Svf();
      const r = rng(seed * 53 + 1);
      // every sound is levelled to the same peak afterwards, so Strength changes the wind's character, not
      // its volume: stronger wind gusts faster and harder (quieter lulls), sounds brighter and whistles more
      const st = v('strength');
      const gust = new OnePole().set(0.6 - 0.35 * st, sr);
      const every = Math.round((1 - 0.5 * st) * sr);
      const lull = 0.45 - 0.35 * st;
      const whistle = 0.08 + 0.5 * st;
      let target = 0.5;
      for (let i = 0; i < total; i++) {
        if (i % every === 0) target = r();
        const g = gust.lp(target);
        if (i % 32 === 0) {
          const fc = 250 + (500 + 900 * st) * g;
          bpL.set(fc, 1.2 + 2 * g, sr);
          bpR.set(fc * 1.07, 1.2 + 2 * g, sr);
          wL.set(fc * 2.2, 18, sr);
          wR.set(fc * 2.3, 18, sr);
        }
        const xl = nzL.white();
        const xr = nzR.white();
        bpL.run(xl);
        bpR.run(xr);
        wL.run(xl);
        wR.run(xr);
        const amp = lull + (1 - lull) * g;
        L[i] = (bpL.bp + wL.bp * whistle * g * g) * amp;
        R[i] = (bpR.bp + wR.bp * whistle * g * g) * amp;
      }
      return [crossfadeLoop(L, n, fade), crossfadeLoop(R, n, fade)];
    },
  },
  {
    id: 'ocean',
    name: 'Ocean waves',
    category: 'background',
    description: 'Waves rolling in and washing back, a whole number of waves per loop.',
    loop: true,
    synced: true,
    tonal: false,
    peakDb: -8,
    params: [barsP('8', ['8', '16']), seedP()],
    render: ({ sr, v, c, beat }) => {
      const D = Number(c('bars')) * 4 * beat;
      const fade = Math.round(0.5 * sr);
      const n = Math.round(D * sr);
      const total = n + fade;
      const [L, R] = stereo(total);
      const waves = Math.max(1, Math.round(D / 7));
      const P = D / waves;
      const r = rng(v('seed') * 7 + 2);
      const heights = Array.from({ length: waves }, () => 0.7 + 0.3 * r());
      const nzL = new Noise(v('seed') * 19 + 5);
      const nzR = new Noise(v('seed') * 19 + 6);
      const lpL = new Svf();
      const lpR = new Svf();
      const fizz = new OnePole().set(4000, sr);
      for (let i = 0; i < total; i++) {
        const t = (i / sr) % D;
        const w = Math.floor(t / P);
        const u = (t - w * P) / P;
        const e = (u < 0.4 ? 0.15 + 0.5 * (u / 0.4) ** 2 : u < 0.5 ? 0.65 + 0.35 * ((u - 0.4) / 0.1) : 0.15 + 0.85 * Math.exp(-(u - 0.5) * 6)) * heights[w % waves];
        if (i % 32 === 0) {
          lpL.set(300 + 3500 * e ** 1.5, 0.7, sr);
          lpR.set(320 + 3500 * e ** 1.5, 0.7, sr);
        }
        const fz = u > 0.45 ? fizz.hp(nzL.white()) * e ** 3 * 0.15 : 0;
        L[i] = lpL.run(nzL.pink()) * e + fz;
        R[i] = lpR.run(nzR.pink()) * e + fz;
      }
      return [crossfadeLoop(L, n, fade), crossfadeLoop(R, n, fade)];
    },
  },
  {
    id: 'pad',
    name: 'Pad',
    category: 'background',
    description: 'A wide, slowly moving synth chord in the key: a bed under a mix or a breakdown.',
    loop: true,
    synced: true,
    tonal: true,
    peakDb: -6,
    params: [choice('voicing', 'Voicing', 'full', [['full', 'Full chord'], ['open', 'Open (no 3rd)'], ['drone', 'Drone']]), barsP('4', ['2', '4', '8']), knob('bright', 'Brightness', 0.45), knob('motion', 'Motion', 0.4)],
    render: ({ s, sr, v, c, beat }) => {
      const D = Number(c('bars')) * 4 * beat;
      const fade = Math.round(Math.min(0.8, D / 4) * sr);
      const n = Math.round(D * sr);
      const total = n + fade;
      const [L, R] = stereo(total);
      const third = s.mode === 'minor' ? 3 : 4;
      const voicing = c('voicing');
      const iv = voicing === 'open' ? [0, 7, 14, 19] : voicing === 'drone' ? [-12, 0, 7] : [0, 7, 12, 12 + third, 19];
      const base = 48 + s.tonic - (s.tonic > 6 ? 12 : 0);
      const r = rng(77);
      const voices = iv.flatMap((x, vi) => [-7, 0, 7].map((cents) => ({ f: midiHz(base + x + cents / 100), o: new Osc(r()), pan: iv.length > 1 ? -0.7 + (1.4 * vi) / (iv.length - 1) : 0 })));
      const pans = voices.map((vo) => panGains(vo.pan));
      const g = 1 / Math.sqrt(voices.length);
      for (let i = 0; i < total; i++) {
        let l = 0;
        let rr = 0;
        for (let j = 0; j < voices.length; j++) {
          const x = voices[j].o.saw(voices[j].f / sr) * g;
          l += x * pans[j][0];
          rr += x * pans[j][1];
        }
        L[i] = l;
        R[i] = rr;
      }
      const fl = new Svf();
      const fr = new Svf();
      const bright = v('bright');
      for (let i = 0; i < total; i++) {
        if (i % 32 === 0) {
          const hz = (300 + bright * bright * 4500) * (1 + v('motion') * 0.6 * Math.sin((TAU * 2 * (i / sr)) / D));
          fl.set(hz, 0.9, sr);
          fr.set(hz * 1.03, 0.9, sr);
        }
        L[i] = fl.run(L[i]);
        R[i] = fr.run(R[i]);
      }
      const [rl, rr] = reverb([L, R], sr, { size: 0.85, damp: 0.5, wet: 0.3, tail: 0 });
      return [crossfadeLoop(rl, n, fade), crossfadeLoop(rr, n, fade)];
    },
  },
  {
    id: 'arp',
    name: 'Pluck arpeggio',
    category: 'background',
    description: 'Plucked synth notes of the key\'s chord in time, with a ping-pong echo: instant melody under a beat.',
    loop: true,
    synced: true,
    tonal: true,
    peakDb: -3,
    params: [barsP('2'), choice('speed', 'Speed', '1/16', ['1/8', '1/16']), choice('order', 'Pattern', 'up', [['up', 'Up'], ['updown', 'Up-down'], ['random', 'Random']])],
    render: ({ s, sr, c, beat }) => {
      const bars = Number(c('bars'));
      const n = Math.round(bars * 4 * beat * sr);
      const out = new Float32Array(n + sr);
      const t3 = triad(s.mode);
      const scaleNotes = [0, t3[1], 7, 12, 12 + t3[1], 19, 24].map((x) => 60 + s.tonic - (s.tonic > 6 ? 12 : 0) + x);
      const per = c('speed') === '1/8' ? 2 : 4;
      const count = bars * 4 * per;
      const order = c('order');
      const r = rng(5);
      const updown = [...scaleNotes, ...scaleNotes.slice(1, -1).reverse()];
      for (let k = 0; k < count; k++) {
        const note = order === 'random' ? scaleNotes[Math.floor(r() * scaleNotes.length)] : order === 'updown' ? updown[k % updown.length] : scaleNotes[k % scaleNotes.length];
        const at = Math.round((k / per) * beat * sr);
        const o = new Osc();
        const f = new Svf();
        const m = Math.round(0.6 * sr);
        const dt = midiHz(note) / sr;
        for (let i = 0; i < m; i++) {
          const t = i / sr;
          if (i % 4 === 0) f.set(300 + 5000 * Math.exp(-t / 0.06), 1.6, sr);
          out[at + i] += f.run(o.saw(dt)) * ad(t, 0.002, 0.18) * 0.5;
        }
      }
      const [eL, eR] = echo([out], sr, { time: 0.75 * beat, feedback: 0.4, wet: 0.3, pingpong: true, tone: 4500 });
      const [rl, rr] = reverb([eL, eR], sr, { size: 0.5, damp: 0.5, wet: 0.1, tail: 0 });
      return [foldLoop(rl, n), foldLoop(rr, n)];
    },
  },
];

export const soundById = (id: string) => SOUNDS.find((x) => x.id === id) ?? null;

export function defaultValues(def: SoundDef): Record<string, number | string> {
  return Object.fromEntries(def.params.map((p) => [p.id, p.default]));
}

/** Keeps only known parameters with valid values (for settings read back from storage). */
export function cleanValues(def: SoundDef, values: Record<string, unknown> | null | undefined): Record<string, number | string> {
  const out = defaultValues(def);
  for (const p of def.params) {
    const x = values?.[p.id];
    if (p.kind === 'choice' && typeof x === 'string' && p.choices?.some((ch) => ch.value === x)) out[p.id] = x;
    if (p.kind === 'number' && typeof x === 'number' && Number.isFinite(x)) out[p.id] = clamp(x, p.min ?? 0, p.max ?? 1);
  }
  return out;
}

/**
 * Renders a sound: missing parameters take their defaults; the result is normalized and, for
 * one-shots, ends without a click. A holdable sound also reports its `sustain` loop (frames of
 * `sr`); nothing before the end of that loop is trimmed or faded, so the points stay put.
 */
export function renderSound(def: SoundDef, s: SoundSettings, sr: number): RenderedSound {
  const values = cleanValues(def, s.values);
  const bpm = clamp(s.bpm || 120, 40, 300);
  const made = def.render({ s: { ...s, bpm, values }, sr, beat: 60 / bpm, v: (id) => Number(values[id]), c: (id) => String(values[id]) });
  const held = Array.isArray(made) ? null : made;
  const chs: Float32Array[] = Array.isArray(made) ? made : made.channels;
  normalize(chs, def.peakDb ?? -1);
  if (!def.loop) {
    // a one-shot ends where it falls below −60 dB: an echo's last whisper is not worth keeping
    // (or a pad lit for); a held sound's tail is already cut to length
    const floor = held ? held.sustain.end + 1 : 1;
    const end = Math.max(floor, Math.min(chs[0].length, audibleEnd(chs, 0.001) + Math.round(0.01 * sr)));
    if (end < chs[0].length) for (let k = 0; k < chs.length; k++) chs[k] = chs[k].slice(0, end);
    for (const ch of chs) fadeEnds(ch, sr, 0, 3);
  }
  const data: RenderedSound = toData(chs, sr);
  if (held) data.sustain = { ...held.sustain };
  return data;
}
