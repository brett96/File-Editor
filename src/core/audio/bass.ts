/**
 * The bass voices of Audio Pro's beats: a step lane of notes (with ties and slides) played by
 * one of six synth basses. Wobble, growl and reese basses move with an LFO whose speed is set
 * per beat in note values (1/4, 1/8, 1/8T, 1/16 …): that per-beat rate change is what makes a
 * dubstep "wub … wub-wub-wubwubwub".
 *
 *   wobble  saws + an octave square → 24 dB low-pass swept by the LFO → drive; clean sub under it
 *   growl   FM (a sine modulated at twice its pitch) → drive → vowel filter swept by the LFO ("yoi")
 *   reese   three detuned saws → low-pass (the drum & bass bass); the LFO adds slow movement
 *   sub     a sine, slightly warmed
 *   808     a sine with a pitch punch, long decay and drive; tied notes glide
 *   acid    saw (or square) → resonant 24 dB low-pass with an envelope per note, accents, slides
 */
import { Formant, OnePole, Osc, Svf, TAU, clamp, crossfadeLoop, foldLoop, lfoValue, midiHz, sat, type LfoShape } from './synth';

export type BassSound = 'wobble' | 'growl' | 'reese' | 'sub' | '808' | 'acid';

export const BASS_SOUNDS: { id: BassSound; name: string; description: string; knobs: [string, string, string] }[] = [
  { id: 'wobble', name: 'Wobble', description: 'The dubstep wub: a filter opening and closing in time', knobs: ['Cutoff', 'Resonance', 'Drive'] },
  { id: 'growl', name: 'Growl', description: 'Talking, vowel-shaped bass ("yoi"), brostep and riddim', knobs: ['Brightness', 'Vowel', 'Drive'] },
  { id: 'reese', name: 'Reese', description: 'Detuned saws: the dark rolling drum & bass bass', knobs: ['Cutoff', 'Resonance', 'Detune'] },
  { id: 'sub', name: 'Sub', description: 'A pure low sine: house, garage, trance offbeat bass', knobs: ['Tone', '—', 'Drive'] },
  { id: '808', name: '808', description: 'Long, punchy, gliding sine bass of trap and drill', knobs: ['Decay', '—', 'Drive'] },
  { id: 'acid', name: 'Acid', description: 'Squelchy resonant line of acid house and techno', knobs: ['Cutoff', 'Resonance', 'Drive'] },
];

/** LFO speeds as cycles per beat. */
export const LFO_RATES = { off: 0, '1/1': 0.25, '1/2': 0.5, '1/4': 1, '1/8': 2, '1/8T': 3, '1/16': 4, '1/16T': 6, '1/32': 8 } as const;
export type LfoRate = keyof typeof LFO_RATES;
export const RATE_LIST = Object.keys(LFO_RATES) as LfoRate[];

export interface BassStep {
  /** semitones from the lane's root */
  note: number;
  /** continues the note before it (a different note: a slide) */
  tie?: boolean;
  accent?: boolean;
}

export interface BassLane {
  sound: BassSound;
  /** MIDI note of the root */
  root: number;
  steps: (BassStep | null)[];
  /** one per beat */
  rates: LfoRate[];
  shape: LfoShape;
  /** the three sound knobs, 0…1 */
  cutoff: number;
  resonance: number;
  drive: number;
  /** dB */
  level: number;
  mute: boolean;
}

/** The root for a key, in the bass register: E1 … D♯2. */
export const bassRoot = (tonic: number) => 28 + ((((tonic - 4) % 12) + 12) % 12);

/** "0 - - . 3! ~5 -": a number starts a note, "-" holds, "~n" slides to n, "." rests, "!" accents. */
export function parseBass(s: string): (BassStep | null)[] {
  const out: (BassStep | null)[] = [];
  let prev = 0;
  for (const raw of s.trim().split(/\s+/)) {
    if (!raw) continue;
    if (raw === '.') {
      out.push(null);
      continue;
    }
    const accent = raw.endsWith('!');
    const tok = accent ? raw.slice(0, -1) : raw;
    if (tok === '-') out.push({ note: prev, tie: true, accent });
    else if (tok.startsWith('~')) {
      prev = Number(tok.slice(1)) || 0;
      out.push({ note: prev, tie: true, accent });
    } else {
      prev = Number(tok) || 0;
      out.push({ note: prev, accent });
    }
  }
  return out;
}

export const parseRates = (s: string): LfoRate[] => s.trim().split(/\s+/).map((r) => (r in LFO_RATES ? (r as LfoRate) : 'off'));

/** Start frame of step `k` (sixteenths), swing delaying the off-beat ones (50 = straight, 66 = triplet feel). */
export function stepFrame(k: number, bpm: number, swing: number, sr: number): number {
  const step = 15 / bpm;
  const late = k % 2 === 1 ? (clamp(swing, 50, 80) / 50 - 1) * step : 0;
  return Math.round((k * step + late) * sr);
}

/**
 * Renders the lane as a seamless mono loop `bars` long. It plays twice and keeps the second time
 * round, so notes tied over the loop point and the filters' state carry over like a real repeat.
 * At the loop point the first step decides the seam: a rest lets the last note's release ring
 * into the start, a new note re-strikes cleanly, a tie cross-fades into the held note's own
 * continuation.
 */
export function renderBass(lane: BassLane, bpm: number, swing: number, bars: number, sr: number): Float32Array {
  const N = bars * 16;
  const loopLen = Math.round(((bars * 4 * 60) / bpm) * sr);
  const total = loopLen * 2 + Math.round(0.6 * sr);
  const buf = new Float32Array(total);
  const beatFrames = (60 / bpm) * sr;
  const stepAt = (k: number) => Math.floor(k / N) * loopLen + stepFrame(k % N, bpm, swing, sr);

  const o1 = new Osc();
  const o2 = new Osc(0.37);
  const o3 = new Osc(0.71);
  const sub = new Osc();
  const mod = new Osc();
  const f1 = new Svf();
  const f2 = new Svf();
  const form = new Formant();
  const smooth = new OnePole().set(180, sr);
  const tame = new OnePole().set(7500, sr);
  const atk = 1 - Math.exp(-1 / (0.004 * sr));
  const rel = 1 - Math.exp(-1 / ((lane.sound === '808' ? 0.09 : lane.sound === 'sub' ? 0.04 : 0.025) * sr));
  const glide = 1 - Math.exp(-1 / ((lane.sound === '808' || lane.sound === 'acid' ? 0.05 : 0.03) * sr));
  const { cutoff: c1, resonance: c2, drive: c3 } = lane;
  const base = lane.root;

  let k = 0;
  let next = stepAt(0);
  let beat = -1;
  let nextBeat = 0;
  let rate = 0;
  let phase = 0;
  let gate = false;
  let amp = 0;
  let midi = base;
  let target = base;
  let noteStart = 0;
  let accent = false;
  let crossfade = false;
  const duckLen = Math.round(0.003 * sr);

  for (let i = 0; i < total; i++) {
    // the grid: notes on sixteenths (swung), LFO speeds on beats
    while (k <= N * 2 && i >= next) {
      const st = lane.steps[k % N] ?? null;
      // step 2N is the next time round's first step: only how the seam behaves is wanted from it
      const seam = k === N * 2;
      if (!st) gate = false;
      else if (st.tie && gate) {
        target = base + st.note;
        accent = !!st.accent;
        if (seam) crossfade = true;
      } else if (seam) {
        gate = false;
        amp = 0;
      } else {
        gate = true;
        midi = target = base + st.note;
        noteStart = i;
        phase = 0;
        accent = !!st.accent;
        amp = 0;
      }
      k++;
      next = k <= N * 2 ? stepAt(k) : Infinity;
    }
    while (i >= nextBeat) {
      beat++;
      const r = beat < bars * 8 ? LFO_RATES[lane.rates[beat % (bars * 4)] ?? 'off'] ?? 0 : rate;
      if (r !== rate) phase = 0;
      rate = r;
      nextBeat = Math.round((beat + 1) * beatFrames);
    }
    midi += (target - midi) * glide;
    const f = midiHz(midi);
    const dt = f / sr;
    phase += (rate * bpm) / 60 / sr;
    const v = rate ? smooth.lp(lfoValue(lane.shape, phase)) : smooth.lp(1);
    const tn = (i - noteStart) / sr;
    const want = gate ? (lane.sound === '808' ? Math.exp(-tn / (0.5 + c1 * 2.5)) : 1) : 0;
    amp += (want - amp) * (want > amp ? atk : rel);
    if (amp < 1e-5 && !gate) {
      amp = 0;
      continue;
    }
    let y = 0;
    switch (lane.sound) {
      case 'wobble': {
        const x = o1.saw(dt) * 0.5 + o3.saw(dt * 1.004) * 0.35 + o2.square(dt * 2.003) * 0.3;
        if (i % 4 === 0) {
          const lo = 55 + f;
          const hi = 400 + c1 * c1 * 6500;
          const hz = lo * Math.pow(hi / lo, v);
          f1.set(hz, 0.75, sr);
          f2.set(hz, 0.7 + c2 * 8, sr);
        }
        const fl = f2.run(f1.run(sat(x, 1.2 + c3 * 2.5)));
        y = sat(fl * (1.4 + c3 * 3), 1.5 + c3 * 2.5) * 0.7 + sub.sine(dt) * 0.55;
        break;
      }
      case 'growl': {
        const m = mod.sine(dt * 2);
        o1.phase += dt;
        if (o1.phase >= 1) o1.phase -= 1;
        const idx = 0.8 + v * (2.5 + c3 * 4);
        const car = Math.sin(TAU * o1.phase + idx * m);
        const x = sat(car * 0.8 + o3.saw(dt) * 0.35, 2.5 + c3 * 4);
        if (i % 8 === 0) form.set(0.4 + v * (1.6 + c2 * 1.8), sr, 6 + c1 * 8);
        y = tame.lp(sat(form.run(x) * 2.4, 2 + c3 * 3)) * 0.8 + sub.sine(dt) * 0.5;
        break;
      }
      case 'reese': {
        const det = 9 + c3 * 22;
        const x = (o1.saw(dt * Math.pow(2, -det / 1200)) + o2.saw(dt) + o3.saw(dt * Math.pow(2, det / 1200))) / 3;
        if (i % 4 === 0) f1.set((150 + c1 * c1 * 2200) * (rate ? 0.55 + 0.9 * v : 1), 0.7 + c2 * 5, sr);
        y = sat(f1.run(x) * 1.6, 1.6 + c3 * 2) * 0.75 + sub.sine(dt) * 0.5;
        break;
      }
      case 'sub': {
        const s = sub.sine(dt);
        y = sat(s * (1 + c1 * 0.6) + o1.sine(dt * 2) * c1 * 0.15, 1.2 + c3 * 2.5) * 0.95;
        break;
      }
      case '808': {
        // a pitch punch at the start of each struck note (a slide keeps its note's start)
        y = sat(sub.sine(dt * (1 + 0.35 * Math.exp(-tn / 0.018))) * (1.2 + c3 * 5), 1 + c3 * 4) * 0.9;
        break;
      }
      case 'acid': {
        const x = lane.shape === 'square' ? o1.square(dt) : o1.saw(dt);
        const env = Math.exp(-tn / (accent ? 0.09 : 0.21));
        if (i % 2 === 0) {
          const hz = (90 + c1 * c1 * 1400) * (1 + (3 + (accent ? 4 : 0) + c2 * 2) * env);
          f1.set(hz, 0.8, sr);
          f2.set(hz, 1 + c2 * 14, sr);
        }
        y = sat(f2.run(f1.run(x)) * (1.5 + c3 * 4) * (accent ? 1.3 : 1), 1.4 + c3 * 3) * 0.8;
        break;
      }
    }
    // a sounding note fades for 3 ms before a new one strikes (a clean re-articulation, no click)
    let duck = 1;
    if (gate && next - i < duckLen) {
      const st = lane.steps[k % N];
      if (st && !st.tie) duck = (next - i) / duckLen;
    }
    buf[i] = y * amp * duck;
  }
  // the second time round, with what rings past it folded back to the start
  const second = buf.subarray(loopLen);
  return crossfade ? crossfadeLoop(second, loopLen, Math.round(0.005 * sr)) : foldLoop(second, loopLen);
}
