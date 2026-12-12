/**
 * Note clips and the built-in instruments that play them. A note clip holds notes (pitch, start
 * and length in beats, velocity); its track's instrument renders them to audio offline, so the
 * clip then plays, trims, fades and bounces exactly like a clip of a file, and the same notes
 * always render the same sound.
 *
 * VST plugins (Vital, Serum …) cannot be hosted in a browser or Electron renderer, so these are
 * the stand-ins, made from the building blocks of the Sounds library (synth.ts, drums.ts):
 *
 *   wub    saws + an octave square → two low-passes swept by a beat-locked LFO → drive; sub under it
 *   sub    a sine with a touch of second harmonic and warmth
 *   lead   three detuned saws → resonant low-pass with an envelope, spread across the stereo field
 *   pluck  two saws → a low-pass that closes fast, short decay
 *   pad    four detuned saws and a triangle, slow attack and release, a darker filter and reverb
 *   drums  General MIDI drum notes (36 kick, 38 snare, 42 hat …) → the drum machine's voices
 */
import { DRUM_VOICES, drumHit, type DrumVoice, type KitId } from './drums';
import { NOTE_NAMES, OnePole, Osc, Svf, audibleEnd, clamp, dbGain, lfoValue, midiHz, reverb, sat, softClip, type LfoShape } from './synth';
import { WOBBLE_RATES, rateCpb } from './automation';

export interface MtNote {
  /** MIDI note number: 60 is middle C (C4) */
  pitch: number;
  /** beats from the start of the clip's content */
  start: number;
  /** beats */
  length: number;
  /** 1 (softest) … 127 (hardest) */
  velocity: number;
}

export type InstrumentId = 'wub' | 'sub' | 'lead' | 'pluck' | 'pad' | 'drums';

export interface InstrumentSettings {
  id: InstrumentId;
  values: Record<string, number | string>;
}

export interface InstrumentParam {
  id: string;
  label: string;
  kind: 'number' | 'choice';
  min?: number;
  max?: number;
  step?: number;
  choices?: { value: string; label: string }[];
  default: number | string;
  /** how a number shows: a percentage, seconds or semitones */
  unit?: '%' | 's' | 'st';
  /** a beginner's explanation for the tooltip */
  help: string;
}

export interface InstrumentDef {
  id: InstrumentId;
  name: string;
  description: string;
  /** one note at a time: a new note cuts off the one before (basses) */
  mono: boolean;
  drums?: boolean;
  /** where its notes usually sit (the piano roll opens there) */
  range: [number, number];
  params: InstrumentParam[];
}

const pct = (id: string, label: string, def: number, help: string): InstrumentParam => ({ id, label, kind: 'number', min: 0, max: 1, step: 0.01, default: def, unit: '%', help });
const SHAPES: { value: LfoShape; label: string }[] = [
  { value: 'sine', label: 'Smooth' },
  { value: 'tri', label: 'Triangle' },
  { value: 'saw', label: 'Opening' },
  { value: 'square', label: 'Choppy' },
];

export const INSTRUMENTS: InstrumentDef[] = [
  {
    id: 'wub',
    name: 'Wub bass',
    description: 'The dubstep wobble bass: a growling synth whose filter opens and closes in time with the beat.',
    mono: true,
    range: [24, 55],
    params: [
      { id: 'rate', label: 'Wobble', kind: 'choice', default: '1/8', choices: WOBBLE_RATES.map((r) => ({ value: r.id, label: r.id })), help: 'Wobble speed in note values: 1/4 is one wub a beat, 1/8 two, 1/16 four; T marks triplets (three in the time of two). It stays locked to the beat.' },
      { id: 'shape', label: 'Shape', kind: 'choice', default: 'sine', choices: SHAPES, help: 'How each wub moves: Smooth rises and falls (the classic "wub"), Triangle is sharper, Opening jumps open and closes, Choppy switches on and off.' },
      pct('cutoff', 'Cutoff', 0.6, 'How far the filter opens on each wub: low is dark and round, high is bright and aggressive.'),
      pct('resonance', 'Resonance', 0.45, 'A whistling peak at the filter\'s edge: more makes the wobble "talk".'),
      pct('drive', 'Drive', 0.55, 'Distortion: more grit, growl and loudness.'),
    ],
  },
  {
    id: 'sub',
    name: 'Sub bass',
    description: 'A deep, clean sine bass you feel more than hear: the low end under a drop, house and garage basslines.',
    mono: true,
    range: [24, 52],
    params: [
      pct('tone', 'Tone', 0.2, 'Adds an overtone so the bass can be heard on small speakers and phones.'),
      pct('drive', 'Drive', 0.25, 'Warmth and saturation: a little makes it fuller, a lot makes it buzz.'),
      { id: 'release', label: 'Release', kind: 'number', min: 0.02, max: 0.8, step: 0.01, default: 0.08, unit: 's', help: 'How long each note takes to die away after it ends.' },
    ],
  },
  {
    id: 'lead',
    name: 'Saw lead',
    description: 'A bright, wide synth lead made of detuned sawtooth waves: melodies and hooks that cut through a mix.',
    mono: false,
    range: [55, 84],
    params: [
      pct('cutoff', 'Cutoff', 0.65, 'Brightness: low is soft and muted, high is buzzy and bright.'),
      pct('resonance', 'Resonance', 0.25, 'A sharper, more nasal filter edge.'),
      pct('detune', 'Detune', 0.4, 'Spreads the three saws apart: more sounds wider and thicker (a "supersaw").'),
      { id: 'attack', label: 'Attack', kind: 'number', min: 0.001, max: 0.6, step: 0.001, default: 0.005, unit: 's', help: 'How long a note takes to reach full volume: short is punchy, long swells in.' },
      { id: 'release', label: 'Release', kind: 'number', min: 0.02, max: 2, step: 0.01, default: 0.25, unit: 's', help: 'How long a note takes to fade away after it ends.' },
    ],
  },
  {
    id: 'pluck',
    name: 'Pluck',
    description: 'A short, bright plucked synth: arpeggios, chords and melodies that bounce.',
    mono: false,
    range: [55, 84],
    params: [
      { id: 'decay', label: 'Decay', kind: 'number', min: 0.06, max: 1.5, step: 0.01, default: 0.35, unit: 's', help: 'How quickly each pluck dies away: short is a tight "tick", long rings like a harp.' },
      pct('brightness', 'Brightness', 0.6, 'How bright the start of each pluck is.'),
      pct('detune', 'Detune', 0.25, 'Spreads the two saws apart for a wider, richer sound.'),
    ],
  },
  {
    id: 'pad',
    name: 'Pad',
    description: 'A soft, slowly swelling chord sound with reverb: the bed of a breakdown or an intro.',
    mono: false,
    range: [48, 76],
    params: [
      { id: 'attack', label: 'Attack', kind: 'number', min: 0.02, max: 3, step: 0.01, default: 0.6, unit: 's', help: 'How slowly each chord fades in.' },
      { id: 'release', label: 'Release', kind: 'number', min: 0.1, max: 4, step: 0.01, default: 1.2, unit: 's', help: 'How long the chord lingers after it ends.' },
      pct('brightness', 'Brightness', 0.45, 'Dark and warm (low) to airy and bright (high).'),
      pct('detune', 'Detune', 0.5, 'Thickness and movement from the detuned voices.'),
      pct('reverb', 'Reverb', 0.4, 'How much hall reverb surrounds it.'),
    ],
  },
  {
    id: 'drums',
    name: 'Drum kit',
    description: 'A drum machine played by notes, in the General MIDI layout: C1 (36) kick, D1 (38) snare, F♯1 (42) closed hat, A♯1 (46) open hat, C♯2 (49) crash.',
    mono: false,
    drums: true,
    range: [35, 60],
    params: [
      {
        id: 'kit',
        label: 'Kit',
        kind: 'choice',
        default: 'heavy',
        choices: [
          { value: 'heavy', label: 'Heavy' },
          { value: '808', label: '808' },
          { value: '909', label: '909' },
          { value: 'lofi', label: 'Lo-fi' },
        ],
        help: 'The drum machine: Heavy (big distorted kick, roomy snare: dubstep and trap), 808 (deep and round), 909 (punchy house and techno), Lo-fi (dusty and soft).',
      },
      { id: 'tune', label: 'Tune', kind: 'number', min: -12, max: 12, step: 0.5, default: 0, unit: 'st', help: 'Tunes every drum up or down, in semitones.' },
      { id: 'decay', label: 'Decay', kind: 'number', min: 0.4, max: 2, step: 0.01, default: 1, help: 'Shorter, tighter drums (low) or longer, booming ones (high).' },
    ],
  },
];

export const instrumentDef = (id: string): InstrumentDef => INSTRUMENTS.find((d) => d.id === id) ?? INSTRUMENTS[0];

export function defaultInstrument(id: InstrumentId): InstrumentSettings {
  const def = instrumentDef(id);
  return { id: def.id, values: Object.fromEntries(def.params.map((p) => [p.id, p.default])) };
}

/** A setting's value, falling back to its default when it is missing or out of range. */
export function instrumentValue(def: InstrumentDef, values: Record<string, unknown> | undefined, id: string): number | string {
  const p = def.params.find((x) => x.id === id);
  const v = values?.[id];
  if (!p) return typeof v === 'number' || typeof v === 'string' ? v : 0;
  if (p.kind === 'choice') return typeof v === 'string' && p.choices!.some((c) => c.value === v) ? v : (p.default as string);
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, p.min ?? -Infinity, p.max ?? Infinity) : (p.default as number);
}

// ── General MIDI drums ──

/** GM drum notes → a drum voice (and a retune in semitones, a length factor) */
const GM: Record<number, { voice: DrumVoice; tune?: number; decay?: number; name: string }> = {
  35: { voice: 'kick', tune: -1, name: 'Kick 2' },
  36: { voice: 'kick', name: 'Kick' },
  37: { voice: 'rim', name: 'Side stick' },
  38: { voice: 'snare', name: 'Snare' },
  39: { voice: 'clap', name: 'Clap' },
  40: { voice: 'snare', tune: 1.5, decay: 0.8, name: 'Snare 2' },
  41: { voice: 'tom', tune: -5, name: 'Low floor tom' },
  42: { voice: 'hat', name: 'Closed hat' },
  43: { voice: 'tom', tune: -3, name: 'High floor tom' },
  44: { voice: 'hat', decay: 0.7, tune: -1, name: 'Pedal hat' },
  45: { voice: 'tom', name: 'Low tom' },
  46: { voice: 'openhat', name: 'Open hat' },
  47: { voice: 'tom', tune: 2, name: 'Low-mid tom' },
  48: { voice: 'tom', tune: 4, name: 'Hi-mid tom' },
  49: { voice: 'crash', name: 'Crash' },
  50: { voice: 'tom', tune: 7, name: 'High tom' },
  51: { voice: 'openhat', tune: -4, decay: 1.6, name: 'Ride' },
  52: { voice: 'crash', tune: 3, decay: 0.8, name: 'China' },
  53: { voice: 'cowbell', tune: 7, decay: 0.8, name: 'Ride bell' },
  54: { voice: 'shaker', tune: 3, name: 'Tambourine' },
  55: { voice: 'crash', tune: 4, decay: 0.45, name: 'Splash' },
  56: { voice: 'cowbell', name: 'Cowbell' },
  57: { voice: 'crash', tune: 1, name: 'Crash 2' },
  59: { voice: 'openhat', tune: -3, decay: 1.4, name: 'Ride 2' },
  60: { voice: 'conga', tune: 5, name: 'High bongo' },
  61: { voice: 'conga', tune: 2, name: 'Low bongo' },
  62: { voice: 'conga', tune: 3, decay: 0.5, name: 'Mute conga' },
  63: { voice: 'conga', name: 'High conga' },
  64: { voice: 'conga', tune: -4, name: 'Low conga' },
  65: { voice: 'tom', tune: 10, decay: 0.6, name: 'High timbale' },
  66: { voice: 'tom', tune: 6, decay: 0.6, name: 'Low timbale' },
  67: { voice: 'cowbell', tune: 5, name: 'High agogo' },
  68: { voice: 'cowbell', tune: 2, name: 'Low agogo' },
  69: { voice: 'shaker', name: 'Cabasa' },
  70: { voice: 'shaker', tune: 2, name: 'Maracas' },
  75: { voice: 'rim', tune: 5, name: 'Claves' },
  76: { voice: 'rim', tune: 3, name: 'High wood block' },
  77: { voice: 'rim', name: 'Low wood block' },
  82: { voice: 'shaker', tune: 1, name: 'Shaker' },
};

/** The drum a GM note plays ("Snare"), or null for a note without one. */
export const drumName = (pitch: number): string | null => GM[pitch]?.name ?? null;
export const drumVoiceOf = (pitch: number): DrumVoice | null => GM[pitch]?.voice ?? null;

// ── notes ──

/** "C4" for 60 (middle C), "F♯2" for 42. */
export const noteLabel = (pitch: number) => `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;
export const isBlackKey = (pitch: number) => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);

const clampPitch = (p: number) => Math.max(0, Math.min(127, Math.round(p)));

/** Notes in a usable state: whole pitches 0–127, velocities 1–127, starts ≥ 0, lengths > 0. */
export function cleanNotes(notes: MtNote[]): MtNote[] {
  return notes
    .filter((n) => Number.isFinite(n.pitch) && Number.isFinite(n.start) && Number.isFinite(n.length) && n.length > 0)
    .map((n) => ({ pitch: clampPitch(n.pitch), start: Math.max(0, n.start), length: n.length, velocity: Math.max(1, Math.min(127, Math.round(n.velocity || 100))) }));
}

/**
 * The notes a clip plays: those starting inside its region (beats `from` … `to` of its content),
 * moved so the region starts at 0 and cut off at its end.
 */
export function regionNotes(notes: MtNote[], from: number, to: number): MtNote[] {
  const eps = 1e-6;
  return cleanNotes(notes)
    .filter((n) => n.start >= from - eps && n.start < to - eps)
    .map((n) => ({ ...n, start: Math.max(0, n.start - from), length: Math.min(n.length, to - n.start) }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** `b` on a grid of `grid` beats: the nearest line, or the line at or before it. */
export function snapBeat(b: number, grid: number, mode: 'round' | 'floor' = 'round'): number {
  if (grid <= 0) return b;
  const k = b / grid;
  return (mode === 'floor' ? Math.floor(k + 1e-6) : Math.round(k)) * grid;
}

const pick = (notes: MtNote[], idx: Set<number> | null) => (idx && idx.size ? notes.map((_, i) => idx.has(i)) : notes.map(() => true));

/** Moves notes (all, or those at `idx`) by semitones; the group stops at the keyboard's ends rather than squashing. */
export function transposeNotes(notes: MtNote[], idx: Set<number> | null, semis: number): MtNote[] {
  const on = pick(notes, idx);
  let lo = Infinity;
  let hi = -Infinity;
  notes.forEach((n, i) => {
    if (!on[i]) return;
    lo = Math.min(lo, n.pitch);
    hi = Math.max(hi, n.pitch);
  });
  if (lo === Infinity) return notes;
  const d = Math.max(-lo, Math.min(127 - hi, Math.round(semis)));
  return d ? notes.map((n, i) => (on[i] ? { ...n, pitch: n.pitch + d } : n)) : notes;
}

/** Moves notes in time (beats, never before the clip's start) and pitch, as a group. */
export function moveNotes(notes: MtNote[], idx: Set<number>, dBeats: number, dPitch: number): MtNote[] {
  let minStart = Infinity;
  let lo = Infinity;
  let hi = -Infinity;
  notes.forEach((n, i) => {
    if (!idx.has(i)) return;
    minStart = Math.min(minStart, n.start);
    lo = Math.min(lo, n.pitch);
    hi = Math.max(hi, n.pitch);
  });
  if (minStart === Infinity) return notes;
  const db = Math.max(-minStart, dBeats);
  const dp = Math.max(-lo, Math.min(127 - hi, Math.round(dPitch)));
  return notes.map((n, i) => (idx.has(i) ? { ...n, start: n.start + db, pitch: n.pitch + dp } : n));
}

/** Lengthens or shortens notes by `dBeats` (each at least `minLen`). */
export function resizeNotes(notes: MtNote[], idx: Set<number>, dBeats: number, minLen: number): MtNote[] {
  return notes.map((n, i) => (idx.has(i) ? { ...n, length: Math.max(minLen, n.length + dBeats) } : n));
}

/** Moves note starts (all, or those at `idx`) to the nearest grid line; `ends` also squares up their lengths (at least one step). */
export function quantizeNotes(notes: MtNote[], idx: Set<number> | null, grid: number, ends = false): MtNote[] {
  const on = pick(notes, idx);
  return notes.map((n, i) => {
    if (!on[i]) return n;
    const start = Math.max(0, snapBeat(n.start, grid));
    const length = ends ? Math.max(grid, snapBeat(n.start + n.length, grid) - start) : n.length;
    return { ...n, start, length };
  });
}

/** Indices of the notes touching a box (beats b0…b1, pitches p0…p1, either order). */
export function notesInBox(notes: MtNote[], b0: number, b1: number, p0: number, p1: number): number[] {
  const [ba, bb] = b0 < b1 ? [b0, b1] : [b1, b0];
  const [pa, pb] = p0 < p1 ? [p0, p1] : [p1, p0];
  const out: number[] = [];
  notes.forEach((n, i) => {
    if (n.pitch >= pa && n.pitch <= pb && n.start < bb && n.start + n.length > ba) out.push(i);
  });
  return out;
}

// ── rendering ──

export interface RenderJob {
  inst: InstrumentSettings;
  /** the clip's notes, from regionNotes */
  notes: MtNote[];
  bpm: number;
  sr: number;
  /** where the region starts on the session's beat grid (beats, within a bar of 4): the wub's LFO stays locked to it */
  beat0?: number;
}

/** FNV-1a: a short key for a long description. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** What makes a render different: equal keys sound the same, so they share one render. */
export function renderKey(j: RenderJob): string {
  const def = instrumentDef(j.inst.id);
  const vals = def.params.map((p) => instrumentValue(def, j.inst.values, p.id));
  const notes = j.notes.map((n) => [n.pitch, +n.start.toFixed(6), +n.length.toFixed(6), n.velocity]);
  // only the wub's LFO follows the grid (its slowest speed repeats every 4 beats); other instruments sound the same wherever the clip sits
  const beat0 = def.id === 'wub' ? Number(((((j.beat0 ?? 0) % 4) + 4) % 4).toFixed(4)) % 4 : 0;
  const s = JSON.stringify([def.id, vals, notes, +j.bpm.toFixed(4), j.sr, beat0]);
  return `${def.id}:${notes.length}:${hash(s)}:${s.length.toString(36)}`;
}

/** velocity → gain: a curve, so soft notes are clearly softer but still audible */
const velGain = (v: number) => Math.pow(clamp(v, 1, 127) / 127, 1.4);

/** per instrument: the level of one note at full velocity (pads stack into chords, so they sit lower) */
const LEVEL: Record<InstrumentId, number> = { wub: 0.78, sub: 0.85, lead: 0.42, pluck: 0.85, pad: 0.24, drums: 0.9 };

interface Voice {
  L: Float32Array;
  R: Float32Array;
  sr: number;
  /** beats per second */
  bps: number;
  /** the region's start on the beat grid */
  beat0: number;
  num: (id: string) => number;
  str: (id: string) => string;
}

/** The last 3 ms before a cut fade out, so a note cut by the next one does not click. */
const DUCK_S = 0.003;

/**
 * Renders notes (beats from 0) to stereo, from 0 to where the last note's release dies away.
 * Polyphonic instruments render every note as its own voice; mono ones cut each note off where
 * the next begins. `preview` (one note while drawing) leaves out the pad's reverb.
 */
export function renderNotes(inst: InstrumentSettings, notes: MtNote[], bpm: number, sr: number, o: { preview?: boolean; beat0?: number } = {}): [Float32Array, Float32Array] {
  const def = instrumentDef(inst.id);
  const num = (id: string) => Number(instrumentValue(def, inst.values, id));
  const str = (id: string) => String(instrumentValue(def, inst.values, id));
  const list = cleanNotes(notes).sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  if (!list.length) return [new Float32Array(1), new Float32Array(1)];
  const spb = 60 / bpm;
  const lastEnd = Math.max(...list.map((n) => n.start + n.length)) * spb;
  const tail = tailSeconds(def.id, num, !!o.preview);
  const n = Math.ceil((lastEnd + tail) * sr) + 1;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const v: Voice = { L, R, sr, bps: bpm / 60, beat0: o.beat0 ?? 0, num, str };
  if (def.id === 'drums') drums(v, list, spb);
  else {
    // mono: a chord keeps its top note, and each note is cut where the next one starts
    const voices = def.mono ? list.filter((x, i) => i === 0 || x.start > list[i - 1].start + 1e-9) : list;
    voices.forEach((note, i) => {
      const f0 = Math.round(note.start * spb * sr);
      const on = Math.max(1, Math.round(note.length * spb * sr));
      const cut = def.mono && i + 1 < voices.length ? Math.round(voices[i + 1].start * spb * sr) : n;
      const g = velGain(note.velocity) * LEVEL[def.id];
      const play = def.id === 'wub' ? wub : def.id === 'sub' ? sub : def.id === 'lead' ? lead : def.id === 'pluck' ? pluck : pad;
      play(v, f0, on, Math.min(n, cut), note.pitch, g);
    });
  }
  let out: [Float32Array, Float32Array] = [L, R];
  const wet = def.id === 'pad' && !o.preview ? num('reverb') : 0;
  if (wet > 0.001) out = reverb([L, R], sr, { size: 0.85, damp: 0.5, wet: wet * 0.45, tail: 0 });
  // dense chords may stack past full scale: round off the peaks instead of clipping them
  for (const c of out) for (let i = 0; i < c.length; i++) c[i] = softClip(c[i]);
  // nothing past the last audible sample (a long release often dies sooner than allowed for)
  const end = Math.min(n, audibleEnd(out, 1e-5) + Math.round(0.01 * sr));
  return end < n ? [out[0].slice(0, Math.max(1, end)), out[1].slice(0, Math.max(1, end))] : out;
}

/** The longest a note can ring on past its end, seconds. */
function tailSeconds(id: InstrumentId, num: (id: string) => number, preview: boolean): number {
  switch (id) {
    case 'wub':
      return 0.25;
    case 'sub':
      return num('release') * 2 + 0.05;
    case 'lead':
      return num('release') * 2 + 0.05;
    case 'pluck':
      return 0.5;
    case 'pad':
      return num('release') * 2 + (preview ? 0.05 : 2.6);
    case 'drums':
      return Math.min(6, 4.5 * num('decay') + 0.1);
  }
}

/**
 * An envelope stepped once per frame: a linear attack over `a` frames, a decay (time constant
 * `d` frames) to the sustain level while the note is held, then an exponential release (time
 * constant `r`) from wherever it got to. Multiplying by a constant each frame instead of calling
 * exp() keeps long, dense clips quick to render. `done` once the release is below −60 dB.
 */
class Env {
  v = 0;
  done = false;
  private dec = 1;
  private readonly kd: number;
  private readonly kr: number;
  constructor(
    private readonly a: number,
    d: number,
    private readonly sus: number,
    r: number,
    private readonly on: number,
  ) {
    this.kd = Math.exp(-1 / Math.max(1, d));
    this.kr = Math.exp(-1 / Math.max(1, r));
  }
  next(i: number): number {
    if (i < this.on) {
      if (i < this.a) this.v = i / this.a;
      else {
        this.v = this.sus + (1 - this.sus) * this.dec;
        this.dec *= this.kd;
      }
    } else {
      this.v *= this.kr;
      if (this.v < 1e-3) this.done = true;
    }
    return this.v;
  }
}

function wub(c: Voice, f0: number, on: number, cut: number, pitch: number, g: number) {
  const { L, R, sr } = c;
  const o1 = new Osc();
  const o2 = new Osc(0.37);
  const o3 = new Osc(0.71);
  const subOsc = new Osc();
  const f1 = new Svf();
  const f2 = new Svf();
  const smooth = new OnePole().set(180, sr);
  const f = midiHz(pitch);
  const dt = f / sr;
  const cpb = rateCpb(c.str('rate'));
  const shape = c.str('shape') as LfoShape;
  const c1 = c.num('cutoff');
  const c2 = c.num('resonance');
  const c3 = c.num('drive');
  const atk = 1 - Math.exp(-1 / (0.004 * sr));
  const rel = 1 - Math.exp(-1 / (0.025 * sr));
  const lo = 55 + f;
  const hi = 400 + c1 * c1 * 6500;
  const duck = Math.max(1, Math.round(DUCK_S * sr));
  // the LFO runs on the session's beat grid, so every wub of every note lands on the beat
  const lfoAt = (frame: number) => lfoValue(shape, (c.beat0 + (frame / sr) * c.bps) * cpb);
  // the filter moves every 4 frames, so its LFO is read (and smoothed) at a quarter of the rate
  smooth.set(180, sr / 4);
  smooth.y = lfoAt(f0);
  let amp = 0;
  for (let fr = f0; fr < cut; fr++) {
    const i = fr - f0;
    const gate = i < on;
    amp += ((gate ? 1 : 0) - amp) * (gate ? atk : rel);
    if (!gate && amp < 1e-4) break;
    const x = o1.saw(dt) * 0.5 + o3.saw(dt * 1.004) * 0.35 + o2.square(dt * 2.003) * 0.3;
    if (i % 4 === 0) {
      const v = smooth.lp(lfoAt(fr));
      const hz = lo * Math.pow(hi / lo, v);
      f1.set(hz, 0.75, sr);
      f2.set(hz, 0.7 + c2 * 8, sr);
    }
    const fl = f2.run(f1.run(sat(x, 1.2 + c3 * 2.5)));
    const k = cut - fr < duck ? (cut - fr) / duck : 1;
    const y = (sat(fl * (1.4 + c3 * 3), 1.5 + c3 * 2.5) * 0.7 + subOsc.sine(dt) * 0.55) * amp * g * k;
    L[fr] += y;
    R[fr] += y;
  }
}

function sub(c: Voice, f0: number, on: number, cut: number, pitch: number, g: number) {
  const { L, R, sr } = c;
  const o = new Osc();
  const h = new Osc();
  const dt = midiHz(pitch) / sr;
  const tone = c.num('tone');
  const drive = c.num('drive');
  const e = new Env(Math.round(0.005 * sr), 1, 1, (c.num('release') / 5) * sr, on);
  const duck = Math.max(1, Math.round(DUCK_S * sr));
  for (let fr = f0; fr < cut; fr++) {
    const i = fr - f0;
    const env = e.next(i);
    if (e.done) break;
    const s = o.sine(dt);
    const k = cut - fr < duck ? (cut - fr) / duck : 1;
    const y = sat(s * (1 + tone * 0.6) + h.sine(dt * 2) * tone * 0.25, 1.2 + drive * 2.5) * 0.95 * env * g * k;
    L[fr] += y;
    R[fr] += y;
  }
}

function lead(c: Voice, f0: number, on: number, cut: number, pitch: number, g: number) {
  const { L, R, sr } = c;
  const f = midiHz(pitch);
  const dt = f / sr;
  const spread = 4 + c.num('detune') * 30;
  const d1 = dt * Math.pow(2, -spread / 1200);
  const d3 = dt * Math.pow(2, spread / 1200);
  const o1 = new Osc(0.11);
  const o2 = new Osc(0.47);
  const o3 = new Osc(0.83);
  const o4 = new Osc(0.2);
  const fL = new Svf();
  const fR = new Svf();
  const base = 200 + c.num('cutoff') ** 2 * 9000;
  const q = 0.7 + c.num('resonance') * 7;
  const e = new Env(Math.max(1, Math.round(c.num('attack') * sr)), 0.25 * sr, 0.75, (c.num('release') / 5) * sr, on);
  for (let fr = f0; fr < cut; fr++) {
    const i = fr - f0;
    const env = e.next(i);
    if (e.done) break;
    if (i % 8 === 0) {
      const hz = Math.min(sr * 0.45, f * 0.5 + base * (1 + 1.5 * Math.exp(-i / (0.25 * sr))));
      fL.set(hz, q, sr);
      fR.set(hz * 1.01, q, sr);
    }
    const a1 = o1.saw(d1);
    const a2 = o2.saw(dt);
    const a3 = o3.saw(d3);
    const body = o4.square(dt * 0.5) * 0.2;
    const xl = a1 * 0.6 + a2 * 0.5 + a3 * 0.25 + body;
    const xr = a3 * 0.6 + a2 * 0.5 + a1 * 0.25 + body;
    L[fr] += fL.run(xl) * env * g;
    R[fr] += fR.run(xr) * env * g;
  }
}

function pluck(c: Voice, f0: number, on: number, cut: number, pitch: number, g: number) {
  const { L, R, sr } = c;
  const f = midiHz(pitch);
  const dt = f / sr;
  const spread = 3 + c.num('detune') * 18;
  const o1 = new Osc(0.2);
  const o2 = new Osc(0.6);
  const fL = new Svf();
  const fR = new Svf();
  const decay = c.num('decay');
  const bright = c.num('brightness');
  const d1 = dt * Math.pow(2, -spread / 1200);
  const d2 = dt * Math.pow(2, spread / 1200);
  const atk = Math.round(0.002 * sr);
  // the pluck dies away on its own while held (a decay with no sustain); a note that ends sooner is damped quickly from where it got to
  const e = new Env(atk, decay * sr, 0, 0.03 * sr, on);
  for (let fr = f0; fr < cut; fr++) {
    const i = fr - f0;
    const t = i / sr;
    const env = e.next(i);
    if (e.done || (i > atk && env < 1e-3)) break;
    if (i % 8 === 0) {
      const hz = Math.min(sr * 0.45, 120 + f + bright * bright * 10000 * Math.exp(-t / (decay * 0.35)));
      fL.set(hz, 0.9, sr);
      fR.set(hz, 0.9, sr);
    }
    const s1 = o1.saw(d1);
    const s2 = o2.saw(d2);
    L[fr] += fL.run(s1 * 0.65 + s2 * 0.4) * env * g;
    R[fr] += fR.run(s2 * 0.65 + s1 * 0.4) * env * g;
  }
}

function pad(c: Voice, f0: number, on: number, cut: number, pitch: number, g: number) {
  const { L, R, sr } = c;
  const f = midiHz(pitch);
  const dt = f / sr;
  const d = 5 + c.num('detune') * 25;
  const cents = [-d, -d / 3, d / 3, d];
  const oscs = cents.map((_, k) => new Osc((k * 0.29) % 1));
  const steps = cents.map((x) => dt * Math.pow(2, x / 1200));
  const tri = new Osc(0.5);
  const fL = new Svf().set(Math.min(sr * 0.45, 180 + f * 1.5 + c.num('brightness') ** 2 * 6000), 0.6, sr);
  const fR = new Svf().set(Math.min(sr * 0.45, (180 + f * 1.5 + c.num('brightness') ** 2 * 6000) * 1.02), 0.6, sr);
  const e = new Env(Math.max(1, Math.round(c.num('attack') * sr)), 1, 1, (c.num('release') / 5) * sr, on);
  for (let fr = f0; fr < cut; fr++) {
    const i = fr - f0;
    const env = e.next(i);
    if (e.done) break;
    const s0 = oscs[0].saw(steps[0]);
    const s1 = oscs[1].saw(steps[1]);
    const s2 = oscs[2].saw(steps[2]);
    const s3 = oscs[3].saw(steps[3]);
    const w = tri.tri(dt) * 0.5;
    L[fr] += fL.run(s0 * 0.5 + s2 * 0.4 + s1 * 0.2 + w) * env * g;
    R[fr] += fR.run(s3 * 0.5 + s1 * 0.4 + s2 * 0.2 + w) * env * g;
  }
}

/** Drum notes: one-shot hits (a note's length does not matter), an open hat choked by the next closed or pedal hat. */
function drums(c: Voice, list: MtNote[], spb: number) {
  const { L, R, sr } = c;
  const kit = c.str('kit') as KitId;
  const tune = c.num('tune');
  const decay = c.num('decay');
  const closed = list.filter((x) => x.pitch === 42 || x.pitch === 44).map((x) => Math.round(x.start * spb * sr));
  const fade = Math.round(0.006 * sr);
  for (const note of list) {
    const m = GM[note.pitch];
    if (!m) continue;
    const hit = drumHit(m.voice, { kit, tune: tune + (m.tune ?? 0), decay: decay * (m.decay ?? 1) }, sr);
    const lvl = dbGain(DRUM_VOICES.find((x) => x.id === m.voice)?.level ?? 0) * velGain(note.velocity) * LEVEL.drums;
    const f0 = Math.round(note.start * spb * sr);
    let len = hit[0].length;
    if (m.voice === 'openhat') {
      const next = closed.find((x) => x > f0);
      if (next !== undefined) len = Math.min(len, next - f0 + fade);
    }
    const hl = hit[0];
    const hr = hit[1] ?? hit[0];
    const end = Math.min(len, L.length - f0);
    for (let i = 0; i < end; i++) {
      const k = len < hl.length && len - i < fade ? (len - i) / fade : 1;
      L[f0 + i] += hl[i] * lvl * k;
      R[f0 + i] += hr[i] * lvl * k;
    }
  }
}
