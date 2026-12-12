/**
 * DJ ▸ Track library: every track you have added (kept between sessions), your crates
 * (playlists), and the BPM, key, energy, rating, tags and cue points saved with each track.
 * Meant for a drawer at the bottom of the DJ view: it fills its parent and scrolls only inside
 * the track table.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { ArrowDown, ArrowUp, Clock, Database, Download, FolderPlus, Library, ListMusic, Pencil, Plus, Search, Star, Trash2, Upload, X } from 'lucide-react';
import { cx } from '../components';
import { compatibleKeys } from '../../core/audio/analysis';
import type { Crate, LibraryTrack, TrackLibrary as TrackStore } from './track-library';
import './track-library.css';

export const LIBRARY_DRAG_TYPE = 'application/x-audio-pro-library';
/** every dragged id, as a JSON array (the single type above carries just the one that was grabbed) */
const MULTI_TYPE = 'application/x-audio-pro-library-many';
const ROW_H = 22;
const DECKS = ['A', 'B', 'C', 'D'];
const COLORS = ['#ff6b6b', '#ffb347', '#ffd166', '#38c7a0', '#4fb3ff', '#a78bfa', '#f472b6'];
const AUDIO_EXT = /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|aac|aif|aiff|wma|mp4|webm)$/i;

type Col = 'name' | 'bpm' | 'key' | 'energy' | 'length' | 'rating' | 'tags' | 'plays';
type View = { kind: 'all' } | { kind: 'recent' } | { kind: 'crate'; id: string };

const COLS: { id: Col; label: string; tip: string }[] = [
  { id: 'name', label: 'Name', tip: 'The track name. Click to sort A to Z; click again to reverse.' },
  { id: 'bpm', label: 'BPM', tip: 'Tempo in beats per minute. Click to sort slowest to fastest. Tracks at a similar BPM are easy to mix.' },
  { id: 'key', label: 'Key', tip: 'Musical key as a Camelot code (like 8A). Click to sort around the wheel. A green key mixes harmonically with a track playing on a deck.' },
  { id: 'energy', label: 'Energy', tip: 'How intense the track feels, 1 (calm) to 10 (full power). Click to sort. Handy for building a set that rises and falls.' },
  { id: 'length', label: 'Length', tip: 'How long the track plays. Click to sort shortest to longest.' },
  { id: 'rating', label: 'Rating', tip: 'Your star rating. Click the stars on a row to rate it; click the same star again to clear it.' },
  { id: 'tags', label: 'Tags', tip: 'Your own labels (like warm-up or vocal). Search finds them. Edit them with the pencil button.' },
  { id: 'plays', label: 'Plays', tip: 'How many times you have loaded this track on a deck.' },
];

const mmss = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–');
const camelotNum = (k?: string | null) => {
  const m = k ? /^(\d{1,2})([AB])$/.exec(k) : null;
  return m ? Number(m[1]) * 2 + (m[2] === 'B' ? 1 : 0) : null;
};

function sortValue(t: LibraryTrack, c: Col): string | number | null {
  switch (c) {
    case 'name': return t.name;
    case 'bpm': return t.bpm ?? null;
    case 'key': return camelotNum(t.key);
    case 'energy': return t.energy ?? null;
    case 'length': return t.duration > 0 ? t.duration : null;
    case 'rating': return t.rating ?? 0;
    case 'tags': return t.tags?.length ? t.tags.join(', ') : null;
    case 'plays': return t.plays;
  }
}

function matches(t: LibraryTrack, q: string): boolean {
  const hay = [t.name, ...(t.tags ?? []), t.comment ?? '', t.key ?? '', t.keyName ?? '', t.bpm ? String(Math.round(t.bpm)) : '', t.bpm ? t.bpm.toFixed(1) : ''].join('\n').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

const isAudioFile = (f: File) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name);

export function TrackLibrary({ library, deckCount, deckTracks, deckKeys, onLoad, onError }: {
  library: TrackStore;
  deckCount: number;
  deckTracks: (string | null)[];
  deckKeys: (string | null)[];
  onLoad: (trackId: string, deck: number) => void;
  onError: (msg: string) => void;
}) {
  const version = useSyncExternalStore(library.subscribe, library.getVersion);
  const tracks = useMemo(() => library.tracks(), [library, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const crates = useMemo(() => library.crates(), [library, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const [view, setView] = useState<View>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 } | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [overCrate, setOverCrate] = useState<string | null>(null);
  const [dropFiles, setDropFiles] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(200);
  const scroller = useRef<HTMLDivElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const jsonIn = useRef<HTMLInputElement>(null);

  const crate: Crate | null = view.kind === 'crate' ? crates.find((c) => c.id === view.id) ?? null : null;
  useEffect(() => {
    if (view.kind === 'crate' && !crate) setView({ kind: 'all' });
  }, [view, crate]);

  const compat = useMemo(() => {
    const s = new Set<string>();
    for (const k of deckKeys) if (k) for (const c of compatibleKeys(k)) s.add(c);
    return s;
  }, [deckKeys]);

  // ── what the table shows ──
  const rows = useMemo(() => {
    let list: LibraryTrack[];
    if (crate) list = crate.trackIds.map((id) => byId.get(id)).filter((t): t is LibraryTrack => !!t);
    else if (view.kind === 'recent') list = tracks.filter((t) => t.lastPlayed).sort((a, b) => b.lastPlayed! - a.lastPlayed!).slice(0, 100);
    else list = tracks;
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((t) => matches(t, q));
    if (sort) {
      const { col, dir } = sort;
      list = [...list].sort((a, b) => {
        const x = sortValue(a, col);
        const y = sortValue(b, col);
        if (x === null && y === null) return 0;
        if (x === null) return 1;
        if (y === null) return -1;
        const c = typeof x === 'string' ? x.localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) : (x as number) - (y as number);
        return c * dir;
      });
    }
    return list;
  }, [tracks, byId, crate, view.kind, query, sort]);

  // drop selected tracks that are no longer there
  useEffect(() => {
    setSel((s) => {
      const n = new Set([...s].filter((id) => byId.has(id)));
      return n.size === s.size ? s : n;
    });
  }, [byId]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 6);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 6);

  const deckLetters = (id: string) => deckTracks.map((d, i) => (d === id ? DECKS[i] : null)).filter(Boolean) as string[];
  const firstEmpty = () => {
    for (let i = 0; i < deckCount; i++) if (!deckTracks[i]) return i;
    return -1;
  };
  const loadFirstEmpty = (id: string) => {
    const d = firstEmpty();
    if (d < 0) onError(`All ${deckCount} decks have a track on them. Eject one first, or use a deck's own Load button to replace it.`);
    else onLoad(id, d);
  };
  const flash = (msg: string) => {
    setNote(msg);
    window.setTimeout(() => setNote((n) => (n === msg ? null : n)), 4000);
  };
  const guard = <T,>(p: Promise<T>) =>
    p.catch((e) => {
      onError(`The library could not save that: ${e instanceof Error ? e.message : String(e)}`);
    });

  // ── selection ──
  const select = (id: string, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (e.shiftKey && anchor) {
      const a = rows.findIndex((t) => t.id === anchor);
      const b = rows.findIndex((t) => t.id === id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSel(new Set(rows.slice(lo, hi + 1).map((t) => t.id)));
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSel((s) => {
        const n = new Set(s);
        if (!n.delete(id)) n.add(id);
        return n;
      });
    } else setSel(new Set([id]));
    setAnchor(id);
  };

  const reveal = (index: number) => {
    const el = scroller.current;
    if (!el) return;
    const top = index * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + 2 * ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * ROW_H - el.clientHeight;
  };

  const removeSelected = () => {
    const ids = [...sel];
    if (!ids.length) return;
    if (crate) {
      void guard(library.removeFromCrate(crate.id, ids));
      return;
    }
    const what = ids.length === 1 ? `"${byId.get(ids[0])?.name ?? 'this track'}"` : `${ids.length} tracks`;
    if (!window.confirm(`Remove ${what} from the library? The saved copy of the audio, its cue points and tags are deleted, and it leaves every crate. Your original file on disk is not touched.`)) return;
    void guard(Promise.all(ids.map((id) => library.remove(id))));
  };

  const onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!rows.length) return;
      const cur = anchor ? rows.findIndex((t) => t.id === anchor) : -1;
      const next = Math.max(0, Math.min(rows.length - 1, cur < 0 ? 0 : cur + (e.key === 'ArrowDown' ? 1 : -1)));
      if (e.shiftKey && anchor) {
        const lo = Math.min(cur, next);
        const hi = Math.max(cur, next);
        setSel(new Set(rows.slice(lo, hi + 1).map((t) => t.id)));
      } else {
        setSel(new Set([rows[next].id]));
        setAnchor(rows[next].id);
      }
      reveal(next);
    } else if (e.key === 'Enter') {
      if (anchor && byId.has(anchor)) {
        e.preventDefault();
        loadFirstEmpty(anchor);
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelected();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSel(new Set(rows.map((t) => t.id)));
    }
  };

  // ── adding files ──
  const addFiles = async (files: File[]) => {
    const list = files.filter(isAudioFile);
    if (!list.length) {
      if (files.length) onError('Those files are not audio the library can use. Try MP3, WAV, FLAC, OGG, M4A or AIFF files.');
      return;
    }
    const failed: string[] = [];
    const added: string[] = [];
    for (let i = 0; i < list.length; i++) {
      setBusy(`Adding ${i + 1} of ${list.length}…`);
      try {
        added.push((await library.addFile(list[i].name, list[i])).id);
      } catch (e) {
        failed.push(`${list[i].name} (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    setBusy(null);
    if (crate && added.length) await guard(library.addToCrate(crate.id, added));
    if (added.length) setSel(new Set(added));
    flash(`Added ${added.length} ${added.length === 1 ? 'track' : 'tracks'}.`);
    if (failed.length) onError(`${failed.length} ${failed.length === 1 ? 'file' : 'files'} could not be added: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
  };

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const rootDrag = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropFiles(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropFiles(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropFiles(false);
      void addFiles(Array.from(e.dataTransfer.files));
    },
  };

  const draggedIds = (e: DragEvent): string[] => {
    try {
      const many = e.dataTransfer.getData(MULTI_TYPE);
      if (many) return JSON.parse(many) as string[];
    } catch {
      /* fall through */
    }
    const one = e.dataTransfer.getData(LIBRARY_DRAG_TYPE);
    return one ? [one] : [];
  };

  const exportBackup = () => {
    const url = URL.createObjectURL(new Blob([library.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'audio-pro-library-backup.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const importBackup = async (f: File) => {
    try {
      const n = await library.importJson(await f.text());
      flash(`Backup applied to ${n} ${n === 1 ? 'track' : 'tracks'} in your library.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const newCrate = async () => {
    try {
      const c = await library.addCrate('New crate');
      setView({ kind: 'crate', id: c.id });
      setRenaming(c.id);
    } catch (e) {
      onError(`The crate could not be made: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const sortBy = (col: Col) => setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));

  const editTrack = editing ? byId.get(editing) ?? null : null;
  const reorderable = !!crate && !sort && !query.trim() && sel.size === 1;
  const selIndex = reorderable && crate ? crate.trackIds.indexOf([...sel][0]) : -1;
  const title = view.kind === 'all' ? 'All tracks' : view.kind === 'recent' ? 'Recently played' : crate?.name ?? '';

  return (
    <div className={cx('ap-lib', dropFiles && 'is-dropping')} {...rootDrag}>
      <aside className="ap-lib-side" aria-label="Library sections">
        <button type="button" className={cx('ap-lib-nav', view.kind === 'all' && 'is-active')} onClick={() => setView({ kind: 'all' })} title="All tracks: everything you have added to the library, kept between sessions.">
          <Library size={13} /> <span>All tracks</span> <em>{tracks.length}</em>
        </button>
        <button type="button" className={cx('ap-lib-nav', view.kind === 'recent' && 'is-active')} onClick={() => setView({ kind: 'recent' })} title="Recently played: the tracks you loaded onto a deck most recently, newest first.">
          <Clock size={13} /> <span>Recently played</span>
        </button>
        <div className="ap-lib-side-head">
          <span>Crates</span>
          <button type="button" className="ap-icon" onClick={() => void newCrate()} aria-label="New crate" title="New crate: makes an empty playlist you can fill by dragging tracks onto it. A crate keeps its tracks in the order you set, so it works as a set list.">
            <FolderPlus size={13} />
          </button>
        </div>
        <div className="ap-lib-crates">
          {crates.map((c) => (
            <div
              key={c.id}
              className={cx('ap-lib-nav', 'ap-lib-crate', view.kind === 'crate' && view.id === c.id && 'is-active', overCrate === c.id && 'is-over')}
              onClick={() => setView({ kind: 'crate', id: c.id })}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(LIBRARY_DRAG_TYPE) || e.dataTransfer.types.includes(MULTI_TYPE)) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  setOverCrate(c.id);
                }
              }}
              onDragLeave={() => setOverCrate((o) => (o === c.id ? null : o))}
              onDrop={(e) => {
                const ids = draggedIds(e);
                setOverCrate(null);
                if (!ids.length) return;
                e.preventDefault();
                e.stopPropagation();
                void guard(library.addToCrate(c.id, ids));
                flash(`Added ${ids.length} ${ids.length === 1 ? 'track' : 'tracks'} to ${c.name}.`);
              }}
              title={`Crate "${c.name}" (${c.trackIds.length} tracks). Click to open it, or drag tracks from the table onto it to add them.`}
            >
              <ListMusic size={13} />
              {renaming === c.id ? (
                <input
                  className="ap-lib-rename"
                  autoFocus
                  defaultValue={c.name}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    void guard(library.renameCrate(c.id, e.currentTarget.value));
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      e.currentTarget.value = c.name;
                      e.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <span onDoubleClick={() => setRenaming(c.id)}>{c.name}</span>
              )}
              <em>{c.trackIds.length}</em>
              <span className="ap-lib-crate-actions">
                <button type="button" className="ap-icon" aria-label={`Rename ${c.name}`} title="Rename this crate (you can also double-click its name)." onClick={(e) => { e.stopPropagation(); setRenaming(c.id); }}>
                  <Pencil size={11} />
                </button>
                <button
                  type="button"
                  className="ap-icon"
                  aria-label={`Delete ${c.name}`}
                  title="Delete this crate. The tracks stay in the library; only the list is removed."
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`Delete the crate "${c.name}"? The tracks stay in your library.`)) void guard(library.removeCrate(c.id));
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </span>
            </div>
          ))}
          {!crates.length && <p className="ap-lib-none">No crates yet. Press the folder button to make one.</p>}
        </div>
      </aside>

      <section className="ap-lib-main">
        <div className="ap-lib-bar">
          <strong className="ap-lib-title" title="The list you are looking at.">{title}</strong>
          <label className="ap-lib-search" title="Search by name, tag, comment, key (like 8A or A minor) or BPM (like 128). Type several words to narrow it down.">
            <Search size={12} />
            <input type="search" placeholder="Search name, tag, key, BPM…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the library" />
            {query && (
              <button type="button" className="ap-icon" aria-label="Clear search" title="Clear the search." onClick={() => setQuery('')}>
                <X size={11} />
              </button>
            )}
          </label>
          <span className="ap-lib-count" title="How many tracks match, out of the ones in this list.">{rows.length} {rows.length === 1 ? 'track' : 'tracks'}</span>
          <span className="ap-spacer" />
          {reorderable && (
            <>
              <button type="button" className="ap-btn" disabled={selIndex <= 0} onClick={() => crate && void guard(library.moveInCrate(crate.id, selIndex, selIndex - 1))} aria-label="Move up in crate" title="Move the selected track one place earlier in this crate's play order.">
                <ArrowUp size={13} />
              </button>
              <button type="button" className="ap-btn" disabled={!crate || selIndex < 0 || selIndex >= crate.trackIds.length - 1} onClick={() => crate && void guard(library.moveInCrate(crate.id, selIndex, selIndex + 1))} aria-label="Move down in crate" title="Move the selected track one place later in this crate's play order.">
                <ArrowDown size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            className="ap-btn"
            disabled={!sel.size}
            onClick={removeSelected}
            aria-label={crate ? 'Remove from crate' : 'Remove from library'}
            title={crate ? 'Remove the selected tracks from this crate. They stay in the library. (Delete key)' : 'Remove the selected tracks from the library, after asking you to confirm. Your original files on disk are not touched. (Delete key)'}
          >
            <Trash2 size={13} />
          </button>
          <button type="button" className="ap-btn ap-text" onClick={() => fileIn.current?.click()} disabled={!!busy} title="Add audio files to the library. Pick as many as you like (or drop them anywhere on this panel). Each is analysed for length, BPM, key and energy, and a copy is saved so it is here next time.">
            <Plus size={13} /> Import
          </button>
          <button type="button" className="ap-btn" onClick={exportBackup} aria-label="Export backup" title="Save a backup file of your crates, cue points, ratings and tags (not the audio itself). Keep it somewhere safe.">
            <Download size={13} />
          </button>
          <button type="button" className="ap-btn" onClick={() => jsonIn.current?.click()} aria-label="Restore backup" title="Restore a backup file: ratings, tags, cues and crates are applied to the tracks you have in the library (matched by their audio, so renamed files still match).">
            <Upload size={13} />
          </button>
          <input ref={fileIn} type="file" accept="audio/*" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void addFiles(f); }} />
          <input ref={jsonIn} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importBackup(f); }} />
        </div>

        <div className="ap-lib-table" ref={scroller} tabIndex={0} role="grid" aria-label={title} onKeyDown={onKey} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
          <div className="ap-lib-row ap-lib-head" role="row">
            {COLS.map((c) => (
              <button key={c.id} type="button" role="columnheader" className={cx('ap-lib-th', `c-${c.id}`, sort?.col === c.id && 'is-sorted')} onClick={() => sortBy(c.id)} title={c.tip}>
                {c.label}
                {sort?.col === c.id && (sort.dir === 1 ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
              </button>
            ))}
            <span className="c-act" />
          </div>
          {rows.length === 0 ? (
            <div className="ap-lib-empty">
              {tracks.length === 0 ? (
                <>
                  <Database size={22} />
                  <p>Your library is empty. Press Import, or drop audio files here, to add tracks. They stay here, with their cue points and tags, every time you open the app.</p>
                </>
              ) : query ? (
                <p>Nothing matches “{query}”.</p>
              ) : view.kind === 'recent' ? (
                <p>Tracks you play from the library show up here.</p>
              ) : (
                <p>This crate is empty. Drag tracks from All tracks onto it.</p>
              )}
            </div>
          ) : (
            <div className="ap-lib-body" style={{ height: rows.length * ROW_H }}>
              {rows.slice(first, last).map((t, i) => {
                const idx = first + i;
                const onDeck = deckLetters(t.id);
                return (
                  <div
                    key={t.id}
                    role="row"
                    aria-selected={sel.has(t.id)}
                    className={cx('ap-lib-row', 'ap-lib-item', sel.has(t.id) && 'is-selected', onDeck.length > 0 && 'is-loaded')}
                    style={{ top: idx * ROW_H, ['--lib-color' as string]: t.color ?? 'transparent' }}
                    draggable
                    onClick={(e) => select(t.id, e)}
                    onDoubleClick={() => loadFirstEmpty(t.id)}
                    onContextMenu={(e: MouseEvent) => { e.preventDefault(); setSel(new Set([t.id])); setAnchor(t.id); setEditing(t.id); }}
                    onDragStart={(e) => {
                      const ids = sel.has(t.id) ? [...sel] : [t.id];
                      if (!sel.has(t.id)) {
                        setSel(new Set([t.id]));
                        setAnchor(t.id);
                      }
                      e.dataTransfer.setData(LIBRARY_DRAG_TYPE, t.id);
                      e.dataTransfer.setData(MULTI_TYPE, JSON.stringify(ids));
                      e.dataTransfer.setData('text/plain', t.name);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    title={`${t.name}\nDouble-click to load it on the first empty deck, or drag it onto a deck. Right-click to edit its tags, comment and colour.${t.comment ? `\n\n${t.comment}` : ''}`}
                  >
                    <span className="c-name">
                      {onDeck.length > 0 && <b className="ap-lib-deck" title={`On deck ${onDeck.join(' and ')} now.`}>{onDeck.join('')}</b>}
                      <span className="ap-lib-name">{t.name}</span>
                    </span>
                    <span className="c-bpm">{t.bpm ? t.bpm.toFixed(t.bpm % 1 ? 1 : 0) : '–'}</span>
                    <span className="c-key">
                      {t.key ? (
                        <b className={cx('ap-lib-key', compat.has(t.key) && 'is-match')} title={`${t.keyName ?? t.key} (Camelot ${t.key}).${compat.has(t.key) ? ' Green: it mixes harmonically with a track playing on a deck (same key, one step either way on the wheel, or the relative major/minor).' : ''}`}>{t.key}</b>
                      ) : '–'}
                    </span>
                    <span className="c-energy" title={t.energy ? `Energy ${t.energy} of 10.` : undefined}>
                      {t.energy ? (
                        <>
                          <i className="ap-lib-ebar"><u style={{ width: `${t.energy * 10}%`, background: `hsl(${130 - t.energy * 12} 70% 50%)` }} /></i>
                          {t.energy}
                        </>
                      ) : '–'}
                    </span>
                    <span className="c-length">{mmss(t.duration)}</span>
                    <span className="c-rating">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={cx('ap-lib-star', (t.rating ?? 0) >= n && 'is-on')}
                          aria-label={`Rate ${n} of 5`}
                          title={(t.rating ?? 0) === n ? `Clear the rating (now ${n} of 5).` : `Rate this track ${n} of 5 stars.`}
                          onClick={(e) => { e.stopPropagation(); void guard(library.update(t.id, { rating: (t.rating ?? 0) === n ? 0 : n })); }}
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          <Star size={11} />
                        </button>
                      ))}
                    </span>
                    <span className="c-tags">{t.tags?.join(', ')}</span>
                    <span className="c-plays">{t.plays || ''}</span>
                    <span className="c-act" onDoubleClick={(e) => e.stopPropagation()}>
                      {Array.from({ length: deckCount }, (_, d) => (
                        <button key={d} type="button" className="ap-lib-load" onClick={(e) => { e.stopPropagation(); onLoad(t.id, d); }} aria-label={`Load on deck ${DECKS[d]}`} title={`Load "${t.name}" on deck ${DECKS[d]}${deckTracks[d] ? ', replacing the track that is there' : ''}. Its tempo, beat grid and key are worked out as it loads.`}>
                          {DECKS[d]}
                        </button>
                      ))}
                      <button type="button" className="ap-lib-load ap-lib-edit" onClick={(e) => { e.stopPropagation(); setEditing(t.id); }} aria-label="Edit details" title="Edit this track's tags, comment, colour, BPM and key.">
                        <Pencil size={10} />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="ap-lib-foot">
          {!library.persistent && <span className="ap-lib-warn" title="This browser is not letting the app keep files (private browsing, or storage is blocked). Everything works, but the library is empty again next time.">Storage is not available here, so this library is forgotten when you close the app.</span>}
          {busy && <span className="ap-lib-busy">{busy}</span>}
          {note && !busy && <span className="ap-lib-note" role="status">{note}</span>}
        </div>

        {editTrack && <TrackEditor key={editTrack.id} track={editTrack} onClose={() => setEditing(null)} onSave={(p) => void guard(library.update(editTrack.id, p))} />}
      </section>
      {dropFiles && <div className="ap-lib-drop">Drop audio files to add them to the library</div>}
    </div>
  );
}

const KEY_CODES = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat();

function TrackEditor({ track, onClose, onSave }: { track: LibraryTrack; onClose: () => void; onSave: (p: Partial<LibraryTrack>) => void }) {
  const [tags, setTags] = useState((track.tags ?? []).join(', '));
  const [comment, setComment] = useState(track.comment ?? '');
  const [color, setColor] = useState<string | null>(track.color ?? null);
  const [bpm, setBpm] = useState(track.bpm ? String(track.bpm) : '');
  const [key, setKey] = useState(track.key ?? '');
  const save = () => {
    const b = parseFloat(bpm);
    onSave({
      tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
      comment: comment.trim(),
      color,
      bpm: b > 0 ? b : null,
      key: key || null,
      keyName: key === track.key ? track.keyName ?? null : null,
    });
    onClose();
  };
  return (
    <div className="ap-lib-pop" role="dialog" aria-label={`Edit ${track.name}`} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="ap-lib-pop-head">
        <strong title={track.name}>{track.name}</strong>
        <button type="button" className="ap-icon" onClick={onClose} aria-label="Close without saving" title="Close without saving your changes."><X size={13} /></button>
      </div>
      <label title="Your own labels, separated by commas (like warm-up, vocal, peak time). Search finds them.">
        Tags
        <input value={tags} autoFocus onChange={(e) => setTags(e.target.value)} placeholder="warm-up, vocal, peak time" />
      </label>
      <label title="A note to yourself about this track (when to play it, what mixes well). Search finds words in it.">
        Comment
        <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="ap-lib-pop-pair">
        <label title="Tempo in beats per minute. The analysis fills this in; fix it here if it guessed double or half the real tempo.">
          BPM
          <input type="number" min={20} max={300} step={0.01} value={bpm} onChange={(e) => setBpm(e.target.value)} />
        </label>
        <label title="Musical key as a Camelot code. Tracks whose keys are next to each other on the wheel (or the same number with A and B) mix without clashing.">
          Key
          <select value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">Unknown</option>
            {KEY_CODES.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
      </div>
      <div className="ap-lib-swatches" title="A colour mark for the row, to group tracks by mood or role. It shows as a stripe at the left of the row.">
        <button type="button" className={cx('ap-lib-swatch', !color && 'is-on')} onClick={() => setColor(null)} aria-label="No colour" title="No colour mark.">–</button>
        {COLORS.map((c) => (
          <button key={c} type="button" className={cx('ap-lib-swatch', color === c && 'is-on')} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Colour ${c}`} title="Mark this track with this colour." />
        ))}
      </div>
      <div className="ap-lib-pop-foot">
        <button type="button" className="ap-btn ap-text" onClick={onClose} title="Close without saving your changes.">Cancel</button>
        <button type="button" className="ap-btn ap-primary" onClick={save} title="Save these details with the track.">Save</button>
      </div>
    </div>
  );
}
