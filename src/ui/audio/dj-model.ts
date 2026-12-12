/**
 * The DJ view's model: what a deck holds, the pad modes, beat-grid maths in frames, and the
 * built-in keyboard layout. Kept apart from the view so the view stays about layout and wiring.
 *
 * Beat grids are BeatGrid (core/audio/beatgrid): a list of beat times, so a live band's drifting
 * drummer or a song that changes tempo half way keeps Sync, loops and Quantize on its beat. A
 * track whose tempo was found but whose beats could not be followed gets a fixed grid.
 */
import { beatAt, bpmAt, fixedGrid, snapTime, timeAt, type BeatGrid } from '../../core/audio/beatgrid';
import { keyOf, type KeyResult } from '../../core/audio/analysis';
import type { Mapping } from './bindings';
import type { FxKind, XfSide } from './dj-engine';

export type Bands = { data: Float32Array; buckets: number; bucketSec: number };

/** what the eight performance pads of a deck do */
export type PadMode = 'hot' | 'roll' | 'slicer' | 'jump' | 'pitch';
export const PAD_MODES: { id: PadMode; name: string; short: string; tip: string }[] = [
  { id: 'hot', name: 'Hot cue', short: 'Cue', tip: 'Hot cues: eight saved spots. An empty pad saves where the deck is; a saved pad jumps there and plays. Shift-click (or right-click) clears one, Alt-click saves the current spot over it.' },
  { id: 'roll', name: 'Roll', short: 'Roll', tip: 'Loop roll: hold a pad to repeat a short piece (1/16 beat up to 8 beats) for as long as you hold it, a stutter or build-up effect. When you let go the track carries on where it would have been, still on the beat (rolls always slip).' },
  { id: 'slicer', name: 'Slicer', short: 'Slice', tip: 'Slicer: the two bars (8 beats) the deck is playing are cut into 8 slices, one per pad. Hold a pad to play that slice over and over, tap several to remix the beat live; when you let go the track carries on where it would have been. The lit pad shows the slice playing now.' },
  { id: 'jump', name: 'Beat jump', short: 'Jump', tip: 'Beat jump: jump back (left pads) or forward (right pads) by 1, 4, 8 or 16 beats without losing the beat. With a loop on, the loop moves too. Handy to skip an intro or replay a phrase.' },
  { id: 'pitch', name: 'Pitch play', short: 'Pitch', tip: 'Pitch play: each pad plays the chosen hot cue at a different pitch (in semitones), like playing it on a keyboard. The tempo does not change. The pitch stays until you press another pad or reset the key.' },
];
export const ROLL_BEATS = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8];
export const JUMP_BEATS = [-16, -8, -4, -1, 1, 4, 8, 16];
export type PitchRange = 'up' | 'mid' | 'down';
export const PITCH_STEPS: Record<PitchRange, number[]> = {
  up: [0, 1, 2, 3, 4, 5, 6, 7],
  mid: [-3, -2, -1, 0, 1, 2, 3, 4],
  down: [-7, -6, -5, -4, -3, -2, -1, 0],
};
export const LOOP_BEATS = [1, 2, 4, 8, 16];
export const HOT_CUES = 8;
export const HOT_COLORS = ['#ff5d5d', '#ffb347', '#ffe066', '#4fd18b', '#5ee6d0', '#5aa9ff', '#a98bff', '#ff7ac8'];
export const DECK_LETTERS = ['A', 'B', 'C', 'D'];

export type StemId = 'vocals' | 'drums' | 'bass' | 'instruments';
export const STEMS: { id: StemId; short: string; name: string; color: string; tip: string }[] = [
  { id: 'vocals', short: 'Vox', name: 'Vocals', color: '#ff7ac8', tip: 'the singing (and other sounds in the middle of the stereo picture)' },
  { id: 'drums', short: 'Drums', name: 'Drums', color: '#ffb347', tip: 'the drums and other hits' },
  { id: 'bass', short: 'Bass', name: 'Bass', color: '#5aa9ff', tip: 'the bass line (below about 200 Hz)' },
  { id: 'instruments', short: 'Inst', name: 'Instruments', color: '#4fd18b', tip: 'everything else: guitars, keys, synths' },
];
export type StemStatus = 'none' | 'working' | 'ready' | 'failed';

export interface DeckState {
  fileId: string | null;
  /** its track in the library (cue points and the grid are saved there) */
  libraryId: string | null;
  name: string;
  /** track length in frames at the output rate */
  length: number;
  /** the beat grid (seconds of the track); null: no tempo found */
  grid: BeatGrid | null;
  /** the grid the analysis found (Live grid off/on switches between it and a fixed one) */
  liveGrid: BeatGrid | null;
  key: KeyResult | null;
  bands: Bands | null;
  /** 1 = original speed */
  tempo: number;
  range: number;
  keylock: boolean;
  /** key shift, semitones */
  pitch: number;
  sync: boolean;
  slip: boolean;
  cue: number;
  hot: (number | null)[];
  loop: { start: number; end: number; beats: number } | null;
  playing: boolean;
  /** a start is scheduled (waiting for another deck's beat, or for the moment several start) */
  armed: boolean;
  loading: boolean;
  padMode: PadMode;
  pitchRange: PitchRange;
  /** the hot cue Pitch play plays (0-based) */
  pitchCue: number;
  stems: StemStatus;
  stemProgress: number;
  /** vocals, drums, bass, instruments: heard or muted */
  stemOn: [boolean, boolean, boolean, boolean];
  // mixer
  trim: number;
  eq: [number, number, number];
  filter: number;
  fx: FxKind;
  fxAmount: number;
  fxBeats: number;
  fader: number;
  pfl: boolean;
  side: XfSide;
}

export const blankDeck = (i: number): DeckState => ({
  fileId: null,
  libraryId: null,
  name: '',
  length: 0,
  grid: null,
  liveGrid: null,
  key: null,
  bands: null,
  tempo: 1,
  range: 8,
  keylock: true,
  pitch: 0,
  sync: false,
  slip: false,
  cue: 0,
  hot: new Array(HOT_CUES).fill(null),
  loop: null,
  playing: false,
  armed: false,
  loading: false,
  padMode: 'hot',
  pitchRange: 'mid',
  pitchCue: 0,
  stems: 'none',
  stemProgress: 0,
  stemOn: [true, true, true, true],
  trim: 0,
  eq: [0, 0, 0],
  filter: 0,
  fx: 'off',
  fxAmount: 0.35,
  fxBeats: 0.75,
  fader: 0.85,
  pfl: false,
  side: i % 2 ? 'B' : 'A',
});

/** The mixer settings and the deck's own switches stay when its track changes; the track's state does not. */
export const keepOnLoad = (d: DeckState): Partial<DeckState> => ({
  trim: d.trim,
  eq: d.eq,
  filter: d.filter,
  fx: d.fx,
  fxAmount: d.fxAmount,
  fxBeats: d.fxBeats,
  fader: d.fader,
  pfl: d.pfl,
  side: d.side,
  keylock: d.keylock,
  range: d.range,
  slip: d.slip,
  padMode: d.padMode,
  pitchRange: d.pitchRange,
});

/** semitones the deck is moved from its track's key: the tempo (without key lock) plus the key shift */
export const keyShift = (d: DeckState) => (d.keylock ? 0 : Math.round(12 * Math.log2(d.tempo))) + Math.round(d.pitch);

/** The key as it is heard now. */
export const heardKey = (d: DeckState): KeyResult | null => {
  if (!d.key) return null;
  const s = keyShift(d);
  return s ? keyOf(d.key.tonic + s, d.key.mode) : d.key;
};

/** the grid for a tempo result (no beat list): a fixed grid over the track */
export const gridFromTempo = (bpm: number, firstBeat: number, duration: number): BeatGrid => fixedGrid(bpm, firstBeat, duration);

// ── beat maths in frames of the output rate ──

/** the beat (fractional, 0 = the grid's first beat) at frame f */
export const beatOf = (d: DeckState, f: number, sr: number) => (d.grid ? beatAt(d.grid, f / sr) : 0);
/** the frame of beat b */
export const frameOf = (d: DeckState, b: number, sr: number) => (d.grid ? Math.max(0, Math.round(timeAt(d.grid, b) * sr)) : 0);
/** the track's own tempo around frame f (null: no grid) */
export const bpmNear = (d: DeckState, f: number, sr: number): number | null => (d.grid ? bpmAt(d.grid, f / sr) : null);
/** f on the grid, in steps of `step` beats (0 or no grid: f as it is) */
export const snapFrame = (d: DeckState, f: number, sr: number, step: number, mode: 'round' | 'floor' | 'ceil' = 'round') =>
  d.grid && step > 0 ? Math.max(0, Math.round(snapTime(d.grid, f / sr, step, mode) * sr)) : f;
/** the frame `beats` beats after frame f (without a grid a beat is half a second) */
export const plusBeats = (d: DeckState, f: number, beats: number, sr: number) =>
  d.grid ? frameOf(d, beatOf(d, f, sr) + beats, sr) : Math.max(0, Math.round(f + beats * 0.5 * sr));
/** beats since the last bar start (0 ≤ x < 4) at frame f */
export const barBeat = (d: DeckState, f: number, sr: number) => {
  if (!d.grid) return 0;
  const b = beatAt(d.grid, f / sr) - d.grid.downbeat;
  return ((b % 4) + 4) % 4;
};
/** the first beat of the 8-beat slicer domain that frame f is in (domains start on bars) */
export const slicerStart = (d: DeckState, f: number, sr: number) => {
  if (!d.grid) return 0;
  const b = beatAt(d.grid, f / sr) - d.grid.downbeat;
  return Math.floor(b / 8) * 8 + d.grid.downbeat;
};

/**
 * The built-in keyboard layout (all of it can be changed in Controls): Space plays every deck,
 * Q/W/E play·cue·sync deck A and P/O/I deck B, 1–4 and 7–0 their first four hot cues (Shift
 * clears, Alt saves here), ←/→ the crossfader, Z X C V B N M , the sample pads.
 */
export function defaultMappings(): Mapping[] {
  const key = (target: string, code: string, extra: { shift?: boolean; alt?: boolean; dir?: 1 | -1 } = {}): Mapping => ({ target, binding: { type: 'key', code, ...extra } });
  const m: Mapping[] = [key('mixer.playall', 'Space'), key('deck1.play', 'KeyQ'), key('deck1.cue', 'KeyW'), key('deck1.cue', 'KeyW', { alt: true }), key('deck1.sync', 'KeyE'), key('deck2.play', 'KeyP'), key('deck2.cue', 'KeyO'), key('deck2.cue', 'KeyO', { alt: true }), key('deck2.sync', 'KeyI')];
  const hot = (deck: number, codes: string[]) =>
    codes.forEach((code, k) => {
      m.push(key(`deck${deck}.hot${k + 1}`, code), key(`deck${deck}.hot${k + 1}`, code, { shift: true }), key(`deck${deck}.hot${k + 1}`, code, { alt: true }));
    });
  hot(1, ['Digit1', 'Digit2', 'Digit3', 'Digit4']);
  hot(2, ['Digit7', 'Digit8', 'Digit9', 'Digit0']);
  m.push(key('mixer.crossfader', 'ArrowLeft', { dir: -1 }), key('mixer.crossfader', 'ArrowRight', { dir: 1 }));
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma'].forEach((code, k) => m.push(key(`pads.p${k + 1}`, code)));
  return m;
}
