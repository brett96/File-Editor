/**
 * Audio Pro ▸ Sounds: beats and sounds made on the spot, in the tempo and key you set.
 *
 *   Beats      24 genre grooves (house, techno, trap, dubstep, riddim, drum & bass, dembow …)
 *              in a step sequencer: 16 steps a bar, velocities, rolls, swing, four drum kits,
 *              per-instrument level / tune / length, and a bass lane whose wobble speed can
 *              change every beat (wub · wub-wub · wubwubwub).
 *   Sounds     basses and wubs, DJ effects and transitions, computer sounds, background beds.
 *
 * Everything can be previewed (a loop keeps playing while you edit it: each change is heard on
 * the next pass), added to Files (to edit, arrange or put on a deck), put on a DJ pad, or — for
 * beats — sent to the DJ's beat player and saved to My beats.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { Disc3, FilePlus2, Grid3x3, Play, RotateCcw, Save, Square, Trash2, X } from 'lucide-react';
import { cx } from '../components';
import { BASS_SOUNDS, RATE_LIST, type BassLane, type BassSound, type BassStep, type LfoRate } from '../../core/audio/bass';
import { BEAT_PRESETS, GENRES, GENRE_TEMPOS, MAX_ROWS, STEPS_PER_BAR, clonePattern, newBass, newRow, patternTonic, setBars, type BeatPattern, type BeatRow } from '../../core/audio/beats';
import { DRUM_VOICES, KITS, voiceInfo, type DrumVoice, type KitId } from '../../core/audio/drums';
import { SOUNDS, SOUND_CATEGORIES, cleanValues, soundById, type SoundDef, type SoundParam } from '../../core/audio/sounds';
import { NOTE_NAMES } from '../../core/audio/synth';
import { keyOf } from '../../core/audio/analysis';
import type { AudioData } from '../../core/studio/dsp';
import { Knob, useFrame } from './controls';
import { SamplerChannel, loadWorklets } from './dj-engine';
import { synthRender, tile } from './synth-client';
import type { SynthJob } from './synth-worker';
import { PAD_KEYS, RENDER_SR, beatFileName, deleteUserBeat, ensureLibrary, isPreset, patternAt, saveUserBeat, setPad, soundBeats, soundFileName, soundSettings, type Mode } from './library';
import { dbText, formatClock, useStore, type AudioOut, type AudioStore } from './store';
import type { AudioView } from './AudioWorkstation';

type Sel = { kind: 'beat'; pattern: BeatPattern } | { kind: 'sound'; id: string };
type Values = Record<string, number | string>;

const LENGTHS = [0, 8, 16, 32, 64];
const RATED: BassSound[] = ['wobble', 'growl', 'reese'];

export function SoundsView({ store, out, onError, onInfo, active, registerStop, showView }: {
  store: AudioStore;
  out: AudioOut;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  active: boolean;
  registerStop: (fn: () => void) => () => void;
  showView: (v: AudioView) => void;
}) {
  useStore(store);
  ensureLibrary(store);
  const first = BEAT_PRESETS.find((p) => p.id === 'dubstep') ?? BEAT_PRESETS[0];
  const [sel, setSel] = useState<Sel>(() => ({ kind: 'beat', pattern: clonePattern(first) }));
  const [bpm, setBpm] = useState(first.bpm);
  const [tonic, setTonic] = useState(patternTonic(first) ?? 9);
  const [mode, setMode] = useState<Mode>(first.mode);
  const [values, setValues] = useState<Record<string, Values>>({});
  const [data, setData] = useState<AudioData | null>(null);
  const [rendering, setRendering] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [lengthBars, setLengthBars] = useState(16);
  const [padTarget, setPadTarget] = useState(0);
  const sampler = useRef<SamplerChannel | null>(null);
  const playingRef = useRef(false);
  const shotRef = useRef<{ shot: boolean; at: number }>({ shot: false, at: 0 });
  const taps = useRef<number[]>([]);
  const headRef = useRef<HTMLDivElement>(null);

  const def = sel.kind === 'sound' ? soundById(sel.id) : null;
  const effective = sel.kind === 'beat' ? patternAt(sel.pattern, bpm, tonic, mode) : null;
  const job = useMemo<SynthJob | null>(() => {
    if (effective) return { kind: 'beat', pattern: effective, sr: RENDER_SR };
    if (!def) return null;
    return { kind: 'sound', soundId: def.id, settings: soundSettings(bpm, tonic, mode, values[def.id] ?? {}), sr: RENDER_SR };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, bpm, tonic, mode, values]);
  const jobKey = JSON.stringify(job);
  const isLoop = sel.kind === 'beat' || !!def?.loop;
  const loopBeats = (d: AudioData | null) => (effective ? effective.bars * 4 : def && d ? soundBeats(def, d, bpm) : 0);

  // ── picking ──
  const pickBeat = (p: BeatPattern) => {
    const copy = clonePattern(p);
    setSel({ kind: 'beat', pattern: copy });
    setBpm(copy.bpm);
    const t = patternTonic(copy);
    if (t !== null) {
      setTonic(t);
      setMode(copy.mode);
    }
  };
  const pickSound = (id: string) => setSel({ kind: 'sound', id });
  const editPattern = (fn: (p: BeatPattern) => BeatPattern) => setSel((s) => (s.kind === 'beat' ? { kind: 'beat', pattern: fn(s.pattern) } : s));

  // the DJ's Edit buttons open a beat or a pad here
  useEffect(() => {
    const r = store.soundsRequest;
    if (!active || !r) return;
    store.soundsRequest = null;
    if (r.kind === 'beat') pickBeat(r.pattern);
    else if (soundById(r.soundId)) {
      setSel({ kind: 'sound', id: r.soundId });
      if (r.values) setValues((v) => ({ ...v, [r.soundId]: { ...r.values } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, store.version]);

  // ── preview ──
  const feed = (d: AudioData, loop: boolean, beats: number, start: boolean) => {
    const s = sampler.current;
    if (!s || (!start && !playingRef.current)) return;
    if (loop) {
      s.send({ type: 'stop-pads' });
      s.setBeat(d, beats);
      s.send({ type: 'beat-play', on: true });
    } else {
      s.send({ type: 'beat-play', on: false });
      s.setPad(0, d, false, 0);
      s.send({ type: 'trigger', slot: 0, quantize: false });
    }
    shotRef.current = { shot: !loop, at: s.ctx.currentTime };
  };

  useEffect(() => {
    if (!job) return;
    let dead = false;
    setRendering(true);
    const d0 = job.kind === 'sound' ? soundById(job.soundId) : null;
    const t = window.setTimeout(() => {
      synthRender(job, 'sounds-view').then(
        (d) => {
          if (dead || !d) return;
          setData(d);
          setRendering(false);
          const loop = job.kind === 'beat' || !!d0?.loop;
          const beats = job.kind === 'beat' ? job.pattern.bars * 4 : d0 ? soundBeats(d0, d, job.settings.bpm) : 0;
          feed(d, loop, beats, false);
        },
        (err) => {
          if (dead) return;
          setRendering(false);
          onError(err instanceof Error ? err.message : String(err));
        },
      );
    }, job.kind === 'beat' ? 30 : 90);
    return () => {
      dead = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobKey]);

  useEffect(() => sampler.current?.send({ type: 'tempo', bpm }), [bpm]);

  const stop = () => {
    sampler.current?.send({ type: 'stop' });
    playingRef.current = false;
    setPlaying(false);
  };
  const play = async () => {
    if (!data) return;
    try {
      const ctx = out.ctx;
      await loadWorklets(ctx);
      if (!sampler.current) {
        const s = new SamplerChannel(ctx, ctx.destination);
        s.setBeatLevel(0.9);
        s.setPadLevel(0.9);
        s.onReport = (r) => {
          const sh = shotRef.current;
          if (sh.shot && playingRef.current && r.time > sh.at && !r.pads) {
            playingRef.current = false;
            setPlaying(false);
          }
        };
        sampler.current = s;
      }
      sampler.current.send({ type: 'tempo', bpm });
      playingRef.current = true;
      setPlaying(true);
      feed(data, isLoop, loopBeats(data), true);
    } catch (err) {
      onError(`The preview could not start: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const toggle = () => (playingRef.current ? stop() : void play());
  useEffect(() => registerStop(stop));
  useEffect(() => {
    if (!active) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => () => sampler.current?.dispose(), []);

  // the step under the play head
  useFrame(active && playing && sel.kind === 'beat', () => {
    const s = sampler.current;
    const el = headRef.current;
    if (!s || !el || sel.kind !== 'beat') return;
    const r = s.report;
    const lag = (s.ctx as AudioContext & { outputLatency?: number }).outputLatency || 0;
    const beat = r.beat + r.bps * (Math.max(0, Math.min(0.2, s.ctx.currentTime - r.time)) - lag);
    const total = sel.pattern.bars * 4;
    const n = sel.pattern.bars * STEPS_PER_BAR;
    const u = (((beat % total) + total) % total) / total;
    el.style.left = `${(Math.floor(u * n) / n) * 100}%`;
    el.style.width = `${100 / n}%`;
    el.style.opacity = r.beatOn ? '1' : '0';
  });

  // ── tempo & key ──
  const tap = () => {
    const now = performance.now();
    const t = taps.current.filter((x) => now - x < 2500);
    t.push(now);
    taps.current = t.slice(-6);
    if (t.length >= 3) {
      const span = (t[t.length - 1] - t[0]) / (t.length - 1);
      setBpm(Math.round((60000 / span) * 10) / 10);
    }
  };

  // ── actions ──
  const addToFiles = () => {
    if (!data || !job) return;
    const beats = loopBeats(data);
    const times = isLoop && lengthBars ? Math.max(1, Math.round(lengthBars / Math.max(1, beats / 4))) : 1;
    const a = tile(data, times);
    const name = effective ? beatFileName(effective) : def && job.kind === 'sound' ? soundFileName(def, job.settings) : 'Sound.wav';
    const f = store.add(name, a, { activate: false, dirty: true });
    f.generated = true;
    const synced = !!effective || !!def?.synced;
    const tonal = effective ? !!effective.bass : !!def?.tonal;
    f.tempo = synced ? { bpm, firstBeat: 0, confidence: 1 } : null;
    f.key = tonal ? keyOf(tonic, mode) : null;
    store.emit();
    onInfo(`Added ${f.name} (${formatClock(a.channels[0].length / a.sampleRate, 1)}) to Files: drag it onto a deck or a multitrack track, or edit it in Edit.`);
  };
  const sendToDj = () => {
    if (!effective) return;
    store.djBeat = { ...clonePattern(effective), id: `s-${Date.now().toString(36)}` };
    store.emit();
    onInfo(`${effective.name} is on the DJ's beat player (DJ ▸ Beats & samples). It plays in time with the deck it follows.`);
  };
  const saveBeat = () => {
    if (!effective) return;
    const saved = saveUserBeat(store, effective);
    setSel({ kind: 'beat', pattern: clonePattern(saved) });
    onInfo(`Saved ${saved.name} to My beats.`);
  };
  const putOnPad = () => {
    if (!def) return;
    setPad(store, padTarget, { soundId: def.id, values: cleanValues(def, values[def.id]) });
    onInfo(`DJ pad ${padTarget + 1} (key ${PAD_KEYS[padTarget].toUpperCase()}) is now ${def.name}.`);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea, button, [role="slider"]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  };

  const pads = store.pads ?? [];
  const keyInfo = keyOf(tonic, mode);

  return (
    <div className="ap-snd" tabIndex={-1} onKeyDown={onKey}>
      <div className="ap-toolbar">
        <button type="button" className={cx('ap-btn', 'ap-play', playing && 'is-on')} disabled={!data} onClick={toggle} title="Play / stop the preview (Space). A loop keeps playing while you change it.">
          {playing ? <Square size={14} /> : <Play size={16} />}
        </button>
        <label className="ap-inline-field" title="Tempo: beats, wubs, echoes and risers are made at it">
          <input type="number" min={40} max={300} step={0.1} value={bpm} onChange={(e) => {
            const v = Number(e.target.value);
            if (v >= 40 && v <= 300) setBpm(v);
          }} />
          BPM
        </label>
        <button type="button" className="ap-btn ap-text" onClick={tap} title="Tap along three times or more to set the tempo">
          Tap
        </button>
        <select value="" onChange={(e) => e.target.value && setBpm(Number(e.target.value))} aria-label="Typical tempos" title="Typical tempos of genres">
          <option value="">Genre tempo…</option>
          {GENRE_TEMPOS.map((g) => (
            <option key={g.name} value={g.bpm}>{g.name} · {g.bpm}</option>
          ))}
        </select>
        <label className="ap-inline-field" title="Key: bass lines, wubs, pads and other tonal sounds are made in it">
          Key
          <select value={tonic} onChange={(e) => setTonic(Number(e.target.value))} aria-label="Key note">
            {NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
          </select>
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="Major or minor">
            <option value="minor">minor</option>
            <option value="major">major</option>
          </select>
          <b className="ap-camelot" title="Camelot code (harmonic mixing)">{keyInfo.camelot}</b>
        </label>
        <span className="ap-spacer" />
        {rendering && <span className="spinner" title="Making the sound…" />}
        {isLoop && (
          <select value={lengthBars} onChange={(e) => setLengthBars(Number(e.target.value))} aria-label="Length of the file" title="How long the file Add to Files makes (the loop repeated)">
            {LENGTHS.map((b) => <option key={b} value={b}>{b ? `${b} bars` : 'One loop'}</option>)}
          </select>
        )}
        <button type="button" className="ap-btn ap-primary" disabled={!data} onClick={addToFiles} title="Make a file of it in Files (48 kHz, with its tempo and key) to put on a deck, arrange or edit">
          <FilePlus2 size={14} /> Add to Files
        </button>
        {sel.kind === 'beat' ? (
          <>
            <button type="button" className="ap-btn ap-text" onClick={sendToDj} title="Play this beat on the DJ's beat player, in time with a deck">
              <Disc3 size={14} /> Use in DJ
            </button>
            <button type="button" className="ap-btn ap-text" onClick={saveBeat} title="Save it to My beats (kept on this computer)">
              <Save size={14} /> Save
            </button>
          </>
        ) : (
          <>
            <select value={padTarget} onChange={(e) => setPadTarget(Number(e.target.value))} aria-label="DJ pad" title="Which DJ pad">
              {PAD_KEYS.map((k, i) => (
                <option key={k} value={i}>Pad {i + 1} ({k.toUpperCase()}) · {soundById(pads[i]?.soundId ?? '')?.name ?? 'empty'}</option>
              ))}
            </select>
            <button type="button" className="ap-btn ap-text" onClick={putOnPad} title="Put this sound, with these settings, on the DJ pad (it plays in the decks' tempo and key)">
              <Grid3x3 size={14} /> Put on pad
            </button>
          </>
        )}
      </div>

      <div className="ap-snd-main">
        <nav className="ap-lib" aria-label="Library">
          <details open>
            <summary>Beats</summary>
            {GENRES.map((g) => (
              <Fragment key={g}>
                <h4>{g}</h4>
                {BEAT_PRESETS.filter((p) => p.genre === g).map((p) => (
                  <button key={p.id} type="button" className={cx('ap-lib-item', sel.kind === 'beat' && sel.pattern.id === p.id && 'is-active')} onClick={() => pickBeat(p)} title={p.description ?? `${p.name}: ${p.bpm} BPM`}>
                    <span>{p.name}</span>
                    <small>{p.bpm}</small>
                  </button>
                ))}
              </Fragment>
            ))}
            <h4>My beats</h4>
            {store.userBeats.length ? (
              store.userBeats.map((p) => (
                <div key={p.id} className={cx('ap-lib-item', 'ap-lib-mine', sel.kind === 'beat' && sel.pattern.id === p.id && 'is-active')}>
                  <button type="button" onClick={() => pickBeat(p)} title={`${p.name}: ${p.bpm} BPM`}>
                    <span>{p.name}</span>
                    <small>{Math.round(p.bpm)}</small>
                  </button>
                  <button type="button" className="ap-icon" aria-label={`Delete ${p.name}`} onClick={() => window.confirm(`Delete ${p.name} from My beats?`) && deleteUserBeat(store, p.id)}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            ) : (
              <p className="ap-hint ap-lib-empty">Edit a beat and press Save.</p>
            )}
          </details>
          {SOUND_CATEGORIES.map((c) => (
            <details key={c.id} open>
              <summary title={c.description}>{c.name}</summary>
              {SOUNDS.filter((s) => s.category === c.id).map((s) => (
                <button key={s.id} type="button" className={cx('ap-lib-item', sel.kind === 'sound' && sel.id === s.id && 'is-active')} onClick={() => pickSound(s.id)} title={s.description}>
                  <span>{s.name}</span>
                  <small>{s.loop ? 'loop' : 'one-shot'}</small>
                </button>
              ))}
            </details>
          ))}
        </nav>

        <section className="ap-snd-body">
          {sel.kind === 'beat' ? (
            <BeatEditor p={sel.pattern} edit={editPattern} tonic={tonic} headRef={headRef} />
          ) : def ? (
            <SoundPanel def={def} values={cleanValues(def, values[def.id])} onChange={(v) => setValues((all) => ({ ...all, [def.id]: v }))} />
          ) : null}
          <WavePreview data={data} bpm={sel.kind === 'beat' || def?.synced ? bpm : null} />
          {sel.kind === 'beat' && !isPreset(sel.pattern.id) && !sel.pattern.id.startsWith('u-') && (
            <p className="ap-hint">This beat came from the DJ view. Save it to keep it.</p>
          )}
          <p className="ap-hint">
            Everything here is synthesized as you change it: no samples, so tempo and key are always exact.{' '}
            <button type="button" className="ap-link" onClick={() => showView('dj')}>Open the DJ view</button> to play beats and pads over your tracks.
          </p>
        </section>
      </div>
    </div>
  );
}

// ── beat editor ──

function seedBass(sound: BassSound, bars: number): (BassStep | null)[] {
  const n = bars * STEPS_PER_BAR;
  return Array.from({ length: n }, (_, k) => {
    const s = k % 16;
    if (sound === 'acid') return s % 2 === 0 ? { note: s === 6 ? 12 : 0 } : null;
    if (sound === 'sub' || sound === '808') return s === 0 || s === 10 ? { note: 0 } : s < 6 || (s > 10 && s < 14) ? { note: 0, tie: true } : null;
    return s === 0 ? { note: 0 } : { note: 0, tie: true };
  });
}

function BeatEditor({ p, edit, tonic, headRef }: { p: BeatPattern; edit: (fn: (p: BeatPattern) => BeatPattern) => void; tonic: number; headRef: RefObject<HTMLDivElement | null> }) {
  const N = p.bars * STEPS_PER_BAR;
  const paint = useRef<{ row: string; value: number } | null>(null);
  useEffect(() => {
    const up = () => (paint.current = null);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  const setRow = (id: string, patch: Partial<BeatRow>) => edit((q) => ({ ...q, rows: q.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const setStep = (id: string, k: number, vel: number, roll?: number) =>
    edit((q) => ({
      ...q,
      rows: q.rows.map((r) => {
        if (r.id !== id) return r;
        const steps = r.steps.slice();
        const rolls = r.rolls.slice();
        steps[k] = vel;
        if (roll !== undefined) rolls[k] = roll;
        else if (!vel) rolls[k] = 1;
        return { ...r, steps, rolls };
      }),
    }));
  const setBass = (patch: Partial<BassLane>) => edit((q) => (q.bass ? { ...q, bass: { ...q.bass, ...patch } } : q));

  const stepDown = (e: RPointerEvent, r: BeatRow, k: number) => {
    const v = r.steps[k] ?? 0;
    if (e.button === 2) {
      // right-click: a roll of 2, 3, 4 hits, then back to one
      const roll = v > 0 ? ((r.rolls[k] ?? 1) % 4) + 1 : 2;
      setStep(r.id, k, v > 0 ? v : 0.75, roll);
      return;
    }
    if (e.button !== 0) return;
    const next = e.shiftKey ? (v > 0 && v < 0.7 ? 0 : 0.5) : v > 0 ? 0 : 1;
    paint.current = { row: r.id, value: next };
    setStep(r.id, k, next);
  };
  const stepEnter = (e: RPointerEvent, r: BeatRow, k: number) => {
    const pt = paint.current;
    if (!pt || pt.row !== r.id || !(e.buttons & 1) || (r.steps[k] ?? 0) === pt.value) return;
    setStep(r.id, k, pt.value);
  };

  const rows = p.rows.length + (p.bass ? (RATED.includes(p.bass.sound) ? 2 : 1) : 0);
  const bassInfo = p.bass ? BASS_SOUNDS.find((b) => b.id === p.bass!.sound) ?? BASS_SOUNDS[0] : null;

  return (
    <div className="ap-beat">
      <div className="ap-beat-head">
        <input className="ap-beat-name" value={p.name} maxLength={80} aria-label="Beat name" onChange={(e) => edit((q) => ({ ...q, name: e.target.value }))} />
        <label className="ap-inline-field" title={KITS.find((k) => k.id === p.kit)?.description}>
          Kit
          <select value={p.kit} onChange={(e) => edit((q) => ({ ...q, kit: e.target.value as KitId }))}>
            {KITS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </label>
        <Knob label="Swing" value={p.swing} min={50} max={75} reset={50} step={1} onChange={(v) => edit((q) => ({ ...q, swing: v }))} format={(v) => (v <= 50 ? 'Straight' : `${Math.round(v)}%`)} size={28} />
        <div className="ap-seg" role="group" aria-label="Length">
          {([1, 2, 4] as const).map((b) => (
            <button key={b} type="button" className={cx(p.bars === b && 'is-on')} aria-pressed={p.bars === b} onClick={() => edit((q) => setBars(q, b))} title={b > p.bars ? 'Longer: the bars there are repeated' : undefined}>
              {b} bar{b > 1 ? 's' : ''}
            </button>
          ))}
        </div>
        {p.description && <span className="ap-hint ap-beat-desc">{p.description}</span>}
      </div>

      <div className="ap-beat-grid" style={{ ['--steps' as string]: N, ['--beats' as string]: p.bars * 4 }}>
        {p.rows.map((r) => {
          const info = voiceInfo(r.voice);
          return (
            <Fragment key={r.id}>
              <div className="ap-beat-rowhead" style={{ borderLeftColor: info.color }}>
                <select value={r.voice} aria-label="Instrument" onChange={(e) => {
                  const v = e.target.value as DrumVoice;
                  setRow(r.id, { voice: v, level: voiceInfo(v).level });
                }}>
                  {DRUM_VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <button type="button" className={cx('ap-ms', r.mute && 'is-mute')} aria-pressed={r.mute} onClick={() => setRow(r.id, { mute: !r.mute })} title="Mute">M</button>
                <Knob className="is-mini" label={`${info.name} level`} value={r.level} min={-30} max={6} reset={info.level} step={0.5} onChange={(v) => setRow(r.id, { level: v })} format={(v) => `${dbText(v)} dB`} size={22} />
                <Knob className="is-mini" label={`${info.name} tune`} value={r.tune} min={-12} max={12} reset={0} step={1} bipolar onChange={(v) => setRow(r.id, { tune: v })} format={(v) => `${v > 0 ? '+' : ''}${v} st`} size={22} color="#ffd166" />
                <Knob className="is-mini" label={`${info.name} length`} value={r.decay} min={0.3} max={2.5} reset={1} step={0.05} onChange={(v) => setRow(r.id, { decay: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#c792ea" />
                <button type="button" className="ap-icon" aria-label={`Remove ${info.name}`} onClick={() => edit((q) => ({ ...q, rows: q.rows.filter((x) => x.id !== r.id) }))}>
                  <X size={12} />
                </button>
              </div>
              <div className={cx('ap-beat-steps', r.mute && 'is-muted')} onContextMenu={(e) => e.preventDefault()}>
                {r.steps.map((v, k) => {
                  const roll = r.rolls[k] ?? 1;
                  return (
                    <button
                      key={k}
                      type="button"
                      className={cx('ap-step', Math.floor(k / 4) % 2 === 1 && 'is-alt', k % 16 === 0 && 'is-bar', v > 0 && 'is-on')}
                      style={v > 0 ? { background: info.color, opacity: 0.4 + 0.6 * v } : undefined}
                      aria-label={`${info.name} step ${k + 1}`}
                      aria-pressed={v > 0}
                      onPointerDown={(e) => stepDown(e, r, k)}
                      onPointerEnter={(e) => stepEnter(e, r, k)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setStep(r.id, k, v > 0 ? 0 : 1);
                        }
                      }}
                    >
                      {v > 0 && roll > 1 ? roll : ''}
                    </button>
                  );
                })}
              </div>
            </Fragment>
          );
        })}

        {p.bass && bassInfo && (
          <>
            <div className="ap-beat-rowhead ap-bass-head">
              <select value={p.bass.sound} aria-label="Bass sound" title={bassInfo.description} onChange={(e) => setBass({ sound: e.target.value as BassSound })}>
                {BASS_SOUNDS.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <button type="button" className={cx('ap-ms', p.bass.mute && 'is-mute')} aria-pressed={p.bass.mute} onClick={() => setBass({ mute: !p.bass!.mute })} title="Mute">M</button>
              <Knob className="is-mini" label="Bass level" value={p.bass.level} min={-30} max={6} reset={-4} step={0.5} onChange={(v) => setBass({ level: v })} format={(v) => `${dbText(v)} dB`} size={22} />
              <Knob className="is-mini" label={bassInfo.knobs[0]} value={p.bass.cutoff} min={0} max={1} reset={0.6} step={0.01} onChange={(v) => setBass({ cutoff: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#5ee6d0" />
              <Knob className="is-mini" label={bassInfo.knobs[1]} value={p.bass.resonance} min={0} max={1} reset={0.45} step={0.01} onChange={(v) => setBass({ resonance: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#5ee6d0" />
              <Knob className="is-mini" label={bassInfo.knobs[2]} value={p.bass.drive} min={0} max={1} reset={0.5} step={0.01} onChange={(v) => setBass({ drive: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#ff8a5b" />
              <button type="button" className="ap-icon" aria-label="Remove the bass line" onClick={() => edit((q) => ({ ...q, bass: null }))}>
                <X size={12} />
              </button>
            </div>
            <BassCells lane={p.bass} set={setBass} />
            {RATED.includes(p.bass.sound) && (
              <>
                <div className="ap-beat-rowhead ap-rates-head">
                  <span title="How fast the filter opens and closes, beat by beat: 1/4 = one wub a beat, 1/8 two, 1/8T three, 1/16 four">Wobble speed</span>
                  <select value={p.bass.shape} aria-label="Wobble shape" onChange={(e) => setBass({ shape: e.target.value as BassLane['shape'] })} title="Wobble shape">
                    <option value="sine">Smooth</option>
                    <option value="tri">Triangle</option>
                    <option value="saw">Opening</option>
                    <option value="square">Choppy</option>
                  </select>
                  <select value="" aria-label="Set every beat" onChange={(e) => e.target.value && setBass({ rates: p.bass!.rates.map(() => e.target.value as LfoRate) })} title="Set every beat to one speed">
                    <option value="">All…</option>
                    {RATE_LIST.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div className="ap-rates">
                  {p.bass.rates.map((r, b) => (
                    <select key={b} value={r} aria-label={`Wobble speed, beat ${b + 1}`} className={cx(b % 4 === 0 && 'is-bar')} onChange={(e) => setBass({ rates: p.bass!.rates.map((x, j) => (j === b ? (e.target.value as LfoRate) : x)) })}>
                      {RATE_LIST.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        <div className="ap-beat-play" style={{ gridRow: `1 / ${rows + 1}` }} aria-hidden="true">
          <div ref={headRef} className="ap-beat-playline" />
        </div>
      </div>

      <div className="ap-beat-foot">
        <select value="" disabled={p.rows.length >= MAX_ROWS} aria-label="Add an instrument" onChange={(e) => {
          const v = e.target.value as DrumVoice;
          if (v) edit((q) => ({ ...q, rows: [...q.rows, newRow(v, q.bars)] }));
        }}>
          <option value="">+ Instrument…</option>
          {DRUM_VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        {!p.bass && (
          <select value="" aria-label="Add a bass line" onChange={(e) => {
            const s = e.target.value as BassSound;
            if (s) edit((q) => ({ ...q, bass: { ...newBass(s, tonic, q.bars), steps: seedBass(s, q.bars) } }));
          }}>
            <option value="">+ Bass line…</option>
            {BASS_SOUNDS.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <span className="ap-hint">
          Steps: click on/off · drag to paint · Shift-click soft · right-click roll (2–4 hits). Bass: click a note on/off · drag it up/down for pitch · Shift-click hold/slide · Ctrl-click accent.
        </span>
      </div>
    </div>
  );
}

/** The bass notes: a cell per sixteenth. */
function BassCells({ lane, set }: { lane: BassLane; set: (patch: Partial<BassLane>) => void }) {
  const drag = useRef<{ k: number; y: number; note: number; moved: boolean; created: boolean } | null>(null);
  const lastNote = useRef(0);
  const setStep = (k: number, st: BassStep | null) => set({ steps: lane.steps.map((x, j) => (j === k ? st : x)) });
  const prevNote = (k: number) => {
    for (let j = k - 1; j >= 0; j--) if (lane.steps[j]) return lane.steps[j]!.note;
    return lastNote.current;
  };
  const name = (note: number) => NOTE_NAMES[(((lane.root + note) % 12) + 12) % 12];
  return (
    <div className={cx('ap-beat-steps', 'ap-bass-steps', lane.mute && 'is-muted')} onContextMenu={(e) => e.preventDefault()}>
      {lane.steps.map((st, k) => {
        const prev = k > 0 ? lane.steps[k - 1] : null;
        const hold = !!st?.tie && !!prev && prev.note === st.note;
        return (
          <button
            key={k}
            type="button"
            className={cx('ap-step', 'ap-bass-step', Math.floor(k / 4) % 2 === 1 && 'is-alt', k % 16 === 0 && 'is-bar', st && 'is-on', st?.tie && 'is-tie', st?.accent && 'is-accent')}
            aria-label={`Bass step ${k + 1}${st ? `: ${name(st.note)}${st.tie ? (hold ? ' (held)' : ' (slide)') : ''}` : ''}`}
            title={st ? `${name(st.note)} (${st.note > 0 ? '+' : ''}${st.note})${st.tie ? (hold ? ' held' : ' slide') : ''}${st.accent ? ' accent' : ''}` : 'Rest'}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              if (e.ctrlKey || e.metaKey) {
                if (st) setStep(k, { ...st, accent: !st.accent });
                return;
              }
              if (e.shiftKey) {
                setStep(k, st ? { ...st, tie: !st.tie } : { note: prevNote(k), tie: true });
                return;
              }
              e.currentTarget.setPointerCapture(e.pointerId);
              const created = !st;
              const note = st ? st.note : lastNote.current;
              if (created) setStep(k, { note });
              drag.current = { k, y: e.clientY, note, moved: false, created };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.k !== k) return;
              const semis = Math.round((d.y - e.clientY) / 7);
              if (!semis && !d.moved) return;
              d.moved = true;
              const note = Math.max(-24, Math.min(24, d.note + semis));
              lastNote.current = note;
              const cur = lane.steps[k];
              if (!cur || cur.note !== note) setStep(k, { ...(cur ?? {}), note });
            }}
            onPointerUp={() => {
              const d = drag.current;
              drag.current = null;
              if (d && d.k === k && !d.moved && !d.created) setStep(k, null);
            }}
            onKeyDown={(e) => {
              if (!st) {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setStep(k, { note: lastNote.current });
                }
                return;
              }
              const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
              if (d) {
                e.preventDefault();
                setStep(k, { ...st, note: Math.max(-24, Math.min(24, st.note + d)) });
              } else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setStep(k, null);
              }
            }}
          >
            {st ? (hold ? '–' : st.tie ? `~${name(st.note)}` : name(st.note)) : ''}
          </button>
        );
      })}
    </div>
  );
}

// ── sound panel ──

const unitFmt = (p: SoundParam) => (v: number) =>
  p.unit === '%' ? `${Math.round(v * 100)}%` : p.unit === 'st' ? `${v > 0 ? '+' : ''}${v} st` : p.unit === 's' ? `${v} s` : String(Math.round(v * 100) / 100);

function SoundPanel({ def, values, onChange }: { def: SoundDef; values: Values; onChange: (v: Values) => void }) {
  const cat = SOUND_CATEGORIES.find((c) => c.id === def.category);
  return (
    <div className="ap-sound">
      <header className="ap-sound-head">
        <h3>{def.name}</h3>
        <span className="ap-chip">{cat?.name}</span>
        <span className="ap-chip">{def.loop ? 'Loop' : 'One-shot'}</span>
        {def.synced && <span className="ap-chip" title="Its timing is made at the tempo">Follows tempo</span>}
        {def.tonal && <span className="ap-chip" title="Its notes are made in the key">Follows key</span>}
        <span className="ap-spacer" />
        <button type="button" className="ap-btn ap-text" onClick={() => onChange({})} title="Back to the default settings">
          <RotateCcw size={13} /> Reset
        </button>
      </header>
      <p className="ap-sound-desc">{def.description}</p>
      <div className="ap-sound-params">
        {def.params.map((p) =>
          p.kind === 'number' ? (
            <Knob key={p.id} label={p.label} value={Number(values[p.id])} min={p.min ?? 0} max={p.max ?? 1} step={p.step} reset={Number(p.default)} bipolar={(p.min ?? 0) < 0} onChange={(v) => onChange({ ...values, [p.id]: v })} format={unitFmt(p)} size={42} />
          ) : (
            <div key={p.id} className="ap-sound-choice">
              <span>{p.label}</span>
              <div className="ap-seg" role="group" aria-label={p.label}>
                {p.choices!.map((c) => (
                  <button key={c.value} type="button" className={cx(values[p.id] === c.value && 'is-on')} aria-pressed={values[p.id] === c.value} onClick={() => onChange({ ...values, [p.id]: c.value })}>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** The rendered sound's waveform, with the bars marked when it is in time. */
function WavePreview({ data, bpm }: { data: AudioData | null; bpm: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ro = new ResizeObserver(() => setW(cv.clientWidth || 600));
    ro.observe(cv);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = w;
    const H = cv.clientHeight || 90;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#07090c';
    g.fillRect(0, 0, W, H);
    if (!data) return;
    const n = data.channels[0].length;
    const sec = n / data.sampleRate;
    if (bpm) {
      const beat = 60 / bpm;
      for (let k = 0; k * beat < sec; k++) {
        g.fillStyle = k % 4 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
        g.fillRect(Math.round(((k * beat) / sec) * W), 0, 1, H);
      }
    }
    g.fillStyle = '#38c7a0';
    const mid = H / 2;
    const spp = n / W;
    for (let x = 0; x < W; x++) {
      const a = Math.floor(x * spp);
      const b = Math.min(n, Math.max(a + 1, Math.floor((x + 1) * spp)));
      let lo = 0;
      let hi = 0;
      for (const ch of data.channels) {
        for (let i = a; i < b; i++) {
          const v = ch[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      g.fillRect(x, mid - hi * (mid - 2), 1, Math.max(1, (hi - lo) * (mid - 2)));
    }
  }, [data, bpm, w]);
  const sec = data ? data.channels[0].length / data.sampleRate : 0;
  return (
    <div className="ap-snd-wave">
      <canvas ref={ref} />
      {data && <span className="ap-snd-len">{formatClock(sec, 2)}{bpm ? ` · ${Math.round(((sec * bpm) / 60) * 100) / 100} beats` : ''}</span>}
    </div>
  );
}

