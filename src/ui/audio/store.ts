/**
 * Audio Pro's session: every file the user works on (opened, added, bounced from the
 * multitrack, recorded from the DJ mixer) with its edit history, markers and analysis. The
 * Edit, Multitrack and DJ views all read the same files, so a bounce or a recording can be
 * edited and exported like any other file.
 *
 * PCM is large, so the store mutates in place and announces changes (a version number), rather
 * than copying state through React.
 */
import { useSyncExternalStore } from 'react';
import type { AudioData } from '../../core/studio/dsp';
import { EditHistory, frames } from '../../core/audio/edit';
import { peakPyramid, type KeyResult, type PeakLevel, type TempoResult } from '../../core/audio/analysis';
import type { Marker } from '../../core/audio/wav';
import type { BeatPattern } from '../../core/audio/beats';
import type { BeatGrid } from '../../core/audio/beatgrid';

/** A DJ sample pad: a library sound and its settings (rendered in the decks' tempo and key). */
export interface PadSlot {
  soundId: string;
  values: Record<string, number | string>;
}

/** What the Sounds view opens next (the DJ's Edit buttons). */
export type SoundsRequest = { kind: 'beat'; pattern: BeatPattern } | { kind: 'sound'; soundId: string; values?: Record<string, number | string>; /** the DJ pad it came from: Put on pad goes back to it */ pad?: number };

export interface AudioFile {
  id: string;
  name: string;
  data: AudioData;
  history: EditHistory;
  markers: Marker[];
  /** bumps on every change of `data` (caches key on it) */
  rev: number;
  tempo?: TempoResult | null;
  key?: KeyResult | null;
  analyzing?: boolean;
  /** the file that was opened (Save writes it back) */
  primary?: boolean;
  dirty: boolean;
  /** made in Sounds and not edited since (it can be made again): removed without asking */
  generated?: boolean;
  /** the encoded file it was decoded from (the DJ track library keeps a copy of it) */
  source?: Blob;
  /** its entry in the DJ track library, once it has one */
  libraryId?: string;
  /** the beats the analysis found (null: none; undefined: not looked for yet) */
  beats?: BeatGrid | null;
  /** the beat grid as the DJ corrected it (it wins over `beats`) */
  grid?: BeatGrid;
}

let idSeq = 1;

export class AudioStore {
  files: AudioFile[] = [];
  activeId: string | null = null;
  version = 0;
  private listeners = new Set<() => void>();
  private buffers = new Map<string, { rev: number; buf: AudioBuffer }>();
  private pyramids = new Map<string, { rev: number; levels: PeakLevel[][] }>();
  /** a change to any file's audio (the shell marks the document dirty) */
  onEdit: (() => void) | null = null;
  /** the DJ sampler's beat */
  djBeat: BeatPattern | null = null;
  /** the DJ's eight sample pads and the user's saved beats (null until library.ts loads them) */
  pads: (PadSlot | null)[] | null = null;
  userBeats: BeatPattern[] = [];
  soundsRequest: SoundsRequest | null = null;
  private usageFns = new Set<(fileId: string) => string | null>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  getVersion = () => this.version;

  emit() {
    this.version++;
    for (const l of this.listeners) l();
  }

  get active(): AudioFile | null {
    return this.files.find((f) => f.id === this.activeId) ?? this.files[0] ?? null;
  }

  file(id: string | null | undefined): AudioFile | null {
    return this.files.find((f) => f.id === id) ?? null;
  }

  add(name: string, data: AudioData, opts: { markers?: Marker[]; primary?: boolean; activate?: boolean; dirty?: boolean; source?: Blob; libraryId?: string } = {}): AudioFile {
    const f: AudioFile = {
      id: `f${idSeq++}`,
      name: this.uniqueName(name),
      data,
      history: new EditHistory(),
      markers: opts.markers ?? [],
      rev: 1,
      primary: opts.primary,
      dirty: opts.dirty ?? false,
      source: opts.source,
      libraryId: opts.libraryId,
    };
    this.files.push(f);
    if (opts.activate || !this.activeId) this.activeId = f.id;
    this.emit();
    return f;
  }

  private uniqueName(name: string): string {
    if (!this.files.some((f) => f.name === name)) return name;
    const m = /^(.*?)(\.[^.]+)?$/.exec(name)!;
    for (let i = 2; ; i++) {
      const n = `${m[1]} (${i})${m[2] ?? ''}`;
      if (!this.files.some((f) => f.name === n)) return n;
    }
  }

  remove(id: string) {
    this.files = this.files.filter((f) => f.id !== id);
    this.buffers.delete(id);
    this.pyramids.delete(id);
    if (this.activeId === id) this.activeId = this.files[0]?.id ?? null;
    this.emit();
  }

  /** A view says where it uses files ("on deck A", "in 3 multitrack clips"); removing one asks first. */
  registerUsage(fn: (fileId: string) => string | null): () => void {
    this.usageFns.add(fn);
    return () => void this.usageFns.delete(fn);
  }

  usage(fileId: string): string[] {
    return [...this.usageFns].map((fn) => fn(fileId)).filter((u): u is string => !!u);
  }

  setActive(id: string) {
    this.activeId = id;
    this.emit();
  }

  /** Replaces a file's audio (after an edit, undo or redo). */
  setData(f: AudioFile, data: AudioData, markDirty = true) {
    const scale = data.sampleRate / f.data.sampleRate;
    if (scale !== 1) f.markers = f.markers.map((m) => ({ ...m, frame: Math.round(m.frame * scale) }));
    const n = frames(data);
    f.markers = f.markers.filter((m) => m.frame <= n);
    f.data = data;
    f.rev++;
    // tempo / key may no longer hold for the edited audio; the beats certainly do not, and it is
    // no longer the file it was decoded from (its library entry describes the original)
    f.beats = undefined;
    f.grid = undefined;
    f.source = undefined;
    f.libraryId = undefined;
    if (markDirty) {
      f.dirty = true;
      // edited, a sound from Sounds is work that cannot simply be made again
      f.generated = false;
      this.onEdit?.();
    }
    this.emit();
  }

  rename(f: AudioFile, name: string) {
    f.name = name.trim() || f.name;
    this.emit();
  }

  /** The file as an AudioBuffer for playback (made once per revision). */
  buffer(f: AudioFile): AudioBuffer {
    const hit = this.buffers.get(f.id);
    if (hit && hit.rev === f.rev) return hit.buf;
    const n = Math.max(1, frames(f.data));
    const buf = new AudioBuffer({ numberOfChannels: f.data.channels.length, length: n, sampleRate: f.data.sampleRate });
    f.data.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    this.buffers.set(f.id, { rev: f.rev, buf });
    return buf;
  }

  /** Min/max pyramids, one per channel (made once per revision). */
  pyramid(f: AudioFile): PeakLevel[][] {
    const hit = this.pyramids.get(f.id);
    if (hit && hit.rev === f.rev) return hit.levels;
    const levels = f.data.channels.map((c) => peakPyramid(c));
    this.pyramids.set(f.id, { rev: f.rev, levels });
    return levels;
  }
}

/** Re-renders the component when the store changes. */
export function useStore(store: AudioStore): number {
  return useSyncExternalStore(store.subscribe, store.getVersion);
}

/** "3:07.250" (or "1:02:03.250" past an hour). */
export function formatClock(sec: number, decimals = 3): string {
  if (!Number.isFinite(sec)) return '–';
  const neg = sec < 0;
  let s = Math.abs(sec);
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const ss = s.toFixed(decimals).padStart(decimals ? decimals + 3 : 2, '0');
  return `${neg ? '−' : ''}${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${ss}`;
}

/** Reads a time typed as "1:23.456", "83.456", "1:02:03.5" or "83 s" (seconds); null if it is not one. */
export function parseClock(text: string): number | null {
  const t = text.trim().replace(/\s*s(ec(onds?)?)?$/i, '').replace(',', '.');
  if (!t) return null;
  const parts = t.split(':');
  if (parts.length > 3) return null;
  // whole numbers, and a fraction on the last part only
  if (parts.some((p, i) => !(i === parts.length - 1 ? /^(\d+\.?\d*|\.\d+)$/ : /^\d+$/).test(p))) return null;
  const sec = parts.reduce((a, p) => a * 60 + Number(p), 0);
  return Number.isFinite(sec) ? sec : null;
}

export const dbText = (db: number, digits = 1) => (Number.isFinite(db) ? `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(digits)}` : '−∞');

/** One AudioContext per workstation, created on the first user gesture. */
export class AudioOut {
  private ctxValue: AudioContext | null = null;
  get ctx(): AudioContext {
    if (!this.ctxValue) this.ctxValue = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctxValue.state === 'suspended') void this.ctxValue.resume();
    return this.ctxValue;
  }
  get created() {
    return this.ctxValue !== null;
  }
  close() {
    void this.ctxValue?.close();
    this.ctxValue = null;
  }
}

/** Peak level of an analyser's latest block, dBFS. */
export function analyserPeakDb(a: AnalyserNode, scratch: Float32Array<ArrayBuffer>): number {
  a.getFloatTimeDomainData(scratch);
  let p = 0;
  for (let i = 0; i < scratch.length; i++) {
    const v = Math.abs(scratch[i]);
    if (v > p) p = v;
  }
  return p > 0 ? 20 * Math.log10(p) : -Infinity;
}
