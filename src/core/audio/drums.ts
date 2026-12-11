/**
 * Drum machine voices, synthesized the way analog drum machines make them: a kick is a sine
 * whose pitch falls fast, a snare is a tone plus filtered noise, hi-hats are six detuned square
 * waves through high-pass filters, a clap is a few quick noise bursts and a tail. Four kits give
 * the voices different characters. Nothing is sampled, so there is nothing to license and
 * every voice can be retuned and lengthened.
 */
import { Noise, OnePole, Osc, Svf, TAU, crush, normalize, reverb, sat } from './synth';

export type DrumVoice = 'kick' | 'snare' | 'clap' | 'rim' | 'snap' | 'hat' | 'openhat' | 'shaker' | 'tom' | 'conga' | 'cowbell' | 'crash';
export type KitId = '808' | '909' | 'lofi' | 'heavy';

export const DRUM_VOICES: { id: DrumVoice; name: string; color: string; level: number }[] = [
  { id: 'kick', name: 'Kick', color: '#ff6b6b', level: 0 },
  { id: 'snare', name: 'Snare', color: '#ffb347', level: -3 },
  { id: 'clap', name: 'Clap', color: '#ffd166', level: -4 },
  { id: 'rim', name: 'Rim', color: '#f4a261', level: -9 },
  { id: 'snap', name: 'Snap', color: '#e9c46a', level: -8 },
  { id: 'hat', name: 'Closed hat', color: '#5ee6d0', level: -11 },
  { id: 'openhat', name: 'Open hat', color: '#4fb3ff', level: -12 },
  { id: 'shaker', name: 'Shaker', color: '#7bd88f', level: -15 },
  { id: 'tom', name: 'Tom', color: '#c792ea', level: -5 },
  { id: 'conga', name: 'Conga', color: '#ff8a5b', level: -8 },
  { id: 'cowbell', name: 'Cowbell', color: '#a3b8ff', level: -13 },
  { id: 'crash', name: 'Crash', color: '#ff6b9a', level: -13 },
];

export const voiceInfo = (v: DrumVoice) => DRUM_VOICES.find((d) => d.id === v) ?? DRUM_VOICES[0];

export const KITS: { id: KitId; name: string; description: string }[] = [
  { id: '808', name: '808', description: 'Deep and round: a long booming kick, snappy snare, metallic hats' },
  { id: '909', name: '909', description: 'Punchy house and techno machine: tight kick, bright noisy snare and hats' },
  { id: 'lofi', name: 'Lo-fi', description: 'Dusty and soft: filtered and bit-reduced, like a sampled record' },
  { id: 'heavy', name: 'Heavy', description: 'Big distorted kick, wide snare with room: dubstep, trap, bass music' },
];

export interface HitOptions {
  kit: KitId;
  /** semitones */
  tune?: number;
  /** length multiplier (1 = the kit's own) */
  decay?: number;
}

const cache = new Map<string, Float32Array[]>();

/** One drum hit (mono, or stereo for voices with room), peak 0.9; cached by its settings. */
export function drumHit(voice: DrumVoice, o: HitOptions, sr: number): Float32Array[] {
  const tune = Math.round((o.tune ?? 0) * 100) / 100;
  const decay = Math.round((o.decay ?? 1) * 100) / 100;
  const key = `${voice}|${o.kit}|${tune}|${decay}|${sr}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = synthHit(voice, o.kit, Math.pow(2, tune / 12), Math.max(0.1, decay), sr);
    if (cache.size > 400) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

const SEEDS: Record<DrumVoice, number> = { kick: 11, snare: 23, clap: 37, rim: 41, snap: 53, hat: 67, openhat: 71, shaker: 83, tom: 97, conga: 101, cowbell: 113, crash: 127 };

function synthHit(v: DrumVoice, kit: KitId, k: number, d: number, sr: number): Float32Array[] {
  const nz = new Noise(SEEDS[v]);
  let out: Float32Array[];
  switch (v) {
    case 'kick':
      out = [kick(kit, k, d, sr, nz)];
      break;
    case 'snare':
      out = snare(kit, k, d, sr, nz);
      break;
    case 'clap':
      out = clap(kit, k, d, sr, nz);
      break;
    case 'rim':
      out = [rim(k, d, sr, nz)];
      break;
    case 'snap':
      out = snap(k, d, sr, nz);
      break;
    case 'hat':
    case 'openhat':
      out = [hat(kit, k, d, sr, nz, v === 'openhat')];
      break;
    case 'shaker':
      out = [shaker(k, d, sr, nz)];
      break;
    case 'tom':
      out = [tom(95 * k, 0.55, 0.26 * d, sr, nz)];
      break;
    case 'conga':
      out = [tom(330 * k, 0.12, 0.13 * d, sr, nz)];
      break;
    case 'cowbell':
      out = [cowbell(k, d, sr)];
      break;
    case 'crash':
      out = crash(k, d, sr);
      break;
  }
  if (kit === 'lofi') out = out.map((c) => lofi(c, sr));
  normalize(out, -0.9);
  for (const c of out) {
    // no click at the cut
    const f = Math.min(c.length, Math.round(0.002 * sr));
    for (let i = 0; i < f; i++) c[c.length - 1 - i] *= i / f;
  }
  return out;
}

const KICK: Record<KitId, { f0: number; f1: number; pTau: number; aTau: number; click: number; drive: number }> = {
  '808': { f0: 50, f1: 125, pTau: 0.05, aTau: 0.45, click: 0.1, drive: 1.3 },
  '909': { f0: 54, f1: 240, pTau: 0.016, aTau: 0.2, click: 0.35, drive: 2.4 },
  lofi: { f0: 56, f1: 160, pTau: 0.028, aTau: 0.24, click: 0.15, drive: 1.8 },
  heavy: { f0: 48, f1: 330, pTau: 0.022, aTau: 0.34, click: 0.5, drive: 3.4 },
};

function kick(kit: KitId, k: number, d: number, sr: number, nz: Noise): Float32Array {
  const P = KICK[kit];
  const aTau = P.aTau * d;
  const n = Math.round(Math.min(3, aTau * 6.5 + 0.03) * sr);
  const out = new Float32Array(n);
  const hp = new OnePole().set(3500, sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += ((P.f0 + (P.f1 - P.f0) * Math.exp(-t / P.pTau)) * k) / sr;
    const body = Math.sin(TAU * ph) * (t < 0.0015 ? t / 0.0015 : 1) * Math.exp(-t / aTau);
    const click = hp.hp(nz.white()) * Math.exp(-t / 0.0035) * P.click;
    out[i] = sat(body + click, P.drive);
  }
  return out;
}

const SNARE: Record<KitId, { t1: number; t2: number; tTau: number; nTau: number; tone: number; noise: number; hp: number; lp: number; drop: number; drive: number }> = {
  '808': { t1: 180, t2: 330, tTau: 0.06, nTau: 0.1, tone: 0.75, noise: 0.55, hp: 1800, lp: 9000, drop: 0.15, drive: 1.2 },
  '909': { t1: 185, t2: 340, tTau: 0.05, nTau: 0.15, tone: 0.6, noise: 0.9, hp: 1100, lp: 12000, drop: 0.35, drive: 1.6 },
  lofi: { t1: 175, t2: 310, tTau: 0.06, nTau: 0.13, tone: 0.65, noise: 0.75, hp: 900, lp: 7000, drop: 0.2, drive: 1.8 },
  heavy: { t1: 190, t2: 360, tTau: 0.07, nTau: 0.18, tone: 0.65, noise: 1, hp: 1200, lp: 12000, drop: 0.4, drive: 2.2 },
};

function snare(kit: KitId, k: number, d: number, sr: number, nz: Noise): Float32Array[] {
  const P = SNARE[kit];
  const nTau = P.nTau * d;
  const tTau = P.tTau * Math.sqrt(d);
  const n = Math.round(Math.min(1.5, Math.max(tTau, nTau) * 7 + 0.01) * sr);
  const out = new Float32Array(n);
  const o1 = new Osc();
  const o2 = new Osc(0.25);
  const hp = new Svf().set(P.hp, 0.7, sr);
  const lp = new Svf().set(P.lp, 0.7, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const drop = 1 + P.drop * Math.exp(-t / 0.012);
    const tone = (o1.sine((P.t1 * k * drop) / sr) * 0.6 + o2.sine((P.t2 * k * drop) / sr) * 0.4) * Math.exp(-t / tTau);
    hp.run(nz.white());
    lp.run(hp.hp);
    const noise = lp.lp * (t < 0.001 ? t / 0.001 : 1) * Math.exp(-t / nTau);
    out[i] = sat(tone * P.tone + noise * P.noise * 1.6, P.drive);
  }
  if (kit !== 'heavy') return [out];
  // the bass-music snare: a clap on top and a short, wide room
  const c = clap('heavy', k, d, sr, new Noise(7))[0];
  for (let i = 0; i < Math.min(n, c.length); i++) out[i] += c[i] * 0.45;
  return reverb([out], sr, { size: 0.55, damp: 0.45, wet: 0.16, tail: 0.5 * d });
}

function clap(kit: KitId, k: number, d: number, sr: number, nz: Noise): Float32Array[] {
  const tail = 0.085 * d;
  const n = Math.round(Math.min(1.2, 0.034 + tail * 7) * sr);
  const out = new Float32Array(n);
  const bp = new Svf().set(1150 * k, 1.6, sr);
  const hp = new OnePole().set(500, sr);
  const bursts = [0, 0.0105, 0.021];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let e = 0;
    for (const b of bursts) {
      const tb = t - b;
      if (tb >= 0 && tb < 0.0105) e = Math.max(e, Math.exp(-tb / 0.0032));
    }
    const tl = t - 0.032;
    if (tl >= 0) e = Math.max(e, Math.exp(-tl / tail));
    bp.run(nz.white());
    out[i] = hp.hp(bp.bp) * e * 1.5;
  }
  if (kit === '808' || kit === 'lofi') return [out];
  return reverb([out], sr, { size: 0.35, damp: 0.5, wet: 0.12, tail: 0.3 });
}

function rim(k: number, d: number, sr: number, nz: Noise): Float32Array {
  const n = Math.round((0.09 * d + 0.02) * sr);
  const out = new Float32Array(n);
  const o1 = new Osc();
  const o2 = new Osc();
  const hp = new OnePole().set(4000, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const tone = (o1.sine((1700 * k) / sr) * 0.6 + o2.sine((480 * k) / sr) * 0.5) * Math.exp(-t / (0.009 * d));
    const click = hp.hp(nz.white()) * Math.exp(-t / 0.0025) * 0.5;
    out[i] = sat(tone + click, 2);
  }
  return out;
}

function snap(k: number, d: number, sr: number, nz: Noise): Float32Array[] {
  const n = Math.round((0.06 * d + 0.02) * sr);
  const out = new Float32Array(n);
  const bp = new Svf().set(2400 * k, 2, sr);
  const o = new Osc();
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    bp.run(nz.white());
    out[i] = bp.bp * Math.exp(-t / (0.012 * d)) * 1.6 + o.sine((1100 * k) / sr) * Math.exp(-t / 0.005) * 0.4;
  }
  return reverb([out], sr, { size: 0.3, damp: 0.5, wet: 0.15, tail: 0.25 });
}

/** The 808's six cymbal oscillators (Hz). */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

function hat(kit: KitId, k: number, d: number, sr: number, nz: Noise, open: boolean): Float32Array {
  const tau = (open ? 0.24 : 0.028) * d * (kit === '909' ? 1.15 : 1);
  const n = Math.round(Math.min(2.5, tau * 6.5 + 0.01) * sr);
  const out = new Float32Array(n);
  const oscs = METAL.map((_, j) => new Osc(j / 7));
  const hp1 = new Svf().set(7200, 0.7, sr);
  const hp2 = new Svf().set(7200, 0.8, sr);
  const bp = new Svf().set(10000, 0.9, sr);
  const noiseMix = kit === '909' ? 0.55 : kit === 'heavy' ? 0.45 : 0.15;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let m = 0;
    for (let j = 0; j < 6; j++) m += oscs[j].square((METAL[j] * k) / sr);
    const x = (m / 6) * (1 - noiseMix) + nz.white() * noiseMix;
    hp1.run(x);
    hp2.run(hp1.hp);
    bp.run(hp2.hp);
    const env = (t < 0.0008 ? t / 0.0008 : 1) * Math.exp(-t / tau);
    out[i] = (hp2.hp * 0.7 + bp.bp * 0.6) * env;
  }
  return out;
}

function shaker(k: number, d: number, sr: number, nz: Noise): Float32Array {
  const tau = 0.045 * d;
  const n = Math.round((tau * 6 + 0.02) * sr);
  const out = new Float32Array(n);
  const bp = new Svf().set(6500 * k, 1.4, sr);
  const hp = new Svf().set(3500, 0.7, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    bp.run(nz.white());
    hp.run(bp.bp);
    out[i] = hp.hp * (1 - Math.exp(-t / 0.006)) * Math.exp(-t / tau);
  }
  return out;
}

function tom(f: number, drop: number, tau: number, sr: number, nz: Noise): Float32Array {
  const n = Math.round((tau * 6.5 + 0.02) * sr);
  const out = new Float32Array(n);
  const lp = new OnePole().set(3000, sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += (f * (1 + drop * Math.exp(-t / 0.05))) / sr;
    out[i] = Math.sin(TAU * ph) * (t < 0.001 ? t / 0.001 : 1) * Math.exp(-t / tau) + lp.lp(nz.white()) * Math.exp(-t / 0.004) * 0.25;
  }
  return out;
}

function cowbell(k: number, d: number, sr: number): Float32Array {
  const n = Math.round((0.11 * d * 6 + 0.02) * sr);
  const out = new Float32Array(n);
  const o1 = new Osc();
  const o2 = new Osc(0.3);
  const bp = new Svf().set(1500, 1.8, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const x = o1.square((540 * k) / sr) + o2.square((800 * k) / sr);
    bp.run(x);
    out[i] = (bp.bp * 0.8 + x * 0.12) * (0.65 * Math.exp(-t / 0.012) + 0.35 * Math.exp(-t / (0.11 * d)));
  }
  return out;
}

function crash(k: number, d: number, sr: number): Float32Array[] {
  const tau = 1.1 * d;
  const n = Math.round(Math.min(4, tau * 5 + 0.02) * sr);
  const chs = [new Float32Array(n), new Float32Array(n)];
  for (let c = 0; c < 2; c++) {
    const nz = new Noise(131 + c);
    const oscs = METAL.map((_, j) => new Osc((j + c) / 9));
    const hp = new Svf().set(3800, 0.7, sr);
    const bp = new Svf().set(7000, 0.6, sr);
    const out = chs[c];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let m = 0;
      for (let j = 0; j < 6; j++) m += oscs[j].square((METAL[j] * 1.6 * k * (1 + c * 0.003)) / sr);
      const x = (m / 6) * 0.5 + nz.white() * 0.5;
      hp.run(x);
      bp.run(hp.hp);
      out[i] = (hp.hp * 0.6 + bp.bp * 0.5) * (t < 0.001 ? t / 0.001 : 1) * Math.exp(-t / tau);
    }
  }
  return chs;
}

/** The lo-fi kit: fewer bits, a lower sample rate (held samples), dulled highs, a little grit. */
function lofi(c: Float32Array, sr: number): Float32Array {
  const hold = Math.max(1, Math.round(sr / 16000));
  const lp = new OnePole().set(5200, sr);
  const out = new Float32Array(c.length);
  let held = 0;
  for (let i = 0; i < c.length; i++) {
    if (i % hold === 0) held = crush(c[i], 9);
    out[i] = sat(lp.lp(held), 1.4);
  }
  return out;
}
