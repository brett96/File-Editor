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

/**
 * Tooltip text: what each sound setting does, for a beginner. Looked up as `sound.setting`, then
 * as the setting alone (a setting does much the same in every sound that has it).
 */
const PARAM_HELP: Record<string, string> = {
  'wind.strength': 'How strong the wind is: low is a gentle breeze with soft swells, high is a gale that gusts faster and harder, sounds brighter and whistles.',
  bars: 'How long it is, in bars (a bar is 4 beats at the tempo above).',
  beats: 'How long it lasts, in beats at the tempo above.',
  seed: 'Picks another random version of the same sound. Try a few numbers and keep the one you like.',
  pitch: 'Raises or lowers it, in semitones (st; 12 st is an octave).',
  echo: 'How much echo follows it: repeats in time with the tempo, bouncing left and right. 0: none.',
  rate: 'How many wubs each beat has: 1/4 one, 1/8 two, 1/8T three (triplets), 1/16 four, 1/16T six, 1/32 eight; 1/2 is one every two beats.',
  shape: 'How each wub moves. Smooth: opens and closes gently. Triangle: a steady up and down. Opening: snaps open, then closes. Choppy: switches between open and shut.',
  cutoff: 'How far the filter opens on each wub: higher is brighter and more aggressive, lower darker and rounder.',
  resonance: 'A whistling peak at the edge of the filter: more makes each wub sharper and more vocal.',
  drive: 'Distortion: more is grittier and fuller, less is cleaner.',
  'wobble-riff.riff': 'Three two-bar riffs, each with its own notes and its own wub speed on every beat.',
  'wobble-riff.shape': 'How each wub moves. Smooth: opens and closes gently. Opening: snaps open, then closes. Choppy: switches between open and shut.',
  'growl.rate': 'How many "yoi"s each beat has: 1/4 one, 1/8 two, 1/8T three (triplets), 1/16 four.',
  'growl.cutoff': 'How sharp and pronounced the vowel is: more is brighter and more vocal.',
  'growl.resonance': 'How far the vowel moves on each wobble, from a dark "oo" towards "ah" and "ee": more is a wider "yoi".',
  'growl.drive': 'Grit: more adds harmonics and distortion for a nastier growl.',
  'reese.rate': 'How fast the filter slowly sweeps to keep the bass moving: Slow once every 4 beats, Medium every 2, Fast every beat. Off: still.',
  'reese.cutoff': 'How bright the bass is: lower is dark and deep, higher buzzier.',
  'reese.resonance': 'A peak at the edge of the filter: more adds a nasal, whistling edge.',
  'reese.drive': 'How far apart the three saw waves are tuned: more is a wider, more rolling and beating sound.',
  'subdrop.from': 'Where the fall starts: two octaves or one octave above the key note. It ends deep in the sub bass.',
  '808.slide': 'How the 808 glides: Down from an octave above, Up an octave halfway through the bar, Wiggle bends around the note, None plays two plain notes.',
  '808.cutoff': 'How long each note rings: low is short and punchy, high long and booming.',
  'acid.riff': 'Two ready-made one-bar acid lines.',
  'acid.wave': 'The raw tone: Saw is bright and buzzy, Square more hollow.',
  'acid.cutoff': 'Where the filter sits: low is dark and rubbery, high brighter. Each note opens it for a moment, accented notes more.',
  'acid.resonance': 'The squelch: more makes the filter whistle and squeal on every note.',
  'airhorn.echo': 'How loud the echo is as the blast dies away after you let go. The held blast itself stays dry.',
  'siren.sweep': 'How the pitch moves. Rise: climbs an octave. Fall: drops an octave. Wee-woo: jumps between two notes. Wobble: bends up and down.',
  'siren.rate': 'How often the sweep repeats: 1/2 once every two beats, 1/4 every beat, 1/8 twice a beat, 1/16 four times.',
  'riser.bars': 'How long the build-up lasts, in bars (a bar is 4 beats). Start it this many bars before the drop and it ends right on it.',
  'riser.tone': 'How loud the rising synth note is over the noise. 0: noise only.',
  'riser.bright': 'How high and bright the noise gets at the top of the rise.',
  'snareroll.bars': 'How long the build-up lasts, in bars (a bar is 4 beats). Start it this many bars before the drop.',
  'snareroll.rise': 'How far the snare hits climb in pitch by the end, in semitones (st). 0: no climb.',
  'snareroll.riser': 'How loud the rising noise sweep under the snares is. 0: snares only.',
  'downlifter.bright': 'How bright the sweep is at the start, before it falls.',
  'impact.size': 'How big the hit is: a longer boom in a bigger, longer-ringing room.',
  'impact.bright': 'More is a brighter burst with more crash cymbal, less a darker, softer hit.',
  'revcymbal.beats': 'How long the swell lasts, in beats. Start it this many beats before the beat it leads into.',
  'laser.count': 'One zap, three, or a fast burst of eight, in time with the tempo and bouncing left and right.',
  'bleeps.density': 'How many of the sixteenth-note steps get a bleep: low is sparse, high is busy.',
  'bleeps.range': 'Low, middle or high notes.',
  'chiptune.speed': 'How fast the arpeggio runs: 1/16 is four notes a beat, 1/32 eight.',
  'chiptune.chords': "Stay on the key's chord, or change chord every bar through four chords of the key.",
  'chiptune.duty': 'The tone of the lead: 12.5% is thin and nasal, 25% the classic video-game sound, 50% hollow.',
  'glitch.crush': 'Digital grit: fewer bits and a rougher sample rate. 0: clean.',
  'siren.echo': 'How loud the dub echo is as the siren dies away after you let go.',
  'powerup.beats': 'How long the arpeggio climbs before the chime, in beats. Start it this many beats before the beat the chime should land on.',
  'powerdown.beats': 'How long it takes to slow to a stop, in beats.',
  'scanner.speed': 'One ping a beat (1/4) or two (1/8).',
  'vinyl.crackle': 'How many clicks and pops.',
  'vinyl.hiss': 'How loud the steady high hiss of the record is.',
  'vinyl.rumble': 'How loud the low turntable rumble is.',
  'rain.intensity': 'From light drizzle to heavy rain: more drops and a louder wash.',
  'ocean.bars': 'How long the loop is, in bars (a bar is 4 beats). A wave rolls in about every 7 seconds.',
  'pad.voicing': 'Which notes the chord has. Full chord: minor or major, as the key. Open (no 3rd): neither sad nor happy. Drone: just the key note and its fifth.',
  'pad.bright': 'Low is soft and muffled, high brighter and buzzier.',
  'pad.motion': 'How much the brightness slowly swells and falls over the loop. 0: still.',
  'arp.speed': 'How fast the notes come: 1/8 is two notes a beat, 1/16 four.',
  'arp.order': 'The order of the notes: Up, Up and back down, or Random.',
};
const paramHelp = (def: SoundDef, p: SoundParam): string | undefined => PARAM_HELP[`${def.id}.${p.id}`] ?? PARAM_HELP[p.id];

/** Tooltip text: a beat's bass line knobs, by bass sound (their labels come from BASS_SOUNDS). */
const BASS_KNOB_HELP: Record<BassSound, [string, string, string]> = {
  wobble: [PARAM_HELP.cutoff, PARAM_HELP.resonance, PARAM_HELP.drive],
  growl: [PARAM_HELP['growl.cutoff'], PARAM_HELP['growl.resonance'], PARAM_HELP['growl.drive']],
  reese: [PARAM_HELP['reese.cutoff'], PARAM_HELP['reese.resonance'], PARAM_HELP['reese.drive']],
  sub: ['Adds an octave overtone and some warmth to the pure sine: more is brighter and easier to hear on small speakers.', 'Not used by the Sub bass.', PARAM_HELP.drive],
  '808': [PARAM_HELP['808.cutoff'], 'Not used by the 808 bass.', PARAM_HELP.drive],
  acid: [PARAM_HELP['acid.cutoff'], PARAM_HELP['acid.resonance'], PARAM_HELP.drive],
};

/** Tooltip text: the library's sound groups, with their jargon explained. */
const CATEGORY_TIPS: Record<string, string> = {
  bass: 'Bass & wubs, made in the key and tempo above. Wub: the dubstep bass whose tone opens and closes in time with the beat. Growl: a bass that seems to talk ("yoi"). Reese: the dark, rolling drum & bass bass. 808: the long, booming trap bass. Acid: the squelchy line of acid house.',
  fx: 'FX & transitions, the DJ toolbox. Air horn, siren and laser zaps to lift a moment; a riser, a snare roll or a reverse cymbal to build up to a drop (where the full beat and bass come in); an impact to hit on it; a downlifter to come out of it.',
  computer: 'Computer sounds: bleeps, 8-bit video-game arpeggios, a glitch stutter, old modem data noise, a robot voice, power up and down effects and a sci-fi scanner.',
  background: 'Backgrounds: beds to play quietly under a mix or a breakdown: vinyl crackle, rain, wind, ocean waves, a synth pad and a plucked arpeggio.',
};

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
  /** from the library: the beat that is already open stays as it is (with your edits), instead of starting over */
  const openBeat = (p: BeatPattern) => {
    if (sel.kind !== 'beat' || sel.pattern.id !== p.id) pickBeat(p);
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
      if (r.pad !== undefined) setPadTarget(r.pad);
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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target as HTMLElement;
    // on a beat or sound in the library, Space plays it (as everywhere else here) instead of clicking it again
    const onLibItem = !!el.closest('.ap-lib-item') && !el.closest('.ap-icon');
    if (!onLibItem && el.closest('input, select, textarea, button, [role="slider"]')) return;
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
        <button type="button" className={cx('ap-btn', 'ap-play', playing && 'is-on')} disabled={!data} onClick={toggle} aria-label={playing ? 'Stop the preview' : 'Play the preview'} title={playing ? 'Stop the preview (Space)' : 'Play the preview (Space). A loop keeps playing while you change it, so you hear each change the next time round; a one-shot plays once.'}>
          {playing ? <Square size={14} /> : <Play size={16} />}
        </button>
        <label className="ap-inline-field" title="Tempo in BPM (beats per minute, 40–300). Beats, wubs, echoes and risers are made at this speed: set it to your track's tempo so they fit it. Picking a beat sets it to the beat's own tempo.">
          <input type="number" min={40} max={300} step={0.1} value={bpm} onChange={(e) => {
            const v = Number(e.target.value);
            if (v >= 40 && v <= 300) setBpm(v);
          }} />
          BPM
        </label>
        <button type="button" className="ap-btn ap-text" onClick={tap} title="Tap tempo: click this in time with the music, on each beat, three times or more; the BPM is set to the speed of your taps.">
          Tap
        </button>
        <select value="" onChange={(e) => e.target.value && setBpm(Number(e.target.value))} aria-label="Typical tempos" title="Genre tempo: pick a style to set the BPM to its typical tempo (House 124, Dubstep 140, Drum & bass 174 …)">
          <option value="">Genre tempo…</option>
          {GENRE_TEMPOS.map((g) => (
            <option key={g.name} value={g.bpm}>{g.name} · {g.bpm}</option>
          ))}
        </select>
        <label className="ap-inline-field" title="Key: bass lines, wubs, pads and other tonal sounds are made in it (drums have no key). Set it to your track's key so they are in tune with it. Picking a beat with a bass line sets it to the beat's key.">
          Key
          <select value={tonic} onChange={(e) => setTonic(Number(e.target.value))} aria-label="Key note" title="Key note: the home note of the key">
            {NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
          </select>
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="Major or minor" title="Minor sounds darker, major brighter: pick the one your track is in">
            <option value="minor">minor</option>
            <option value="major">major</option>
          </select>
          <b className="ap-camelot" title="Camelot code of this key, the way DJ software shows keys. Music with the same code, a number one step away (8A next to 7A or 9A) or the same number with the other letter mixes in tune.">{keyInfo.camelot}</b>
        </label>
        <span className="ap-spacer" />
        {rendering && <span className="spinner" title="Making the sound…" />}
        {isLoop && (
          <select value={lengthBars} onChange={(e) => setLengthBars(Number(e.target.value))} aria-label="Length of the file" title="Length of the file Add to Files makes: the loop is repeated to about this many bars (a bar is 4 beats). One loop: just once round.">
            {LENGTHS.map((b) => <option key={b} value={b}>{b ? `${b} bars` : 'One loop'}</option>)}
          </select>
        )}
        <button type="button" className="ap-btn ap-primary" disabled={!data} onClick={addToFiles} title="Add to Files: makes a new file of what you hear in the Files list (48 kHz, tagged with its tempo and key when it has them). Drag it from there onto a Multitrack track or a DJ deck, edit it in Edit, or export it with Save as.">
          <FilePlus2 size={14} /> Add to Files
        </button>
        {sel.kind === 'beat' ? (
          <>
            <button type="button" className="ap-btn ap-text" onClick={sendToDj} title="Use in DJ: puts this beat, as you edited it, on the DJ view's beat player (Beats & samples), replacing the one there. Start it there and it plays in time with your decks. It is not saved: press Save to keep it.">
              <Disc3 size={14} /> Use in DJ
            </button>
            <button type="button" className="ap-btn ap-text" onClick={saveBeat} title="Save to My beats (kept in this browser on this computer), with its tempo and key. Saving a built-in beat makes a new copy; saving one of My beats updates it.">
              <Save size={14} /> Save
            </button>
          </>
        ) : (
          <>
            <select value={padTarget} onChange={(e) => setPadTarget(Number(e.target.value))} aria-label="DJ pad" title="Which of the eight DJ pads Put on pad fills: each shows its keyboard key and the sound on it now">
              {PAD_KEYS.map((k, i) => (
                <option key={k} value={i}>Pad {i + 1} ({k.toUpperCase()}) · {soundById(pads[i]?.soundId ?? '')?.name ?? 'empty'}</option>
              ))}
            </select>
            <button type="button" className="ap-btn ap-text" onClick={putOnPad} title="Put on pad: puts this sound, with these settings, on the DJ pad chosen on the left, replacing what is there. In the DJ view it is made at the pads' tempo and key, so it fits the deck they follow.">
              <Grid3x3 size={14} /> Put on pad
            </button>
          </>
        )}
      </div>

      <div className="ap-snd-main">
        <nav className="ap-lib" aria-label="Library">
          <details open>
            <summary title="Beats: ready-made drum grooves by genre, then My beats. Click to show or hide the list.">Beats</summary>
            {GENRES.map((g) => (
              <Fragment key={g}>
                <h4>{g}</h4>
                {BEAT_PRESETS.filter((p) => p.genre === g).map((p) => (
                  <button key={p.id} type="button" className={cx('ap-lib-item', sel.kind === 'beat' && sel.pattern.id === p.id && 'is-active')} onClick={() => openBeat(p)} title={`${p.name}, ${p.bpm} BPM${p.description ? `: ${p.description}` : ''}\nClick to open it in the step editor; this sets the tempo${p.bass ? ' and key' : ''} to the beat's own.`}>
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
                  <button type="button" onClick={() => openBeat(p)} title={`${p.name}, ${p.bpm} BPM (saved in My beats)\nClick to open it in the step editor; this sets the tempo${p.bass ? ' and key' : ''} to the beat's own.`}>
                    <span>{p.name}</span>
                    <small>{Math.round(p.bpm)}</small>
                  </button>
                  <button type="button" className="ap-icon" aria-label={`Delete ${p.name}`} title={`Delete ${p.name} from My beats (you are asked first; it cannot be undone)`} onClick={() => window.confirm(`Delete ${p.name} from My beats?`) && deleteUserBeat(store, p.id)}>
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
              <summary title={`${CATEGORY_TIPS[c.id] ?? `${c.description}.`} Click to show or hide the list.`}>{c.name}</summary>
              {SOUNDS.filter((s) => s.category === c.id).map((s) => (
                <button key={s.id} type="button" className={cx('ap-lib-item', sel.kind === 'sound' && sel.id === s.id && 'is-active')} onClick={() => pickSound(s.id)} title={`${s.name}: ${s.description}\n${s.loop ? 'Loop: repeats seamlessly, bar after bar' : 'One-shot: plays once'}. Click to open it and change its settings.`}>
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
            <button type="button" className="ap-link" onClick={() => showView('dj')} title="Switch to the DJ view, where the beat player and the eight sample pads play over your tracks">Open the DJ view</button> to play beats and pads over your tracks.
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
        <input className="ap-beat-name" value={p.name} maxLength={80} aria-label="Beat name" title="Beat name: used in the file name when you press Add to Files, and in My beats when you press Save" onChange={(e) => edit((q) => ({ ...q, name: e.target.value }))} />
        <label className="ap-inline-field" title={`Kit: which drum machine every row of this beat plays (808, 909, Lo-fi or Heavy). This one: ${KITS.find((k) => k.id === p.kit)?.description ?? ''}.`}>
          Kit
          <select value={p.kit} onChange={(e) => edit((q) => ({ ...q, kit: e.target.value as KitId }))}>
            {KITS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </label>
        <Knob label="Swing" value={p.swing} min={50} max={75} reset={50} step={1} onChange={(v) => edit((q) => ({ ...q, swing: v }))} format={(v) => (v <= 50 ? 'Straight' : `${Math.round(v)}%`)} size={28} help="Delays every second sixteenth note (drums and bass) for a shuffled, bouncy groove. Straight (50%) is even; 55–62% is the swing of house, garage and hip-hop; more swings harder." />
        <div className="ap-seg" role="group" aria-label="Length">
          {([1, 2, 4] as const).map((b) => (
            <button key={b} type="button" className={cx(p.bars === b && 'is-on')} aria-pressed={p.bars === b} onClick={() => edit((q) => setBars(q, b))} title={b === p.bars ? `The beat is ${b} bar${b > 1 ? 's' : ''} long (${b * 4} beats)` : b > p.bars ? `Make it ${b} bars long: the bars you have are repeated to fill it, then you can change them` : `Make it ${b} bar${b > 1 ? 's' : ''} long: the steps after bar ${b} are removed`}>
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
                <select value={r.voice} aria-label="Instrument" title="Which drum this row plays (kick: the low thump; snare or clap: the crack on the backbeat; hats: the ticking that keeps time). The steps stay as they are." onChange={(e) => {
                  const v = e.target.value as DrumVoice;
                  setRow(r.id, { voice: v, level: voiceInfo(v).level });
                }}>
                  {DRUM_VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <button type="button" className={cx('ap-ms', r.mute && 'is-mute')} aria-pressed={r.mute} onClick={() => setRow(r.id, { mute: !r.mute })} aria-label={`Mute the ${info.name}`} title={r.mute ? `Muted: click to hear the ${info.name} again` : `Mute: silence the ${info.name} without losing its steps`}>M</button>
                <Knob className="is-mini" label={`${info.name} level`} value={r.level} min={-30} max={6} reset={info.level} step={0.5} onChange={(v) => setRow(r.id, { level: v })} format={(v) => `${dbText(v)} dB`} size={22} help="How loud this drum is in the beat, in dB (lower is quieter)." />
                <Knob className="is-mini" label={`${info.name} tune`} value={r.tune} min={-12} max={12} reset={0} step={1} bipolar onChange={(v) => setRow(r.id, { tune: v })} format={(v) => `${v > 0 ? '+' : ''}${v} st`} size={22} color="#ffd166" help="Raises or lowers this drum's pitch, in semitones (st; 12 st is an octave): down is deeper, up higher." />
                <Knob className="is-mini" label={`${info.name} length`} value={r.decay} min={0.3} max={2.5} reset={1} step={0.05} onChange={(v) => setRow(r.id, { decay: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#c792ea" help="How long each hit rings: less is short and tight, more lets it ring out. 100% is the kit's own length." />
                <button type="button" className="ap-icon" aria-label={`Remove ${info.name}`} title={`Remove the ${info.name} row from the beat`} onClick={() => edit((q) => ({ ...q, rows: q.rows.filter((x) => x.id !== r.id) }))}>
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
                      title={`${info.name}, step ${k + 1} (bar ${Math.floor(k / 16) + 1}, beat ${Math.floor((k % 16) / 4) + 1}): ${v > 0 ? `on, ${Math.round(v * 100)}% strength${roll > 1 ? `, a roll of ${roll} quick hits` : ''}` : 'off'}.\nClick or Enter: on or off. Drag: paint across steps. Shift-click: a soft hit. Right-click: a roll of 2–4 quick hits.`}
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
              <select value={p.bass.sound} aria-label="Bass sound" title={`Bass sound (now ${bassInfo.name}: ${bassInfo.description}). Pick another to play the same notes with a different bass.`} onChange={(e) => setBass({ sound: e.target.value as BassSound })}>
                {BASS_SOUNDS.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <button type="button" className={cx('ap-ms', p.bass.mute && 'is-mute')} aria-pressed={p.bass.mute} onClick={() => setBass({ mute: !p.bass!.mute })} aria-label="Mute the bass line" title={p.bass.mute ? 'Muted: click to hear the bass line again' : 'Mute: silence the bass line without losing its notes'}>M</button>
              <Knob className="is-mini" label="Bass level" value={p.bass.level} min={-30} max={6} reset={-4} step={0.5} onChange={(v) => setBass({ level: v })} format={(v) => `${dbText(v)} dB`} size={22} help="How loud the bass line is in the beat, in dB (lower is quieter)." />
              <Knob className="is-mini" label={bassInfo.knobs[0]} value={p.bass.cutoff} min={0} max={1} reset={0.6} step={0.01} onChange={(v) => setBass({ cutoff: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#5ee6d0" help={BASS_KNOB_HELP[p.bass.sound][0]} />
              <Knob className="is-mini" label={bassInfo.knobs[1]} value={p.bass.resonance} min={0} max={1} reset={0.45} step={0.01} onChange={(v) => setBass({ resonance: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#5ee6d0" help={BASS_KNOB_HELP[p.bass.sound][1]} />
              <Knob className="is-mini" label={bassInfo.knobs[2]} value={p.bass.drive} min={0} max={1} reset={0.5} step={0.01} onChange={(v) => setBass({ drive: v })} format={(v) => `${Math.round(v * 100)}%`} size={22} color="#ff8a5b" help={BASS_KNOB_HELP[p.bass.sound][2]} />
              <button type="button" className="ap-icon" aria-label="Remove the bass line" title="Remove the bass line from the beat (you can add one again with + Bass line…)" onClick={() => edit((q) => ({ ...q, bass: null }))}>
                <X size={12} />
              </button>
            </div>
            <BassCells lane={p.bass} set={setBass} tonic={tonic} />
            {RATED.includes(p.bass.sound) && (
              <>
                <div className="ap-beat-rowhead ap-rates-head">
                  <span title="Wobble speed, set beat by beat: how many times the bass opens and closes in each beat. 1/4: one wub, 1/8: two, 1/8T: three (triplets), 1/16: four, 1/16T: six, 1/32: eight; 1/2 and 1/1: one every 2 or 4 beats; off: no wobble.">Wobble speed</span>
                  <select value={p.bass.shape} aria-label="Wobble shape" onChange={(e) => setBass({ shape: e.target.value as BassLane['shape'] })} title="Wobble shape, how each wub moves. Smooth: opens and closes gently. Triangle: a steady up and down. Opening: snaps open, then closes. Choppy: switches between open and shut.">
                    <option value="sine">Smooth</option>
                    <option value="tri">Triangle</option>
                    <option value="saw">Opening</option>
                    <option value="square">Choppy</option>
                  </select>
                  <select value="" aria-label="Set every beat" onChange={(e) => e.target.value && setBass({ rates: p.bass!.rates.map(() => e.target.value as LfoRate) })} title="Set every beat to one wobble speed at once; then change single beats if you like">
                    <option value="">All…</option>
                    {RATE_LIST.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div className="ap-rates">
                  {p.bass.rates.map((r, b) => (
                    <select key={b} value={r} aria-label={`Wobble speed, beat ${b + 1}`} title={`Beat ${b + 1}: ${r === 'off' ? 'no wobble' : `wobble speed ${r}`}. 1/4 is one wub in the beat, 1/8 two, 1/8T three, 1/16 four.`} className={cx(b % 4 === 0 && 'is-bar')} onChange={(e) => setBass({ rates: p.bass!.rates.map((x, j) => (j === b ? (e.target.value as LfoRate) : x)) })}>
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
        <select value="" disabled={p.rows.length >= MAX_ROWS} aria-label="Add an instrument" title={p.rows.length >= MAX_ROWS ? `A beat can have up to ${MAX_ROWS} rows: remove one to add another` : 'Add a drum row (kick, snare, hats, percussion …) with no hits yet; then click its steps on'} onChange={(e) => {
          const v = e.target.value as DrumVoice;
          if (v) edit((q) => ({ ...q, rows: [...q.rows, newRow(v, q.bars)] }));
        }}>
          <option value="">+ Instrument…</option>
          {DRUM_VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        {!p.bass && (
          <select value="" aria-label="Add a bass line" title="Add a bass line under the drums: Wobble for dubstep wubs, Growl for a talking bass, Reese for drum & bass, Sub for house, 808 for trap, Acid for acid house. It starts with a simple pattern in the key." onChange={(e) => {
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
/** `tonic`: the key chosen above; the pattern keeps its own root and is transposed to the key when played, so notes are named in the key */
function BassCells({ lane, set, tonic }: { lane: BassLane; set: (patch: Partial<BassLane>) => void; tonic: number }) {
  const drag = useRef<{ k: number; y: number; note: number; moved: boolean; created: boolean } | null>(null);
  const lastNote = useRef(0);
  const setStep = (k: number, st: BassStep | null) => set({ steps: lane.steps.map((x, j) => (j === k ? st : x)) });
  const prevNote = (k: number) => {
    for (let j = k - 1; j >= 0; j--) if (lane.steps[j]) return lane.steps[j]!.note;
    return lastNote.current;
  };
  const name = (note: number) => NOTE_NAMES[(((tonic + note) % 12) + 12) % 12];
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
            title={`${st ? `${name(st.note)} (${st.note ? `${st.note > 0 ? '+' : ''}${st.note} semitones from the key note` : 'the key note'})${st.tie ? (hold ? ', held on' : ', slides in from the note before') : ''}${st.accent ? ', accented' : ''}` : 'Rest: no note'}.\nClick: note on or off. Drag up or down: change the note. Shift-click: tie it to the note before (held on, or a slide if the note differs). Ctrl-click: accent (the Acid bass plays it louder and brighter). Keys: Enter adds or removes a note, ↑/↓ change it.`}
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
        <span className="ap-chip" title={def.loop ? 'Loop: it repeats seamlessly. On a DJ pad it keeps playing until you press the pad again.' : 'One-shot: it plays once. On a DJ pad each press plays it again from the start.'}>{def.loop ? 'Loop' : 'One-shot'}</span>
        {def.synced && <span className="ap-chip" title="Follows tempo: it is made at the BPM above (on a DJ pad, at the pads' tempo), so it fits music at that tempo">Follows tempo</span>}
        {def.tonal && <span className="ap-chip" title="Follows key: its notes are made in the key above (on a DJ pad, in the pads' key), so it is in tune with music in that key">Follows key</span>}
        <span className="ap-spacer" />
        <button type="button" className="ap-btn ap-text" onClick={() => onChange({})} title="Reset: puts this sound's settings back to their defaults">
          <RotateCcw size={13} /> Reset
        </button>
      </header>
      <p className="ap-sound-desc">{def.description}</p>
      <div className="ap-sound-params">
        {def.params.map((p) =>
          p.kind === 'number' ? (
            <Knob key={p.id} label={p.label} value={Number(values[p.id])} min={p.min ?? 0} max={p.max ?? 1} step={p.step} reset={Number(p.default)} bipolar={(p.min ?? 0) < 0} onChange={(v) => onChange({ ...values, [p.id]: v })} format={unitFmt(p)} size={42} help={paramHelp(def, p)} />
          ) : (
            <div key={p.id} className="ap-sound-choice" title={`${p.label}\n${paramHelp(def, p) ?? ''}`}>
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
    <div className="ap-snd-wave" title={`The sound as it is made: its waveform${bpm ? ', with a line on every beat (brighter at each bar)' : ''}, and its length.`}>
      <canvas ref={ref} />
      {data && <span className="ap-snd-len">{formatClock(sec, 2)}{bpm ? ` · ${Math.round(((sec * bpm) / 60) * 100) / 100} beats` : ''}</span>}
    </div>
  );
}

