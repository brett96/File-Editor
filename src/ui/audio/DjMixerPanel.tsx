/**
 * The DJ mixer: a channel strip per deck (trim, 3-band isolator EQ with kills, filter, beat FX,
 * headphone cue, crossfader side, a full-length upfader with its meter), the master section
 * (master level and meters, play all, headphone mix and level, record) and the crossfader with
 * its curve. Two decks: A | master | B. Four: C A | master | B D, so each strip sits by its deck.
 */
import { useEffect, useState, type MutableRefObject } from 'react';
import { Circle, Headphones, Pause, Play, Settings2, Square } from 'lucide-react';
import { cx, Popover } from '../components';
import { EQ_KILL_DB, DjMixer, type CueRoute, type FxKind, type XfCurve, type XfSide } from './dj-engine';
import { Fader, Knob, Meter, type MeterHandle } from './controls';
import { DECK_LETTERS, type DeckState } from './dj-model';
import { dbText } from './store';
import { pressProps } from './touch';

const eqFmt = (v: number) => (v <= EQ_KILL_DB ? 'Kill' : `${dbText(v)} dB`);
const filterFmt = (v: number) => (Math.abs(v) < 0.03 ? 'Off' : v < 0 ? `LP ${Math.round(-v * 100)}` : `HP ${Math.round(v * 100)}`);
const pct = (v: number) => `${Math.round(v * 100)}%`;

export interface MixerProps {
  decks: DeckState[];
  /** the strips, left to right (deck indexes) */
  order: number[];
  upd: (i: number, patch: Partial<DeckState>) => void;
  meters: MutableRefObject<(MeterHandle | null)[]>;
  masterDb: number;
  setMasterDb: (v: number) => void;
  xf: number;
  setXf: (v: number) => void;
  curve: XfCurve;
  setCurve: (c: XfCurve) => void;
  phonesDb: number;
  setPhonesDb: (v: number) => void;
  phonesMix: number;
  setPhonesMix: (v: number) => void;
  route: CueRoute;
  routeDevice: string;
  setRoute: (r: CueRoute, device?: string) => void;
  outputDevice: string;
  setOutputDevice: (id: string) => void;
  outputChannels: number;
  playAll: () => void;
  allRunning: boolean;
  anyLoaded: boolean;
  recording: boolean;
  toggleRec: () => void;
  recRef: MutableRefObject<HTMLSpanElement | null>;
  compact: boolean;
  /** 0: one column of knobs per channel; 1: two columns with the values shown on hover (a short window); 2: the same, smaller */
  density: 0 | 1 | 2;
  faderLength: number;
}

export function DjMixerPanel(p: MixerProps) {
  const strip = (i: number) => {
    const d = p.decks[i];
    const L = DECK_LETTERS[i];
    const n = i + 1;
    const setEq = (b: number, v: number) => p.upd(i, { eq: d.eq.map((x, j) => (j === b ? v : x)) as [number, number, number] });
    const size = p.density === 2 ? 20 : p.density === 1 ? 24 : p.compact ? 26 : 30;
    return (
      <div key={i} className="ap-chan">
        <span className="ap-chan-letter">{L}</span>
        <div className="ap-k ap-k-trim" data-control={`deck${n}.trim`}>
          <Knob label="Trim" value={d.trim} min={-12} max={12} reset={0} step={0.1} bipolar onChange={(v) => p.upd(i, { trim: v })} format={(v) => `${dbText(v)} dB`} size={size} help={`Deck ${L}'s input level, before the EQ. Use it to make the tracks equally loud (watch the meters), not to mix.`} />
        </div>
        <div className="ap-k ap-k-high" data-control={`deck${n}.eq.high`}>
          <Knob label="High" value={d.eq[2]} min={EQ_KILL_DB} max={6} reset={0} step={0.1} bipolar onChange={(v) => setEq(2, v)} format={eqFmt} size={size} color="#e8eefc" help="Treble: hi-hats, cymbals, the air on voices. Left cuts it (all the way: gone), right boosts it a little." />
        </div>
        <div className="ap-k ap-k-mid" data-control={`deck${n}.eq.mid`}>
          <Knob label="Mid" value={d.eq[1]} min={EQ_KILL_DB} max={6} reset={0} step={0.1} bipolar onChange={(v) => setEq(1, v)} format={eqFmt} size={size} color="#ffa53a" help="The middle: vocals, guitars, synths, snares. Cut it to make room for another track's vocals." />
        </div>
        <div className="ap-k ap-k-low" data-control={`deck${n}.eq.low`}>
          <Knob label="Low" value={d.eq[0]} min={EQ_KILL_DB} max={6} reset={0} step={0.1} bipolar onChange={(v) => setEq(0, v)} format={eqFmt} size={size} color="#2f6bff" help="Bass and kick drum. In a blend, cut the bass of one deck so two basslines do not clash, then swap them over." />
        </div>
        <div className="ap-k ap-k-filter" data-control={`deck${n}.filter`}>
          <Knob label="Filter" value={d.filter} min={-1} max={1} reset={0} step={0.01} bipolar onChange={(v) => p.upd(i, { filter: v })} format={filterFmt} size={size} color="#5ee6d0" help="One-knob filter. Left (LP): muffled, only the bass is left. Right (HP): thin, the bass goes. Centre: off. Great for build-ups and smooth transitions." />
        </div>
        <div className="ap-fx">
          <div className="ap-fx-sel">
            <select value={d.fx} onChange={(e) => p.upd(i, { fx: e.target.value as FxKind })} aria-label={`Deck ${L} effect`} title={`Effect on deck ${L}: Echo repeats the sound in time with the beat; Reverb puts it in a big room`}>
              <option value="off">FX</option>
              <option value="echo">Echo</option>
              <option value="reverb">Verb</option>
            </select>
            {d.fx === 'echo' && (
              <select value={d.fxBeats} onChange={(e) => p.upd(i, { fxBeats: Number(e.target.value) })} aria-label="Echo time in beats" title="Time between echoes, in beats at this deck's tempo">
                {[0.25, 0.5, 0.75, 1, 2].map((b) => <option key={b} value={b}>{b === 0.25 ? '¼' : b === 0.5 ? '½' : b === 0.75 ? '¾' : b}</option>)}
              </select>
            )}
          </div>
          <div className="ap-k ap-k-fx" data-control={`deck${n}.fx`}>
            <Knob label="FX" value={d.fxAmount} min={0} max={1} reset={0.35} step={0.01} onChange={(v) => p.upd(i, { fxAmount: v })} format={pct} size={p.density ? size : p.compact ? 22 : 24} color="#c792ea" disabled={d.fx === 'off'} help="How much of the effect you hear (0: none). Pick an effect in the list above first." />
          </div>
        </div>
        <button type="button" className={cx('ap-pfl', d.pfl && 'is-on')} aria-pressed={d.pfl} aria-label={`Headphone cue for deck ${L}`} {...pressProps(() => p.upd(i, { pfl: !d.pfl }))} title={`Headphone cue: hear deck ${L} in your headphones before the audience does. Set where your headphones are with the headphone setup button in the middle.`} data-control={`deck${n}.pfl`}>
          <Headphones size={13} />
        </button>
        <div className="ap-xfside" role="group" aria-label={`Deck ${L} crossfader side`} title={`Which side of the crossfader deck ${L} is on: A (left), Thru (the crossfader does not touch it: only its channel fader does) or B (right)`}>
          {(['A', 'thru', 'B'] as XfSide[]).map((s) => (
            <button key={s} type="button" className={cx(d.side === s && 'is-on')} aria-pressed={d.side === s} {...pressProps(() => p.upd(i, { side: s }))}>
              {s === 'thru' ? '•' : s}
            </button>
          ))}
        </div>
        <div className="ap-strip-fader" data-control={`deck${n}.fader`}>
          <Fader label={`Channel ${L}`} value={d.fader} min={0} max={1} reset={0.85} step={0.01} onChange={(v) => p.upd(i, { fader: v })} format={pct} length={p.faderLength} help={`Deck ${L}'s volume in the mix (the upfader). Bring it up to blend the deck in; the crossfader then picks between the A and B sides.`} />
          <Meter height={p.faderLength} handle={(h) => (p.meters.current[i] = h)} label={`Channel ${L} level`} />
        </div>
      </div>
    );
  };
  const mid = Math.ceil(p.order.length / 2);
  return (
    <div className={cx('ap-mixer', p.compact && 'is-compact', p.density > 0 && 'is-dense', p.density === 2 && 'is-tight')} aria-label="Mixer">
      <div className="ap-mixer-chans">
        {p.order.slice(0, mid).map(strip)}
        <div className="ap-mixer-master">
          <span className="ap-chan-letter">M</span>
          <div data-control="mixer.master">
            <Knob label="Master" value={p.masterDb} min={-24} max={6} reset={0} step={0.1} onChange={p.setMasterDb} format={(v) => `${dbText(v)} dB`} size={p.density === 2 ? 22 : p.density === 1 ? 26 : 30} help="The overall output level. Keep the master meters out of the red at the loudest moments." />
          </div>
          <div className="ap-master-meters">
            <Meter height={Math.round(p.faderLength * 0.8)} handle={(h) => (p.meters.current[4] = h)} label="Master left" />
            <Meter height={Math.round(p.faderLength * 0.8)} handle={(h) => (p.meters.current[5] = h)} label="Master right" />
          </div>
          <button
            type="button"
            className={cx('ap-both', p.allRunning && 'is-on')}
            disabled={!p.anyLoaded}
            {...pressProps(p.playAll)}
            title={p.allRunning ? 'Stop every deck (Space)' : 'Play every loaded deck together (Space): they start at exactly the same moment. If one is already playing, the others join on its beat when Quantize or Sync is on.'}
            data-control="mixer.playall"
          >
            {p.allRunning ? <Pause size={12} /> : <Play size={12} />} All
          </button>
          <div className="ap-master-phones">
            <div data-control="mixer.phones.mix">
              <Knob label="Cue mix" value={p.phonesMix} min={0} max={1} reset={0} step={0.01} onChange={p.setPhonesMix} format={(v) => (v < 0.02 ? 'Cue' : v > 0.98 ? 'Master' : `${Math.round((1 - v) * 100)}/${Math.round(v * 100)}`)} size={p.density === 2 ? 20 : p.density === 1 ? 22 : 24} color="#ffd166" help="What your headphones play: left = only the decks whose headphone buttons are on (to get the next track ready), right = the main mix, in between = both." />
            </div>
            <div data-control="mixer.phones.level">
              <Knob label="Phones" value={p.phonesDb} min={-30} max={6} reset={0} step={0.1} onChange={p.setPhonesDb} format={(v) => `${dbText(v)} dB`} size={p.density === 2 ? 20 : p.density === 1 ? 22 : 24} color="#ffd166" help="Headphone volume (it does not change what the audience hears)." />
            </div>
          </div>
          <AudioSetup {...p} />
          <button type="button" className={cx('ap-rec', p.recording && 'is-on')} {...pressProps(p.toggleRec)} title={p.recording ? 'Stop recording: the mix is added to Files' : 'Record the mix (the master output). Press again to stop; the recording is added to Files, where you can edit or export it.'} data-control="mixer.rec">
            {p.recording ? <Square size={11} /> : <Circle size={11} />} <span ref={p.recRef}>{p.recording ? '0:00' : 'Rec'}</span>
          </button>
        </div>
        {p.order.slice(mid).map(strip)}
      </div>
      <div className="ap-xfader">
        <span>A</span>
        <div data-control="mixer.crossfader">
          <Fader
            horizontal
            label="Crossfader"
            value={p.xf}
            min={-1}
            max={1}
            reset={0}
            step={0.01}
            onChange={p.setXf}
            format={(v) => (Math.abs(v) < 0.01 ? 'Centre' : v < 0 ? `A ${Math.round(-v * 100)}` : `B ${Math.round(v * 100)}`)}
            length={p.compact ? 150 : 190}
            ticks={[0]}
            help="Blends the A side and the B side (each deck's A / • / B switch says which side it is on): all the way left you hear only A, all the way right only B, in the middle both. Slide it slowly for a smooth mix, quickly for a cut."
          />
        </div>
        <span>B</span>
        <select value={p.curve} onChange={(e) => p.setCurve(e.target.value as XfCurve)} aria-label="Crossfader curve" title="Crossfader curve: Smooth keeps the loudness even through a long blend; Linear is a plain fade; Cut switches over as soon as you move it off the edge (for scratching and sharp cuts on a drop)">
          <option value="smooth">Smooth</option>
          <option value="linear">Linear</option>
          <option value="cut">Cut</option>
        </select>
      </div>
    </div>
  );
}

/** The headphone and output setup: where the headphones are and which sound card plays the mix. */
function AudioSetup(p: MixerProps) {
  return (
    <Popover
      label="Headphones and outputs"
      button={
        <span className={cx('ap-setup-btn', p.route !== 'off' && 'is-on')} title="Headphones and outputs: where your headphones are (split, outputs 3–4 of a 4-output sound card, or another device) and which sound card plays the mix">
          <Settings2 size={12} /> {p.route === 'off' ? 'Phones off' : p.route === 'split' ? 'Split' : p.route === 'outputs34' ? 'Out 3–4' : 'Device'}
        </span>
      }
    >
      {(close) => <SetupBody p={p} close={close} />}
    </Popover>
  );
}

const ROUTES: { id: CueRoute; name: string; tip: string }[] = [
  { id: 'off', name: 'Off', tip: 'No headphones: the headphone buttons do nothing.' },
  { id: 'split', name: 'Split (one output)', tip: 'One stereo output for both: the left ear (or left speaker) plays the main mix in mono, the right one the headphone mix in mono. Use a split cable or a split headset.' },
  { id: 'outputs34', name: 'Outputs 3–4', tip: 'A sound card or DJ controller with 4 outputs: the main mix in full stereo on outputs 1–2 (speakers), the headphones in full stereo on 3–4.' },
  { id: 'device', name: 'Another device', tip: 'Headphones on a second sound card or a USB / Bluetooth headset, the main mix on the main output. It runs a little behind the main mix (fine for getting a track ready).' },
];

function SetupBody({ p, close }: { p: MixerProps; close: () => void }) {
  const [outs, setOuts] = useState<{ id: string; label: string }[]>([]);
  const refresh = () => {
    DjMixer.outputs().then(setOuts, () => setOuts([]));
  };
  useEffect(refresh, []);
  return (
    <div className="ap-setup">
      <b>Headphones</b>
      {ROUTES.map((r) => (
        <label key={r.id} className="ap-setup-opt" title={r.tip}>
          <input
            type="radio"
            name="ap-cue-route"
            checked={p.route === r.id}
            disabled={(r.id === 'outputs34' && p.outputChannels < 4) || (r.id === 'device' && !outs.length)}
            onChange={() => {
              if (r.id !== 'device') {
                p.setRoute(r.id);
                close();
              } else p.setRoute('device', p.routeDevice || outs[0].id);
            }}
          />
          {r.name}
          {r.id === 'outputs34' && p.outputChannels < 4 && <small> (this output has {p.outputChannels} channels)</small>}
        </label>
      ))}
      {p.route === 'device' && (
        <select value={p.routeDevice} onChange={(e) => p.setRoute('device', e.target.value)} aria-label="Headphone device" title="The sound card or headset your headphones are on">
          {outs.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )}
      <b>Main output</b>
      <select value={p.outputDevice} onChange={(e) => p.setOutputDevice(e.target.value)} aria-label="Main output" title="The sound card that plays the main mix (all of Audio Pro plays through it)">
        <option value="">System default</option>
        {outs.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      <button type="button" className="ap-link" onClick={refresh} title="Look for sound cards again (after plugging one in)">
        Refresh the list
      </button>
    </div>
  );
}
