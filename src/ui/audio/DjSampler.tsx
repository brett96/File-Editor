/**
 * DJ ▸ Beats & samples: a beat player and eight sample pads that play in time with the decks.
 *
 * The beat and the tempo-tied pads (wubs, risers, sirens …) run on a clock that follows a deck
 * or runs free at a tempo you type. Following a deck, they are made at that deck's tempo and in
 * its key (or a key you pick) and locked to its beat grid — a live grid too, so they stay on a
 * live band's beat as its drummer drifts — while you ride the tempo fader.
 *
 * One-shot pads play while held (an air horn lasts as long as the pad is down); loops start on
 * a press and stop on the next.
 *
 * The beat and pads go to the master after the crossfader (they stay up whichever deck is live)
 * and to the headphone cue.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Headphones, Pencil, Play, RotateCcw, Square, X } from 'lucide-react';
import { cx } from '../components';
import { BEAT_PRESETS, GENRES, clonePattern, patternTonic, presetById } from '../../core/audio/beats';
import { SOUNDS, SOUND_CATEGORIES, soundById, type SoundCategory } from '../../core/audio/sounds';
import { keyOf, type KeyResult } from '../../core/audio/analysis';
import { NOTE_NAMES } from '../../core/audio/synth';
import { PAD_SLOTS } from '../../core/audio/sampler-core';
import { Knob, useFrame } from './controls';
import type { DjMixer } from './dj-engine';
import type { BeatGrid } from '../../core/audio/beatgrid';
import { holdProps, pressProps } from './touch';
import { synthRender } from './synth-client';
import { PAD_KEYS, RENDER_SR, beatById, ensureLibrary, isPreset, keyName, patternAt, resetPads, setPad, soundBeats, soundSettings, type Mode } from './library';
import type { AudioStore } from './store';
import type { AudioView } from './AudioWorkstation';

/** What the sampler needs to know about a deck. */
export interface SamplerDeck {
  loaded: boolean;
  /** the track's beat grid (its typical tempo is grid.bpm) */
  grid: BeatGrid | null;
  /** the tempo fader (1 = original speed) */
  tempo: number;
  /** the key as it is heard now (key lock, key shift and tempo taken into account) */
  key: KeyResult | null;
}

/** the deck the clock follows, or its own tempo */
type Follow = number | 'free';
const LETTERS = ['A', 'B', 'C', 'D'];

/** the pads as the DJ view plays them (keys, MIDI, Controls) */
export interface PadHandle {
  press(k: number): void;
  release(k: number): void;
  /** start / stop the beat */
  beat(): void;
  stop(): void;
}

const CAT_COLORS: Record<SoundCategory, string> = { bass: '#ff8a5b', fx: '#ffd166', computer: '#5ee6d0', background: '#a3b8ff' };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const filterFmt = (v: number) => (Math.abs(v) < 0.03 ? 'Off' : v < 0 ? `LP ${Math.round(-v * 100)}` : `HP ${Math.round(v * 100)}`);

export function DjSampler({ store, mixer, decks, active, quantize, onError, showView, padRef }: {
  store: AudioStore;
  mixer: DjMixer | null;
  /** the decks on screen */
  decks: SamplerDeck[];
  /** on screen (the beat lights move) */
  active: boolean;
  quantize: boolean;
  onError: (msg: string) => void;
  showView: (v: AudioView) => void;
  padRef: MutableRefObject<PadHandle | null>;
}) {
  ensureLibrary(store);
  const pattern = store.djBeat ?? presetById('house')!;
  const pads = store.pads ?? [];
  const open = true;
  const [follow, setFollow] = useState<Follow>(0);
  const [freeBpm, setFreeBpm] = useState(pattern.bpm);
  const [keyChoice, setKeyChoice] = useState<number | 'auto'>('auto');
  const [beatVol, setBeatVol] = useState(0.8);
  const [beatFilter, setBeatFilter] = useState(0);
  const [padVol, setPadVol] = useState(0.8);
  const [cue, setCue] = useState(false);
  const [editPads, setEditPads] = useState(false);
  const [beatOn, setBeatOn] = useState(false);
  const [padMask, setPadMask] = useState(0);
  const [ready, setReady] = useState<boolean[]>(() => new Array(PAD_SLOTS).fill(false));
  const [beatReady, setBeatReady] = useState(false);
  const lights = useRef<(HTMLSpanElement | null)[]>([]);

  // ── the clock: a deck's tempo and beat grid, or a tempo of its own ──
  const fd = follow === 'free' ? null : (decks[follow] ?? null);
  const following = !!(fd && fd.loaded && fd.grid);
  const tempo = following ? fd!.grid!.bpm * fd!.tempo : freeBpm;
  const tempoR = Math.round(tempo * 100) / 100;
  const pk = patternTonic(pattern);
  const deckKey = fd?.loaded ? fd.key : null;
  const autoKey: { tonic: number; mode: Mode } = deckKey ? { tonic: deckKey.tonic, mode: deckKey.mode } : pk !== null ? { tonic: pk, mode: pattern.mode } : { tonic: 9, mode: 'minor' };
  const key: { tonic: number; mode: Mode } = keyChoice === 'auto' ? autoKey : { tonic: keyChoice % 12, mode: keyChoice >= 12 ? 'major' : 'minor' };

  // the free clock: while a deck is followed it keeps that deck's tempo, so a beat carries on
  // without a jump when the deck is ejected or Free is pressed; on its own, a new beat brings
  // its own tempo
  useEffect(() => {
    if (following) setFreeBpm(tempoR);
  }, [following, tempoR]);
  useEffect(() => {
    if (!following) setFreeBpm(pattern.bpm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pattern.id, pattern.bpm]);

  useEffect(() => {
    if (!mixer) return;
    mixer.followDeck(following ? { deck: follow as number, grid: fd!.grid! } : null, tempo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixer, following, follow, fd?.grid, tempo]);
  // a deck taken off the screen (four decks back to two): follow the first one
  useEffect(() => {
    if (follow !== 'free' && follow >= decks.length) setFollow(0);
  }, [follow, decks.length]);

  // sounds are made again at a new tempo once the tempo fader rests (until then they are read faster or slower)
  const [renderBpm, setRenderBpm] = useState(tempoR);
  useEffect(() => {
    const t = window.setTimeout(() => setRenderBpm(tempoR), 350);
    return () => window.clearTimeout(t);
  }, [tempoR]);

  // ── the beat ──
  const beatJob = patternAt(pattern, renderBpm, key.tonic, key.mode);
  const beatSig = JSON.stringify(beatJob);
  useEffect(() => {
    if (!mixer) return;
    let dead = false;
    synthRender({ kind: 'beat', pattern: beatJob, sr: RENDER_SR }, 'dj-beat').then(
      (d) => {
        if (dead || !d) return;
        mixer.sampler.setBeat(d, beatJob.bars * 4);
        setBeatReady(true);
      },
      (err) => !dead && onError(`The beat could not be made: ${err instanceof Error ? err.message : String(err)}`),
    );
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixer, beatSig]);

  // ── the pads: each made again only when what it depends on changes ──
  const padSig = pads.map((p) => {
    const def = p ? soundById(p.soundId) : null;
    return p && def ? JSON.stringify([p.soundId, p.values, def.synced ? renderBpm : 0, def.tonal ? key : 0]) : null;
  });
  const sigs = useRef<(string | null | undefined)[]>([]);
  useEffect(() => {
    sigs.current = [];
  }, [mixer]);
  useEffect(() => {
    if (!mixer) return;
    pads.forEach((p, k) => {
      const sig = padSig[k];
      if (sigs.current[k] === sig) return;
      sigs.current[k] = sig;
      const def = p ? soundById(p.soundId) : null;
      if (!p || !def || !sig) {
        mixer.sampler.setPad(k, null);
        setReady((r) => r.map((x, j) => (j === k ? false : x)));
        return;
      }
      synthRender({ kind: 'sound', soundId: def.id, settings: soundSettings(renderBpm, key.tonic, key.mode, p.values), sr: RENDER_SR }, `dj-pad-${k}`).then(
        (d) => {
          if (!d || sigs.current[k] !== sig) return;
          mixer.sampler.setPad(k, d, def.loop, soundBeats(def, d, renderBpm), (d as { sustain?: { start: number; end: number } }).sustain);
          setReady((r) => r.map((x, j) => (j === k ? true : x)));
        },
        (err) => onError(`Pad ${k + 1} could not be made: ${err instanceof Error ? err.message : String(err)}`),
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixer, padSig.join('|')]);

  // ── levels ──
  useEffect(() => { mixer?.sampler.setBeatLevel(beatVol); }, [mixer, beatVol]);
  useEffect(() => { mixer?.sampler.setBeatFilter(beatFilter); }, [mixer, beatFilter]);
  useEffect(() => { mixer?.sampler.setPadLevel(padVol); }, [mixer, padVol]);
  useEffect(() => { mixer?.sampler.setCue(cue); }, [mixer, cue]);

  useEffect(() => {
    if (!mixer) return;
    mixer.sampler.onReport = (r) => {
      setBeatOn(r.beatOn);
      setPadMask(r.pads);
    };
    return () => {
      mixer.sampler.onReport = null;
    };
  }, [mixer]);

  // beat lights: where the clock is in the bar
  useFrame(active && open && !!mixer, () => {
    const r = mixer!.sampler.report;
    const beat = r.beat + r.bps * Math.max(0, Math.min(0.2, mixer!.ctx.currentTime - r.time));
    const b = ((Math.floor(beat) % 4) + 4) % 4;
    lights.current.forEach((el, i) => el?.classList.toggle('is-on', i === b));
  });

  // ── playing ──
  const resume = () => {
    if (mixer && mixer.ctx.state === 'suspended') void mixer.ctx.resume();
  };
  const toggleBeat = () => {
    if (!mixer || !beatReady) return;
    resume();
    mixer.sampler.send({ type: 'beat-play', on: !beatOn });
  };
  const press = (k: number) => {
    if (!mixer || !pads[k] || !ready[k]) return;
    resume();
    mixer.sampler.press(k, quantize);
  };
  const release = (k: number) => mixer?.sampler.release(k);
  padRef.current = { press, release, beat: toggleBeat, stop: () => mixer?.sampler.send({ type: 'stop-pads' }) };

  const chooseBeat = (id: string) => {
    const p = beatById(store, id);
    if (!p) return;
    store.djBeat = clonePattern(p);
    store.emit();
  };
  const editBeat = () => {
    store.soundsRequest = { kind: 'beat', pattern: clonePattern({ ...beatJob, id: pattern.id, name: pattern.name }) };
    showView('sounds');
  };
  const editPad = (k: number) => {
    const p = pads[k];
    if (!p) return;
    store.soundsRequest = { kind: 'sound', soundId: p.soundId, values: { ...p.values }, pad: k };
    showView('sounds');
  };

  const sentFromSounds = !isPreset(pattern.id) && !store.userBeats.some((b) => b.id === pattern.id);
  const deckName = follow === 'free' ? '' : LETTERS[follow];

  return (
    <section className={cx('ap-smp', !open && 'is-closed')} aria-label="Beats and samples">
      <div className="ap-smp-row">
        <button type="button" className={cx('ap-btn', 'ap-play', beatOn && 'is-on')} disabled={!mixer || !beatReady} {...pressProps(toggleBeat)} aria-label={beatOn ? 'Stop the beat' : 'Start the beat'} title={beatOn ? 'Stop the beat' : 'Start the beat: it comes in on the next beat, in time with the clock (the deck it follows, or its own tempo)'} data-control="pads.beat">
          {beatOn ? <Square size={13} /> : <Play size={15} />}
        </button>
        <select className="ap-smp-beat" value={pattern.id} onChange={(e) => chooseBeat(e.target.value)} aria-label="Beat" title={`Beat: ${pattern.name}${pattern.description ? `. ${pattern.description}` : ''}\nPick a genre groove or one of My beats; a playing beat switches over without stopping. When no deck's tempo is followed, the tempo changes to the new beat's own.`}>
          {sentFromSounds && <option value={pattern.id}>{pattern.name} (from Sounds)</option>}
          {GENRES.map((g) => (
            <optgroup key={g} label={g}>
              {BEAT_PRESETS.filter((p) => p.genre === g).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          ))}
          {store.userBeats.length > 0 && (
            <optgroup label="My beats">
              {store.userBeats.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          )}
        </select>
        <button type="button" className="ap-icon" onClick={editBeat} aria-label="Edit the beat in Sounds" title="Edit this beat in Sounds: change its steps, drums, kit and bass line, then press Use in DJ there to bring it back">
          <Pencil size={13} />
        </button>
        <span className="ap-smp-lights" aria-hidden="true" title="Beat lights: which beat of the bar (1 to 4) the clock is on">
          {[0, 1, 2, 3].map((i) => <span key={i} ref={(el) => void (lights.current[i] = el)} />)}
        </span>
        {open && (
          <>
            <div className="ap-seg" role="group" aria-label="Beat clock">
              {([...decks.map((_, i) => i), 'free'] as Follow[]).map((f) => (
                <button key={String(f)} type="button" className={cx(follow === f && 'is-on')} aria-pressed={follow === f} onClick={() => setFollow(f)} title={f === 'free' ? 'Free: the beat and pads run at the tempo you type, not tied to a deck' : `Follow deck ${LETTERS[f]}: the beat and pads take its tempo and beat grid (and its key, with Key on auto), so they stay in time with it even when you move its tempo fader or its band speeds up`}>
                  {f === 'free' ? 'Free' : LETTERS[f]}
                </button>
              ))}
            </div>
            {following ? (
              <span className="ap-smp-bpm" title={`Deck ${deckName}'s tempo as it plays now (its track's BPM at its tempo fader setting): the beat and pads follow it`}>
                <b>{tempo.toFixed(2)}</b> BPM
              </span>
            ) : (
              <label className="ap-inline-field" title={follow === 'free' ? 'Tempo of the beat and pads in BPM (beats per minute, 40–300)' : `Deck ${deckName} ${fd?.loaded ? 'has no tempo' : 'is empty'}: the beat and pads run at this tempo (BPM) until it has a track with one`}>
                <input type="number" min={40} max={300} step={0.1} value={freeBpm} onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v >= 40 && v <= 300) setFreeBpm(v);
                }} />
                BPM{follow !== 'free' && <small className="ap-smp-note"> (deck {deckName} {fd?.loaded ? 'has no tempo' : 'is empty'})</small>}
              </label>
            )}
            <select value={keyChoice} onChange={(e) => setKeyChoice(e.target.value === 'auto' ? 'auto' : Number(e.target.value))} aria-label="Key of the beat's bass and the tonal pads" title={`Key the beat's bass line and the tonal pads (wubs, pads, arpeggios …) are made in; drums have no key. Auto (now ${keyName(autoKey.tonic, autoKey.mode)}) takes the followed deck's key, so they are in tune with its track, or else the beat's own. Pick a key to choose it yourself.`}>
              <option value="auto">Key: auto · {keyName(autoKey.tonic, autoKey.mode)}</option>
              {Array.from({ length: 24 }, (_, i) => {
                const m: Mode = i >= 12 ? 'major' : 'minor';
                return <option key={i} value={i}>{NOTE_NAMES[i % 12]} {m} · {keyOf(i % 12, m).camelot}</option>;
              })}
            </select>
            <Knob label="Beat" value={beatVol} min={0} max={1} reset={0.8} step={0.01} onChange={setBeatVol} format={pct} size={28} help="Volume of the beat. The beat and pads go straight to the main mix: the crossfader and the channel faders do not change them." />
            <Knob label="Filter" value={beatFilter} min={-1} max={1} reset={0} step={0.01} bipolar onChange={setBeatFilter} format={filterFmt} size={28} color="#5ee6d0" help="One-knob filter on the beat (not the pads). Left (LP): muffled, only the bass is left. Right (HP): thin, the bass goes. Centre: off. Great for build-ups and for bringing the beat in or out smoothly." />
            <Knob label="Pads" value={padVol} min={0} max={1} reset={0.8} step={0.01} onChange={setPadVol} format={pct} size={28} color="#ffd166" help="Volume of all eight pads together. Like the beat, they go straight to the main mix." />
            <button type="button" className={cx('ap-pfl', cue && 'is-on')} aria-pressed={cue} onClick={() => setCue((v) => !v)} aria-label="Headphone cue for the beat and pads" title="Headphone cue: hear the beat and pads in your headphones too. Turn on Split (in the mixer) to get the cue in one ear and the main mix in the other. They stay in the main mix as well.">
              <Headphones size={14} />
            </button>
          </>
        )}
      </div>

      {open && (
        <div className="ap-smp-row ap-smp-padrow">
          <div className="ap-smp-pads">
            {Array.from({ length: PAD_SLOTS }, (_, k) => {
              const p = pads[k];
              const def = p ? soundById(p.soundId) : null;
              const color = def ? CAT_COLORS[def.category] : '#3a4250';
              const on = (padMask >> k) & 1;
              if (editPads) {
                return (
                  <div key={k} className="ap-smp-pad is-editing" style={{ borderColor: color }}>
                    <span className="ap-smp-pad-key">{k + 1} · {PAD_KEYS[k].toUpperCase()}</span>
                    <select value={p?.soundId ?? ''} aria-label={`Pad ${k + 1} sound`} title={`Sound on pad ${k + 1} (key ${PAD_KEYS[k].toUpperCase()}). A new choice starts with its default settings; the pencil opens it in Sounds to change them.`} onChange={(e) => setPad(store, k, e.target.value ? { soundId: e.target.value, values: {} } : null)}>
                      <option value="">Empty</option>
                      {SOUND_CATEGORIES.map((c) => (
                        <optgroup key={c.id} label={c.name}>
                          {SOUNDS.filter((s) => s.category === c.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <div className="ap-smp-pad-tools">
                      <button type="button" className="ap-icon" disabled={!p} onClick={() => editPad(k)} aria-label={`Edit pad ${k + 1} in Sounds`} title={`Change this sound's settings in Sounds (Pad ${k + 1} is picked there for you); press Put on pad to update this pad`}>
                        <Pencil size={12} />
                      </button>
                      <button type="button" className="ap-icon" disabled={!p} onClick={() => setPad(store, k, null)} aria-label={`Clear pad ${k + 1}`} title={`Clear pad ${k + 1}: it becomes empty`}>
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                );
              }
              return (
                <button
                  key={k}
                  type="button"
                  className={cx('ap-smp-pad', !!on && 'is-on', !!p && !ready[k] && 'is-loading')}
                  style={{ borderColor: color, ['--pad' as string]: color }}
                  disabled={!p || !mixer}
                  {...holdProps(() => press(k), () => release(k))}
                  title={
                    def
                      ? `Pad ${k + 1} (${PAD_KEYS[k].toUpperCase()}), ${def.name}: ${def.loop ? `a loop, press to start it ${quantize ? 'on the next beat (Quantize is on)' : 'at once, in time with the clock (Quantize is off)'}; press again to stop` : `plays while you hold the pad${def.synced && quantize ? ', from the next beat (Quantize is on)' : ''} and stops when you let go${['airhorn', 'siren', 'modem'].includes(def.id) ? ' (hold it for a long blast, tap it for a short one)' : ''}`}.${ready[k] ? '' : ' Getting it ready…'}\n${def.description}`
                      : `Pad ${k + 1} (${PAD_KEYS[k].toUpperCase()}) is empty: press Edit pads to choose a sound, or use Put on pad in Sounds`
                  }
                  data-control={`pads.p${k + 1}`}
                >
                  <span className="ap-smp-pad-key">{k + 1} · {PAD_KEYS[k].toUpperCase()}</span>
                  <span className="ap-smp-pad-name">{def?.name ?? 'Empty'}</span>
                  {def?.loop && <span className="ap-smp-pad-loop">loop</span>}
                </button>
              );
            })}
          </div>
          <div className="ap-smp-padtools">
            <button type="button" className="ap-btn ap-text" disabled={!mixer || !padMask} {...pressProps(() => mixer?.sampler.send({ type: 'stop-pads' }))} title="Stop pads: stops every pad that is playing (the beat carries on)" data-control="pads.stop">
              <Square size={12} /> Stop pads
            </button>
            <button type="button" className={cx('ap-btn', 'ap-text', editPads && 'is-on')} aria-pressed={editPads} onClick={() => setEditPads((v) => !v)} title={editPads ? 'Done: back to playing the pads' : "Edit pads: choose each pad's sound, open it in Sounds to change its settings, or clear it"}>
              <Pencil size={12} /> {editPads ? 'Done' : 'Edit pads'}
            </button>
            {editPads && (
              <button type="button" className="ap-btn ap-text" onClick={() => window.confirm('Put the starter sounds back on all eight pads?') && resetPads(store)} title="Starter set: puts the eight starter sounds back on the pads (air horn, siren, riser, impact, wub, laser, bleeps, vinyl crackle), replacing what is there. You are asked first.">
                <RotateCcw size={12} /> Starter set
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
