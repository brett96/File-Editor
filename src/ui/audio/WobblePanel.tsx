/**
 * Audio Pro ▸ Multitrack ▸ a track's wobble insert: a resonant low-pass filter whose cutoff an
 * LFO opens and closes in time with the beat (the dubstep "wub"), with drive after it. A small
 * panel opened by the track's Wobble button; it floats over the view (fixed position), so the
 * scrolling track list does not clip it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Spline, X } from 'lucide-react';
import { cx } from '../components';
import { WOBBLE_RATES, rateCpb, type AutoParam, type WobbleRate } from '../../core/audio/automation';
import { laneOf, wobbleOf, type MtTrack, type MtWobble } from '../../core/audio/multitrack';
import type { LfoShape } from '../../core/audio/synth';
import { Knob } from './controls';
import './multitrack-pro.css';

const SHAPES: { value: LfoShape; label: string; help: string }[] = [
  { value: 'sine', label: 'Smooth', help: 'Smooth: the filter glides open and shut, the classic round "wub".' },
  { value: 'tri', label: 'Triangle', help: 'Triangle: like Smooth with sharper turns, a more urgent wobble.' },
  { value: 'saw', label: 'Opening', help: 'Opening: each wub snaps the filter open and then closes it steadily ("yow").' },
  { value: 'square', label: 'Choppy', help: 'Choppy: the filter switches between open and shut, a stuttering gate.' },
];

const RATE_HELP: Record<string, string> = {
  '1/1': 'one wub a bar',
  '1/2': 'one wub every two beats',
  '1/2T': 'three wubs in the time of two halves',
  '1/4': 'one wub a beat',
  '1/4T': 'three wubs in two beats',
  '1/8': 'two wubs a beat',
  '1/8T': 'three wubs a beat',
  '1/16': 'four wubs a beat',
  '1/16T': 'six wubs a beat',
  '1/32': 'eight wubs a beat',
};

const pct = (v: number) => `${Math.round(v * 100)}%`;
const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);

export function WobblePanel({ track, anchor, bpm, onChange, onAutomate, onClose }: {
  track: MtTrack;
  /** the button that opened it (the panel sits under it) */
  anchor: DOMRect;
  bpm: number;
  /** `record`: an undo step (switches); knob turns are not, like the mixer's */
  onChange: (patch: Partial<MtWobble>, record: boolean) => void;
  onAutomate: (p: AutoParam) => void;
  onClose: () => void;
}) {
  const w = wobbleOf(track);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 4 });
  const rateLane = laneOf(track, 'wobbleRate');
  const depthLane = laneOf(track, 'wobbleDepth');
  const rateDrawn = !!rateLane?.points.length;
  const depthDrawn = !!depthLane?.points.length;

  // keep it on screen: under the button, or above it when there is no room below
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - r.width - 8, anchor.left));
    const below = anchor.bottom + 4;
    const top = below + r.height > window.innerHeight - 8 ? Math.max(8, anchor.top - r.height - 4) : below;
    setPos({ left, top });
  }, [anchor]);

  // a click elsewhere or Esc closes it (a click on a Wobble button is left to that button, which may open another track's)
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current?.contains(t) || t.closest('[data-wobble-for]')) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', down, true);
    // (capture: a focused lane or clip that handles Esc itself must not keep the panel open)
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [onClose]);

  const perSecond = (rateCpb(w.rate) * bpm) / 60;
  return (
    <div ref={ref} className="ap-wob" style={{ left: pos.left, top: pos.top }} role="dialog" aria-label={`Wobble insert of ${track.name}`}>
      <div className="ap-wob-head">
        <b>Wobble</b>
        <span className="ap-wob-track">{track.name}</span>
        <button type="button" className="ap-icon" aria-label="Close" onClick={onClose} title="Close this panel (Esc). The wobble keeps its settings.">
          <X size={13} />
        </button>
      </div>
      <label className="ap-check ap-wob-on" title="Turns the wobble insert on or off for this track: a filter that opens and closes in time with the beat, for the dubstep wub on a bass, or a rhythmic sweep on anything else.">
        <input type="checkbox" checked={w.on} onChange={(e) => onChange({ on: e.target.checked }, true)} /> On
      </label>
      <div className={cx('ap-wob-body', !w.on && 'is-off')}>
        <label className="ap-inline-field" title={rateDrawn ? 'The speed is drawn by this track\'s Wobble rate lane, which changes it during the song. Clear or remove that lane to set one speed here.' : 'Wobble speed in note values at the session tempo: 1/4 is one wub a beat, 1/8 two, 1/16 four; T marks triplets (three in the time of two). It always stays locked to the beat.'}>
          Rate
          <select value={w.rate} disabled={rateDrawn} onChange={(e) => onChange({ rate: e.target.value as WobbleRate }, true)}>
            {WOBBLE_RATES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} · {RATE_HELP[r.id]}
              </option>
            ))}
          </select>
        </label>
        <div className="ap-seg ap-wob-shapes" role="group" aria-label="Wobble shape">
          {SHAPES.map((sh) => (
            <button key={sh.value} type="button" className={cx(w.shape === sh.value && 'is-on')} aria-pressed={w.shape === sh.value} onClick={() => onChange({ shape: sh.value }, true)} title={`${sh.help} Click to use this shape.`}>
              {sh.label}
            </button>
          ))}
        </div>
        <div className="ap-wob-knobs">
          <Knob
            label="Depth"
            value={w.depth}
            min={0}
            max={1}
            reset={0.6}
            step={0.01}
            disabled={depthDrawn}
            onChange={(v) => onChange({ depth: v }, false)}
            format={pct}
            size={30}
            color="#ff6b9a"
            help={depthDrawn ? 'Drawn by this track\'s Wobble depth lane. Clear or remove that lane to set it here.' : 'How far the filter opens on each wub: low is a gentle pulse, high a wide, aggressive sweep.'}
          />
          <Knob label="Cutoff" value={w.cutoff} min={20} max={2000} reset={90} log onChange={(v) => onChange({ cutoff: v }, false)} format={hz} size={30} color="#ffd166" help="Where the filter sits when it is shut (Hz): low makes each wub start from a dark rumble, higher keeps more of the sound between wubs." />
          <Knob label="Resonance" value={w.resonance} min={0} max={1} reset={0.45} step={0.01} onChange={(v) => onChange({ resonance: v }, false)} format={pct} size={30} color="#ffd166" help="A whistling peak at the filter's edge: more makes the wobble 'talk' (yoi-yoi); too much can squeal." />
          <Knob label="Drive" value={w.drive} min={0} max={1} reset={0.2} step={0.01} onChange={(v) => onChange({ drive: v }, false)} format={pct} size={30} color="#c792ea" help="Distortion after the filter: grit, growl and loudness." />
        </div>
        <p className="ap-wob-note">
          {rateDrawn ? 'Speed: drawn by the Wobble rate lane.' : `${w.rate} at ${Math.round(bpm * 100) / 100} BPM: ${perSecond.toFixed(perSecond < 10 ? 2 : 1)} wubs a second.`}
        </p>
        <div className="ap-wob-auto">
          <button type="button" className="ap-btn ap-text" disabled={!!rateLane} onClick={() => onAutomate('wobbleRate')} title="Adds a Wobble rate lane under the track, to change the speed during the song (for example 1/4 in the verse, 1/16 in the drop). Click points onto the lane, or paint them with its pencil.">
            <Spline size={13} /> Rate lane
          </button>
          <button type="button" className="ap-btn ap-text" disabled={!!depthLane} onClick={() => onAutomate('wobbleDepth')} title="Adds a Wobble depth lane under the track, to fade the wobble in and out during the song.">
            <Spline size={13} /> Depth lane
          </button>
        </div>
      </div>
    </div>
  );
}
