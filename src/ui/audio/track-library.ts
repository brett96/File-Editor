/**
 * The DJ track library: tracks (the original encoded file plus what is known about it), crates
 * (ordered lists that double as playlists), cue points, beat grids and BPM / key / energy tags.
 *
 * Everything is kept in IndexedDB (database "fe-audio-library") so it survives restarts in the
 * Electron app and in the web build. The ORIGINAL bytes (MP3, WAV, FLAC ...) are stored, not
 * decoded PCM, which is about ten times smaller. Storage sits behind `LibraryBackend`, so tests
 * (and browsers without IndexedDB) use `MemoryBackend`.
 */
import { estimateEnergy } from '../../core/audio/energy';

export interface LibraryCue {
  /** seconds */
  t: number;
  label?: string;
  color?: string;
}

export interface LibraryTrack {
  /** stable: a hash of the bytes (the same file added twice is one track) */
  id: string;
  name: string;
  size: number;
  type: string;
  /** seconds */
  duration: number;
  addedAt: number;
  lastPlayed?: number;
  plays: number;
  bpm?: number | null;
  /** Camelot code, e.g. "8A" */
  key?: string | null;
  /** e.g. "A minor" */
  keyName?: string | null;
  /** 1..10 */
  energy?: number | null;
  grid?: { beats: number[]; downbeat: number; bpm: number; dynamic: boolean } | null;
  /** main cue point, seconds */
  cue?: number | null;
  /** up to 8 hot cues (seconds) */
  hot?: (LibraryCue | null)[];
  loops?: { start: number; end: number; label?: string }[];
  /** 0..5 */
  rating?: number;
  color?: string | null;
  tags?: string[];
  comment?: string;
}

export interface Crate {
  id: string;
  name: string;
  /** in play order */
  trackIds: string[];
}

/** What looking at a file's audio gives. */
export interface TrackAnalysis {
  duration: number;
  bpm: number | null;
  key: string | null;
  keyName: string | null;
  energy: number | null;
  grid: LibraryTrack['grid'];
}

export interface LibraryBackend {
  /** false when nothing outlives the session */
  readonly persistent: boolean;
  load(): Promise<{ tracks: LibraryTrack[]; crates: Crate[] }>;
  putTrack(t: LibraryTrack, blob?: Blob): Promise<void>;
  deleteTrack(id: string): Promise<void>;
  getBlob(id: string): Promise<Blob | null>;
  putCrate(c: Crate): Promise<void>;
  deleteCrate(id: string): Promise<void>;
}

const clone = <T,>(v: T): T => (typeof structuredClone === 'function' ? structuredClone(v) : (JSON.parse(JSON.stringify(v)) as T));

/** Keeps everything in memory (tests, and browsers where IndexedDB is blocked). */
export class MemoryBackend implements LibraryBackend {
  readonly persistent = false;
  private t = new Map<string, LibraryTrack>();
  private b = new Map<string, Blob>();
  private c = new Map<string, Crate>();
  async load() {
    return { tracks: [...this.t.values()].map(clone), crates: [...this.c.values()].map(clone) };
  }
  async putTrack(t: LibraryTrack, blob?: Blob) {
    this.t.set(t.id, clone(t));
    if (blob) this.b.set(t.id, blob);
  }
  async deleteTrack(id: string) {
    this.t.delete(id);
    this.b.delete(id);
  }
  async getBlob(id: string) {
    return this.b.get(id) ?? null;
  }
  async putCrate(c: Crate) {
    this.c.set(c.id, clone(c));
  }
  async deleteCrate(id: string) {
    this.c.delete(id);
  }
}

const DB_NAME = 'fe-audio-library';

const wrap = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error ?? new Error('Storage request failed.'));
  });
const done = (tx: IDBTransaction) =>
  new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error ?? new Error('Storage failed.'));
    tx.onabort = () => rej(tx.error ?? new Error('Storage was cancelled (is the disk full?).'));
  });

/** IndexedDB: stores "tracks" and "crates" (metadata) and "blobs" (the original files). */
export class IdbBackend implements LibraryBackend {
  readonly persistent = true;
  private constructor(private db: IDBDatabase) {}

  static open(): Promise<IdbBackend> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available.'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('crates')) db.createObjectStore('crates', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      req.onsuccess = () => resolve(new IdbBackend(req.result));
      req.onerror = () => reject(req.error ?? new Error('IndexedDB could not be opened.'));
      req.onblocked = () => reject(new Error('IndexedDB is blocked.'));
    });
  }

  async load() {
    const tx = this.db.transaction(['tracks', 'crates'], 'readonly');
    const tracks = wrap(tx.objectStore('tracks').getAll() as IDBRequest<LibraryTrack[]>);
    const crates = wrap(tx.objectStore('crates').getAll() as IDBRequest<Crate[]>);
    return { tracks: await tracks, crates: await crates };
  }
  async putTrack(t: LibraryTrack, blob?: Blob) {
    const tx = this.db.transaction(blob ? ['tracks', 'blobs'] : ['tracks'], 'readwrite');
    tx.objectStore('tracks').put(t);
    if (blob) tx.objectStore('blobs').put(blob, t.id);
    await done(tx);
  }
  async deleteTrack(id: string) {
    const tx = this.db.transaction(['tracks', 'blobs'], 'readwrite');
    tx.objectStore('tracks').delete(id);
    tx.objectStore('blobs').delete(id);
    await done(tx);
  }
  async getBlob(id: string) {
    const tx = this.db.transaction('blobs', 'readonly');
    const v = (await wrap(tx.objectStore('blobs').get(id))) as Blob | undefined;
    return v ?? null;
  }
  async putCrate(c: Crate) {
    const tx = this.db.transaction('crates', 'readwrite');
    tx.objectStore('crates').put(c);
    await done(tx);
  }
  async deleteCrate(id: string) {
    const tx = this.db.transaction('crates', 'readwrite');
    tx.objectStore('crates').delete(id);
    await done(tx);
  }
}

/** A stable id from the bytes: SHA-256 (first 128 bits, hex), or a double FNV-1a where WebCrypto is missing. */
export async function hashBlob(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (subtle) {
    const d = new Uint8Array(await subtle.digest('SHA-256', buf));
    let s = '';
    for (let i = 0; i < 16; i++) s += d[i].toString(16).padStart(2, '0');
    return s;
  }
  const u = new Uint8Array(buf);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ u.length;
  for (let i = 0; i < u.length; i++) {
    a = Math.imul(a ^ u[i], 0x01000193) >>> 0;
    b = Math.imul(b ^ u[u.length - 1 - i], 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}${u.length.toString(16).padStart(8, '0')}`;
}

const MIME_BY_EXT: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', aif: 'audio/aiff', aiff: 'audio/aiff', wma: 'audio/x-ms-wma' };

/** Decodes the file and works out its length, tempo, beat grid, key and energy (analysis runs in the worker). */
export async function analyzeBlob(blob: Blob): Promise<TrackAnalysis> {
  const [{ decodeNative }, { analyzeAudio }, { fixedGrid }] = await Promise.all([import('./AudioWorkstation'), import('./analyze'), import('../../core/audio/beatgrid')]);
  const data = await decodeNative(blob);
  const duration = data.channels[0] ? data.channels[0].length / data.sampleRate : 0;
  let bpm: number | null = null;
  let key: string | null = null;
  let keyName: string | null = null;
  let grid: TrackAnalysis['grid'] = null;
  try {
    const r = await analyzeAudio(data, { tempo: true, key: true, beats: true });
    // every beat (it bends with a live drummer); an even grid from the tempo when no steady beat was found
    const g = r.beats ?? (r.tempo ? fixedGrid(r.tempo.bpm, r.tempo.firstBeat, duration) : null);
    if (g) {
      bpm = Math.round(g.bpm * 100) / 100;
      // 0.1 ms is far finer than anyone hears, and keeps the saved list short
      grid = { beats: g.beats.map((t) => Math.round(t * 10000) / 10000), downbeat: g.downbeat, bpm: g.bpm, dynamic: g.dynamic };
    }
    if (r.key) {
      key = r.key.camelot;
      keyName = r.key.name;
    }
  } catch {
    /* tempo and key stay empty */
  }
  let energy: number | null = null;
  try {
    energy = estimateEnergy(data);
  } catch {
    /* no energy */
  }
  return { duration, bpm, key, keyName, energy, grid };
}

const uid = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export class TrackLibrary {
  private static shared: Promise<TrackLibrary> | null = null;

  /** The shared library. Resolves even when IndexedDB is unavailable (then it works in memory: see `persistent`). */
  static open(): Promise<TrackLibrary> {
    if (!TrackLibrary.shared) {
      TrackLibrary.shared = (async () => {
        let backend: LibraryBackend;
        try {
          backend = await IdbBackend.open();
          return await TrackLibrary.create(backend);
        } catch {
          return TrackLibrary.create(new MemoryBackend());
        }
      })();
    }
    return TrackLibrary.shared;
  }

  /** A library on any backend (tests). `analyze` replaces the decode-and-analyze step. */
  static async create(backend: LibraryBackend, analyze: (blob: Blob) => Promise<TrackAnalysis> = analyzeBlob): Promise<TrackLibrary> {
    const lib = new TrackLibrary(backend, analyze);
    const { tracks, crates } = await backend.load();
    for (const t of tracks) lib.map.set(t.id, t);
    lib.crateList = crates;
    lib.crateList.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return lib;
  }

  readonly persistent: boolean;
  /** bumps on every change (for useSyncExternalStore) */
  version = 0;
  private map = new Map<string, LibraryTrack>();
  private crateList: Crate[] = [];
  private cachedTracks: LibraryTrack[] | null = null;
  private cachedCrates: Crate[] | null = null;
  private listeners = new Set<() => void>();
  private adding = new Map<string, Promise<LibraryTrack>>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(private backend: LibraryBackend, private analyze: (blob: Blob) => Promise<TrackAnalysis>) {
    this.persistent = backend.persistent;
  }

  /** all tracks, in the order they were added */
  tracks(): LibraryTrack[] {
    return (this.cachedTracks ??= [...this.map.values()].sort((a, b) => a.addedAt - b.addedAt));
  }
  crates(): Crate[] {
    return (this.cachedCrates ??= [...this.crateList]);
  }
  track(id: string): LibraryTrack | null {
    return this.map.get(id) ?? null;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getVersion = () => this.version;

  private emit() {
    this.version++;
    this.cachedTracks = null;
    this.cachedCrates = null;
    for (const l of [...this.listeners]) l();
  }

  /** Adds a file, or finds it when the same bytes are already there; fills in length, tempo, key and energy when missing. */
  addFile(name: string, blob: Blob, meta: Partial<LibraryTrack> = {}): Promise<LibraryTrack> {
    return (async () => {
      const id = await hashBlob(blob);
      const pending = this.adding.get(id);
      if (pending) return pending;
      const p = this.doAdd(id, name, blob, meta).finally(() => this.adding.delete(id));
      this.adding.set(id, p);
      return p;
    })();
  }

  private async doAdd(id: string, name: string, blob: Blob, meta: Partial<LibraryTrack>): Promise<LibraryTrack> {
    const have = this.map.get(id);
    if (have) return have;
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
    const t: LibraryTrack = {
      duration: 0,
      plays: 0,
      ...meta,
      id,
      name: meta.name ?? name,
      size: blob.size,
      type: blob.type || MIME_BY_EXT[ext] || 'audio/*',
      addedAt: meta.addedAt ?? Date.now(),
    };
    await this.backend.putTrack(t, blob);
    this.map.set(id, t);
    this.emit();
    if (!(t.duration > 0) || t.bpm === undefined || t.key === undefined || t.energy === undefined) {
      // one decode at a time: a folder of tracks must not hold every PCM buffer at once
      const run = this.queue.then(() => this.analyze(blob)).catch(() => null);
      this.queue = run;
      const r = await run;
      if (r) {
        const patch: Partial<LibraryTrack> = {};
        if (!(t.duration > 0)) patch.duration = r.duration;
        if (t.bpm === undefined) patch.bpm = r.bpm;
        if (t.key === undefined) {
          patch.key = r.key;
          if (t.keyName === undefined) patch.keyName = r.keyName;
        }
        if (t.energy === undefined) patch.energy = r.energy;
        if (t.grid === undefined && r.grid) patch.grid = r.grid;
        if (this.map.has(id)) await this.update(id, patch);
      }
    }
    return this.map.get(id) ?? t;
  }

  async update(id: string, patch: Partial<LibraryTrack>): Promise<void> {
    const t = this.map.get(id);
    if (!t) return;
    const next: LibraryTrack = { ...t, ...patch, id };
    if (next.rating !== undefined) next.rating = Math.max(0, Math.min(5, Math.round(next.rating)));
    if (next.hot && next.hot.length > 8) next.hot = next.hot.slice(0, 8);
    this.map.set(id, next);
    this.emit();
    await this.backend.putTrack(next);
  }

  async remove(id: string): Promise<void> {
    if (!this.map.delete(id)) return;
    const touched: Crate[] = [];
    this.crateList = this.crateList.map((c) => {
      if (!c.trackIds.includes(id)) return c;
      const n = { ...c, trackIds: c.trackIds.filter((x) => x !== id) };
      touched.push(n);
      return n;
    });
    this.emit();
    await this.backend.deleteTrack(id);
    for (const c of touched) await this.backend.putCrate(c);
  }

  async blob(id: string): Promise<Blob | null> {
    return this.backend.getBlob(id);
  }

  async markPlayed(id: string): Promise<void> {
    const t = this.map.get(id);
    if (t) await this.update(id, { lastPlayed: Date.now(), plays: (t.plays || 0) + 1 });
  }

  // ── crates ──

  private async saveCrate(c: Crate) {
    this.crateList = this.crateList.map((x) => (x.id === c.id ? c : x));
    this.emit();
    await this.backend.putCrate(c);
  }

  async addCrate(name: string): Promise<Crate> {
    const c: Crate = { id: uid(), name: name.trim() || 'New crate', trackIds: [] };
    this.crateList = [...this.crateList, c];
    this.emit();
    await this.backend.putCrate(c);
    return c;
  }
  async renameCrate(id: string, name: string): Promise<void> {
    const c = this.crateList.find((x) => x.id === id);
    if (c && name.trim()) await this.saveCrate({ ...c, name: name.trim() });
  }
  async removeCrate(id: string): Promise<void> {
    if (!this.crateList.some((c) => c.id === id)) return;
    this.crateList = this.crateList.filter((c) => c.id !== id);
    this.emit();
    await this.backend.deleteCrate(id);
  }
  async addToCrate(crateId: string, trackIds: string[]): Promise<void> {
    const c = this.crateList.find((x) => x.id === crateId);
    if (!c) return;
    const have = new Set(c.trackIds);
    const add = trackIds.filter((id) => this.map.has(id) && !have.has(id) && have.add(id));
    if (add.length) await this.saveCrate({ ...c, trackIds: [...c.trackIds, ...add] });
  }
  async removeFromCrate(crateId: string, trackIds: string[]): Promise<void> {
    const c = this.crateList.find((x) => x.id === crateId);
    if (!c) return;
    const drop = new Set(trackIds);
    const rest = c.trackIds.filter((id) => !drop.has(id));
    if (rest.length !== c.trackIds.length) await this.saveCrate({ ...c, trackIds: rest });
  }
  async moveInCrate(crateId: string, from: number, to: number): Promise<void> {
    const c = this.crateList.find((x) => x.id === crateId);
    if (!c || from < 0 || from >= c.trackIds.length) return;
    const dest = Math.max(0, Math.min(c.trackIds.length - 1, to));
    if (dest === from) return;
    const ids = [...c.trackIds];
    const [m] = ids.splice(from, 1);
    ids.splice(dest, 0, m);
    await this.saveCrate({ ...c, trackIds: ids });
  }

  // ── backup ──

  /** Track details and crates as JSON (not the audio), for a backup. */
  exportJson(): string {
    return JSON.stringify({ format: 'audio-pro-library', version: 1, exportedAt: Date.now(), tracks: this.tracks(), crates: this.crates() }, null, 2);
  }

  /** Merges a backup: details go onto tracks with the same id, crates are merged by id. Returns how many tracks matched. */
  async importJson(json: string): Promise<number> {
    let doc: { format?: unknown; tracks?: unknown; crates?: unknown };
    try {
      doc = JSON.parse(json);
    } catch {
      throw new Error('That file is not a library backup (it is not valid JSON).');
    }
    if (!doc || typeof doc !== 'object' || doc.format !== 'audio-pro-library') throw new Error('That file is not an Audio Pro library backup.');
    let matched = 0;
    if (Array.isArray(doc.tracks)) {
      for (const raw of doc.tracks as Partial<LibraryTrack>[]) {
        if (!raw || typeof raw.id !== 'string') continue;
        const mine = this.map.get(raw.id);
        if (!mine) continue;
        // what the file itself decides (size, type, when it was added here) stays as it is
        const { id: _id, size: _s, type: _t, addedAt: _a, ...rest } = raw;
        await this.update(raw.id, rest);
        matched++;
      }
    }
    if (Array.isArray(doc.crates)) {
      for (const raw of doc.crates as Partial<Crate>[]) {
        if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string' || !Array.isArray(raw.trackIds)) continue;
        const ids = raw.trackIds.filter((x): x is string => typeof x === 'string' && this.map.has(x));
        const mine = this.crateList.find((c) => c.id === raw.id);
        if (mine) {
          const have = new Set(mine.trackIds);
          const add = ids.filter((x) => !have.has(x));
          if (add.length) await this.saveCrate({ ...mine, trackIds: [...mine.trackIds, ...add] });
        } else {
          const c: Crate = { id: raw.id, name: raw.name, trackIds: ids };
          this.crateList = [...this.crateList, c];
          this.emit();
          await this.backend.putCrate(c);
        }
      }
    }
    return matched;
  }
}
