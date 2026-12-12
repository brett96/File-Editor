/**
 * Audio Pro ▸ DJ: up to four decks and a mixer on one screen, laid out like a four-channel
 * controller: the decks' scrolling waveforms on top; decks A and C left of the mixer, B and D
 * right of it; below, a drawer with the beat player and sample pads, or the track library.
 *
 * Decks (DjDeck): beat grids that follow a live band's drifting tempo, Sync that keeps following
 * the Master deck (a phase lock, not a one-off tempo copy), CDJ cue, eight pads in five modes
 * (hot cues, loop rolls, slicer, beat jump, pitch play), slip, reverse, beat loops, key lock, key
 * shift and key match, stems (vocals / drums / bass / instruments) split on the fly.
 * Mixer (DjMixerPanel): per deck trim, isolator EQ with kills, filter, beat FX, headphone cue,
 * crossfader side and upfader; master, headphone mix and routing (split, outputs 3–4 or another
 * device), recorder. Tracks played here go into the library with their cue points and grid.
 * Every control can be played from the keyboard or a MIDI controller (bindings.ts, Controls),
 * and on a touch screen every finger works a control of its own.
 */
import { createRef, useEffect, useMemo, useRef, useState, type FocusEvent as RFocusEvent, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { ChevronDown, ChevronUp, CircleHelp, Drum, Keyboard, Library } from 'lucide-react';
import { cx } from '../components';
import { openGuide } from '../help/open';
import { compatibleKeys, keyOf } from '../../core/audio/analysis';
import { fixedGrid, scaleGrid, setDownbeatAt, shiftGrid, timeAt, beatAt, bpmAt, type BeatGrid } from '../../core/audio/beatgrid';
import { STEM_CHUNK } from '../../core/audio/deck-core';
import { frames } from '../../core/audio/edit';
import { estimateEnergy } from '../../core/audio/energy';
import type { StemChunk } from '../../core/audio/stems';
import { analyzeAudio } from './analyze';
import { DjMixer, EQ_KILL_DB, MAX_DECKS, toRate, type CueRoute, type XfCurve } from './dj-engine';
import type { DeckMessage } from './deck-worklet';
import { useFrame, type MeterHandle } from './controls';
import { analyserPeakDb, formatClock, useStore, type AudioFile, type AudioOut, type AudioStore } from './store';
import { DjSampler, type PadHandle, type SamplerDeck } from './DjSampler';
import { DjDeck, type DeckActions, type DeckRefs } from './DjDeck';
import { DjMixerPanel } from './DjMixerPanel';
import { TrackLibrary as LibraryPanel } from './TrackLibrary';
import { TrackLibrary } from './track-library';
import { BindingsPanel } from './BindingsPanel';
import { controls, type ControlTarget } from './bindings';
import { separateStems } from './stems-client';
import {
  DECK_LETTERS, HOT_COLORS, HOT_CUES, JUMP_BEATS, LOOP_BEATS, PAD_MODES, PITCH_STEPS, ROLL_BEATS, STEMS,
  beatOf, blankDeck, defaultMappings, frameOf, heardKey, keepOnLoad, plusBeats, slicerStart, snapFrame,
  type Bands, type DeckState, type PadMode, type PitchRange,
} from './dj-model';
import { capturePointer, type PressMods } from './touch';
import type { AudioView } from './AudioWorkstation';

const bandCache = new Map<string, Bands>();
const AUTO_STEMS_KEY = 'fe.dj.autoStems';
const DECKS_KEY = 'fe.dj.decks';
const MIDI_KEY = 'fe.dj.midi';
const frac = (x: number) => x - Math.floor(x);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const readPref = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writePref = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: the setting lasts for this session */
  }
};
let defaultsSet = false;

/** Collects the stem separator's pieces into the deck's STEM_CHUNK-frame chunks and hands each full one to the audio thread. */
class StemAssembler {
  private buf: Int16Array[] = [];
  private fill = 0;
  private index = 0;
  constructor(private total: number, private post: (index: number, data: Int16Array[]) => void) {
    this.alloc();
  }
  private alloc() {
    const n = Math.max(0, Math.min(STEM_CHUNK, this.total - this.index * STEM_CHUNK));
    this.buf = Array.from({ length: 6 }, () => new Int16Array(n));
    this.fill = 0;
  }
  push(c: StemChunk) {
    let src = 0;
    while (src < c.length && this.buf[0].length) {
      const n = Math.min(this.buf[0].length - this.fill, c.length - src);
      for (let k = 0; k < 6; k++) this.buf[k].set(c.data[k].subarray(src, src + n), this.fill);
      this.fill += n;
      src += n;
      if (this.fill === this.buf[0].length) {
        this.post(this.index++, this.buf);
        this.alloc();
      }
    }
  }
}

/** MIDI and keyboard values (0 … 1) to a control's own range and back */
const lin = (lo: number, hi: number) => ({ to: (x: number) => clamp01((x - lo) / (hi - lo)), from: (v: number) => lo + clamp01(v) * (hi - lo) });
/** an EQ knob: the middle of a controller's knob is 0 dB, left of it down to the kill, right of it up to +6 */
const eqMap = {
  to: (db: number) => (db <= 0 ? 0.5 * clamp01((db - EQ_KILL_DB) / -EQ_KILL_DB) : 0.5 + 0.5 * clamp01(db / 6)),
  from: (v: number) => (v <= 0.5 ? EQ_KILL_DB + (clamp01(v) / 0.5) * -EQ_KILL_DB : ((clamp01(v) - 0.5) / 0.5) * 6),
};

type Acts = DeckActions & {
  hotDown(i: number, k: number, m: PressMods): void;
  hotUp(i: number, k: number): void;
  beatJump(i: number, beats: number): void;
  jogNudge(i: number, rev: number): void;
  jogTouch(i: number, down: boolean): void;
  playAll(): void;
  toggleRec(): void;
};

/** height the mixer needs besides its faders, per density (one knob column, two, two small), for two and for four decks (measured) */
const MIX_FIXED: [number, number, number][] = [
  [482, 238, 204],
  [462, 238, 204],
];

export function DjView({ store, out, onError, onInfo, active, registerStop, showView, addFile }: {
  store: AudioStore;
  out: AudioOut;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  active: boolean;
  registerStop: (fn: () => void) => () => void;
  showView: (v: AudioView) => void;
  /** adds a file dropped from the desktop to Files (null if it could not be decoded) */
  addFile?: (f: File) => Promise<AudioFile | null>;
}) {
  const version = useStore(store);
  const [mixer, setMixer] = useState<DjMixer | null>(null);
  const mixerRef = useRef<DjMixer | null>(null);
  mixerRef.current = mixer;
  const [decks, setDecks] = useState<DeckState[]>(() => Array.from({ length: MAX_DECKS }, (_, i) => blankDeck(i)));
  const decksRef = useRef(decks);
  decksRef.current = decks;
  const [deckCount, setDeckCountState] = useState<2 | 4>(() => (readPref(DECKS_KEY) === '4' ? 4 : 2));
  const countRef = useRef(deckCount);
  countRef.current = deckCount;
  /** the Master deck: Sync follows it (null: no deck with a beat grid) */
  const [leader, setLeader] = useState<number | null>(null);
  const leaderRef = useRef(leader);
  leaderRef.current = leader;
  const [xf, setXf] = useState(0);
  const [curve, setCurve] = useState<XfCurve>('smooth');
  const [masterDb, setMasterDb] = useState(0);
  const [phonesDb, setPhonesDb] = useState(0);
  const [phonesMix, setPhonesMix] = useState(0);
  const [route, setRoute] = useState<CueRoute>('off');
  const [routeDevice, setRouteDevice] = useState('');
  const [outputDevice, setOutputDevice] = useState('');
  /** Quantize: cue points, hot cues and loops land on the beat grid, in steps of this many beats (0 = off) */
  const [qRes, setQRes] = useState(1);
  const [zoomSec, setZoomSec] = useState(8);
  const [recording, setRecording] = useState<number | null>(null);
  const [drawer, setDrawer] = useState<'pads' | 'library'>('pads');
  // (four decks on a short window start without the drawer: they need its room)
  const [drawerOpen, setDrawerOpen] = useState(() => !(readPref(DECKS_KEY) === '4' && window.innerHeight < 860));
  const [autoStems, setAutoStems] = useState(() => readPref(AUTO_STEMS_KEY) !== '0');
  const autoStemsRef = useRef(autoStems);
  autoStemsRef.current = autoStems;
  const [mapping, setMapping] = useState(false);
  const [lib, setLib] = useState<TrackLibrary | null>(null);
  const libRef = useRef<TrackLibrary | null>(null);
  libRef.current = lib;
  const meters = useRef<(MeterHandle | null)[]>([null, null, null, null, null, null]);
  const scratch = useMemo(() => new Float32Array(1024), []);
  const padRef = useRef<PadHandle | null>(null);
  /** per deck: bumps on every load and eject (late results of an earlier one are dropped) */
  const deckSeq = useRef([0, 0, 0, 0]);
  const stemJobs = useRef<({ cancel(): void } | null)[]>([null, null, null, null]);
  const stemSeq = useRef([0, 0, 0, 0]);
  /** per deck: what is slipping now (the shadow runs on while any of them lasts) */
  const slipBy = useRef(Array.from({ length: MAX_DECKS }, () => new Set<string>()));
  /** per deck: the loop a roll or a slice replaced (put back when it is let go) */
  const heldLoop = useRef<(DeckState['loop'] | undefined)[]>([undefined, undefined, undefined, undefined]);
  /** per deck and pad: what a held pad started ('roll', 'slice', 'hot'), so its release ends that */
  const padHeld = useRef<(string | null)[][]>(Array.from({ length: MAX_DECKS }, () => new Array<string | null>(HOT_CUES).fill(null)));
  const reversing = useRef([false, false, false, false]);
  /** per deck: Sync was just turned on (the next sync pass jumps onto the beat at once) */
  const syncSnap = useRef([false, false, false, false]);
  /** modifiers of the key that is acting now (keyboard bindings), and a controller's Shift button */
  const mods = useRef<PressMods>({ shiftKey: false, altKey: false });
  const shiftHeld = useRef(false);
  const jog = useRef(Array.from({ length: MAX_DECKS }, () => ({ touched: false, t: 0, idle: 0 })));
  /** per deck: what the library holds for it (written again only when it changes) */
  const saved = useRef<({ id: string; cue: number; hot: (number | null)[]; grid: BeatGrid | null } | null)[]>([null, null, null, null]);
  /** control changes from MIDI and keys, merged and applied once per frame */
  const pending = useRef<Partial<DeckState>[]>([{}, {}, {}, {}]);
  const pendingTimer = useRef(0);
  const sr = mixer?.ctx.sampleRate ?? 48000;

  const upd = (i: number, patch: Partial<DeckState>) => setDecks((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  /** a deck as it is about to be (with control changes not yet applied) */
  const live = (i: number): DeckState => ({ ...decksRef.current[i], ...pending.current[i] });
  /** for controls moved many times a second (MIDI faders): merged, applied every 16 ms */
  const updSoon = (i: number, patch: Partial<DeckState>) => {
    Object.assign(pending.current[i], patch);
    if (pendingTimer.current) return;
    pendingTimer.current = window.setTimeout(() => {
      pendingTimer.current = 0;
      const p = pending.current;
      pending.current = [{}, {}, {}, {}];
      setDecks((ds) => ds.map((d, j) => (Object.keys(p[j]).length ? { ...d, ...p[j] } : d)));
    }, 16);
  };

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
            if (r.playing !== cur.playing || r.armed !== cur.armed) upd(i, { playing: r.playing, armed: r.armed });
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

  // the library (IndexedDB: it outlives the session)
  useEffect(() => {
    let dead = false;
    TrackLibrary.open().then(
      (l) => !dead && setLib(l),
      () => {},
    );
    return () => {
      dead = true;
    };
  }, []);

  // state → engine
  for (let i = 0; i < MAX_DECKS; i++) {
    const d = decks[i];
    /* eslint-disable react-hooks/rules-of-hooks */
    useEffect(() => { mixer?.decks[i].setTrim(d.trim); }, [mixer, d.trim, i]);
    useEffect(() => { d.eq.forEach((v, b) => mixer?.decks[i].setEq(b, v)); }, [mixer, d.eq, i]);
    useEffect(() => { mixer?.decks[i].setFilter(d.filter); }, [mixer, d.filter, i]);
    useEffect(() => { mixer?.decks[i].setFx(d.fx, d.fxAmount, d.fxBeats, (d.grid?.bpm ?? 120) * d.tempo); }, [mixer, d.fx, d.fxAmount, d.fxBeats, d.grid, d.tempo, i]);
    useEffect(() => { mixer?.decks[i].setFader(d.fader); }, [mixer, d.fader, i]);
    useEffect(() => { mixer?.decks[i].setCue(d.pfl); }, [mixer, d.pfl, i]);
    useEffect(() => { mixer?.setXfSide(i, d.side); }, [mixer, d.side, i]);
    // with Sync on, the sync pass sets the tempo (with its small phase corrections)
    useEffect(() => {
      if (!d.sync) mixer?.decks[i].send({ type: 'tempo', value: d.tempo });
    }, [mixer, d.tempo, d.sync, i]);
    useEffect(() => { mixer?.decks[i].send({ type: 'keylock', value: d.keylock }); }, [mixer, d.keylock, i]);
    useEffect(() => { mixer?.decks[i].send({ type: 'pitch', value: d.pitch }); }, [mixer, d.pitch, i]);
    useEffect(() => { mixer?.decks[i].send({ type: 'loop', value: d.loop && { start: d.loop.start, end: d.loop.end } }); }, [mixer, d.loop, i]);
    useEffect(() => { mixer?.decks[i].send({ type: 'stem-levels', levels: d.stemOn.map((on) => (on ? 1 : 0)) }); }, [mixer, d.stemOn, i]);
    /* eslint-enable react-hooks/rules-of-hooks */
  }
  useEffect(() => { mixer?.setCrossfader(xf, curve); }, [mixer, xf, curve]);
  useEffect(() => { mixer?.setMaster(masterDb); }, [mixer, masterDb]);
  useEffect(() => { mixer?.setPhones(phonesDb, phonesMix); }, [mixer, phonesDb, phonesMix]);

  const stopAll = () => {
    mixer?.decks.forEach((d) => d.send({ type: 'pause' }));
    mixer?.sampler.send({ type: 'stop' });
  };
  useEffect(() => registerStop(stopAll));

  // Files asks before removing a track that is on a deck
  useEffect(
    () =>
      store.registerUsage((id) => {
        const on = decksRef.current.map((d, i) => (d.fileId === id ? i : -1)).filter((i) => i >= 0);
        if (!on.length) return null;
        const playing = on.some((i) => decksRef.current[i].playing);
        return `It is loaded on deck ${on.map((i) => DECK_LETTERS[i]).join(' and ')}${playing ? ' and playing' : ''}: it will be ejected.`;
      }),
    [store],
  );

  // ── the Master deck: kept on a deck with a beat grid ──
  useEffect(() => {
    const ok = (j: number) => j < deckCount && !!decks[j].fileId && !!decks[j].grid;
    if (leader !== null && ok(leader)) return;
    const next = [0, 1, 2, 3].find((j) => ok(j) && !decks[j].sync) ?? [0, 1, 2, 3].find(ok) ?? null;
    if (next !== leader) setLeader(next);
    if (next !== null && decks[next].sync) upd(next, { sync: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decks, deckCount, leader]);

  const pos = (i: number) => mixerRef.current?.decks[i].position() ?? 0;
  const send = (i: number, m: DeckMessage) => mixerRef.current?.decks[i].send(m);

  // ── Sync: a phase lock on the Master deck, through tempo changes on either side ──
  const syncTick = () => {
    const mx = mixerRef.current;
    const L = leaderRef.current;
    if (!mx || L === null) return;
    const ds = decksRef.current;
    const ld = ds[L];
    if (!ld.grid) return;
    const rate = mx.ctx.sampleRate;
    const lr = mx.decks[L].report;
    const lSec = mx.decks[L].position() / rate;
    const lRunning = lr.playing && !lr.scratching && lr.speed > 0.25;
    const lBpm = bpmAt(ld.grid, lSec) * (lRunning ? lr.speed : ld.tempo);
    for (let i = 0; i < countRef.current; i++) {
      const d = ds[i];
      if (!d.sync || i === L || !d.grid || !d.fileId) continue;
      const ch = mx.decks[i];
      const fSec = ch.position() / rate;
      const own = bpmAt(d.grid, fSec);
      if (!(own > 0) || !(lBpm > 0)) continue;
      // the follower's beat is the Master's, or twice / half it (a 70 BPM track against 140)
      const m = lBpm / own > 1.5 ? 0.5 : lBpm / own < 0.67 ? 2 : 1;
      const base = (lBpm * m) / own;
      let tempo = base;
      const r = ch.report;
      if (lRunning && r.playing && !r.scratching && !r.armed) {
        // where each is within the beat of the faster one (beats line up with every beat of it)
        const fF = m < 1 ? 2 : 1;
        const fL = m > 1 ? 2 : 1;
        let e = frac(beatAt(d.grid, fSec) * fF) - frac(beatAt(ld.grid, lSec) * fL);
        if (e >= 0.5) e -= 1;
        if (e < -0.5) e += 1;
        if (syncSnap.current[i]) {
          syncSnap.current[i] = false;
          // just synced: onto the beat at once
          if (Math.abs(e) > 0.02) {
            ch.send({ type: 'seek', frame: frameOf(d, beatAt(d.grid, fSec) - e / fF, rate) });
            e = 0;
          }
        }
        // then small corrections (at most ±3 %), which keep it on the beat as a band drifts
        tempo = base * (1 - Math.max(-0.03, Math.min(0.03, e * 0.5)));
      }
      ch.send({ type: 'tempo', value: tempo });
      if (Math.abs(base - d.tempo) > 0.0008) upd(i, { tempo: base, range: Math.abs(base - 1) * 100 > d.range ? 50 : d.range });
    }
  };
  const syncKey = decks.map((d) => (d.sync ? 1 : 0)).join('');
  useEffect(() => {
    if (!mixer || !syncKey.includes('1')) return;
    const id = window.setInterval(syncTick, 25);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixer, syncKey, deckCount]);

  // ── loading ──
  /** Empties a deck (its mixer settings and switches stay). */
  const doEject = (i: number) => {
    const ch = mixerRef.current?.decks[i];
    stemJobs.current[i]?.cancel();
    stemJobs.current[i] = null;
    slipBy.current[i].clear();
    const seq = ++deckSeq.current[i];
    if (ch) {
      ch.send({ type: 'pause' });
      ch.send({ type: 'loop', value: null });
      // after the pause has faded out (no click), the track's memory is let go (unless a track was loaded since)
      window.setTimeout(() => {
        if (deckSeq.current[i] === seq) ch.send({ type: 'load', L: new Float32Array(0), R: new Float32Array(0) });
      }, 40);
    }
    saved.current[i] = null;
    upd(i, { ...blankDeck(i), ...keepOnLoad(decksRef.current[i]) });
  };
  const eject = (i: number) => {
    const d = decksRef.current[i];
    if (!d.fileId) return;
    if (d.playing && !window.confirm(`Deck ${DECK_LETTERS[i]} is playing ${d.name}. Eject it?`)) return;
    doEject(i);
  };
  // a track removed from Files leaves its deck
  useEffect(() => {
    decksRef.current.forEach((d, i) => {
      if (d.fileId && !d.loading && !store.file(d.fileId)) doEject(i);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  /** Splits deck i's track into stems in a worker; they reach the deck piece by piece from the start. */
  const startStems = (i: number, seq: number, L?: Float32Array, R?: Float32Array) => {
    const mx = mixerRef.current;
    if (!mx) return;
    stemJobs.current[i]?.cancel();
    stemJobs.current[i] = null;
    const job = ++stemSeq.current[i];
    const mine = () => deckSeq.current[i] === seq && stemSeq.current[i] === job;
    upd(i, { stems: 'working', stemProgress: 0 });
    const run = async () => {
      let l = L;
      let r = R;
      if (!l || !r) {
        const f = store.file(decksRef.current[i].fileId);
        if (!f) return;
        const data = await toRate(f.data, mx.ctx.sampleRate);
        l = data.channels[0].slice();
        r = (data.channels[1] ?? data.channels[0]).slice();
      }
      if (!mine()) return;
      const asm = new StemAssembler(l.length, (index, arrs) => mx.decks[i].send({ type: 'stems', index, data: arrs }, arrs.map((a) => a.buffer as ArrayBuffer)));
      let shown = 0;
      const h = separateStems(
        l,
        r,
        mx.ctx.sampleRate,
        (c) => {
          if (mine()) asm.push(c);
        },
        (x) => {
          if (!mine() || x - shown < 0.02) return;
          shown = x;
          upd(i, { stemProgress: x });
        },
      );
      stemJobs.current[i] = h;
      await h.done;
      if (mine()) upd(i, { stems: 'ready', stemProgress: 1 });
    };
    run().catch((err) => {
      if (!mine()) return;
      upd(i, { stems: 'failed' });
      onError(`Deck ${DECK_LETTERS[i]}'s track could not be split into stems: ${err instanceof Error ? err.message : String(err)}`);
    });
  };

  /** Puts a track played on a deck into the library (once), with what the deck knows about it. */
  const addToLibrary = (i: number, f: AudioFile, seq: number) => {
    const l = libRef.current;
    if (!l) return;
    if (f.libraryId) {
      if (l.track(f.libraryId)) void l.markPlayed(f.libraryId);
      return;
    }
    // recordings, bounces and generated sounds have no file of their own: they stay out
    if (!f.source) return;
    const d = decksRef.current[i];
    let energy: number | null = null;
    try {
      energy = estimateEnergy(f.data);
    } catch {
      /* no energy rating */
    }
    const grid = d.fileId === f.id ? d.grid : null;
    l.addFile(f.name, f.source, {
      duration: frames(f.data) / f.data.sampleRate,
      bpm: grid ? Math.round(grid.bpm * 100) / 100 : null,
      key: f.key?.camelot ?? null,
      keyName: f.key?.name ?? null,
      energy,
      grid,
    })
      .then((t) => {
        f.libraryId = t.id;
        void l.markPlayed(t.id);
        const cur = decksRef.current[i];
        if (deckSeq.current[i] !== seq || cur.fileId !== f.id) return;
        // a track the library knew already: its saved cue points and grid come back (unless set on the deck since)
        const rate = mixerRef.current?.ctx.sampleRate ?? 48000;
        const patch: Partial<DeckState> = { libraryId: t.id };
        const untouched = cur.hot.every((h) => h === null);
        if (untouched && t.hot?.some(Boolean)) patch.hot = Array.from({ length: HOT_CUES }, (_, k) => (t.hot?.[k] ? Math.round(t.hot[k]!.t * rate) : null));
        if (t.cue != null && cur.cue === saved.current[i]?.cue) patch.cue = Math.round(t.cue * rate);
        if (t.grid && !f.grid) patch.grid = t.grid as BeatGrid;
        saved.current[i] = { id: t.id, cue: patch.cue ?? cur.cue, hot: patch.hot ?? cur.hot, grid: patch.grid ?? cur.grid };
        upd(i, patch);
      })
      .catch(() => {
        /* the library is a convenience: the deck plays on without it */
      });
  };

  const load = async (i: number, fileId: string, force = false) => {
    const f = store.file(fileId);
    const mx = mixerRef.current;
    if (!f || !mx) return;
    if (!force && decksRef.current[i].playing && !window.confirm(`Deck ${DECK_LETTERS[i]} is playing. Load ${f.name} anyway?`)) return;
    const seq = ++deckSeq.current[i];
    stemJobs.current[i]?.cancel();
    stemJobs.current[i] = null;
    slipBy.current[i].clear();
    upd(i, { loading: true });
    try {
      const rate = mx.ctx.sampleRate;
      const data = await toRate(f.data, rate);
      if (deckSeq.current[i] !== seq) return;
      const L = data.channels[0].slice();
      const R = (data.channels[1] ?? data.channels[0]).slice();
      // the arrays are handed to the audio thread (their length reads 0 here afterwards)
      const length = L.length;
      const forStems = autoStemsRef.current ? [L.slice(), R.slice()] : null;
      const ch = mx.decks[i];
      ch.send({ type: 'pause' });
      ch.send({ type: 'loop', value: null });
      ch.send({ type: 'load', L, R }, [L.buffer, R.buffer]);
      const cacheKey = `${f.id}:${f.rev}`;
      let bands = bandCache.get(cacheKey) ?? null;
      const want = { tempo: f.tempo === undefined, key: f.key === undefined, bands: !bands, beats: f.beats === undefined };
      if (want.tempo || want.key || want.bands || want.beats) {
        const r = await analyzeAudio(f.data, want);
        if (r.tempo !== undefined) f.tempo = r.tempo;
        if (r.key !== undefined) f.key = r.key;
        if (r.beats !== undefined) f.beats = r.beats;
        if (r.bands) {
          bands = r.bands;
          bandCache.set(cacheKey, bands);
        }
        store.emit();
      }
      if (deckSeq.current[i] !== seq) return;
      // removed from Files while it was loading
      if (!store.file(f.id)) return doEject(i);
      const dur = length / rate;
      const lt = f.libraryId ? libRef.current?.track(f.libraryId) : null;
      const found = f.beats ?? (f.tempo ? fixedGrid(f.tempo.bpm, f.tempo.firstBeat, dur) : null);
      const grid = f.grid ?? (lt?.grid as BeatGrid | null | undefined) ?? found;
      const cue = Math.max(0, lt?.cue != null ? Math.round(lt.cue * rate) : grid ? Math.round(timeAt(grid, 0) * rate) : 0);
      const hot = Array.from({ length: HOT_CUES }, (_, k) => (lt?.hot?.[k] ? Math.round(lt.hot[k]!.t * rate) : null));
      upd(i, { ...blankDeck(i), ...keepOnLoad(decksRef.current[i]), fileId: f.id, libraryId: f.libraryId ?? null, name: f.name, length, grid, liveGrid: f.beats ?? null, key: f.key ?? null, bands, cue, hot });
      saved.current[i] = f.libraryId ? { id: f.libraryId, cue, hot, grid } : null;
      ch.send({ type: 'seek', frame: cue });
      if (forStems) startStems(i, seq, forStems[0], forStems[1]);
      // after the deck is ready: the library's hashing and the energy rating take a moment
      window.setTimeout(() => {
        if (deckSeq.current[i] === seq) addToLibrary(i, f, seq);
      }, 400);
    } catch (err) {
      if (deckSeq.current[i] !== seq) return;
      onError(err instanceof Error ? err.message : 'The track could not be loaded.');
      upd(i, { loading: false });
    }
  };

  /** Loads a library track: from Files when it is there already, else decoded from the library's copy. */
  const loadLibrary = async (i: number, trackId: string) => {
    const l = libRef.current;
    if (!l || !mixerRef.current) return;
    const t = l.track(trackId);
    if (!t) return;
    if (decksRef.current[i].playing && !window.confirm(`Deck ${DECK_LETTERS[i]} is playing. Load ${t.name} anyway?`)) return;
    const have = store.files.find((f) => f.libraryId === trackId);
    if (have) return load(i, have.id, true);
    const seq = ++deckSeq.current[i];
    upd(i, { loading: true });
    try {
      const blob = await l.blob(trackId);
      if (!blob) throw new Error('its audio is missing from the library');
      const { decodeNative } = await import('./AudioWorkstation');
      const data = await decodeNative(blob);
      if (deckSeq.current[i] !== seq) return;
      const f = store.add(t.name, data, { source: blob, libraryId: trackId, activate: false });
      await load(i, f.id, true);
    } catch (err) {
      if (deckSeq.current[i] !== seq) return;
      upd(i, { loading: false });
      onError(`${t.name} could not be loaded: ${err instanceof Error ? err.message : String(err)}.`);
    }
  };

  // cue points and grid edits are saved to the library (a moment after the last change)
  const saveTimer = useRef([0, 0, 0, 0]);
  useEffect(() => {
    if (!lib) return;
    decks.forEach((d, i) => {
      const s = saved.current[i];
      if (!d.libraryId || d.loading || !s || s.id !== d.libraryId) return;
      if (s.cue === d.cue && s.hot === d.hot && s.grid === d.grid) return;
      clearTimeout(saveTimer.current[i]);
      saveTimer.current[i] = window.setTimeout(() => {
        const cur = decksRef.current[i];
        if (cur.libraryId !== s.id) return;
        saved.current[i] = { id: s.id, cue: cur.cue, hot: cur.hot, grid: cur.grid };
        void lib.update(s.id, {
          cue: Math.round((cur.cue / sr) * 1000) / 1000,
          hot: cur.hot.map((h) => (h === null ? null : { t: Math.round((h / sr) * 1000) / 1000, color: HOT_COLORS[cur.hot.indexOf(h)] })),
          grid: cur.grid,
          bpm: cur.grid ? Math.round(cur.grid.bpm * 100) / 100 : null,
        });
      }, 800);
    });
  }, [lib, decks, sr]);

  // ── slipping: the shadow runs while any slipped action lasts ──
  const slipOn = (i: number, why: string) => {
    const s = slipBy.current[i];
    if (!s.size) send(i, { type: 'slip', on: true });
    s.add(why);
  };
  const slipOff = (i: number, why: string) => {
    const s = slipBy.current[i];
    if (!s.delete(why) || s.size) return;
    send(i, { type: 'slip', on: false });
  };

  // ── transport ──
  /**
   * The context time at which deck i, starting from frame `from`, has its beats on the Master's
   * (or another playing deck's) when Quantize or its Sync is on. A deck at double or half the
   * other's tempo lines up with every beat of the faster one. Null: nothing to line up with.
   */
  const alignedStart = (i: number, earliest: number, from: number): number | null => {
    const mx = mixerRef.current;
    const d = decksRef.current[i];
    if (!mx || !d.grid || !(qRes > 0 || d.sync)) return null;
    const rate = mx.ctx.sampleRate;
    const running = (j: number) => {
      const r = mx.decks[j].report;
      return j !== i && j < countRef.current && !!decksRef.current[j].grid && r.playing && !r.scratching && r.speed >= 0.25;
    };
    const L = leaderRef.current;
    const ref = L !== null && running(L) ? L : [0, 1, 2, 3].find(running);
    if (ref === undefined) return null;
    const o = decksRef.current[ref];
    const r = mx.decks[ref].report;
    const oAt = r.position / rate + r.speed * (earliest - r.time); // the other deck's place (track seconds) at `earliest`
    const oBeat = 60 / (bpmAt(o.grid!, oAt) * r.speed); // seconds per beat of the other deck, as it plays now
    const oSince = frac(beatAt(o.grid!, oAt)) * oBeat; // seconds since its last beat
    const dBeat = 60 / (bpmAt(d.grid, from / rate) * d.tempo);
    const dSince = frac(beatAt(d.grid, from / rate)) * dBeat;
    const period = Math.min(oBeat, dBeat);
    return earliest + ((((dSince - oSince) % period) + period) % period);
  };
  /**
   * Starts the given decks. Several start together, to the sample; a deck started while another
   * plays waits for the beat (see alignedStart); otherwise it starts at once. `from`: where a
   * deck starts when it was just moved (its reported position is not up to date yet).
   */
  const startDecks = (ids: number[], from?: number) => {
    const mx = mixerRef.current;
    if (!mx) return;
    const go = ids.filter((i) => decksRef.current[i].fileId && !decksRef.current[i].loading && !decksRef.current[i].playing);
    if (!go.length) return;
    const earliest = out.ctx.currentTime + 0.04; // (out.ctx resumes a suspended context: this is a click or a key)
    for (const i of go) {
      const at = alignedStart(i, earliest, from ?? pos(i));
      if (at !== null) mx.decks[i].send({ type: 'play', at });
      else if (go.length > 1) mx.decks[i].send({ type: 'play', at: earliest });
      else mx.decks[i].send({ type: 'play' });
    }
  };
  const playPause = (i: number) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    if (d.playing || d.armed) send(i, { type: 'pause' });
    else startDecks([i]);
  };
  const loadedDecks = [0, 1, 2, 3].filter((i) => i < deckCount && decks[i].fileId && !decks[i].loading);
  const allRunning = loadedDecks.length > 0 && loadedDecks.every((i) => decks[i].playing || decks[i].armed);
  /** every deck on screen with a track: all playing → stop them; otherwise start the stopped ones together */
  const playAll = () => {
    const ids = [0, 1, 2, 3].filter((i) => i < countRef.current && decksRef.current[i].fileId && !decksRef.current[i].loading);
    if (!ids.length) return;
    if (ids.every((i) => decksRef.current[i].playing || decksRef.current[i].armed)) ids.forEach((i) => send(i, { type: 'pause' }));
    else startDecks(ids);
  };
  /** CDJ cue: stopped, it makes this the cue point (on the grid with Quantize, unless `exact`); playing, it goes back to it and stops */
  const cue = (i: number, exact = false) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    if (d.playing || d.armed) {
      send(i, { type: 'seek', frame: d.cue });
      send(i, { type: 'pause' });
    } else {
      const at = exact ? Math.round(pos(i)) : snapFrame(d, pos(i), sr, qRes);
      upd(i, { cue: at });
      send(i, { type: 'seek', frame: at });
    }
  };
  /**
   * Jumps deck i to `frame`. Playing with Quantize on, the jump keeps the beat: it lands within
   * half a beat of `frame`, at the same place in the beat as the deck was, so the music stays in
   * time (with the other decks and for the dance floor).
   */
  const jumpTo = (i: number, frame: number) => {
    const d = decksRef.current[i];
    let to = frame;
    if (qRes > 0 && d.grid && d.playing) {
      const bh = beatOf(d, frame, sr);
      let delta = frac(beatOf(d, pos(i), sr)) - frac(bh);
      if (delta >= 0.5) delta -= 1;
      if (delta < -0.5) delta += 1;
      to = frameOf(d, bh + delta, sr);
    }
    to = Math.max(0, Math.min(Math.max(0, d.length - 1), to));
    send(i, { type: 'seek', frame: to });
    return to;
  };

  // hot cues: an empty one saves (on the grid with Quantize; Alt: exactly here); a saved one jumps there; Shift clears
  const saveHot = (i: number, k: number, exact: boolean) => {
    const d = decksRef.current[i];
    const at = exact ? Math.round(pos(i)) : snapFrame(d, pos(i), sr, qRes);
    upd(i, { hot: d.hot.map((x, j) => (j === k ? at : x)) });
  };
  const clearHot = (i: number, k: number) => {
    const d = decksRef.current[i];
    upd(i, { hot: d.hot.map((x, j) => (j === k ? null : x)) });
  };
  const hotDown = (i: number, k: number, m: PressMods) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    if (m.shiftKey || shiftHeld.current) return clearHot(i, k);
    const h = d.hot[k];
    if (m.altKey || h === null) return saveHot(i, k, m.altKey);
    if (d.slip && d.playing) {
      // momentary: it plays while held, then the track carries on where it would have been
      slipOn(i, `hot${k}`);
      padHeld.current[i][k] = 'hot';
    }
    const to = jumpTo(i, h);
    if (!d.playing) startDecks([i], to);
  };
  const hotUp = (i: number, k: number) => {
    if (padHeld.current[i][k] !== 'hot') return;
    padHeld.current[i][k] = null;
    slipOff(i, `hot${k}`);
  };

  /** a temporary loop (a roll or a slice) in place of the deck's loop */
  const holdLoop = (i: number, k: number, kind: string, start: number, end: number, beats: number) => {
    const d = decksRef.current[i];
    if (heldLoop.current[i] === undefined) heldLoop.current[i] = d.loop;
    padHeld.current[i].forEach((x, j) => {
      if (x === 'roll' || x === 'slice') padHeld.current[i][j] = null;
    });
    padHeld.current[i][k] = kind;
    slipOn(i, 'held');
    send(i, { type: 'loop', value: { start, end } });
    upd(i, { loop: { start, end, beats } });
  };
  const releaseLoop = (i: number, k: number) => {
    const kind = padHeld.current[i][k];
    if (kind !== 'roll' && kind !== 'slice') return;
    padHeld.current[i][k] = null;
    const prev = heldLoop.current[i] ?? null;
    heldLoop.current[i] = undefined;
    send(i, { type: 'loop', value: prev && { start: prev.start, end: prev.end } });
    upd(i, { loop: prev });
    slipOff(i, 'held');
  };
  const roll = (i: number, k: number) => {
    const d = decksRef.current[i];
    if (!d.playing) return;
    const beats = ROLL_BEATS[k];
    const p = pos(i);
    const start = d.grid ? snapFrame(d, p, sr, Math.min(1, beats), 'floor') : Math.round(p);
    holdLoop(i, k, 'roll', start, plusBeats(d, start, beats, sr), beats);
  };
  const slice = (i: number, k: number) => {
    const d = decksRef.current[i];
    if (!d.grid) return onError('The slicer needs a beat grid (no tempo was found in this track).');
    const p = pos(i);
    const dom = slicerStart(d, p, sr);
    const s0 = frameOf(d, dom + k, sr);
    holdLoop(i, k, 'slice', s0, frameOf(d, dom + k + 1, sr), 1);
    // into the slice at the same place in the beat: the rhythm carries on
    send(i, { type: 'seek', frame: frameOf(d, dom + k + frac(beatOf(d, p, sr)), sr) });
    if (!d.playing) startDecks([i], s0);
  };
  const beatJump = (i: number, beats: number) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    if (d.loop) {
      const loop = { start: plusBeats(d, d.loop.start, beats, sr), end: plusBeats(d, d.loop.end, beats, sr), beats: d.loop.beats };
      send(i, { type: 'loop', value: { start: loop.start, end: loop.end } });
      upd(i, { loop });
    }
    send(i, { type: 'seek', frame: Math.max(0, Math.min(d.length - 1, plusBeats(d, pos(i), beats, sr))) });
  };
  const setPitch = (i: number, st: number) => {
    const v = Math.max(-12, Math.min(12, Math.round(st)));
    send(i, { type: 'pitch', value: v });
    upd(i, { pitch: v });
  };
  const pitchPlay = (i: number, k: number) => {
    const d = decksRef.current[i];
    setPitch(i, PITCH_STEPS[d.pitchRange][k]);
    const to = jumpTo(i, d.hot[d.pitchCue] ?? d.cue);
    if (!d.playing) startDecks([i], to);
  };
  const padDown = (i: number, k: number, m: PressMods) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    switch (d.padMode) {
      case 'hot':
        return hotDown(i, k, m);
      case 'roll':
        return roll(i, k);
      case 'slicer':
        return slice(i, k);
      case 'jump':
        return beatJump(i, JUMP_BEATS[k]);
      case 'pitch':
        return pitchPlay(i, k);
    }
  };
  const padUp = (i: number, k: number) => {
    hotUp(i, k);
    releaseLoop(i, k);
  };

  const autoLoop = (i: number, beats: number, exact = false) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    if (d.loop && d.loop.beats === beats) {
      upd(i, { loop: null });
      slipOff(i, 'loop');
      return;
    }
    const start = d.loop ? d.loop.start : exact ? Math.round(pos(i)) : snapFrame(d, pos(i), sr, qRes, 'floor');
    if (!d.loop && d.slip && d.playing) slipOn(i, 'loop');
    upd(i, { loop: { start, end: plusBeats(d, start, beats, sr), beats } });
  };
  const resizeLoop = (i: number, factor: number) => {
    const d = decksRef.current[i];
    if (!d.loop) return;
    const beats = Math.max(1 / 32, Math.min(64, d.loop.beats * factor));
    upd(i, { loop: { ...d.loop, end: plusBeats(d, d.loop.start, beats, sr), beats } });
  };

  const sync = (i: number) => {
    const d = decksRef.current[i];
    if (d.sync) return upd(i, { sync: false });
    if (!d.fileId) return;
    if (!d.grid) return onError('Sync needs a beat grid on this deck (no tempo was found in its track).');
    const ok = (j: number) => j !== i && j < countRef.current && !!decksRef.current[j].fileId && !!decksRef.current[j].grid;
    let L = leaderRef.current;
    if (L === null || !ok(L)) {
      const cands = [0, 1, 2, 3].filter(ok);
      const ds = decksRef.current;
      L = cands.find((j) => ds[j].playing && !ds[j].sync) ?? cands.find((j) => ds[j].playing) ?? cands.find((j) => !ds[j].sync) ?? cands[0] ?? null;
      if (L === null) return onError('Sync needs a track with a beat grid on another deck to follow.');
      setLeader(L);
      leaderRef.current = L;
      if (decksRef.current[L].sync) upd(L, { sync: false });
    }
    syncSnap.current[i] = true;
    upd(i, { sync: true });
  };
  const makeLeader = (i: number) => {
    const d = decksRef.current[i];
    if (!d.grid) return;
    setLeader(i);
    leaderRef.current = i;
    if (d.sync) upd(i, { sync: false });
  };
  const keyMatch = (i: number) => {
    const d = decksRef.current[i];
    const L = leaderRef.current;
    const lk = L !== null && L !== i ? heardKey(decksRef.current[L]) : null;
    if (!d.key || !lk) return;
    const byTempo = d.keylock ? 0 : Math.round(12 * Math.log2(d.tempo));
    for (const p of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
      if (compatibleKeys(keyOf(d.key.tonic + byTempo + p, d.key.mode).camelot).includes(lk.camelot)) return setPitch(i, p);
    }
  };
  const stem = (i: number, k: number, solo: boolean) => {
    const d = decksRef.current[i];
    if (!d.fileId || d.loading) return;
    if (d.stems === 'none' || d.stems === 'failed') startStems(i, deckSeq.current[i]);
    const on = (solo ? (d.stemOn.every((x, j) => x === (j === k)) ? [true, true, true, true] : d.stemOn.map((_, j) => j === k)) : d.stemOn.map((x, j) => (j === k ? !x : x))) as DeckState['stemOn'];
    upd(i, { stemOn: on });
  };
  const reverse = (i: number, down: boolean) => {
    const d = decksRef.current[i];
    if (down) {
      if (!d.playing || reversing.current[i]) return;
      reversing.current[i] = true;
      if (d.slip) slipOn(i, 'rev');
      send(i, { type: 'scratch', value: -d.tempo });
    } else if (reversing.current[i]) {
      reversing.current[i] = false;
      send(i, { type: 'scratch', value: null });
      slipOff(i, 'rev');
    }
  };
  const touch = (i: number, down: boolean) => {
    const d = decksRef.current[i];
    if (down && d.slip && d.playing) slipOn(i, 'jog');
    else if (!down) slipOff(i, 'jog');
  };
  /** a controller's jog wheel: turned while touched it scratches, else it bends a playing deck or moves a stopped one */
  const jogTouch = (i: number, down: boolean) => {
    const j = jog.current[i];
    j.touched = down;
    clearTimeout(j.idle);
    if (!decksRef.current[i].fileId) return;
    send(i, { type: 'scratch', value: down ? 0 : null });
    touch(i, down);
  };
  const jogNudge = (i: number, rev: number) => {
    const d = decksRef.current[i];
    const j = jog.current[i];
    if (!d.fileId) return;
    const now = performance.now();
    const dt = Math.max(5, Math.min(60, now - (j.t || now - 16))) / 1000;
    j.t = now;
    clearTimeout(j.idle);
    if (j.touched) {
      send(i, { type: 'scratch', value: Math.max(-8, Math.min(8, (rev * 1.8) / dt)) });
      j.idle = window.setTimeout(() => j.touched && send(i, { type: 'scratch', value: 0 }), 50);
    } else if (d.playing) {
      send(i, { type: 'bend', value: 1 + Math.max(-0.2, Math.min(0.2, rev * 8)) });
      j.idle = window.setTimeout(() => send(i, { type: 'bend', value: 1 }), 80);
    } else send(i, { type: 'seek', frame: Math.max(0, pos(i) + rev * 1.8 * sr) });
  };

  // beat grid corrections: kept with the file (and in the library)
  const setGrid = (i: number, grid: BeatGrid) => {
    const f = store.file(decksRef.current[i].fileId);
    if (f) f.grid = grid;
    upd(i, { grid });
  };
  const gridScale = (i: number, k: 0.5 | 2) => {
    const g = decksRef.current[i].grid;
    if (g) setGrid(i, scaleGrid(g, k));
  };
  const gridDownbeat = (i: number) => {
    const g = decksRef.current[i].grid;
    if (g) setGrid(i, setDownbeatAt(g, pos(i) / sr));
  };
  const gridShift = (i: number, ms: number) => {
    const g = decksRef.current[i].grid;
    if (g) setGrid(i, shiftGrid(g, ms / 1000));
  };
  const gridLive = (i: number, on: boolean) => {
    const d = decksRef.current[i];
    if (!d.grid) return;
    if (on) {
      if (d.liveGrid?.dynamic) setGrid(i, d.liveGrid);
    } else {
      // a steady grid at the track's typical tempo, its bars where the live grid has them
      const fixed = fixedGrid(d.grid.bpm, timeAt(d.grid, 0), d.length / sr);
      setGrid(i, setDownbeatAt(fixed, timeAt(d.grid, d.grid.downbeat)));
    }
  };

  // ── recording ──
  const toggleRec = async () => {
    if (!mixer) return;
    if (recording === null) {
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

  // ── headphones and outputs ──
  const applyRoute = (r: CueRoute, device = '') => {
    if (!mixer) return;
    mixer.setCueRoute(r, device).then(
      () => {
        setRoute(r);
        setRouteDevice(device);
      },
      (err) => {
        setRoute('off');
        onError(`The headphones could not be set up that way: ${err instanceof Error ? err.message : String(err)}`);
      },
    );
  };
  const applyOutput = (id: string) => {
    mixer?.setOutputDevice(id).then(
      () => setOutputDevice(id),
      (err) => onError(`That output could not be used: ${err instanceof Error ? err.message : String(err)}`),
    );
  };

  const setDeckCount = (n: 2 | 4) => {
    if (n === deckCount) return;
    if (n === 2) {
      const busy = [2, 3].filter((i) => decksRef.current[i].playing || decksRef.current[i].armed);
      if (busy.length && !window.confirm(`${busy.length > 1 ? 'Decks C and D are' : `Deck ${DECK_LETTERS[busy[0]]} is`} playing. Stop ${busy.length > 1 ? 'them' : 'it'} and show two decks?`)) return;
      busy.forEach((i) => send(i, { type: 'pause' }));
      [2, 3].forEach((i) => decksRef.current[i].sync && upd(i, { sync: false }));
    }
    setDeckCountState(n);
    writePref(DECKS_KEY, String(n));
    // four decks on a short window need the drawer's room (its tabs stay, to open it again)
    const viewH = mainRef.current?.closest('.ap-dj')?.clientHeight ?? 1000;
    if (n === 4 && drawerOpen && viewH < 700) {
      setDrawerOpen(false);
      onInfo('Four decks need the room on this screen, so the Beats & samples drawer is closed. Open it again with its tab under the decks.');
    }
  };

  // every action, as the latest render has it (controls and timers call through this)
  const act = useRef<Acts>(null as unknown as Acts);
  act.current = {
    load: (i, id) => void load(i, id),
    loadLibrary: (i, id) => void loadLibrary(i, id),
    loadDropped: (i, file) => {
      if (!addFile) return onInfo('Add the file to Files first (the Add button), then drag it onto the deck.');
      void addFile(file).then((f) => {
        if (f) void load(i, f.id);
      });
    },
    eject,
    playPause,
    cue,
    padDown,
    padUp,
    clearHot,
    setMode: (i, mode: PadMode) => upd(i, { padMode: mode }),
    setPitchRange: (i, r: PitchRange) => upd(i, { pitchRange: r }),
    setPitchCue: (i, k) => upd(i, { pitchCue: k }),
    autoLoop,
    resizeLoop,
    sync,
    makeLeader,
    toggleKeylock: (i) => upd(i, { keylock: !decksRef.current[i].keylock }),
    setPitch,
    keyMatch,
    setTempoPct: (i, pct) => upd(i, { tempo: 1 + pct / 100, sync: false }),
    setRange: (i, r) => upd(i, { range: r }),
    bend: (i, v) => send(i, { type: 'bend', value: v }),
    scratch: (i, v) => send(i, { type: 'scratch', value: v }),
    touch,
    reverse,
    toggleSlip: (i) => upd(i, { slip: !decksRef.current[i].slip }),
    stem,
    gridScale,
    gridDownbeat,
    gridShift,
    gridLive,
    seekFraction: (i, x) => {
      const d = decksRef.current[i];
      if (d.length) send(i, { type: 'seek', frame: Math.max(0, Math.min(1, x)) * d.length });
    },
    hotDown,
    hotUp,
    beatJump,
    jogNudge,
    jogTouch,
    playAll,
    toggleRec: () => void toggleRec(),
  };

  // ── keyboard and MIDI controls ──
  // the controls read these without waiting for a render
  const xfSync = useRef<(v: number) => void>(() => {});
  const levels = useRef({ master: masterDb, phones: phonesDb, mix: phonesMix });
  levels.current = { master: masterDb, phones: phonesDb, mix: phonesMix };
  const recRefState = useRef(false);
  recRefState.current = recording !== null;
  useEffect(() => {
    if (!defaultsSet) {
      controls.setDefaults(defaultMappings());
      defaultsSet = true;
    }
    const a = () => act.current;
    const t: ControlTarget[] = [];
    const press = (m?: Partial<PressMods>): PressMods => ({ shiftKey: !!m?.shiftKey || mods.current.shiftKey || shiftHeld.current, altKey: !!m?.altKey || mods.current.altKey });
    for (let i = 0; i < MAX_DECKS; i++) {
      const n = i + 1;
      const group = `Deck ${DECK_LETTERS[i]}`;
      const chan = `Channel ${DECK_LETTERS[i]}`;
      const d = () => live(i);
      const btn = (id: string, label: string, down: () => void, up?: () => void, lit?: () => boolean) => t.push({ id: `deck${n}.${id}`, label, group, kind: 'button', press: down, release: up, lit });
      const tog = (id: string, label: string, down: () => void, lit: () => boolean, g = group) => t.push({ id: `deck${n}.${id}`, label, group: g, kind: 'toggle', press: down, lit });
      const range = (id: string, label: string, get: () => number, set: (v: number) => void, g = chan) => t.push({ id: `deck${n}.${id}`, label, group: g, kind: 'range', get, set, nudge: (dv) => set(clamp01(get() + dv)) });
      btn('play', 'Play / pause', () => a().playPause(i), undefined, () => d().playing);
      btn('cue', 'Cue', () => a().cue(i, press().altKey), undefined, () => !!d().fileId && !d().playing);
      tog('sync', 'Sync', () => a().sync(i), () => d().sync);
      tog('master', 'Master (Sync follows it)', () => a().makeLeader(i), () => leaderRef.current === i);
      tog('keylock', 'Key lock', () => a().toggleKeylock(i), () => d().keylock);
      tog('slip', 'Slip', () => a().toggleSlip(i), () => d().slip);
      btn('reverse', 'Reverse (hold)', () => a().reverse(i, true), () => a().reverse(i, false));
      for (let k = 0; k < HOT_CUES; k++) {
        btn(`pad${k + 1}`, `Pad ${k + 1} (in the pad mode)`, () => a().padDown(i, k, press()), () => a().padUp(i, k), () => {
          const x = d();
          return x.padMode === 'hot' ? x.hot[k] !== null : x.padMode === 'pitch' ? Math.round(x.pitch) === PITCH_STEPS[x.pitchRange][k] : false;
        });
        btn(`hot${k + 1}`, `Hot cue ${k + 1} (Shift: clear, Alt: save here)`, () => a().hotDown(i, k, press()), () => a().hotUp(i, k), () => d().hot[k] !== null);
      }
      for (const m of PAD_MODES) tog(`mode.${m.id}`, `Pad mode: ${m.name}`, () => a().setMode(i, m.id), () => d().padMode === m.id);
      for (const b of LOOP_BEATS) btn(`loop${b}`, `${b}-beat loop`, () => a().autoLoop(i, b, press().altKey), undefined, () => d().loop?.beats === b);
      btn('loop.halve', 'Halve the loop', () => a().resizeLoop(i, 0.5));
      btn('loop.double', 'Double the loop', () => a().resizeLoop(i, 2));
      btn('jump.back', 'Beat jump back 4 beats', () => a().beatJump(i, -4));
      btn('jump.fwd', 'Beat jump forward 4 beats', () => a().beatJump(i, 4));
      btn('key.down', 'Key down a semitone', () => a().setPitch(i, d().pitch - 1));
      btn('key.up', 'Key up a semitone', () => a().setPitch(i, d().pitch + 1));
      btn('keymatch', 'Match the key to the Master', () => a().keyMatch(i));
      STEMS.forEach((s, k) => tog(`stem.${s.id}`, `Stem: ${s.name}`, () => a().stem(i, k, false), () => d().stemOn[k]));
      btn('nudge.slow', 'Nudge slower (hold)', () => a().bend(i, 0.96), () => a().bend(i, 1));
      btn('nudge.fast', 'Nudge faster (hold)', () => a().bend(i, 1.04), () => a().bend(i, 1));
      btn('eject', 'Eject', () => a().eject(i));
      range(
        'tempo',
        'Tempo fader',
        () => clamp01(0.5 + ((d().tempo - 1) * 100) / d().range / 2),
        (v) => {
          const x = d();
          updSoon(i, { tempo: 1 + ((clamp01(v) - 0.5) * 2 * x.range) / 100, sync: false });
        },
        group,
      );
      t.push({ id: `deck${n}.jog`, label: 'Jog wheel (touch: scratch)', group, kind: 'jog', nudge: (rev) => a().jogNudge(i, rev), press: () => a().jogTouch(i, true), release: () => a().jogTouch(i, false) });
      const trim = lin(-12, 12);
      range('trim', 'Trim', () => trim.to(d().trim), (v) => updSoon(i, { trim: trim.from(v) }));
      (['low', 'mid', 'high'] as const).forEach((band, b) =>
        range(`eq.${band}`, `EQ ${band}`, () => eqMap.to(d().eq[b]), (v) => {
          const eq = [...d().eq] as DeckState['eq'];
          eq[b] = eqMap.from(v);
          updSoon(i, { eq });
        }),
      );
      const filt = lin(-1, 1);
      range('filter', 'Filter', () => filt.to(d().filter), (v) => updSoon(i, { filter: Math.abs(filt.from(v)) < 0.02 ? 0 : filt.from(v) }));
      range('fx', 'Effect amount', () => d().fxAmount, (v) => updSoon(i, { fxAmount: clamp01(v) }));
      range('fader', 'Channel fader', () => d().fader, (v) => updSoon(i, { fader: clamp01(v) }));
      tog('pfl', 'Headphone cue', () => upd(i, { pfl: !decksRef.current[i].pfl }), () => d().pfl, chan);
    }
    const mix = (id: string, label: string, extra: Partial<ControlTarget> & { kind: ControlTarget['kind'] }) => t.push({ id: `mixer.${id}`, label, group: 'Mixer', ...extra });
    const xfr = lin(-1, 1);
    const xfNow = { v: 0 };
    mix('crossfader', 'Crossfader', {
      kind: 'range',
      get: () => xfr.to(xfNow.v),
      set: (v) => {
        xfNow.v = Math.abs(xfr.from(v)) < 0.02 ? 0 : xfr.from(v);
        setXf(xfNow.v);
      },
      nudge: (dv) => {
        xfNow.v = Math.max(-1, Math.min(1, xfNow.v + dv * 2));
        setXf(xfNow.v);
      },
    });
    xfSync.current = (v: number) => {
      xfNow.v = v;
    };
    const mst = lin(-24, 6);
    mix('master', 'Master level', { kind: 'range', get: () => mst.to(levels.current.master), set: (v) => setMasterDb(Math.round(mst.from(v) * 10) / 10) });
    const ph = lin(-30, 6);
    mix('phones.level', 'Headphone level', { kind: 'range', get: () => ph.to(levels.current.phones), set: (v) => setPhonesDb(Math.round(ph.from(v) * 10) / 10) });
    mix('phones.mix', 'Headphone mix (cue / master)', { kind: 'range', get: () => levels.current.mix, set: (v) => setPhonesMix(clamp01(v)) });
    mix('playall', 'Play / stop all decks', { kind: 'button', press: () => a().playAll() });
    mix('rec', 'Record the mix', { kind: 'toggle', press: () => a().toggleRec(), lit: () => recRefState.current });
    mix('shift', 'Shift (hold: pads clear hot cues)', {
      kind: 'button',
      press: () => {
        shiftHeld.current = true;
      },
      release: () => {
        shiftHeld.current = false;
      },
    });
    const padGroup = 'Sample pads';
    for (let k = 0; k < 8; k++) t.push({ id: `pads.p${k + 1}`, label: `Sample pad ${k + 1}`, group: padGroup, kind: 'button', press: () => padRef.current?.press(k), release: () => padRef.current?.release(k) });
    t.push({ id: 'pads.beat', label: 'Start / stop the beat', group: padGroup, kind: 'toggle', press: () => padRef.current?.beat() });
    t.push({ id: 'pads.stop', label: 'Stop the pads', group: padGroup, kind: 'button', press: () => padRef.current?.stop() });
    const off = controls.register(t);
    if (readPref(MIDI_KEY) === '1') void controls.startMidi();
    const offSub = controls.subscribe(() => {
      if (controls.midiState().started) writePref(MIDI_KEY, '1');
    });
    const blur = () => controls.releaseAll();
    window.addEventListener('blur', blur);
    return () => {
      off();
      offSub();
      window.removeEventListener('blur', blur);
      controls.releaseAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { xfSync.current(xf); }, [xf]);
  // controller lights follow the decks
  useEffect(() => { controls.refreshLights(); }, [decks, leader, recording, deckCount]);
  // learning a key while Controls is open (its window is outside the DJ view)
  useEffect(() => {
    if (!mapping) return;
    const kd = (e: KeyboardEvent) => {
      if (controls.learning() && controls.handleKey(e, 'down')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('keydown', kd, true);
    return () => document.removeEventListener('keydown', kd, true);
  }, [mapping]);

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, select, textarea')) return;
    // a focused knob or fader keeps its own arrow keys
    if (el.closest('[role="slider"]') && /^(Arrow|Page|Home|End)/.test(e.key)) return;
    mods.current = { shiftKey: e.shiftKey, altKey: e.altKey };
    if (controls.handleKey(e.nativeEvent, 'down')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onKeyUp = (e: RKeyboardEvent<HTMLDivElement>) => {
    mods.current = { shiftKey: e.shiftKey, altKey: e.altKey };
    if (controls.handleKey(e.nativeEvent, 'up')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onBlur = (e: RFocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) controls.releaseAll();
  };

  // ── drawing (every frame while the view is on screen) ──
  const scrollRefs = useMemo(() => Array.from({ length: MAX_DECKS }, () => createRef<HTMLCanvasElement>()), []);
  const deckRefs = useMemo<DeckRefs[]>(
    () =>
      Array.from({ length: MAX_DECKS }, () => ({
        over: createRef<HTMLCanvasElement>(),
        head: createRef<HTMLDivElement>(),
        jog: createRef<HTMLDivElement>(),
        time: createRef<HTMLSpanElement>(),
        bpm: createRef<HTMLElement>(),
        pads: createRef<HTMLDivElement>(),
      })),
    [],
  );
  const recRef = useRef<HTMLSpanElement>(null);
  // the decks and mixer get the height that is left: faders and jog wheels are sized to it
  const mainRef = useRef<HTMLDivElement>(null);
  const [mainH, setMainH] = useState(460);
  useEffect(() => {
    const el = mainRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => {
      const h = Math.round(e.contentRect.height);
      // (0 while the view is hidden)
      if (h > 0) setMainH(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const drawOverview = (cv: HTMLCanvasElement, d: DeckState) => {
    const W = cv.clientWidth || 300;
    const H = cv.clientHeight || 20;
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
  };

  const drawScroll = (i: number) => {
    const cv = scrollRefs[i].current;
    const d = decksRef.current[i];
    const mx = mixerRef.current;
    if (!cv || !mx) return;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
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
    // the beat grid: the track's own beats (a live grid bends with the band)
    if (d.grid && d.grid.beats.length) {
      const gr = d.grid;
      const last = gr.beats.length - 1;
      for (let k = Math.max(0, Math.ceil(beatAt(gr, t0))); k <= last; k++) {
        const x = (gr.beats[k] - t0) / secPerPx;
        if (x > W) break;
        const bar = (((k - gr.downbeat) % 4) + 4) % 4 === 0;
        g.fillStyle = bar ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.25)';
        g.fillRect(Math.round(x), bar ? 0 : H - 6, 1, bar ? H : 6);
        if (bar) g.fillRect(Math.round(x), 0, 1, 6);
      }
    }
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
    // slipping: where the track would be (it carries on from there)
    const slip = mx.decks[i].report.slip;
    if (slip !== null) {
      const x = (slip / sr - t0) / secPerPx;
      if (x >= 0 && x <= W) {
        g.fillStyle = 'rgba(255, 255, 255, 0.55)';
        for (let y = 0; y < H; y += 6) g.fillRect(Math.round(x), y, 2, 3);
      }
    }
    g.fillStyle = '#ff3b3b';
    g.fillRect(Math.round(W / 2) - 1, 0, 2, H);
  };

  useFrame(active && !!mixer, () => {
    const mx = mixerRef.current!;
    for (let i = 0; i < countRef.current; i++) {
      drawScroll(i);
      const d = decksRef.current[i];
      const r = deckRefs[i];
      const p = pos(i);
      const ov = r.over.current;
      if (ov) {
        const k = `${d.fileId}|${ov.clientWidth}|${ov.clientHeight}|${!!d.bands}`;
        if (ov.dataset.k !== k) {
          ov.dataset.k = k;
          drawOverview(ov, d);
        }
      }
      if (r.head.current) r.head.current.style.left = `${d.length ? (p / d.length) * 100 : 0}%`;
      if (r.jog.current) r.jog.current.style.transform = `rotate(${((p / sr / 1.8) * 360) % 360}deg)`;
      if (r.time.current) r.time.current.textContent = d.fileId ? `${formatClock(p / sr, 2)}  −${formatClock(Math.max(0, (d.length - p) / sr), 1)}` : '';
      // a live grid's tempo moves as the band does
      if (r.bpm.current && d.grid) r.bpm.current.textContent = (bpmAt(d.grid, p / sr) * d.tempo).toFixed(1);
      // the slicer: the slice playing now
      const pads = r.pads.current;
      if (pads) {
        const now = d.padMode === 'slicer' && d.grid && d.fileId ? Math.floor(beatOf(d, p, sr) - slicerStart(d, p, sr)) : -1;
        if (pads.dataset.now !== String(now)) {
          pads.dataset.now = String(now);
          pads.querySelectorAll('.ap-pad').forEach((el, k) => el.classList.toggle('is-now', k === now));
        }
      }
      meters.current[i]?.set(analyserPeakDb(mx.decks[i].meter, scratch as Float32Array<ArrayBuffer>));
    }
    meters.current[4]?.set(analyserPeakDb(mx.masterMeter, scratch as Float32Array<ArrayBuffer>));
    meters.current[5]?.set(analyserPeakDb(mx.masterMeterR, scratch as Float32Array<ArrayBuffer>));
    if (recRef.current && recording !== null) recRef.current.textContent = formatClock((performance.now() - recording) / 1000, 0);
  });

  // ── the scrolling waveforms: drag a stopped deck's track by hand to an exact spot (a finger per deck) ──
  const waveDrag = useRef(new Map<number, { i: number; x: number; frame: number; secPerPx: number }>());
  const onWaveDown = (e: RPointerEvent<HTMLDivElement>, i: number) => {
    const d = decksRef.current[i];
    if (e.button !== 0 || !mixer || !d.fileId || d.loading || d.playing || d.armed) return;
    capturePointer(e.currentTarget, e.pointerId);
    e.currentTarget.classList.add('is-dragging');
    waveDrag.current.set(e.pointerId, { i, x: e.clientX, frame: pos(i), secPerPx: (zoomSec / (e.currentTarget.clientWidth || 1)) * d.tempo });
  };
  const onWaveMove = (e: RPointerEvent<HTMLDivElement>) => {
    const g = waveDrag.current.get(e.pointerId);
    if (!g || !mixer) return;
    const d = decksRef.current[g.i];
    // the waveform follows the pointer: dragging it left brings later music under the play head
    g.frame -= (e.clientX - g.x) * g.secPerPx * sr * (e.shiftKey ? 0.1 : 1);
    g.frame = Math.max(0, Math.min(d.length - 1, g.frame));
    g.x = e.clientX;
    send(g.i, { type: 'seek', frame: Math.round(g.frame) });
  };
  const onWaveUp = (e: RPointerEvent<HTMLDivElement>) => {
    waveDrag.current.delete(e.pointerId);
    e.currentTarget.classList.remove('is-dragging');
  };

  const shown = Array.from({ length: deckCount }, (_, i) => i);
  const four = deckCount === 4;
  const samplerDecks: SamplerDeck[] = shown.map((i) => ({ loaded: !!decks[i].fileId && !decks[i].loading, grid: decks[i].grid, tempo: decks[i].tempo, key: heardKey(decks[i]) }));
  const leaderKey = leader !== null ? heardKey(decks[leader]) : null;
  const deckH = four ? (mainH - 6) / 2 : mainH;
  // (the deck's header, the tempo label and the nudge buttons take the rest; a little more on the four-deck layout)
  const tempoLength = Math.round(Math.max(52, Math.min(150, deckH - (four ? 124 : 112))));
  // the mixer's knobs, buttons and crossfader take about this much height at each density (measured);
  // the channel faders get the rest. A short window gets two knob columns per channel instead of one.
  const mixFixed = MIX_FIXED[four ? 1 : 0];
  // one column only on a tall window (it shows every value, but leaves the faders shorter than two columns do)
  const mixDensity: 0 | 1 | 2 = mainH >= mixFixed[0] + 150 ? 0 : mainH >= mixFixed[1] + 60 ? 1 : 2;
  const faderLength = Math.round(Math.max(40, Math.min(170, mainH - mixFixed[mixDensity])));
  const deck = (i: number) => <DjDeck key={i} i={i} d={decks[i]} store={store} sr={sr} qRes={qRes} leader={leader} leaderKey={leaderKey} compact={four} tempoLength={tempoLength} refs={deckRefs[i]} act={act.current} />;
  const nothingLoaded = shown.every((i) => !decks[i].fileId && !decks[i].loading);

  return (
    <div
      className={cx('ap-dj', four && 'is-four', !drawerOpen && 'is-drawer-closed')}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={onBlur}
      data-file-drop
      // desktop files dropped beside the decks (a deck or the library takes its own) join Files
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length || !addFile) return;
        e.preventDefault();
        const list = Array.from(e.dataTransfer.files);
        void (async () => {
          for (const f of list) await addFile(f);
        })();
      }}
    >
      <div className="ap-dj-bar">
        <div className="ap-seg" role="group" aria-label="Number of decks">
          {([2, 4] as const).map((n) => (
            <button key={n} type="button" className={cx(deckCount === n && 'is-on')} aria-pressed={deckCount === n} onClick={() => setDeckCount(n)} title={n === 2 ? 'Two decks (A and B): bigger controls' : 'Four decks (A, B, C and D): run a vocal, a drop and the next track at once. Decks C and D sit under A and B, their channels on the outside of the mixer.'}>
              {n} decks
            </button>
          ))}
        </div>
        <div className="ap-dj-zoom" role="group" aria-label="Waveform zoom">
          {[4, 8, 16, 32].map((z) => (
            <button key={z} type="button" className={cx(zoomSec === z && 'is-on')} onClick={() => setZoomSec(z)} title={`Zoom: show ${z} seconds of the tracks around the play head`}>
              {z}s
            </button>
          ))}
        </div>
        <label
          className={cx('ap-dj-q', qRes > 0 && 'is-on')}
          title={'Quantize: cue points, hot cues and loops land exactly on the beat grid (in steps of 1, ½ or ¼ beat), jumps keep the beat, and a deck you start while another plays waits for the beat so they are in time.\nOff: everything happens exactly where and when you press. Hold Alt while you press CUE, a hot cue or a loop to ignore Quantize just once.'}
        >
          Quantize
          <select value={qRes} onChange={(e) => setQRes(Number(e.target.value))} aria-label="Quantize">
            <option value={0}>Off</option>
            <option value={1}>1 beat</option>
            <option value={0.5}>½ beat</option>
            <option value={0.25}>¼ beat</option>
          </select>
        </label>
        <label className={cx('ap-dj-q', autoStems && 'is-on')} title="Stems on load: each track is split into vocals, drums, bass and instruments as it loads (in the background, about as long as a few seconds per minute of music), so the stem buttons work at once. Off: a track is split the first time you press one of its stem buttons. Stems use extra memory (about 1½ times the track's own).">
          <input
            type="checkbox"
            checked={autoStems}
            onChange={(e) => {
              setAutoStems(e.target.checked);
              writePref(AUTO_STEMS_KEY, e.target.checked ? '1' : '0');
            }}
          />
          Stems on load
        </label>
        <span className="ap-grow" />
        <button type="button" className="ap-btn ap-text" onClick={() => setMapping(true)} title="Controls: change the keyboard shortcuts, and map a MIDI DJ controller (play, cue, pads, EQs, faders, jog wheels …) by moving the control you want to use">
          <Keyboard size={13} /> Controls
        </button>
        <button type="button" className="ap-btn ap-text" onClick={() => openGuide('audio-pro-dj')} title="The DJ guide: step by step, from loading a track to your first mix">
          <CircleHelp size={13} /> Guide
        </button>
      </div>
      <div className="ap-dj-waves">
        {shown.map((i) => {
          const d = decks[i];
          const grab = !!d.fileId && !d.loading && !d.playing && !d.armed;
          return (
            <div
              key={i}
              className={cx('ap-dj-wave', `ap-dj-wave-${DECK_LETTERS[i].toLowerCase()}`, grab && 'is-grab')}
              onPointerDown={(e) => onWaveDown(e, i)}
              onPointerMove={onWaveMove}
              onPointerUp={onWaveUp}
              onPointerCancel={onWaveUp}
              title={
                d.fileId
                  ? `Deck ${DECK_LETTERS[i]} around the play head (the red line). Blue is bass, orange the mids, white the highs; white lines are beats (tall ones start a bar)${d.grid?.dynamic ? ' — a live grid, so they follow the drummer' : ''}. A dashed line while slipping: where the track will carry on.${grab ? '\nStopped: drag the waveform to move the track by hand to an exact spot (hold Shift for finer moves), then press CUE or a hot cue.' : ''}`
                  : undefined
              }
            >
              <span className="ap-dj-wave-letter">{DECK_LETTERS[i]}</span>
              <canvas ref={scrollRefs[i]} />
            </div>
          );
        })}
        {nothingLoaded && (
          <div className="ap-dj-start">
            <div className="ap-dj-start-head">
              <b>Quick start</b>
              <button type="button" className="ap-link" onClick={() => openGuide('audio-pro-dj')}>
                Step-by-step guide
              </button>
            </div>
            <ol>
              <li>Load a track on each deck: pick one in a deck&apos;s list, drag it from Files, or open the Library below.</li>
              <li>Press ▶ on deck A. With the crossfader in the middle you hear both decks.</li>
              <li>On deck B press Sync, then ▶: it takes A&apos;s tempo, starts on A&apos;s beat and stays on it.</li>
              <li>Blend: turn B&apos;s Low down, bring B&apos;s fader up, then swap the bass. Mute a band&apos;s drums with its Drums stem.</li>
            </ol>
          </div>
        )}
      </div>
      <div className="ap-dj-main" ref={mainRef}>
        <div className="ap-dj-col">{(four ? [0, 2] : [0]).map(deck)}</div>
        <DjMixerPanel
          decks={decks}
          order={four ? [2, 0, 1, 3] : [0, 1]}
          upd={upd}
          meters={meters}
          masterDb={masterDb}
          setMasterDb={setMasterDb}
          xf={xf}
          setXf={setXf}
          curve={curve}
          setCurve={setCurve}
          phonesDb={phonesDb}
          setPhonesDb={setPhonesDb}
          phonesMix={phonesMix}
          setPhonesMix={setPhonesMix}
          route={route}
          routeDevice={routeDevice}
          setRoute={applyRoute}
          outputDevice={outputDevice}
          setOutputDevice={applyOutput}
          outputChannels={mixer?.outputChannels ?? 2}
          playAll={playAll}
          allRunning={allRunning}
          anyLoaded={loadedDecks.length > 0}
          recording={recording !== null}
          toggleRec={() => void toggleRec()}
          recRef={recRef}
          compact={four}
          density={mixDensity}
          faderLength={faderLength}
        />
        <div className="ap-dj-col">{(four ? [1, 3] : [1]).map(deck)}</div>
      </div>
      <div className="ap-dj-drawer">
        <div className="ap-dj-tabs" role="tablist" aria-label="Below the decks">
          <button type="button" role="tab" aria-selected={drawer === 'pads'} className={cx(drawer === 'pads' && drawerOpen && 'is-active')} onClick={() => (drawer === 'pads' ? setDrawerOpen((v) => !v) : (setDrawer('pads'), setDrawerOpen(true)))} title="Beats & samples: a beat player and eight sample pads (air horns, sirens, wubs …) in time with the decks. The pad keys work even when this is closed.">
            <Drum size={13} /> Beats &amp; samples
          </button>
          <button type="button" role="tab" aria-selected={drawer === 'library'} className={cx(drawer === 'library' && drawerOpen && 'is-active')} onClick={() => (drawer === 'library' ? setDrawerOpen((v) => !v) : (setDrawer('library'), setDrawerOpen(true)))} title="Library: every track you have played or added, kept between sessions with its cue points, beat grid, BPM, key and energy. Sort, search, make crates (playlists), and drag a track onto a deck.">
            <Library size={13} /> Library{lib && !lib.persistent ? ' (this session only)' : ''}
          </button>
          <span className="ap-grow" />
          <button type="button" className="ap-icon" onClick={() => setDrawerOpen((v) => !v)} aria-label={drawerOpen ? 'Close the drawer' : 'Open the drawer'} title={drawerOpen ? 'Close the drawer: more room for the decks (the pads and their keys keep working)' : 'Open the drawer'}>
            {drawerOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
        </div>
        <div className={cx('ap-dj-drawer-body', drawer === 'library' && 'is-lib')} hidden={!drawerOpen}>
          <div className="ap-dj-pane" hidden={drawer !== 'pads'}>
            <DjSampler store={store} mixer={mixer} decks={samplerDecks} active={active && drawerOpen && drawer === 'pads'} quantize={qRes > 0} onError={onError} showView={showView} padRef={padRef} />
          </div>
          <div className="ap-dj-pane ap-dj-libpane" hidden={drawer !== 'library'}>
            {lib ? (
              <LibraryPanel
                library={lib}
                deckCount={deckCount}
                deckTracks={shown.map((i) => decks[i].libraryId)}
                deckKeys={shown.map((i) => heardKey(decks[i])?.camelot ?? null)}
                onLoad={(trackId, i) => void loadLibrary(i, trackId)}
                onError={onError}
              />
            ) : (
              <div className="ap-empty">
                <span className="spinner" /> Opening the library…
              </div>
            )}
          </div>
        </div>
      </div>
      {mapping && <BindingsPanel registry={controls} onClose={() => setMapping(false)} />}
    </div>
  );
}
