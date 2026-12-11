/**
 * Audio Pro ▸ DJ: two decks and a mixer, laid out like a two-channel controller.
 *
 * Decks: scrolling three-band waveform with beat grid, overview, jog wheel (scratch in the
 * centre, pitch bend on the rim), tempo fader (±8 / 16 / 50 %), key lock, sync (tempo + beat
 * phase, then follows the other deck), CDJ-style cue, four hot cues, beat loops, quantize.
 * Mixer: trim, 3-band isolator EQ with kills, filter, beat FX (echo / reverb), channel faders,
 * crossfader curves, headphone cue (split), master limiter and meters, and a mix recorder whose
 * takes land in Files. Below them, a beat player and eight sample pads (DjSampler) in time with
 * the decks. A track can be ejected from its deck; removing it from Files ejects it too.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Circle, Eject, Headphones, Link2, Lock, Pause, Play, Square } from 'lucide-react';
import { cx } from '../components';
import { compatibleKeys, keyOf, type KeyResult } from '../../core/audio/analysis';
import { frames } from '../../core/audio/edit';
import { analyzeAudio } from './analyze';
import { DjMixer, EQ_KILL_DB, toRate, type FxKind, type XfCurve } from './dj-engine';
import { Fader, Knob, Meter, useFrame, type MeterHandle } from './controls';
import { analyserPeakDb, dbText, formatClock, useStore, type AudioOut, type AudioStore } from './store';
import { DjSampler, type SamplerDeck } from './DjSampler';
import type { AudioView } from './AudioWorkstation';

type Bands = { data: Float32Array; buckets: number; bucketSec: number };

interface DeckState {
  fileId: string | null;
  name: string;
  /** track length in frames at the output rate */
  length: number;
  bpm: number | null;
  firstBeat: number;
  key: KeyResult | null;
  bands: Bands | null;
  /** 1 = original speed */
  tempo: number;
  range: number;
  keylock: boolean;
  sync: boolean;
  cue: number;
  hot: (number | null)[];
  loop: { start: number; end: number; beats: number } | null;
  playing: boolean;
  loading: boolean;
  trim: number;
  eq: [number, number, number];
  filter: number;
  fx: FxKind;
  fxAmount: number;
  fxBeats: number;
  fader: number;
  pfl: boolean;
}

const blankDeck = (): DeckState => ({
  fileId: null,
  name: '',
  length: 0,
  bpm: null,
  firstBeat: 0,
  key: null,
  bands: null,
  tempo: 1,
  range: 8,
  keylock: true,
  sync: false,
  cue: 0,
  hot: [null, null, null, null],
  loop: null,
  playing: false,
  loading: false,
  trim: 0,
  eq: [0, 0, 0],
  filter: 0,
  fx: 'off',
  fxAmount: 0.35,
  fxBeats: 0.75,
  fader: 0.85,
  pfl: false,
});

/** The mixer settings stay on a deck when its track changes; the track's own state does not. */
const keepMixer = (d: DeckState): Partial<DeckState> => ({
  trim: d.trim,
  eq: d.eq,
  filter: d.filter,
  fx: d.fx,
  fxAmount: d.fxAmount,
  fxBeats: d.fxBeats,
  fader: d.fader,
  pfl: d.pfl,
  keylock: d.keylock,
  range: d.range,
});

/** The key as it is heard: without key lock the tempo fader moves it too. */
const heardKey = (d: DeckState): KeyResult | null => {
  if (!d.key) return null;
  const shift = d.keylock ? 0 : Math.round(12 * Math.log2(d.tempo));
  return shift ? keyOf(d.key.tonic + shift, d.key.mode) : d.key;
};

const HOT_COLORS = ['#ff5d5d', '#ffb347', '#4fd18b', '#5aa9ff'];
const LOOP_BEATS = [1, 2, 4, 8, 16];
const bandCache = new Map<string, Bands>();
const eqFmt = (v: number) => (v <= EQ_KILL_DB ? 'Kill' : `${dbText(v)} dB`);
const filterFmt = (v: number) => (Math.abs(v) < 0.03 ? 'Off' : v < 0 ? `LP ${Math.round(-v * 100)}` : `HP ${Math.round(v * 100)}`);

export function DjView({ store, out, onError, onInfo, active, registerStop, showView }: {
  store: AudioStore;
  out: AudioOut;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  active: boolean;
  registerStop: (fn: () => void) => () => void;
  showView: (v: AudioView) => void;
}) {
  const version = useStore(store);
  const [mixer, setMixer] = useState<DjMixer | null>(null);
  const [decks, setDecks] = useState<[DeckState, DeckState]>(() => [blankDeck(), blankDeck()]);
  const decksRef = useRef(decks);
  decksRef.current = decks;
  const [xf, setXf] = useState(0);
  const [curve, setCurve] = useState<XfCurve>('smooth');
  const [masterDb, setMasterDb] = useState(0);
  const [splitCue, setSplitCue] = useState(false);
  const [quantize, setQuantize] = useState(true);
  const [zoomSec, setZoomSec] = useState(8);
  const [recording, setRecording] = useState<number | null>(null);
  const meters = useRef<(MeterHandle | null)[]>([null, null, null, null]);
  const scratch = useMemo(() => new Float32Array(1024), []);
  const padKeys = useRef<((key: string) => boolean) | null>(null);
  /** per deck: a load or eject since an eject's delayed unload was scheduled cancels it */
  const deckSeq = useRef([0, 0]);

  // ── the engine ──
  useEffect(() => {
    let dead = false;
    let m: DjMixer | null = null;
    DjMixer.create(out.ctx)
      .then((mx) => {
        if (dead) return mx.dispose();
        m = mx;
        mx.decks.forEach((d, i) => {
          d.onReport = (r) => {
            const cur = decksRef.current[i];
            if (r.playing !== cur.playing) upd(i, { playing: r.playing });
          };
        });
        setMixer(mx);
      })
      .catch((err) => onError(`The DJ engine could not start: ${err instanceof Error ? err.message : String(err)}`));
    return () => {
      dead = true;
      m?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out]);

  const upd = (i: number, patch: Partial<DeckState>) => setDecks((ds) => (i === 0 ? [{ ...ds[0], ...patch }, ds[1]] : [ds[0], { ...ds[1], ...patch }]));

  // state → engine
  for (const i of [0, 1] as const) {
    const d = decks[i];
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].setTrim(d.trim), [mixer, d.trim, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => d.eq.forEach((v, b) => mixer?.decks[i].setEq(b, v)), [mixer, d.eq, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].setFilter(d.filter), [mixer, d.filter, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].setFx(d.fx, d.fxAmount, d.fxBeats, (d.bpm ?? 120) * d.tempo), [mixer, d.fx, d.fxAmount, d.fxBeats, d.bpm, d.tempo, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].setFader(d.fader), [mixer, d.fader, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].setCue(d.pfl), [mixer, d.pfl, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].send({ type: 'tempo', value: d.tempo }), [mixer, d.tempo, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].send({ type: 'keylock', value: d.keylock }), [mixer, d.keylock, i]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => mixer?.decks[i].send({ type: 'loop', value: d.loop && { start: d.loop.start, end: d.loop.end } }), [mixer, d.loop, i]);
  }
  useEffect(() => mixer?.setCrossfader(xf, curve), [mixer, xf, curve]);
  useEffect(() => mixer?.setMaster(masterDb), [mixer, masterDb]);
  useEffect(() => mixer?.setSplitCue(splitCue), [mixer, splitCue]);

  // sync lock: a synced deck follows the other deck's tempo
  const effBpm = (d: DeckState) => (d.bpm ? d.bpm * d.tempo : null);
  useEffect(() => {
    for (const i of [0, 1]) {
      const d = decks[i];
      const o = decks[1 - i];
      const target = effBpm(o);
      if (d.sync && d.bpm && target && !o.sync) {
        const t = target / d.bpm;
        if (Math.abs(t - d.tempo) > 1e-6) upd(i, { tempo: t, range: Math.abs(t - 1) * 100 > d.range ? 50 : d.range });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decks[0].tempo, decks[1].tempo, decks[0].bpm, decks[1].bpm, decks[0].sync, decks[1].sync]);

  const stopAll = () => {
    mixer?.decks.forEach((d) => d.send({ type: 'pause' }));
    mixer?.sampler.send({ type: 'stop' });
  };
  useEffect(() => registerStop(stopAll));

  // Files asks before removing a track that is on a deck
  useEffect(
    () =>
      store.registerUsage((id) => {
        const on = ([0, 1] as const).filter((i) => decksRef.current[i].fileId === id);
        if (!on.length) return null;
        const playing = on.some((i) => decksRef.current[i].playing);
        return `It is loaded on deck ${on.map((i) => (i ? 'B' : 'A')).join(' and ')}${playing ? ' and playing' : ''}: it will be ejected.`;
      }),
    [store],
  );

  // ── loading ──
  const sr = mixer?.ctx.sampleRate ?? 48000;
  /** Empties a deck (its mixer settings stay). */
  const doEject = (i: number) => {
    const ch = mixer?.decks[i];
    if (ch) {
      ch.send({ type: 'pause' });
      ch.send({ type: 'loop', value: null });
      // after the pause has faded out (no click), the track's memory is let go (unless a track was loaded since)
      const seq = ++deckSeq.current[i];
      window.setTimeout(() => {
        if (deckSeq.current[i] === seq) ch.send({ type: 'load', L: new Float32Array(0), R: new Float32Array(0) });
      }, 40);
    }
    upd(i, { ...blankDeck(), ...keepMixer(decksRef.current[i]) });
  };
  const eject = (i: number) => {
    const d = decksRef.current[i];
    if (!d.fileId) return;
    if (d.playing && !window.confirm(`Deck ${i ? 'B' : 'A'} is playing ${d.name}. Eject it?`)) return;
    doEject(i);
  };
  // a track removed from Files leaves its deck
  useEffect(() => {
    decksRef.current.forEach((d, i) => {
      if (d.fileId && !d.loading && !store.file(d.fileId)) doEject(i);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const load = async (i: number, fileId: string) => {
    const f = store.file(fileId);
    if (!f || !mixer) return;
    if (decks[i].playing && !window.confirm(`Deck ${i ? 'B' : 'A'} is playing. Load ${f.name} anyway?`)) return;
    deckSeq.current[i]++;
    upd(i, { loading: true });
    try {
      const data = await toRate(f.data, mixer.ctx.sampleRate);
      const L = data.channels[0].slice();
      const R = (data.channels[1] ?? data.channels[0]).slice();
      // the arrays are handed to the audio thread (their length reads 0 here afterwards)
      const length = L.length;
      mixer.decks[i].send({ type: 'pause' });
      mixer.decks[i].send({ type: 'loop', value: null });
      mixer.decks[i].send({ type: 'load', L, R }, [L.buffer, R.buffer]);
      const cacheKey = `${f.id}:${f.rev}`;
      let bands = bandCache.get(cacheKey) ?? null;
      if (f.tempo === undefined || f.key === undefined || !bands) {
        const r = await analyzeAudio(f.data, { tempo: f.tempo === undefined, key: f.key === undefined, bands: !bands });
        if (r.tempo !== undefined) f.tempo = r.tempo;
        if (r.key !== undefined) f.key = r.key;
        if (r.bands) {
          bands = r.bands;
          bandCache.set(cacheKey, bands);
        }
        store.emit();
      }
      // removed from Files while it was loading
      if (!store.file(f.id)) {
        doEject(i);
        return;
      }
      const fb = f.tempo?.firstBeat ?? 0;
      upd(i, {
        ...blankDeck(),
        ...keepMixer(decksRef.current[i]),
        fileId: f.id,
        name: f.name,
        length,
        bpm: f.tempo?.bpm ?? null,
        firstBeat: fb,
        key: f.key ?? null,
        bands,
        cue: Math.round(fb * mixer.ctx.sampleRate),
      });
      mixer.decks[i].send({ type: 'seek', frame: Math.round(fb * mixer.ctx.sampleRate) });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'The track could not be loaded.');
      upd(i, { loading: false });
    }
  };

  // ── beat maths (frames at the output rate) ──
  const beatLen = (d: DeckState) => (d.bpm ? (60 / d.bpm) * sr : 0);
  const snapBeat = (d: DeckState, f: number, mode: 'round' | 'floor' = 'round') => {
    const bl = beatLen(d);
    if (!quantize || !bl) return f;
    const fb = d.firstBeat * sr;
    const k = mode === 'round' ? Math.round((f - fb) / bl) : Math.floor((f - fb) / bl + 1e-6);
    return Math.max(0, fb + k * bl);
  };
  const pos = (i: number) => mixer?.decks[i].position() ?? 0;

  const playPause = (i: number) => {
    const d = decks[i];
    if (!mixer || !d.fileId) return;
    void out.ctx; // resumes a suspended context (first gesture)
    mixer.decks[i].send({ type: d.playing ? 'pause' : 'play' });
  };
  const cue = (i: number) => {
    const d = decks[i];
    if (!mixer || !d.fileId) return;
    if (d.playing) {
      mixer.decks[i].send({ type: 'seek', frame: d.cue });
      mixer.decks[i].send({ type: 'pause' });
    } else {
      const at = Math.round(snapBeat(d, pos(i)));
      upd(i, { cue: at });
      mixer.decks[i].send({ type: 'seek', frame: at });
    }
  };
  const hotCue = (i: number, k: number, remove = false) => {
    const d = decks[i];
    if (!mixer || !d.fileId) return;
    if (remove) {
      upd(i, { hot: d.hot.map((h, j) => (j === k ? null : h)) });
      return;
    }
    const h = d.hot[k];
    if (h === null) upd(i, { hot: d.hot.map((x, j) => (j === k ? Math.round(snapBeat(d, pos(i))) : x)) });
    else {
      void out.ctx;
      mixer.decks[i].send({ type: 'seek', frame: h });
      if (!d.playing) mixer.decks[i].send({ type: 'play' });
    }
  };
  const autoLoop = (i: number, beats: number) => {
    const d = decks[i];
    if (!d.fileId) return;
    if (d.loop && d.loop.beats === beats) return upd(i, { loop: null });
    const bl = beatLen(d) || 0.5 * sr;
    const start = d.loop ? d.loop.start : Math.round(snapBeat(d, pos(i), 'floor'));
    upd(i, { loop: { start, end: Math.round(start + beats * bl), beats } });
  };
  const resizeLoop = (i: number, factor: number) => {
    const d = decks[i];
    if (!d.loop) return;
    const beats = Math.max(1 / 32, Math.min(64, d.loop.beats * factor));
    const bl = beatLen(d) || 0.5 * sr;
    upd(i, { loop: { ...d.loop, end: Math.round(d.loop.start + beats * bl), beats } });
  };
  const sync = (i: number) => {
    const d = decks[i];
    const o = decks[1 - i];
    if (!mixer || !d.bpm || !o.bpm || !d.fileId || !o.fileId) {
      onError('Sync needs a track with a detected tempo on both decks.');
      return;
    }
    if (d.sync) return upd(i, { sync: false });
    // the tempo: the nearest of the other deck's tempo, double or half (a 70 BPM track against 140)
    let target = o.bpm * o.tempo;
    const ratio = target / d.bpm;
    if (ratio > 1.5) target /= 2;
    else if (ratio < 0.67) target *= 2;
    const t = target / d.bpm;
    upd(i, { tempo: t, sync: true, range: Math.abs(t - 1) * 100 > d.range ? 50 : d.range });
    // the phase: move this deck to the same place within the beat as the other
    const phaseOf = (x: DeckState, p: number) => {
      const b = (p / sr - x.firstBeat) / (60 / x.bpm!);
      return b - Math.floor(b);
    };
    let delta = phaseOf(o, pos(1 - i)) - phaseOf(d, pos(i));
    if (delta > 0.5) delta -= 1;
    if (delta < -0.5) delta += 1;
    if (Math.abs(delta) > 0.003) mixer.decks[i].send({ type: 'seek', frame: pos(i) + delta * (60 / d.bpm) * sr });
  };
  const setTempoPct = (i: number, pct: number) => upd(i, { tempo: 1 + pct / 100, sync: false });
  const scaleBpm = (i: number, k: number) => {
    const d = decks[i];
    if (!d.bpm) return;
    upd(i, { bpm: d.bpm * k });
    const f = store.file(d.fileId);
    if (f?.tempo) {
      f.tempo = { ...f.tempo, bpm: f.tempo.bpm * k };
      store.emit();
    }
  };

  // ── recording ──
  const toggleRec = async () => {
    if (!mixer) return;
    if (recording === null) {
      void out.ctx;
      mixer.startRecording();
      setRecording(performance.now());
      return;
    }
    setRecording(null);
    const data = await mixer.stopRecording();
    if (frames(data) < sr * 0.5) return onError('The recording was too short to keep.');
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
    const f = store.add(`DJ mix ${stamp}.wav`, data, { dirty: true });
    onInfo(`Recorded ${formatClock(frames(data) / data.sampleRate, 0)} to ${f.name} in Files.`);
  };

  // ── drawing (every frame while the view is on screen) ──
  const scrollRefs = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const overRefs = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const headRefs = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const jogRefs = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const timeRefs = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)];
  const recRef = useRef<HTMLSpanElement>(null);

  // overviews: drawn once per track
  useEffect(() => {
    decks.forEach((d, i) => {
      const cv = overRefs[i].current;
      if (!cv) return;
      const W = cv.clientWidth || 400;
      const H = cv.clientHeight || 36;
      cv.width = W;
      cv.height = H;
      const g = cv.getContext('2d')!;
      g.clearRect(0, 0, W, H);
      if (!d.bands) return;
      const { data, buckets } = d.bands;
      for (let x = 0; x < W; x++) {
        const b0 = Math.floor((x / W) * buckets);
        const b1 = Math.max(b0 + 1, Math.floor(((x + 1) / W) * buckets));
        let pk = 0;
        let lo = 0;
        let hi = 0;
        for (let b = b0; b < b1; b++) {
          pk = Math.max(pk, data[b * 4]);
          lo = Math.max(lo, data[b * 4 + 1]);
          hi = Math.max(hi, data[b * 4 + 3]);
        }
        g.fillStyle = `rgb(${Math.round(60 + lo * 40)}, ${Math.round(110 + hi * 120)}, ${Math.round(200 + hi * 55)})`;
        const h = pk * (H - 2);
        g.fillRect(x, (H - h) / 2, 1, Math.max(1, h));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decks[0].bands, decks[1].bands, decks[0].fileId, decks[1].fileId]);

  const drawScroll = (i: number) => {
    const cv = scrollRefs[i].current;
    const d = decksRef.current[i];
    if (!cv) return;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0a0d12';
    g.fillRect(0, 0, W, H);
    if (!d.bands || !d.fileId) return;
    const p = pos(i) / sr;
    const secPerPx = (zoomSec / W) * d.tempo;
    const t0 = p - (W / 2) * secPerPx;
    const mid = H / 2;
    const amp = H / 2 - 2;
    const { data, buckets, bucketSec } = d.bands;
    // loop
    if (d.loop) {
      const x0 = (d.loop.start / sr - t0) / secPerPx;
      const x1 = (d.loop.end / sr - t0) / secPerPx;
      g.fillStyle = 'rgba(80, 220, 140, 0.16)';
      g.fillRect(x0, 0, x1 - x0, H);
    }
    // three bands, back to front: lows (blue), mids (amber), highs (white)
    const layers: [number, string, number][] = [
      [1, '#2f6bff', 1],
      [2, '#ffa53a', 0.75],
      [3, '#f4f7ff', 0.5],
    ];
    for (const [k, color, scale] of layers) {
      g.fillStyle = color;
      for (let x = 0; x < W; x++) {
        const b = Math.floor((t0 + x * secPerPx) / bucketSec);
        if (b < 0 || b >= buckets) continue;
        const v = data[b * 4 + k] * data[b * 4] * scale;
        const h = v * amp;
        if (h >= 0.5) g.fillRect(x, mid - h, 1, h * 2);
      }
    }
    // beat grid
    if (d.bpm) {
      const bs = 60 / d.bpm;
      const dur = d.length / sr;
      // the grid covers the track only (no lines in the silence before and after it)
      const k0 = Math.max(Math.ceil((t0 - d.firstBeat) / bs), Math.ceil(-d.firstBeat / bs));
      for (let k = k0; ; k++) {
        const tb = d.firstBeat + k * bs;
        const x = (tb - t0) / secPerPx;
        if (x > W || tb > dur) break;
        const bar = k % 4 === 0;
        g.fillStyle = bar ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.25)';
        g.fillRect(Math.round(x), bar ? 0 : H - 8, 1, bar ? H : 8);
        if (bar) g.fillRect(Math.round(x), 0, 1, 8);
      }
    }
    // cues
    const mark = (frame: number, color: string, label: string) => {
      const x = (frame / sr - t0) / secPerPx;
      if (x < -10 || x > W + 10) return;
      g.fillStyle = color;
      g.fillRect(Math.round(x), 0, 2, H);
      g.beginPath();
      g.moveTo(x - 5, 0);
      g.lineTo(x + 6, 0);
      g.lineTo(x + 1, 7);
      g.fill();
      g.font = '600 9px system-ui, sans-serif';
      g.fillText(label, x + 4, H - 3);
    };
    mark(d.cue, '#ff8f1f', 'CUE');
    d.hot.forEach((h, k) => h !== null && mark(h, HOT_COLORS[k], String(k + 1)));
    // play head
    g.fillStyle = '#ff3b3b';
    g.fillRect(Math.round(W / 2) - 1, 0, 2, H);
  };

  useFrame(active && !!mixer, () => {
    for (const i of [0, 1]) {
      drawScroll(i);
      const d = decksRef.current[i];
      const p = pos(i);
      if (headRefs[i].current) headRefs[i].current.style.left = `${d.length ? (p / d.length) * 100 : 0}%`;
      if (jogRefs[i].current) jogRefs[i].current.style.transform = `rotate(${((p / sr / 1.8) * 360) % 360}deg)`;
      if (timeRefs[i].current) timeRefs[i].current.textContent = d.fileId ? `${formatClock(p / sr, 1)}  −${formatClock(Math.max(0, (d.length - p) / sr), 1)}` : '';
      const an = mixer!.decks[i].meter;
      meters.current[i]?.set(analyserPeakDb(an, scratch as Float32Array<ArrayBuffer>));
    }
    meters.current[2]?.set(analyserPeakDb(mixer!.masterMeter, scratch as Float32Array<ArrayBuffer>));
    meters.current[3]?.set(analyserPeakDb(mixer!.masterMeterR, scratch as Float32Array<ArrayBuffer>));
    if (recRef.current && recording !== null) recRef.current.textContent = formatClock((performance.now() - recording) / 1000, 0);
  });

  // ── keyboard ──
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (!e.shiftKey && !(e.target as HTMLElement).closest('[role="slider"]') && padKeys.current?.(k)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const map: Record<string, () => void> = {
      q: () => playPause(0),
      w: () => cue(0),
      e: () => sync(0),
      p: () => playPause(1),
      o: () => cue(1),
      i: () => sync(1),
      arrowleft: () => setXf((v) => Math.max(-1, v - 0.1)),
      arrowright: () => setXf((v) => Math.min(1, v + 0.1)),
    };
    const hotA = ['1', '2', '3', '4'].indexOf(e.code.replace('Digit', ''));
    const hotB = ['7', '8', '9', '0'].indexOf(e.code.replace('Digit', ''));
    if (e.code.startsWith('Digit') && hotA >= 0) hotCue(0, hotA, e.shiftKey);
    else if (e.code.startsWith('Digit') && hotB >= 0) hotCue(1, hotB, e.shiftKey);
    else if (map[k] && !(e.target as HTMLElement).closest('[role="slider"]')) map[k]();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const samplerDeck = (d: DeckState): SamplerDeck => ({ loaded: !!d.fileId && !d.loading, bpm: d.bpm, tempo: d.tempo, firstBeat: d.firstBeat, key: heardKey(d) });
  const samplerDecks: [SamplerDeck, SamplerDeck] = [samplerDeck(decks[0]), samplerDeck(decks[1])];

  const deckPanel = (i: 0 | 1) => {
    const d = decks[i];
    const o = decks[1 - i];
    const shift = d.keylock ? 0 : Math.round(12 * Math.log2(d.tempo));
    const key = heardKey(d);
    const oKey = heardKey(o);
    const harmonic = key && oKey ? compatibleKeys(key.camelot).includes(oKey.camelot) : null;
    const pct = (d.tempo - 1) * 100;
    return (
      <section
        className={cx('ap-deck', `ap-deck-${i ? 'b' : 'a'}`)}
        aria-label={`Deck ${i ? 'B' : 'A'}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-audio-pro-file')) e.preventDefault();
        }}
        onDrop={(e) => {
          const id = e.dataTransfer.getData('application/x-audio-pro-file');
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          void load(i, id);
        }}
      >
        <div className="ap-deck-head">
          <span className="ap-deck-letter">{i ? 'B' : 'A'}</span>
          <div className="ap-deck-title">
            <div className="ap-deck-loadrow">
              <select className="ap-deck-load" value={d.fileId ?? ''} onChange={(e) => e.target.value && void load(i, e.target.value)} aria-label={`Load a track on deck ${i ? 'B' : 'A'}`}>
                <option value="">{d.loading ? 'Loading…' : store.files.length ? 'Load a track (or drag one here)' : 'Add files first'}</option>
                {store.files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <button type="button" className="ap-icon ap-eject" disabled={!d.fileId} onClick={() => eject(i)} aria-label={`Eject deck ${i ? 'B' : 'A'}`} title="Eject: take the track off this deck (it stays in Files)">
                <Eject size={14} />
              </button>
            </div>
            <span className="ap-deck-time" ref={timeRefs[i]} />
          </div>
          <div className="ap-deck-bpm" title="Tempo now (track tempo × tempo fader)">
            <b>{d.bpm ? (d.bpm * d.tempo).toFixed(2) : '—'}</b>
            <small>BPM {d.bpm ? `· ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%` : ''}</small>
          </div>
          <div className={cx('ap-deck-key', harmonic === true && 'is-match', harmonic === false && 'is-clash')} title={key ? `${key.name}${shift ? ` (shifted ${shift > 0 ? '+' : ''}${shift} semitones by the tempo; turn on key lock to keep the original key)` : ''}${harmonic === null ? '' : harmonic ? ' · mixes harmonically with the other deck' : ' · clashes with the other deck'}` : 'Key'}>
            <b>{key?.camelot ?? '—'}</b>
            <small>{key ? key.name.replace(' major', '').replace(' minor', 'm') : 'key'}</small>
          </div>
        </div>
        <div className="ap-deck-overview" onPointerDown={(e) => {
          if (!d.length || !mixer) return;
          const r = e.currentTarget.getBoundingClientRect();
          mixer.decks[i].send({ type: 'seek', frame: ((e.clientX - r.left) / r.width) * d.length });
        }}>
          <canvas ref={overRefs[i]} />
          {d.hot.map((h, k) => h !== null && d.length ? <span key={k} className="ap-ov-cue" style={{ left: `${(h / d.length) * 100}%`, background: HOT_COLORS[k] }} /> : null)}
          <div className="ap-ov-head" ref={headRefs[i]} />
        </div>
        <div className="ap-deck-body">
          <div className="ap-deck-left">
            <Jog
              jogRef={jogRefs[i]}
              disabled={!d.fileId}
              playing={d.playing}
              onScratch={(v) => mixer?.decks[i].send({ type: 'scratch', value: v })}
              onBend={(v) => mixer?.decks[i].send({ type: 'bend', value: v })}
            />
            <div className="ap-transport">
              <button type="button" className={cx('ap-cue-btn')} disabled={!d.fileId} onClick={() => cue(i)} title={`Cue (${i ? 'O' : 'W'}): when stopped, sets the cue point here; when playing, returns to it`}>
                CUE
              </button>
              <button type="button" className={cx('ap-play-btn', d.playing && 'is-on')} disabled={!d.fileId} onClick={() => playPause(i)} title={`Play / pause (${i ? 'P' : 'Q'})`}>
                {d.playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
            </div>
          </div>
          <div className="ap-deck-mid">
            <div className="ap-pads" aria-label="Hot cues">
              {d.hot.map((h, k) => (
                <button
                  key={k}
                  type="button"
                  className={cx('ap-pad', h !== null && 'is-set')}
                  style={h !== null ? { background: HOT_COLORS[k], borderColor: HOT_COLORS[k] } : { borderColor: HOT_COLORS[k] }}
                  disabled={!d.fileId}
                  onClick={(e) => hotCue(i, k, e.shiftKey)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    hotCue(i, k, true);
                  }}
                  title={`Hot cue ${k + 1} (key ${i ? ['7', '8', '9', '0'][k] : k + 1}): empty sets it, set jumps to it; Shift-click or right-click clears it`}
                >
                  {k + 1}
                </button>
              ))}
            </div>
            <div className="ap-loops" aria-label="Loops">
              <button type="button" className="ap-loop-btn" disabled={!d.loop} onClick={() => resizeLoop(i, 0.5)} title="Halve the loop">½</button>
              {LOOP_BEATS.map((b) => (
                <button key={b} type="button" className={cx('ap-loop-btn', d.loop?.beats === b && 'is-on')} disabled={!d.fileId} onClick={() => autoLoop(i, b)} title={`${b}-beat loop`}>
                  {b}
                </button>
              ))}
              <button type="button" className="ap-loop-btn" disabled={!d.loop} onClick={() => resizeLoop(i, 2)} title="Double the loop">×2</button>
            </div>
            <div className="ap-deck-btns">
              <button type="button" className={cx('ap-btn', 'ap-text', d.sync && 'is-on')} disabled={!d.fileId} onClick={() => sync(i)} title={`Sync (${i ? 'I' : 'E'}): match the other deck's tempo and beat; stays locked to it until you move this tempo fader`}>
                <Link2 size={13} /> Sync
              </button>
              <button type="button" className={cx('ap-btn', 'ap-text', d.keylock && 'is-on')} aria-pressed={d.keylock} onClick={() => upd(i, { keylock: !d.keylock })} title="Key lock: change tempo without changing pitch">
                <Lock size={13} /> Key
              </button>
              <button type="button" className="ap-btn ap-text" disabled={!d.bpm} onClick={() => scaleBpm(i, 0.5)} title="The detected tempo is double the real one">÷2</button>
              <button type="button" className="ap-btn ap-text" disabled={!d.bpm} onClick={() => scaleBpm(i, 2)} title="The detected tempo is half the real one">×2</button>
            </div>
          </div>
          <div className="ap-deck-tempo">
            <select value={d.range} onChange={(e) => upd(i, { range: Number(e.target.value) })} aria-label="Tempo range" title="Tempo fader range">
              {[8, 16, 50].map((r) => <option key={r} value={r}>±{r}%</option>)}
            </select>
            <Fader label={`Deck ${i ? 'B' : 'A'} tempo`} value={Math.max(-d.range, Math.min(d.range, pct))} min={-d.range} max={d.range} reset={0} step={0.01} onChange={(v) => setTempoPct(i, v)} format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`} length={150} ticks={[0]} />
            <div className="ap-nudge">
              <button type="button" className="ap-btn" disabled={!d.playing} onPointerDown={() => mixer?.decks[i].send({ type: 'bend', value: 0.96 })} onPointerUp={() => mixer?.decks[i].send({ type: 'bend', value: 1 })} onPointerLeave={() => mixer?.decks[i].send({ type: 'bend', value: 1 })} title="Nudge slower (hold)">−</button>
              <button type="button" className="ap-btn" disabled={!d.playing} onPointerDown={() => mixer?.decks[i].send({ type: 'bend', value: 1.04 })} onPointerUp={() => mixer?.decks[i].send({ type: 'bend', value: 1 })} onPointerLeave={() => mixer?.decks[i].send({ type: 'bend', value: 1 })} title="Nudge faster (hold)">+</button>
            </div>
          </div>
        </div>
      </section>
    );
  };

  const channel = (i: 0 | 1) => {
    const d = decks[i];
    const setEq = (b: number, v: number) => upd(i, { eq: d.eq.map((x, j) => (j === b ? v : x)) as [number, number, number] });
    return (
      <div className="ap-chan">
        <span className="ap-chan-letter">{i ? 'B' : 'A'}</span>
        <Knob label="Trim" value={d.trim} min={-12} max={12} reset={0} step={0.1} bipolar onChange={(v) => upd(i, { trim: v })} format={(v) => `${dbText(v)} dB`} size={32} />
        <Knob label="High" value={d.eq[2]} min={EQ_KILL_DB} max={6} reset={0} step={0.1} bipolar onChange={(v) => setEq(2, v)} format={eqFmt} size={32} color="#e8eefc" />
        <Knob label="Mid" value={d.eq[1]} min={EQ_KILL_DB} max={6} reset={0} step={0.1} bipolar onChange={(v) => setEq(1, v)} format={eqFmt} size={32} color="#ffa53a" />
        <Knob label="Low" value={d.eq[0]} min={EQ_KILL_DB} max={6} reset={0} step={0.1} bipolar onChange={(v) => setEq(0, v)} format={eqFmt} size={32} color="#2f6bff" />
        <Knob label="Filter" value={d.filter} min={-1} max={1} reset={0} step={0.01} bipolar onChange={(v) => upd(i, { filter: v })} format={filterFmt} size={32} color="#5ee6d0" />
        <div className="ap-fx">
          <select value={d.fx} onChange={(e) => upd(i, { fx: e.target.value as FxKind })} aria-label={`Deck ${i ? 'B' : 'A'} effect`}>
            <option value="off">FX off</option>
            <option value="echo">Echo</option>
            <option value="reverb">Reverb</option>
          </select>
          {d.fx === 'echo' && (
            <select value={d.fxBeats} onChange={(e) => upd(i, { fxBeats: Number(e.target.value) })} aria-label="Echo time in beats">
              {[0.25, 0.5, 0.75, 1, 2].map((b) => <option key={b} value={b}>{b === 0.25 ? '¼' : b === 0.5 ? '½' : b === 0.75 ? '¾' : b} beat</option>)}
            </select>
          )}
          <Knob label="FX" value={d.fxAmount} min={0} max={1} reset={0.35} step={0.01} onChange={(v) => upd(i, { fxAmount: v })} format={(v) => `${Math.round(v * 100)}%`} size={28} color="#c792ea" disabled={d.fx === 'off'} />
        </div>
        <button type="button" className={cx('ap-pfl', d.pfl && 'is-on')} aria-pressed={d.pfl} onClick={() => upd(i, { pfl: !d.pfl })} title="Headphone cue: hear this deck in the headphones (with Split cue on)">
          <Headphones size={14} />
        </button>
        <div className="ap-strip-fader">
          <Fader label={`Channel ${i ? 'B' : 'A'}`} value={d.fader} min={0} max={1} reset={0.85} step={0.01} onChange={(v) => upd(i, { fader: v })} format={(v) => `${Math.round(v * 100)}%`} length={140} />
          <Meter height={140} handle={(h) => (meters.current[i] = h)} label={`Channel ${i ? 'B' : 'A'} level`} />
        </div>
      </div>
    );
  };

  return (
    <div className="ap-dj" tabIndex={0} onKeyDown={onKey} data-file-drop>
      <div className="ap-dj-waves">
        {[0, 1].map((i) => (
          <div key={i} className="ap-dj-wave">
            <span className="ap-dj-wave-letter">{i ? 'B' : 'A'}</span>
            <canvas ref={scrollRefs[i]} />
          </div>
        ))}
        <div className="ap-dj-zoom">
          {[4, 8, 16, 32].map((z) => (
            <button key={z} type="button" className={cx(zoomSec === z && 'is-on')} onClick={() => setZoomSec(z)} title={`Show ${z} seconds`}>
              {z}s
            </button>
          ))}
          <button type="button" className={cx(quantize && 'is-on')} aria-pressed={quantize} onClick={() => setQuantize((v) => !v)} title="Quantize: cues and loops land on the beat grid">
            Q
          </button>
        </div>
      </div>
      <div className="ap-dj-main">
        {deckPanel(0)}
        <div className="ap-mixer" aria-label="Mixer">
          <div className="ap-mixer-chans">
            {channel(0)}
            <div className="ap-mixer-master">
              <span className="ap-chan-letter">M</span>
              <Knob label="Master" value={masterDb} min={-24} max={6} reset={0} step={0.1} onChange={setMasterDb} format={(v) => `${dbText(v)} dB`} size={34} />
              <div className="ap-master-meters">
                <Meter height={180} handle={(h) => (meters.current[2] = h)} label="Master left" />
                <Meter height={180} handle={(h) => (meters.current[3] = h)} label="Master right" />
              </div>
              <button type="button" className={cx('ap-btn', 'ap-text', splitCue && 'is-on')} aria-pressed={splitCue} onClick={() => setSplitCue((v) => !v)} title="Split cue: master on the left ear, headphone cue on the right (one output, a split cable or headset)">
                <Headphones size={13} /> Split
              </button>
              <button type="button" className={cx('ap-rec', recording !== null && 'is-on')} onClick={() => void toggleRec()} title="Record the master output; the take is added to Files">
                {recording !== null ? <Square size={12} /> : <Circle size={12} />} <span ref={recRef}>{recording !== null ? '0:00' : 'Rec'}</span>
              </button>
            </div>
            {channel(1)}
          </div>
          <div className="ap-xfader">
            <span>A</span>
            <Fader horizontal label="Crossfader" value={xf} min={-1} max={1} reset={0} step={0.01} onChange={setXf} format={(v) => (Math.abs(v) < 0.01 ? 'Centre' : v < 0 ? `A ${Math.round(-v * 100)}` : `B ${Math.round(v * 100)}`)} length={200} ticks={[0]} />
            <span>B</span>
            <select value={curve} onChange={(e) => setCurve(e.target.value as XfCurve)} aria-label="Crossfader curve" title="Crossfader curve: smooth (constant power) for blends, sharp cut for scratching">
              <option value="smooth">Smooth</option>
              <option value="linear">Linear</option>
              <option value="cut">Cut</option>
            </select>
          </div>
          <p className="ap-hint ap-dj-keys">Q/W/E play·cue·sync A · P/O/I B · 1–4 / 7–0 hot cues · ←/→ crossfader · Z–, pads</p>
        </div>
        {deckPanel(1)}
      </div>
      <DjSampler
        store={store}
        mixer={mixer}
        decks={samplerDecks}
        active={active}
        quantize={quantize}
        onError={onError}
        showView={showView}
        keyRef={padKeys}
      />
    </div>
  );
}

/** A platter: drag the centre to scratch (or scrub when stopped), drag the rim to bend the pitch. */
function Jog({ jogRef, disabled, playing, onScratch, onBend }: { jogRef: React.RefObject<HTMLDivElement | null>; disabled: boolean; playing: boolean; onScratch: (v: number | null) => void; onBend: (v: number) => void }) {
  const st = useRef<{ mode: 'scratch' | 'bend'; a: number; t: number; idle: number } | null>(null);
  const angle = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };
  const end = () => {
    const s = st.current;
    if (!s) return;
    clearTimeout(s.idle);
    if (s.mode === 'scratch') onScratch(null);
    else onBend(1);
    st.current = null;
  };
  return (
    <div
      className={cx('ap-jog', disabled && 'is-disabled')}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        const dist = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) / (r.width / 2);
        const mode = dist > 0.72 && playing ? 'bend' : 'scratch';
        st.current = { mode, a: angle(e), t: performance.now(), idle: 0 };
        // a hand on the record stops it
        if (mode === 'scratch') onScratch(0);
      }}
      onPointerMove={(e) => {
        const s = st.current;
        if (!s) return;
        const a = angle(e);
        let da = a - s.a;
        if (da > Math.PI) da -= 2 * Math.PI;
        if (da < -Math.PI) da += 2 * Math.PI;
        const now = performance.now();
        const dt = Math.max(1, now - s.t) / 1000;
        s.a = a;
        s.t = now;
        const rps = da / (2 * Math.PI) / dt;
        clearTimeout(s.idle);
        if (s.mode === 'scratch') {
          // a 33⅓ rpm record: one turn is 1.8 s of sound
          onScratch(Math.max(-8, Math.min(8, rps * 1.8)));
          s.idle = window.setTimeout(() => st.current === s && onScratch(0), 50);
        } else {
          onBend(1 + Math.max(-0.25, Math.min(0.25, rps * 0.15)));
          s.idle = window.setTimeout(() => st.current === s && onBend(1), 80);
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
      title="Jog wheel: drag the centre to scratch (or to move through a stopped track), drag the rim while playing to speed up or slow down"
    >
      <div className="ap-jog-platter" ref={jogRef}>
        <span className="ap-jog-mark" />
      </div>
      <div className="ap-jog-hub" />
    </div>
  );
}
