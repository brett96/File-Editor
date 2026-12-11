/**
 * Audio Pro ▸ Multitrack: arrange regions of the session's files on tracks and mix them on a
 * console (trim, low cut, 3-band EQ, one-knob compressor, reverb and delay sends, pan, fader,
 * meters, master limiter), then bounce the mix to a new file. Non-destructive: clips point into
 * the files, so trims and moves never change the audio itself.
 */
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Copy, Download, Magnet, SlidersVertical, Pause, Play, Plus, Redo2, Scissors, SkipBack, Trash2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { cx } from '../components';
import { columnPeaks } from '../../core/audio/analysis';
import { frames } from '../../core/audio/edit';
import { bounceSession, buildMultitrack, clipEnd, mtId, newSession, newTrack, sessionDuration, splitClip, type MixGraph, type MtClip, type MtSession, type MtTrack } from '../../core/audio/multitrack';
import { Fader, Knob, Meter, useFrame, type MeterHandle } from './controls';
import { analyserPeakDb, dbText, formatClock, useStore, type AudioFile, type AudioOut, type AudioStore } from './store';

const LANE_H = 76;
const HEAD_W = 168;
const RULER_H = 24;

const dbFmt = (v: number) => `${dbText(v)} dB`;
const panFmt = (v: number) => (Math.abs(v) < 0.01 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);
const hzFmt = (v: number) => (v < 21 ? 'Off' : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
const pctFmt = (v: number) => `${Math.round(v * 100)}%`;

type DragState =
  | { kind: 'move'; clipId: string; fromTrack: string; x0: number; y0: number; start0: number; moved: boolean; before: MtSession }
  | { kind: 'trim-l' | 'trim-r' | 'fade-in' | 'fade-out'; clipId: string; trackId: string; x0: number; c0: MtClip; before: MtSession; moved: boolean };

export function MultitrackView({ store, out, onError, onInfo, active, registerStop }: {
  store: AudioStore;
  out: AudioOut;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  active: boolean;
  registerStop: (fn: () => void) => () => void;
}) {
  const version = useStore(store);
  const [s, setS] = useState<MtSession>(newSession);
  const [past, setPast] = useState<MtSession[]>([]);
  const [future, setFuture] = useState<MtSession[]>([]);
  const [pps, setPps] = useState(40);
  const [scroll, setScroll] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [showMixer, setShowMixer] = useState(true);
  const graph = useRef<{ g: MixGraph; t0: number; from: number; key: string } | null>(null);
  const meters = useRef(new Map<string, MeterHandle | null>());
  const scratch = useMemo(() => new Float32Array(1024), []);
  const masterScratch = useMemo(() => new Float32Array(2048), []);
  const lanesRef = useRef<HTMLDivElement>(null);
  const [laneW, setLaneW] = useState(800);
  const sRef = useRef(s);
  sRef.current = s;

  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLaneW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ── history: the session is small (no audio), so whole snapshots are fine ──
  const commit = (next: MtSession, before: MtSession = s) => {
    setPast((p) => [...p.slice(-199), before]);
    setFuture([]);
    setS(next);
  };
  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    setPast(past.slice(0, -1));
    setFuture([s, ...future]);
    setS(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, s]);
    setS(next);
  };
  const updTrack = (id: string, patch: Partial<MtTrack>, record = false) => {
    const next = { ...s, tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
    if (record) commit(next);
    else setS(next);
  };

  // ── playback ──
  const beat = 60 / s.bpm;
  const snapT = (t: number, free = false) => (s.snap && !free ? Math.round(t / beat) * beat : t);
  const fileOf = (id: string): AudioFile | null => store.file(id);
  const buffers = () => {
    const m = new Map<string, AudioBuffer>();
    for (const t of s.tracks) for (const c of t.clips) {
      const f = fileOf(c.fileId);
      if (f && !m.has(f.id)) m.set(f.id, store.buffer(f));
    }
    return m;
  };
  // what needs a rebuild of the graph (clips, files, effect settings) — faders do not
  const structKey = JSON.stringify([s.tracks.map((t) => [t.id, t.clips]), s.bpm, s.delayBeats, s.delayFeedback, s.reverbDecay, s.limiter, store.files.map((f) => f.rev)]);

  const now = () => {
    const p = graph.current;
    return p && out.created ? p.from + (out.ctx.currentTime - p.t0) : playhead;
  };
  const stop = () => {
    const p = graph.current;
    if (p) {
      setPlayhead(Math.max(0, now()));
      p.g.stop();
    }
    graph.current = null;
    setPlaying(false);
    meters.current.forEach((m) => m?.set(-Infinity));
  };
  const start = (from: number) => {
    graph.current?.g.stop();
    const ctx = out.ctx;
    const t0 = ctx.currentTime + 0.05;
    const g = buildMultitrack(ctx, s, buffers(), from, t0, ctx.destination, true);
    graph.current = { g, t0, from, key: structKey };
    setPlaying(true);
  };
  const toggle = () => (playing ? stop() : start(playhead >= sessionDuration(s) ? 0 : playhead));
  useEffect(() => registerStop(stop));
  useEffect(() => () => graph.current?.g.stop(), []);
  // live mix changes; structural changes restart from where it is
  useEffect(() => {
    const p = graph.current;
    if (!p) return;
    if (p.key !== structKey) start(Math.max(0, now()));
    else p.g.update(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);

  const clockRef = useRef<HTMLSpanElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  useFrame(playing && active, () => {
    const p = graph.current;
    if (!p) return;
    const t = now();
    if (t > sessionDuration(s) + 2) {
      stop();
      setPlayhead(0);
      return;
    }
    if (clockRef.current) clockRef.current.textContent = formatClock(Math.max(0, t), 2);
    if (headRef.current) headRef.current.style.transform = `translateX(${(t - scroll) * pps}px)`;
    for (const t2 of s.tracks) {
      const an = p.g.meters.get(t2.id);
      if (an) meters.current.get(t2.id)?.set(analyserPeakDb(an, scratch as Float32Array<ArrayBuffer>));
    }
    meters.current.get('master')?.set(analyserPeakDb(p.g.master, masterScratch as Float32Array<ArrayBuffer>));
    // follow the playhead
    const x = (t - scroll) * pps;
    if (x > laneW * 0.9) setScroll(t - (laneW * 0.1) / pps);
  });

  // ── editing ──
  const findClip = (id: string | null): { t: MtTrack; c: MtClip } | null => {
    for (const t of s.tracks) for (const c of t.clips) if (c.id === id) return { t, c };
    return null;
  };
  const addClip = (trackId: string, file: AudioFile, at: number) => {
    const len = frames(file.data) / file.data.sampleRate;
    const c: MtClip = { id: mtId('c'), fileId: file.id, start: Math.max(0, snapT(at)), offset: 0, length: len, gainDb: 0, fadeIn: 0, fadeOut: 0 };
    commit({ ...s, tracks: s.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, c] } : t)) });
    setSel(c.id);
    // a first file sets the session tempo from its analysis
    if (!s.tracks.some((t) => t.clips.length) && file.tempo) setS((cur) => ({ ...cur, bpm: Math.round(file.tempo!.bpm * 100) / 100 }));
  };
  const split = () => {
    const at = playing ? now() : playhead;
    let changed = false;
    const tracks = s.tracks.map((t) => {
      const hit = t.clips.find((c) => (sel ? c.id === sel : true) && c.start < at && clipEnd(c) > at);
      if (!hit) return t;
      changed = true;
      return splitClip(t, hit.id, at);
    });
    if (changed) commit({ ...s, tracks });
  };
  const del = () => {
    if (!sel) return;
    commit({ ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== sel) })) });
    setSel(null);
  };
  const duplicate = () => {
    const hit = findClip(sel);
    if (!hit) return;
    const c: MtClip = { ...hit.c, id: mtId('c'), start: clipEnd(hit.c) };
    commit({ ...s, tracks: s.tracks.map((t) => (t.id === hit.t.id ? { ...t, clips: [...t.clips, c] } : t)) });
    setSel(c.id);
  };
  const addTrack = () => commit({ ...s, tracks: [...s.tracks, newTrack(s.tracks.length)] });

  // Files asks before removing a file the arrangement uses …
  useEffect(
    () =>
      store.registerUsage((id) => {
        const n = sRef.current.tracks.reduce((a, t) => a + t.clips.filter((c) => c.fileId === id).length, 0);
        return n ? `It is used by ${n} clip${n > 1 ? 's' : ''} in the multitrack: ${n > 1 ? 'they' : 'it'} will be removed.` : null;
      }),
    [store],
  );
  // … and when it is gone its clips go too (from the undo history as well: nothing can bring back a clip of a missing file)
  useEffect(() => {
    const gone = (c: MtClip) => !store.file(c.fileId);
    const has = (x: MtSession) => x.tracks.some((t) => t.clips.some(gone));
    const strip = (x: MtSession): MtSession => (has(x) ? { ...x, tracks: x.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !gone(c)) })) } : x);
    if (has(s)) setS(strip(s));
    if (past.some(has)) setPast(past.map(strip));
    if (future.some(has)) setFuture(future.map(strip));
    const picked = findClip(sel);
    if (picked && gone(picked.c)) setSel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
  const removeTrack = (id: string) => {
    const t = s.tracks.find((x) => x.id === id);
    if (t?.clips.length && !window.confirm(`Remove ${t.name} and its ${t.clips.length} clips?`)) return;
    commit({ ...s, tracks: s.tracks.filter((x) => x.id !== id) });
  };

  const bounce = async () => {
    stop();
    setBusy('Bouncing the mix…');
    await new Promise((r) => setTimeout(r, 16));
    try {
      const rate = Math.max(44100, ...s.tracks.flatMap((t) => t.clips.map((c) => fileOf(c.fileId)?.data.sampleRate ?? 0)));
      const data = await bounceSession(s, buffers(), Math.min(rate, 96000));
      const f = store.add('Mixdown.wav', data, { activate: false, dirty: true });
      if (s.bpm) f.tempo = { bpm: s.bpm, firstBeat: 0, confidence: 1 };
      onInfo(`Bounced to ${f.name} in Files: edit it in Edit, or export it with Save as.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Bounce failed.');
    } finally {
      setBusy(null);
    }
  };

  // ── pointer: clips ──
  const drag = useRef<DragState | null>(null);
  const timeAt = (clientX: number) => {
    const r = lanesRef.current!.getBoundingClientRect();
    return scroll + (clientX - r.left) / pps;
  };
  const trackAt = (clientY: number): MtTrack | null => {
    const r = lanesRef.current!.getBoundingClientRect();
    const i = Math.floor((clientY - r.top - RULER_H) / LANE_H);
    return s.tracks[i] ?? null;
  };
  const onClipDown = (e: RPointerEvent<HTMLElement>, t: MtTrack, c: MtClip, part: 'body' | 'trim-l' | 'trim-r' | 'fade-in' | 'fade-out') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSel(c.id);
    if (part === 'body') drag.current = { kind: 'move', clipId: c.id, fromTrack: t.id, x0: e.clientX, y0: e.clientY, start0: c.start, moved: false, before: s };
    else drag.current = { kind: part, clipId: c.id, trackId: t.id, x0: e.clientX, c0: c, before: s, moved: false };
  };
  const onClipMove = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dt = (e.clientX - d.x0) / pps;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3 && (d.kind !== 'move' || Math.abs(e.clientY - d.y0) < 3)) return;
    d.moved = true;
    const cur = sRef.current;
    const free = e.altKey;
    if (d.kind === 'move') {
      const target = trackAt(e.clientY) ?? cur.tracks.find((t) => t.id === d.fromTrack)!;
      let clip: MtClip | null = null;
      const stripped = cur.tracks.map((t) => {
        const c = t.clips.find((x) => x.id === d.clipId);
        if (c) clip = c;
        return c ? { ...t, clips: t.clips.filter((x) => x.id !== d.clipId) } : t;
      });
      if (!clip) return;
      const moved: MtClip = { ...(clip as MtClip), start: Math.max(0, snapT(d.start0 + dt, free)) };
      setS({ ...cur, tracks: stripped.map((t) => (t.id === target.id ? { ...t, clips: [...t.clips, moved] } : t)) });
      return;
    }
    const c0 = d.c0;
    const f = fileOf(c0.fileId);
    const fileLen = f ? frames(f.data) / f.data.sampleRate : c0.offset + c0.length;
    let c: MtClip = c0;
    if (d.kind === 'trim-l') {
      const start = Math.min(clipEnd(c0) - 0.05, Math.max(c0.start - c0.offset, snapT(c0.start + dt, free)));
      const delta = start - c0.start;
      c = { ...c0, start: Math.max(0, start), offset: c0.offset + delta, length: c0.length - delta };
    } else if (d.kind === 'trim-r') {
      const end = Math.max(c0.start + 0.05, Math.min(c0.start + fileLen - c0.offset, snapT(clipEnd(c0) + dt, free)));
      c = { ...c0, length: end - c0.start };
    } else if (d.kind === 'fade-in') c = { ...c0, fadeIn: Math.max(0, Math.min(c0.length - c0.fadeOut, c0.fadeIn + dt)) };
    else c = { ...c0, fadeOut: Math.max(0, Math.min(c0.length - c0.fadeIn, c0.fadeOut - dt)) };
    setS({ ...cur, tracks: cur.tracks.map((t) => (t.id === d.trackId ? { ...t, clips: t.clips.map((x) => (x.id === c.id ? c : x)) } : t)) });
  };
  const onClipUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      setPast((p) => [...p.slice(-199), d.before]);
      setFuture([]);
    }
  };

  const onLaneDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = Math.max(0, timeAt(e.clientX));
    setSel(null);
    setPlayhead(t);
    if (playing) start(t);
  };
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const at = timeAt(e.clientX);
      const next = Math.max(2, Math.min(2000, pps * (e.deltaY > 0 ? 0.8 : 1.25)));
      setPps(next);
      setScroll(Math.max(0, at - (at - scroll) * (pps / next)));
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) setScroll((v) => Math.max(0, v + (e.deltaX || e.deltaY) / pps));
    else return;
  };
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) e.preventDefault();
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  const onDropFile = (e: React.DragEvent, t: MtTrack | null) => {
    const id = e.dataTransfer.getData('application/x-audio-pro-file');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const f = fileOf(id);
    if (!f) return;
    let track = t;
    if (!track) {
      track = newTrack(s.tracks.length);
      const at = Math.max(0, snapT(timeAt(e.clientX)));
      const c: MtClip = { id: mtId('c'), fileId: f.id, start: at, offset: 0, length: frames(f.data) / f.data.sampleRate, gainDb: 0, fadeIn: 0, fadeOut: 0 };
      commit({ ...s, tracks: [...s.tracks, { ...track, name: f.name.replace(/\.[^.]+$/, ''), clips: [c] }] });
      return;
    }
    addClip(track.id, f, timeAt(e.clientX));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea, [role="slider"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    let handled = true;
    if (k === ' ') toggle();
    else if (mod && k === 'z' && !e.shiftKey) undo();
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
    else if (mod && k === 'd') duplicate();
    else if (k === 's' && !mod) split();
    else if (k === 'delete' || k === 'backspace') del();
    else if (k === 'home') {
      setPlayhead(0);
      setScroll(0);
      if (playing) start(0);
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // ── ruler ──
  const visible = laneW / pps;
  const barSec = beat * s.beatsPerBar;
  const barStep = Math.max(1, Math.pow(2, Math.ceil(Math.log2(70 / (barSec * pps)))));
  const bars: number[] = [];
  for (let b = Math.floor(scroll / barSec / barStep) * barStep; b * barSec <= scroll + visible; b += barStep) bars.push(b);
  const selected = findClip(sel);
  const total = Math.max(sessionDuration(s) + 30, scroll + visible);

  return (
    <div className="ap-mt" tabIndex={0} onKeyDown={onKey} data-file-drop>
      <div className="ap-toolbar">
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => {
            setPlayhead(0);
            setScroll(0);
            if (playing) start(0);
          }} title="To start (Home)">
            <SkipBack size={15} />
          </button>
          <button type="button" className={cx('ap-btn', 'ap-play', playing && 'is-on')} onClick={toggle} title="Play / stop (Space)">
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
        </div>
        <div className="ap-clock">
          <span ref={clockRef}>{formatClock(playhead, 2)}</span>
          <small>
            Bar {Math.floor(playhead / barSec) + 1}.{Math.floor((playhead % barSec) / beat) + 1}
          </small>
        </div>
        <label className="ap-inline-field" title="Session tempo (the grid, snapping, the delay time)">
          <input type="number" min={30} max={300} step={0.01} value={s.bpm} onChange={(e) => {
            const v = Number(e.target.value);
            if (v >= 30 && v <= 300) setS({ ...s, bpm: v });
          }} />
          BPM
        </label>
        <label className="ap-inline-field" title="Beats per bar">
          <select value={s.beatsPerBar} onChange={(e) => setS({ ...s, beatsPerBar: Number(e.target.value) })}>
            {[2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}/4</option>)}
          </select>
        </label>
        <button type="button" className={cx('ap-btn', s.snap && 'is-on')} aria-pressed={s.snap} onClick={() => setS({ ...s, snap: !s.snap })} title="Snap to beats (hold Alt while dragging to move freely)">
          <Magnet size={15} />
        </button>
        <div className="ap-group">
          <button type="button" className="ap-btn" disabled={!past.length} onClick={undo} title="Undo (Ctrl+Z)">
            <Undo2 size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!future.length} onClick={redo} title="Redo (Ctrl+Y)">
            <Redo2 size={15} />
          </button>
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={split} title="Split at the playhead (S): the selected clip, or every clip under it">
            <Scissors size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selected} onClick={duplicate} title="Duplicate the clip after itself (Ctrl+D)">
            <Copy size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selected} onClick={del} title="Delete the clip (Del)">
            <Trash2 size={15} />
          </button>
        </div>
        {selected && (
          <div className="ap-clip-props">
            <label className="ap-inline-field" title="Clip gain">
              Gain
              <input type="number" step={0.5} min={-48} max={24} value={selected.c.gainDb} onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) setS({ ...s, tracks: s.tracks.map((t) => (t.id === selected.t.id ? { ...t, clips: t.clips.map((c) => (c.id === selected.c.id ? { ...c, gainDb: Math.max(-48, Math.min(24, v)) } : c)) } : t)) });
              }} />
              dB
            </label>
          </div>
        )}
        <span className="ap-spacer" />
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => setPps((v) => Math.max(2, v / 1.5))} title="Zoom out (Ctrl+wheel)">
            <ZoomOut size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={() => setPps((v) => Math.min(2000, v * 1.5))} title="Zoom in">
            <ZoomIn size={15} />
          </button>
        </div>
        <button type="button" className={cx('ap-btn', showMixer && 'is-on')} aria-pressed={showMixer} onClick={() => setShowMixer((v) => !v)} title="Show or hide the mixer">
          <SlidersVertical size={15} />
        </button>
        <button type="button" className="ap-btn ap-primary" disabled={!!busy} onClick={() => void bounce()} title="Render the mix (with effects and the limiter) to a new file in Files">
          <Download size={14} /> {busy ?? 'Bounce'}
        </button>
      </div>

      <div className="ap-mt-arrange">
        <div className="ap-mt-heads" style={{ width: HEAD_W }}>
          <div className="ap-mt-ruler-pad" style={{ height: RULER_H }} />
          {s.tracks.map((t) => (
            <div key={t.id} className="ap-mt-head" style={{ height: LANE_H, borderLeftColor: t.color }}>
              <input className="ap-mt-name" value={t.name} aria-label="Track name" onChange={(e) => updTrack(t.id, { name: e.target.value })} />
              <div className="ap-mt-head-btns">
                <button type="button" className={cx('ap-ms', t.mute && 'is-mute')} aria-pressed={t.mute} onClick={() => updTrack(t.id, { mute: !t.mute })} title="Mute">M</button>
                <button type="button" className={cx('ap-ms', t.solo && 'is-solo')} aria-pressed={t.solo} onClick={() => updTrack(t.id, { solo: !t.solo })} title="Solo">S</button>
                <button type="button" className="ap-icon" aria-label={`Remove ${t.name}`} onClick={() => removeTrack(t.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
          <button type="button" className="ap-btn ap-text ap-mt-add" onClick={addTrack}>
            <Plus size={13} /> Track
          </button>
        </div>
        <div
          className="ap-mt-lanes"
          ref={lanesRef}
          onWheel={onWheel}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-audio-pro-file')) e.preventDefault();
          }}
          onDrop={(e) => onDropFile(e, trackAt(e.clientY))}
        >
          <div className="ap-mt-ruler" style={{ height: RULER_H }} onPointerDown={onLaneDown}>
            {bars.map((b) => (
              <span key={b} className="ap-mt-bar" style={{ left: (b * barSec - scroll) * pps }}>
                {b + 1}
              </span>
            ))}
          </div>
          {s.tracks.map((t) => (
            <div key={t.id} className={cx('ap-mt-lane', (t.mute || (s.tracks.some((x) => x.solo) && !t.solo)) && 'is-muted')} style={{ height: LANE_H }} onPointerDown={onLaneDown}>
              {pps * beat >= 8 && <div className="ap-mt-grid" style={{ backgroundSize: `${beat * pps}px 100%`, backgroundPositionX: -scroll * pps }} />}
              {t.clips.map((c) => {
                const x = (c.start - scroll) * pps;
                const w = c.length * pps;
                if (x > laneW || x + w < 0) return null;
                const f = fileOf(c.fileId);
                return (
                  <div
                    key={c.id}
                    className={cx('ap-clip', sel === c.id && 'is-selected', !f && 'is-missing')}
                    style={{ left: x, width: Math.max(4, w), background: `${t.color}33`, borderColor: t.color }}
                    onPointerDown={(e) => onClipDown(e, t, c, 'body')}
                    onPointerMove={onClipMove}
                    onPointerUp={onClipUp}
                    title={f ? `${f.name} · ${formatClock(c.length, 2)}` : 'Missing file'}
                  >
                    {f && <ClipWave file={f} levels={store.pyramid(f)} offset={c.offset} length={c.length} width={Math.min(4000, Math.max(4, Math.round(w)))} height={LANE_H - 18} color={t.color} />}
                    <span className="ap-clip-name">{f?.name ?? 'Missing file'}{c.gainDb ? ` · ${dbText(c.gainDb)} dB` : ''}</span>
                    {c.fadeIn > 0 && <svg className="ap-fade" style={{ left: 0, width: c.fadeIn * pps }} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 10 L10 0 L0 0 Z" /></svg>}
                    {c.fadeOut > 0 && <svg className="ap-fade" style={{ right: 0, width: c.fadeOut * pps }} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0 L10 10 L10 0 Z" /></svg>}
                    <span className="ap-trim ap-trim-l" onPointerDown={(e) => onClipDown(e, t, c, 'trim-l')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Trim the start" />
                    <span className="ap-trim ap-trim-r" onPointerDown={(e) => onClipDown(e, t, c, 'trim-r')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Trim the end" />
                    <span className="ap-fade-h ap-fade-h-l" style={{ left: c.fadeIn * pps - 5 }} onPointerDown={(e) => onClipDown(e, t, c, 'fade-in')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Fade in" />
                    <span className="ap-fade-h ap-fade-h-r" style={{ right: c.fadeOut * pps - 5 }} onPointerDown={(e) => onClipDown(e, t, c, 'fade-out')} onPointerMove={onClipMove} onPointerUp={onClipUp} title="Fade out" />
                  </div>
                );
              })}
            </div>
          ))}
          <div className="ap-mt-drop-lane" style={{ height: LANE_H }}>
            {s.tracks.every((t) => !t.clips.length) ? 'Drag files from the Files list onto a track' : 'Drop here for a new track'}
          </div>
          <div ref={headRef} className="ap-mt-playhead" style={{ transform: `translateX(${(playhead - scroll) * pps}px)` }} />
        </div>
      </div>
      <div className="ap-mt-scrollrow" style={{ paddingLeft: HEAD_W }}>
        <input
          type="range"
          className="ap-mt-scroll"
          min={0}
          max={Math.max(0, total - visible)}
          step={0.01}
          value={scroll}
          aria-label="Scroll the timeline"
          onChange={(e) => setScroll(Number(e.target.value))}
        />
      </div>

      <div className="ap-console" aria-label="Mixer" hidden={!showMixer}>
        {s.tracks.map((t) => (
          <div key={t.id} className="ap-strip" style={{ borderTopColor: t.color }}>
            <span className="ap-strip-name" title={t.name}>{t.name}</span>
            <div className="ap-strip-knobs">
              <Knob label="Trim" value={t.trimDb} min={-24} max={24} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { trimDb: v })} format={dbFmt} size={28} />
              <Knob label="Low cut" value={Math.max(20, t.lowCut)} min={20} max={500} reset={20} log onChange={(v) => updTrack(t.id, { lowCut: v <= 21 ? 0 : v })} format={hzFmt} size={28} />
              <Knob label="High" value={t.eqHigh} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqHigh: v })} format={dbFmt} size={28} color="#5ee6d0" />
              <Knob label="Mid" value={t.eqMid} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqMid: v })} format={dbFmt} size={28} color="#5ee6d0" />
              <Knob label="Low" value={t.eqLow} min={-15} max={15} reset={0} step={0.1} bipolar onChange={(v) => updTrack(t.id, { eqLow: v })} format={dbFmt} size={28} color="#5ee6d0" />
              <Knob label="Comp" value={t.comp} min={0} max={100} reset={0} step={1} onChange={(v) => updTrack(t.id, { comp: v })} format={(v) => `${Math.round(v)}`} size={28} color="#ffd166" />
              <Knob label="Reverb" value={t.reverb} min={0} max={1} reset={0} step={0.01} onChange={(v) => updTrack(t.id, { reverb: v })} format={pctFmt} size={28} color="#c792ea" />
              <Knob label="Delay" value={t.delay} min={0} max={1} reset={0} step={0.01} onChange={(v) => updTrack(t.id, { delay: v })} format={pctFmt} size={28} color="#c792ea" />
              <Knob label="Pan" value={t.pan} min={-1} max={1} reset={0} step={0.01} bipolar onChange={(v) => updTrack(t.id, { pan: v })} format={panFmt} size={28} />
            </div>
            <div className="ap-strip-fader">
              <Fader label={`${t.name} volume`} value={t.volumeDb} min={-60} max={12} reset={0} step={0.1} onChange={(v) => updTrack(t.id, { volumeDb: v })} format={dbFmt} length={96} ticks={[0, -12, -24]} />
              <Meter height={96} handle={(h) => meters.current.set(t.id, h)} label={`${t.name} level`} />
            </div>
            <span className="ap-strip-db">{dbText(t.volumeDb)}</span>
            <div className="ap-mt-head-btns">
              <button type="button" className={cx('ap-ms', t.mute && 'is-mute')} onClick={() => updTrack(t.id, { mute: !t.mute })}>M</button>
              <button type="button" className={cx('ap-ms', t.solo && 'is-solo')} onClick={() => updTrack(t.id, { solo: !t.solo })}>S</button>
              <button type="button" className="ap-icon" aria-label={`Remove ${t.name}`} title="Remove this track" onClick={() => removeTrack(t.id)}>
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
        <div className="ap-strip ap-master">
          <span className="ap-strip-name">Master</span>
          <div className="ap-strip-knobs">
            <Knob label="Rev size" value={s.reverbDecay} min={0.3} max={8} reset={2.2} step={0.1} onChange={(v) => setS({ ...s, reverbDecay: v })} format={(v) => `${v.toFixed(1)} s`} size={28} color="#c792ea" />
            <Knob label="Dly time" value={s.delayBeats} min={0.25} max={2} reset={0.75} step={0.25} onChange={(v) => setS({ ...s, delayBeats: v })} format={(v) => `${v} beat`} size={28} color="#c792ea" />
            <Knob label="Feedback" value={s.delayFeedback} min={0} max={90} reset={35} step={1} onChange={(v) => setS({ ...s, delayFeedback: v })} format={(v) => `${Math.round(v)}%`} size={28} color="#c792ea" />
          </div>
          <label className="ap-check">
            <input type="checkbox" checked={s.limiter} onChange={(e) => setS({ ...s, limiter: e.target.checked })} /> Limiter −1 dB
          </label>
          <div className="ap-strip-fader">
            <Fader label="Master volume" value={s.masterDb} min={-60} max={12} reset={0} step={0.1} onChange={(v) => setS({ ...s, masterDb: v })} format={dbFmt} length={96} ticks={[0, -12, -24]} />
            <Meter height={96} handle={(h) => meters.current.set('master', h)} label="Master level" />
          </div>
          <span className="ap-strip-db">{dbText(s.masterDb)}</span>
        </div>
      </div>
    </div>
  );
}

/** A clip's waveform (drawn when the clip's region, size or audio changes). */
const ClipWave = memo(function ClipWave({ file, levels, offset, length, width, height, color }: { file: AudioFile; levels: ReturnType<AudioStore['pyramid']>; offset: number; length: number; width: number; height: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    cv.width = width;
    cv.height = height;
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, width, height);
    const sr = file.data.sampleRate;
    const spp = (length * sr) / width;
    const mn = new Float32Array(width);
    const mx = new Float32Array(width);
    const lo = new Float32Array(width);
    const hi = new Float32Array(width);
    file.data.channels.forEach((ch, c) => {
      if (spp >= 1) columnPeaks(ch, levels[c], offset * sr, spp, width, mn, mx);
      else for (let x = 0; x < width; x++) mn[x] = mx[x] = ch[Math.floor(offset * sr + x * spp)] ?? 0;
      for (let x = 0; x < width; x++) {
        lo[x] = Math.min(lo[x], mn[x]);
        hi[x] = Math.max(hi[x], mx[x]);
      }
    });
    g.fillStyle = color;
    const mid = height / 2;
    for (let x = 0; x < width; x++) {
      const y0 = mid - Math.min(1, hi[x]) * (mid - 1);
      const y1 = mid - Math.max(-1, lo[x]) * (mid - 1);
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, levels, offset, length, width, height, color]);
  return <canvas ref={ref} className="ap-clip-wave" style={{ height }} />;
});
