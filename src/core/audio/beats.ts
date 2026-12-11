/**
 * Beats: step-sequenced drum patterns (16 steps a bar) with an optional bass lane, the genre
 * presets DJs and producers reach for, and the renderer that turns a pattern into a seamless
 * loop. Every preset is an ordinary pattern, so all of it can be edited: steps, velocities,
 * rolls, swing, tempo, kit, each instrument's level, tuning and length, and the bass line.
 *
 * The presets are generic genre grooves (four-on-the-floor, boom bap, dembow, two-step …),
 * programmed here and played by synthesized voices: no samples, no copied records.
 */
import { BASS_SOUNDS, bassRoot, parseBass, parseRates, renderBass, stepFrame, type BassLane, type BassSound, type LfoRate } from './bass';
import { DRUM_VOICES, drumHit, voiceInfo, type DrumVoice, type KitId } from './drums';
import { clamp, dbGain, panGains, softClip, toData, type LfoShape } from './synth';
import type { AudioData } from '../studio/dsp';

export interface BeatRow {
  id: string;
  voice: DrumVoice;
  /** dB */
  level: number;
  /** semitones */
  tune: number;
  /** length multiplier */
  decay: number;
  /** −1 … 1 */
  pan: number;
  mute: boolean;
  /** one per sixteenth: 0 = rest, else the velocity (0…1] */
  steps: number[];
  /** one per sixteenth: hits within the step (1; 2–4 = a roll) */
  rolls: number[];
}

export interface BeatPattern {
  id: string;
  name: string;
  genre: string;
  bpm: number;
  /** 50 = straight … 75 (MPC-style swing of the off-beat sixteenths) */
  swing: number;
  bars: 1 | 2 | 4;
  kit: KitId;
  rows: BeatRow[];
  bass: BassLane | null;
  /** the key the bass is in (its root is the tonic) */
  mode: 'minor' | 'major';
  description?: string;
}

export const STEPS_PER_BAR = 16;
export const MAX_ROWS = 12;

let rowSeq = 1;
export const rowId = () => `r${Date.now().toString(36)}${(rowSeq++).toString(36)}`;

/** "X...x...o..." → velocities (X 1, x 0.8, o 0.5) and rolls ("2"–"4": a roll of 2–4 hits). "|" and spaces are ignored. */
export function parseSteps(s: string): { steps: number[]; rolls: number[] } {
  const steps: number[] = [];
  const rolls: number[] = [];
  for (const ch of s.replace(/[|\s]/g, '')) {
    const roll = ch >= '2' && ch <= '4' ? Number(ch) : 1;
    steps.push(ch === 'X' ? 1 : ch === 'x' ? 0.8 : ch === 'o' ? 0.5 : roll > 1 ? 0.75 : 0);
    rolls.push(roll);
  }
  return { steps, rolls };
}

export function newRow(voice: DrumVoice, bars: number, o: Partial<BeatRow> = {}): BeatRow {
  const n = bars * STEPS_PER_BAR;
  return { id: rowId(), voice, level: voiceInfo(voice).level, tune: 0, decay: 1, pan: 0, mute: false, steps: new Array(n).fill(0), rolls: new Array(n).fill(1), ...o };
}

export function newBass(sound: BassSound, tonic: number, bars: number): BassLane {
  return {
    sound,
    root: bassRoot(tonic) + (sound === 'acid' ? 12 : 0),
    steps: new Array(bars * STEPS_PER_BAR).fill(null),
    rates: new Array(bars * 4).fill(sound === 'wobble' || sound === 'growl' ? '1/4' : 'off'),
    shape: 'sine',
    cutoff: 0.6,
    resonance: 0.45,
    drive: 0.5,
    level: -4,
    mute: false,
  };
}

type RowSpec = [DrumVoice, string, Partial<BeatRow>?];
interface BassSpec {
  sound: BassSound;
  tonic: number;
  steps: string;
  rates?: string;
  shape?: LfoShape;
  cutoff?: number;
  resonance?: number;
  drive?: number;
  level?: number;
  octave?: number;
}

function preset(id: string, name: string, genre: string, bpm: number, swing: number, kit: KitId, rows: RowSpec[], o: { bass?: BassSpec; mode?: 'minor' | 'major'; description?: string } = {}): BeatPattern {
  const n = parseSteps(rows[0][1]).steps.length;
  const bars = (n / STEPS_PER_BAR) as 1 | 2 | 4;
  const b = o.bass;
  let bass: BassLane | null = null;
  if (b) {
    const lane = newBass(b.sound, b.tonic, bars);
    lane.root = bassRoot(b.tonic) + 12 * (b.octave ?? (b.sound === 'acid' ? 1 : 0));
    lane.steps = fit(parseBass(b.steps), n, null);
    if (b.rates) lane.rates = fit(parseRates(b.rates), bars * 4, 'off' as LfoRate);
    Object.assign(lane, { shape: b.shape ?? lane.shape, cutoff: b.cutoff ?? lane.cutoff, resonance: b.resonance ?? lane.resonance, drive: b.drive ?? lane.drive, level: b.level ?? lane.level });
    bass = lane;
  }
  return {
    id,
    name,
    genre,
    bpm,
    swing,
    bars,
    kit,
    mode: o.mode ?? 'minor',
    description: o.description,
    bass,
    rows: rows.map(([voice, s, extra], i) => {
      const { steps, rolls } = parseSteps(s);
      return { ...newRow(voice, bars, extra), id: `${id}-${i}`, steps: fit(steps, n, 0), rolls: fit(rolls, n, 1) };
    }),
  };
}

function fit<T>(a: T[], n: number, fill: T): T[] {
  return a.length >= n ? a.slice(0, n) : [...a, ...new Array(n - a.length).fill(fill)];
}

export const GENRES = ['House & techno', 'Hip-hop & trap', 'Bass music', 'Latin & Afro', 'Other'] as const;

const W = 'wobble';
export const BEAT_PRESETS: BeatPattern[] = [
  // ── house & techno ──
  preset('house', 'House', GENRES[0], 124, 52, '909', [
    ['kick', 'X...X...X...X...'],
    ['clap', '....X.......X...'],
    ['openhat', '..x...x...x...x.'],
    ['shaker', '.o.o.o.o.o.o.o.o'],
  ], { description: 'Four on the floor: kick on every beat, clap on 2 and 4, open hats on the off-beats.' }),
  preset('deep-house', 'Deep house', GENRES[0], 122, 56, '808', [
    ['kick', 'X...X...X...X...'],
    ['snap', '....x.......x...'],
    ['openhat', '..o...o...o...o.'],
    ['shaker', 'oooxoooxoooxooox'],
    ['conga', '......o.....o..o'],
  ], { bass: { sound: 'sub', tonic: 9, steps: '. . 0 . . . 0 - . . 3 . . . 0 .', cutoff: 0.3 }, description: 'Softer and swung, with a snap, shaker and a warm sub bass.' }),
  preset('tech-house', 'Tech house', GENRES[0], 126, 52, '909', [
    ['kick', 'X...X...X...X...'],
    ['clap', '....X.......X...'],
    ['hat', 'oo.ooo.ooo.ooo.o'],
    ['openhat', '..x...x...x...x.'],
    ['rim', '.......x.....x..'],
  ], { bass: { sound: 'sub', tonic: 7, steps: '. . 0 0 . . 0 . . . 0 0 . . 0 .', cutoff: 0.5, drive: 0.4 }, description: 'Driving sixteenth hats, rim shots and a rolling bass between the kicks.' }),
  preset('techno', 'Techno', GENRES[0], 130, 50, '909', [
    ['kick', 'X...X...X...X...', { decay: 1.2 }],
    ['openhat', '..X...X...X...X.'],
    ['hat', 'oo.ooo.ooo.ooo.o'],
    ['clap', '....o.......o...'],
    ['rim', '..........o..o..'],
  ], { description: 'Relentless kick, off-beat open hats and a hypnotic hat line.' }),
  preset('acid', 'Acid house', GENRES[0], 126, 54, '808', [
    ['kick', 'X...X...X...X...'],
    ['clap', '....X.......X...'],
    ['openhat', '..x...x...x...x.'],
  ], { bass: { sound: 'acid', tonic: 4, steps: '0 0! 12 0 . 0 ~3 . 0 . 10! 0 . 7 ~0 .', cutoff: 0.35, resonance: 0.75, drive: 0.4, level: -6 }, description: 'A squelchy resonant bass line with accents and slides over a house groove.' }),
  preset('trance', 'Trance', GENRES[0], 138, 50, '909', [
    ['kick', 'X...X...X...X...'],
    ['openhat', '..X...X...X...X.'],
    ['clap', '....X.......X...'],
    ['shaker', '.o.o.o.o.o.o.o.o'],
  ], { bass: { sound: 'sub', tonic: 9, steps: '. 0 0 0 . 0 0 0 . 0 0 0 . 0 0 0', cutoff: 0.6, drive: 0.35 }, description: 'Fast four on the floor with a galloping off-beat bass.' }),
  preset('disco', 'Disco', GENRES[0], 118, 52, '909', [
    ['kick', 'X...X...X...X...'],
    ['snare', '....X.......X...'],
    ['openhat', '..X...X...X...X.'],
    ['shaker', '.o.o.o.o.o.o.o.o'],
    ['conga', '..........o.o...'],
  ], { bass: { sound: 'sub', tonic: 4, steps: '0 . 12 . 0 . 12 . 0 . 12 . 0 . 12 .', cutoff: 0.7 }, description: 'Kick on every beat, snare backbeat, open hats and the octave-jumping disco bass.' }),
  // ── hip-hop & trap ──
  preset('boom-bap', 'Boom bap', GENRES[1], 90, 58, 'lofi', [
    ['kick', 'X.....x...X.....'],
    ['snare', '....X.......X...'],
    ['hat', 'x.x.x.x.x.x.x.xo'],
  ], { description: 'Classic swung hip-hop: hard kick and snare, eighth-note hats.' }),
  preset('lofi', 'Lo-fi hip-hop', GENRES[1], 80, 62, 'lofi', [
    ['kick', 'X......x.X......', { level: -2 }],
    ['rim', '....X.......X..o', { level: -5 }],
    ['hat', 'x.xox.x.x.xox.x.'],
  ], { description: 'Lazy, heavily swung and dusty. Add Vinyl crackle from Backgrounds under it.' }),
  preset('trap', 'Trap', GENRES[1], 140, 50, 'heavy', [
    ['kick', 'X......X..X.....|X......X...X..X.'],
    ['clap', '........X.......|........X.......'],
    ['hat', 'x.x.x.x.x.x.3.x.|x.x.x.2.x.x.x4x.'],
    ['openhat', '...............o|..............o.'],
  ], { bass: { sound: '808', tonic: 6, steps: '0 - - - - - - 0 - - 0 - - - - - 0 - - - - - - ~3 - - - 0 - - ~-2 -', cutoff: 0.5, drive: 0.45, level: -2 }, description: 'Half-time clap on 3, hi-hat rolls and a long, gliding 808.' }),
  // ── bass music ──
  preset('dubstep', 'Dubstep', GENRES[2], 140, 50, 'heavy', [
    ['kick', 'X.........X.....|X.........X...x.'],
    ['snare', '........X.......|........X.......'],
    ['hat', '..o...o...o...o.|..o...o...o.o.o.'],
  ], { bass: { sound: W, tonic: 5, steps: '0 - - - - - - - - - - - - - - - 3 - - - - - - - -2 - - - - - 0 -', rates: '1/4 1/8 1/8T 1/16 1/4 1/8 1/16T 1/32', cutoff: 0.6, resonance: 0.45, drive: 0.5, level: -3 }, description: 'Half-time drums at 140 and a wobble bass changing speed every beat: wub, wub-wub, wubwubwub.' }),
  preset('riddim', 'Riddim', GENRES[2], 150, 50, 'heavy', [
    ['kick', 'X...............|X.........X.....'],
    ['snare', '........X.......|........X.......'],
    ['hat', '....o.......o...|....o.......o.o.'],
  ], { bass: { sound: W, tonic: 7, steps: '0 - - - . . . . 0 - - - 0 - . . 0 - - - . . . . 0 - - - 1 - - -', rates: '1/8T 1/8T 1/8T 1/8T 1/8T 1/8T 1/16T 1/16T', shape: 'square', cutoff: 0.5, resonance: 0.2, drive: 0.7, level: -3 }, description: 'Sparse drums and a choppy, repetitive triplet wub.' }),
  preset('brostep', 'Brostep growl', GENRES[2], 150, 50, 'heavy', [
    ['kick', 'X.........X.....|X.........X.....'],
    ['snare', '........X.......|........X.....x.'],
    ['hat', '..o...o...o...o.|..o...o...o...o.'],
  ], { bass: { sound: 'growl', tonic: 4, steps: '0 - - - - - - - 0 - - - ~3 - ~0 - 0 - - - . . 0 - 5 - - - ~3 - - -', rates: '1/8 1/16 1/8T 1/16 1/4 1/8 1/16T 1/32', cutoff: 0.6, resonance: 0.5, drive: 0.6, level: -3 }, description: 'Aggressive talking growl bass ("yoi") over half-time drums.' }),
  preset('dnb', 'Drum & bass', GENRES[2], 174, 50, '909', [
    ['kick', 'X.........X.....|X.........X..x..'],
    ['snare', '....X.......X...|....X.......X..o'],
    ['hat', 'x.x.x.x.x.x.x.x.|x.x.x.x.x.xox.x.'],
  ], { bass: { sound: 'reese', tonic: 5, steps: '0 - - - - - - - - - - - . . . . -2 - - - - - - - -5 - - - ~-3 - - -', rates: '1/2 1/2 1/2 1/2 1/2 1/2 1/2 1/2', cutoff: 0.45, resonance: 0.3, drive: 0.5, level: -3 }, description: 'Fast two-step drums and a dark detuned reese bass.' }),
  preset('breaks', 'Breakbeat', GENRES[2], 130, 54, '909', [
    ['kick', 'X.........XX....|X.X.......X.....'],
    ['snare', '....X..o.o..X...|....X..o.o..X..o'],
    ['hat', 'x.x.x.x.x.x.x.x.|x.x.x.x.x.x.x.x.'],
  ], { description: 'Syncopated kicks and ghost snares: the broken beat of breaks and big beat.' }),
  preset('garage', 'UK garage (2-step)', GENRES[2], 132, 62, '909', [
    ['kick', 'X.........X.....'],
    ['clap', '....X.......X...'],
    ['hat', '..xo..xo..xo..xo'],
    ['rim', '.......o......o.'],
  ], { bass: { sound: 'sub', tonic: 0, steps: '0 - . . . . . 0 . . 0 - . . . .', cutoff: 0.4 }, description: 'Skippy two-step: no kick on 2 and 4, shuffled hats, a bouncing sub.' }),
  preset('jersey', 'Jersey club', GENRES[2], 140, 50, 'heavy', [
    ['kick', 'X...X...X..X..X.'],
    ['clap', '....X.......X...'],
    ['hat', 'x.x.x.x.x.x.x.x.'],
  ], { description: 'The bouncing five-kick pattern of Jersey club.' }),
  // ── latin & afro ──
  preset('dembow', 'Reggaeton (dembow)', GENRES[3], 95, 50, '808', [
    ['kick', 'X...X...X...X...'],
    ['snare', '...X..X....X..X.'],
    ['hat', 'o.o.o.o.o.o.o.o.'],
  ], { description: 'The dembow: kick on every beat, snare on the "a" of 1 and the "and" of 2.' }),
  preset('moombahton', 'Moombahton', GENRES[3], 108, 50, 'heavy', [
    ['kick', 'X...X...X...X...'],
    ['clap', '...X..X....X..X.'],
    ['openhat', '..o...o...o...o.'],
  ], { bass: { sound: '808', tonic: 9, steps: '0 - - . 0 - - . 0 - - . 0 - ~3 .', cutoff: 0.25, drive: 0.5, level: -3 }, description: 'Dembow with a heavy kick and 808, a little slower than house.' }),
  preset('afro-house', 'Afro house', GENRES[3], 122, 56, '808', [
    ['kick', 'X...X...X...X...'],
    ['shaker', 'oxoooxoooxoooxoo'],
    ['conga', '..x..x.x..x...x.'],
    ['rim', '...o......o.....'],
    ['clap', '....o.......o...'],
  ], { bass: { sound: 'sub', tonic: 2, steps: '0 . . 0 . . 0 . . . 0 . 3 . . .', cutoff: 0.4 }, description: 'Four on the floor under rolling congas, shakers and a syncopated bass.' }),
  preset('afrobeats', 'Afrobeats', GENRES[3], 105, 56, '808', [
    ['kick', 'X..x..x...X.....'],
    ['snap', '....X.......X...'],
    ['conga', 'x..x..x...x..x..'],
    ['shaker', 'o.oxo.oxo.oxo.ox'],
  ], { description: 'Laid-back swung groove with a 3-3-2 conga pattern.' }),
  // ── other ──
  preset('electro', 'Electro / Miami bass', GENRES[4], 128, 50, '808', [
    ['kick', 'X..X......X..X..'],
    ['clap', '....X.......X...'],
    ['hat', 'xoxoxoxoxoxoxoxo'],
    ['cowbell', '..x.....x..x....'],
  ], { bass: { sound: '808', tonic: 1, steps: '0 - - - - - - - - - 0 - - - - -', cutoff: 0.7, drive: 0.3, level: -3 }, description: 'Syncopated 808 kicks, cowbell and a booming bass.' }),
  preset('pop', 'Pop / rock', GENRES[4], 120, 50, '909', [
    ['kick', 'X.......X.X.....'],
    ['snare', '....X.......X...'],
    ['hat', 'x.x.x.x.x.x.x.x.'],
  ], { description: 'The straight backbeat under most pop and rock.' }),
  preset('click', 'Click track', GENRES[4], 120, 50, '808', [['rim', 'X...x...x...x...', { level: -4 }]], { description: 'A metronome: an accent on every bar.' }),
];

/** Typical tempos by genre (the tempo menu). */
export const GENRE_TEMPOS: { name: string; bpm: number }[] = [
  { name: 'Lo-fi', bpm: 80 },
  { name: 'Hip-hop', bpm: 90 },
  { name: 'Reggaeton', bpm: 95 },
  { name: 'Afrobeats', bpm: 105 },
  { name: 'Moombahton', bpm: 108 },
  { name: 'Disco', bpm: 118 },
  { name: 'Pop', bpm: 120 },
  { name: 'House', bpm: 124 },
  { name: 'Tech house', bpm: 126 },
  { name: 'Techno', bpm: 130 },
  { name: 'UK garage', bpm: 132 },
  { name: 'Trance', bpm: 138 },
  { name: 'Dubstep / trap', bpm: 140 },
  { name: 'Riddim', bpm: 150 },
  { name: 'Drum & bass', bpm: 174 },
];

export const presetById = (id: string) => BEAT_PRESETS.find((p) => p.id === id) ?? null;

export const clonePattern = (p: BeatPattern): BeatPattern => JSON.parse(JSON.stringify(p)) as BeatPattern;

/** The tonic of the bass (pitch class), or null without one. */
export const patternTonic = (p: BeatPattern) => (p.bass ? ((p.bass.root % 12) + 12) % 12 : null);

/** Changes the number of bars: added bars repeat the pattern, removed ones are cut. */
export function setBars(p: BeatPattern, bars: 1 | 2 | 4): BeatPattern {
  const n = bars * STEPS_PER_BAR;
  const rep = <T>(a: T[], len: number): T[] => Array.from({ length: len }, (_, i) => a[i % Math.max(1, a.length)]);
  return {
    ...p,
    bars,
    rows: p.rows.map((r) => ({ ...r, steps: rep(r.steps, n), rolls: rep(r.rolls, n) })),
    bass: p.bass ? { ...p.bass, steps: rep(p.bass.steps, n), rates: rep(p.bass.rates, bars * 4) } : null,
  };
}

/** Moves the bass to another key (its root to the tonic's bass-register note). */
export function setTonic(p: BeatPattern, tonic: number, mode: 'minor' | 'major' = p.mode): BeatPattern {
  if (!p.bass) return { ...p, mode };
  const octave = Math.round((p.bass.root - bassRoot(patternTonic(p) ?? 0)) / 12);
  return { ...p, mode, bass: { ...p.bass, root: bassRoot(tonic) + 12 * octave } };
}

const velGain = (v: number) => 0.18 + 0.82 * Math.pow(clamp(v, 0, 1), 1.4);

/** Seconds of one time round the pattern. */
export const patternSeconds = (p: BeatPattern) => (p.bars * 4 * 60) / p.bpm;

/**
 * Renders one time round the pattern as a seamless stereo loop: hits that ring past the end
 * (an open hat, a crash, a snare's room) continue at the start, as they would when it repeats.
 * A closed hat cuts an open one off (they are one cymbal pair on a real machine).
 */
export function renderBeatLoop(p: BeatPattern, sr: number): [Float32Array, Float32Array] {
  const bars = p.bars;
  const N = bars * STEPS_PER_BAR;
  const loopLen = Math.round(patternSeconds(p) * sr);
  const total = loopLen + Math.round(4.5 * sr);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const stepLen = (15 / p.bpm) * sr;
  const hits = (row: BeatRow) => {
    const out: { at: number; vel: number }[] = [];
    for (let s = 0; s < N; s++) {
      const vel = row.steps[s] ?? 0;
      if (!(vel > 0)) continue;
      const r = clamp(Math.round(row.rolls[s] ?? 1), 1, 4);
      const at = stepFrame(s, p.bpm, p.swing, sr);
      for (let j = 0; j < r; j++) out.push({ at: Math.round(at + (j * stepLen) / r), vel: vel * (j ? 0.82 : 1) });
    }
    return out;
  };
  const hatTimes = p.rows
    .filter((r) => !r.mute && (r.voice === 'hat' || r.voice === 'openhat'))
    .flatMap((r) => hits(r).map((h) => h.at))
    .sort((a, b) => a - b);
  const fade = Math.round(0.005 * sr);
  for (const row of p.rows) {
    if (row.mute) continue;
    const hit = drumHit(row.voice, { kit: p.kit, tune: row.tune, decay: row.decay }, sr);
    const [pl, pr] = panGains(row.pan);
    const g = dbGain(row.level);
    const hl = hit[0];
    const hr = hit[1] ?? hit[0];
    for (const h of hits(row)) {
      let len = hl.length;
      if (row.voice === 'openhat' && hatTimes.length) {
        const next = hatTimes.find((t) => t > h.at) ?? hatTimes[0] + loopLen;
        len = Math.min(len, next - h.at);
      }
      const gain = g * velGain(h.vel);
      const end = Math.min(hl.length, len + fade, total - h.at);
      for (let i = 0; i < end; i++) {
        const m = i < len ? gain : gain * (1 - (i - len) / fade);
        L[h.at + i] += hl[i] * m * pl;
        R[h.at + i] += hr[i] * m * pr;
      }
    }
  }
  const outL = new Float32Array(loopLen);
  const outR = new Float32Array(loopLen);
  for (let i = 0; i < total; i++) {
    outL[i % loopLen] += L[i];
    outR[i % loopLen] += R[i];
  }
  if (p.bass && !p.bass.mute && p.bass.steps.some(Boolean)) {
    const b = renderBass(p.bass, p.bpm, p.swing, bars, sr);
    const g = dbGain(p.bass.level);
    for (let i = 0; i < loopLen; i++) {
      outL[i] += b[i] * g;
      outR[i] += b[i] * g;
    }
  }
  const master = dbGain(-3);
  for (let i = 0; i < loopLen; i++) {
    outL[i] = softClip(outL[i] * master);
    outR[i] = softClip(outR[i] * master);
  }
  return [outL, outR];
}

/** The pattern repeated to `bars` bars (a whole number of loops: it loops seamlessly too). */
export function renderBeat(p: BeatPattern, sr: number, bars = p.bars): AudioData {
  const [l, r] = renderBeatLoop(p, sr);
  const times = Math.max(1, Math.round(bars / p.bars));
  const L = new Float32Array(l.length * times);
  const R = new Float32Array(r.length * times);
  for (let k = 0; k < times; k++) {
    L.set(l, k * l.length);
    R.set(r, k * r.length);
  }
  return toData([L, R], sr);
}

const isNum = (v: unknown, a: number, b: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b;

/** A pattern read back from storage, checked field by field (null when it is not one). */
export function sanitizePattern(x: unknown): BeatPattern | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const bars = o.bars === 1 || o.bars === 2 || o.bars === 4 ? o.bars : null;
  if (!bars || typeof o.id !== 'string' || typeof o.name !== 'string' || !isNum(o.bpm, 40, 300) || !Array.isArray(o.rows)) return null;
  const n = bars * STEPS_PER_BAR;
  const kit = (['808', '909', 'lofi', 'heavy'] as KitId[]).includes(o.kit as KitId) ? (o.kit as KitId) : '808';
  const voices = DRUM_VOICES.map((d) => d.id);
  const rows: BeatRow[] = [];
  for (const r of o.rows.slice(0, MAX_ROWS) as Record<string, unknown>[]) {
    if (!r || !voices.includes(r.voice as DrumVoice) || !Array.isArray(r.steps)) continue;
    rows.push({
      ...newRow(r.voice as DrumVoice, bars),
      level: isNum(r.level, -60, 12) ? r.level : voiceInfo(r.voice as DrumVoice).level,
      tune: isNum(r.tune, -24, 24) ? r.tune : 0,
      decay: isNum(r.decay, 0.1, 4) ? r.decay : 1,
      pan: isNum(r.pan, -1, 1) ? r.pan : 0,
      mute: r.mute === true,
      steps: fit((r.steps as unknown[]).map((v) => (isNum(v, 0, 1) ? v : 0)), n, 0),
      rolls: fit((Array.isArray(r.rolls) ? (r.rolls as unknown[]) : []).map((v) => (isNum(v, 1, 4) ? Math.round(v) : 1)), n, 1),
    });
  }
  let bass: BassLane | null = null;
  const b = o.bass as Record<string, unknown> | null | undefined;
  if (b && BASS_SOUNDS.some((s) => s.id === b.sound) && Array.isArray(b.steps)) {
    bass = {
      ...newBass(b.sound as BassSound, 0, bars),
      root: isNum(b.root, 12, 72) ? Math.round(b.root) : bassRoot(0),
      steps: fit(
        (b.steps as unknown[]).map((s) => {
          const st = s as Record<string, unknown> | null;
          return st && isNum(st.note, -24, 36) ? { note: Math.round(st.note), tie: st.tie === true, accent: st.accent === true } : null;
        }),
        n,
        null,
      ),
      rates: fit((Array.isArray(b.rates) ? (b.rates as unknown[]) : []).map((r) => (typeof r === 'string' && r in { off: 1, '1/1': 1, '1/2': 1, '1/4': 1, '1/8': 1, '1/8T': 1, '1/16': 1, '1/16T': 1, '1/32': 1 } ? (r as LfoRate) : 'off')), bars * 4, 'off' as LfoRate),
      shape: (['sine', 'tri', 'saw', 'square'] as LfoShape[]).includes(b.shape as LfoShape) ? (b.shape as LfoShape) : 'sine',
      cutoff: isNum(b.cutoff, 0, 1) ? b.cutoff : 0.6,
      resonance: isNum(b.resonance, 0, 1) ? b.resonance : 0.45,
      drive: isNum(b.drive, 0, 1) ? b.drive : 0.5,
      level: isNum(b.level, -60, 12) ? b.level : -4,
      mute: b.mute === true,
    };
  }
  return {
    id: o.id,
    name: o.name.slice(0, 80) || 'My beat',
    genre: 'My beats',
    bpm: o.bpm,
    swing: isNum(o.swing, 50, 80) ? o.swing : 50,
    bars,
    kit,
    rows,
    bass,
    mode: o.mode === 'major' ? 'major' : 'minor',
  };
}
