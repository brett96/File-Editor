/**
 * The beat and sound library as the Sounds and DJ views use it: the DJ pads and the user's saved
 * beats (kept in localStorage), the tempo and key a pattern or sound is made in, file names and
 * the render settings shared by the preview, the pads and "Add to Files".
 */
import { BEAT_PRESETS, clonePattern, presetById, sanitizePattern, setTonic, type BeatPattern } from '../../core/audio/beats';
import { cleanValues, soundById, type SoundDef, type SoundSettings } from '../../core/audio/sounds';
import { NOTE_NAMES, clamp } from '../../core/audio/synth';
import { PAD_SLOTS } from '../../core/audio/sampler-core';
import type { AudioData } from '../../core/studio/dsp';
import type { AudioStore, PadSlot } from './store';

/** Everything is made at 48 kHz (the sampler reads any rate; files get a common pro rate). */
export const RENDER_SR = 48000;

/** keyboard keys of pads 1–8 (the bottom letter row, free of the deck keys) */
export const PAD_KEYS = ['z', 'x', 'c', 'v', 'b', 'n', 'm', ','];

/** A starter set: the DJ toolbox, a wub, a computer sound and a background. */
const DEFAULT_PADS: PadSlot[] = [
  { soundId: 'airhorn', values: {} },
  { soundId: 'siren', values: {} },
  { soundId: 'riser', values: {} },
  { soundId: 'impact', values: {} },
  { soundId: 'wub', values: {} },
  { soundId: 'laser', values: { count: '3' } },
  { soundId: 'bleeps', values: {} },
  { soundId: 'vinyl', values: {} },
];

const PADS_KEY = 'fe.audio.pads';
const BEATS_KEY = 'fe.audio.beats';

function read(key: string): unknown {
  try {
    const t = localStorage.getItem(key);
    return t ? (JSON.parse(t) as unknown) : null;
  } catch {
    return null;
  }
}

function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full or unavailable: the session still has it */
  }
}

function cleanPad(x: unknown): PadSlot | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as { soundId?: unknown; values?: unknown };
  const def = typeof o.soundId === 'string' ? soundById(o.soundId) : null;
  return def ? { soundId: def.id, values: cleanValues(def, o.values as Record<string, unknown>) } : null;
}

/** Loads the pads, the saved beats and a first DJ beat (once per session). */
export function ensureLibrary(store: AudioStore) {
  if (store.pads) return;
  const pads = read(PADS_KEY);
  store.pads = Array.isArray(pads) && pads.length === PAD_SLOTS ? pads.map(cleanPad) : DEFAULT_PADS.map((p) => ({ soundId: p.soundId, values: { ...p.values } }));
  const beats = read(BEATS_KEY);
  store.userBeats = Array.isArray(beats) ? beats.map(sanitizePattern).filter((b): b is BeatPattern => !!b) : [];
  store.djBeat ??= clonePattern(presetById('house')!);
}

export function setPad(store: AudioStore, slot: number, pad: PadSlot | null) {
  const pads = [...(store.pads ?? DEFAULT_PADS)];
  pads[slot] = pad;
  store.pads = pads;
  write(PADS_KEY, pads);
  store.emit();
}

export function resetPads(store: AudioStore) {
  store.pads = DEFAULT_PADS.map((p) => ({ soundId: p.soundId, values: { ...p.values } }));
  write(PADS_KEY, store.pads);
  store.emit();
}

/** Saves a beat to My beats (a preset or a beat sent from elsewhere becomes a new one). */
export function saveUserBeat(store: AudioStore, p: BeatPattern): BeatPattern {
  const copy = clonePattern(p);
  copy.genre = 'My beats';
  if (!copy.id.startsWith('u-')) copy.id = `u-${Date.now().toString(36)}`;
  const i = store.userBeats.findIndex((b) => b.id === copy.id);
  store.userBeats = i >= 0 ? store.userBeats.map((b, j) => (j === i ? copy : b)) : [...store.userBeats, copy];
  write(BEATS_KEY, store.userBeats);
  store.emit();
  return copy;
}

export function deleteUserBeat(store: AudioStore, id: string) {
  store.userBeats = store.userBeats.filter((b) => b.id !== id);
  write(BEATS_KEY, store.userBeats);
  store.emit();
}

/** A preset, a saved beat or the DJ's current one, by id. */
export function beatById(store: AudioStore, id: string): BeatPattern | null {
  return presetById(id) ?? store.userBeats.find((b) => b.id === id) ?? (store.djBeat?.id === id ? store.djBeat : null);
}

export const isPreset = (id: string) => BEAT_PRESETS.some((p) => p.id === id);

export type Mode = 'minor' | 'major';

/** "F minor" → its key as the Sounds and DJ views show it. */
export const keyName = (tonic: number, mode: Mode) => `${NOTE_NAMES[((tonic % 12) + 12) % 12]} ${mode}`;
const ASCII_NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const keyShort = (tonic: number, mode: Mode) => `${ASCII_NOTES[((tonic % 12) + 12) % 12]}${mode === 'minor' ? 'm' : ''}`;
const bpmText = (bpm: number) => String(Math.round(bpm * 100) / 100);

/** The pattern as it will sound: at `bpm`, its bass moved to the key (drums have no key). */
export function patternAt(p: BeatPattern, bpm: number, tonic: number, mode: Mode): BeatPattern {
  return setTonic({ ...p, bpm: clamp(bpm, 40, 300) }, tonic, mode);
}

export function soundSettings(bpm: number, tonic: number, mode: Mode, values: Record<string, number | string>): SoundSettings {
  return { bpm: clamp(bpm, 40, 300), tonic: ((tonic % 12) + 12) % 12, mode, values };
}

/** How many beats the sampler should map a rendered sound onto (0: it plays at its own speed). */
export function soundBeats(def: SoundDef, data: AudioData, bpm: number): number {
  if (!def.synced) return 0;
  const beats = ((data.channels[0]?.length ?? 0) / data.sampleRate) * (bpm / 60);
  return def.loop ? Math.max(1, Math.round(beats)) : beats;
}

export function beatFileName(p: BeatPattern): string {
  return `${p.name} ${bpmText(p.bpm)} BPM${p.bass ? ` ${keyShort(((p.bass.root % 12) + 12) % 12, p.mode)}` : ''}.wav`;
}

export function soundFileName(def: SoundDef, s: SoundSettings): string {
  const parts = [def.name];
  if (def.tonal) parts.push(keyShort(s.tonic, s.mode));
  if (def.synced) parts.push(`${bpmText(s.bpm)} BPM`);
  return `${parts.join(' ')}.wav`;
}
