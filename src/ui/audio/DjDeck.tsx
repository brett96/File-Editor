/**
 * One DJ deck's controls: track, time, tempo and key; the overview; jog wheel and transport
 * (cue, play, reverse, slip); eight performance pads in five modes (hot cues, loop rolls, slicer,
 * beat jump, pitch play); beat loops; sync, key lock, key shift; stems; the beat-grid tools; the
 * tempo fader. Compact enough that four fit on screen with the mixer, without scrolling.
 *
 * Buttons act on press (pointer down), so several can be pressed at once on a touch screen.
 * Every mappable control carries data-control="<target id>" for Controls ▸ "Click a control".
 */
import { useRef, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { Crown, Eject, Grid3x3, Link2, Lock, Music2, Pause, Play, Rewind, Split } from 'lucide-react';
import { compatibleKeys } from '../../core/audio/analysis';
import { cx, MenuItem, Popover } from '../components';
import { Fader } from './controls';
import { DECK_LETTERS, HOT_COLORS, JUMP_BEATS, LOOP_BEATS, PAD_MODES, PITCH_STEPS, ROLL_BEATS, STEMS, heardKey, keyShift, type DeckState, type PadMode, type PitchRange } from './dj-model';
import { formatClock, type AudioStore } from './store';
import { capturePointer, holdProps, pressProps, type PressMods } from './touch';
import type { KeyResult } from '../../core/audio/analysis';

export interface DeckActions {
  load(i: number, fileId: string): void;
  loadLibrary(i: number, trackId: string): void;
  /** a sound file dropped from the desktop: it joins Files and loads here */
  loadDropped(i: number, file: File): void;
  eject(i: number): void;
  playPause(i: number): void;
  cue(i: number, exact: boolean): void;
  padDown(i: number, k: number, m: PressMods): void;
  padUp(i: number, k: number): void;
  clearHot(i: number, k: number): void;
  setMode(i: number, mode: PadMode): void;
  setPitchRange(i: number, r: PitchRange): void;
  setPitchCue(i: number, k: number): void;
  autoLoop(i: number, beats: number, exact: boolean): void;
  resizeLoop(i: number, factor: number): void;
  sync(i: number): void;
  makeLeader(i: number): void;
  toggleKeylock(i: number): void;
  setPitch(i: number, st: number): void;
  keyMatch(i: number): void;
  setTempoPct(i: number, pct: number): void;
  setRange(i: number, r: number): void;
  bend(i: number, v: number): void;
  scratch(i: number, v: number | null): void;
  touch(i: number, down: boolean): void;
  reverse(i: number, down: boolean): void;
  toggleSlip(i: number): void;
  stem(i: number, k: number, solo: boolean): void;
  gridScale(i: number, k: 0.5 | 2): void;
  gridDownbeat(i: number): void;
  gridShift(i: number, ms: number): void;
  gridLive(i: number, on: boolean): void;
  seekFraction(i: number, x: number): void;
}

export interface DeckRefs {
  over: RefObject<HTMLCanvasElement | null>;
  head: RefObject<HTMLDivElement | null>;
  jog: RefObject<HTMLDivElement | null>;
  time: RefObject<HTMLSpanElement | null>;
  bpm: RefObject<HTMLElement | null>;
  pads: RefObject<HTMLDivElement | null>;
}

const fmtBeats = (b: number) => (b >= 1 ? String(b) : `1/${Math.round(1 / b)}`);

export function DjDeck({ i, d, store, sr, qRes, leader, leaderKey, compact, tempoLength, refs, act }: {
  i: number;
  d: DeckState;
  store: AudioStore;
  sr: number;
  qRes: number;
  /** the deck Sync follows (null: none yet) */
  leader: number | null;
  /** the key heard on the leader deck, for the match light */
  leaderKey: KeyResult | null;
  compact: boolean;
  /** the tempo fader's length (the deck's height decides it) */
  tempoLength: number;
  refs: DeckRefs;
  act: DeckActions;
}) {
  const L = DECK_LETTERS[i];
  const n = i + 1;
  const loaded = !!d.fileId && !d.loading;
  const key = heardKey(d);
  const shift = keyShift(d);
  const harmonic = key && leaderKey && leader !== i ? compatibleKeys(key.camelot).includes(leaderKey.camelot) : null;
  const pct = (d.tempo - 1) * 100;
  const at = (f: number) => formatClock(f / sr, 2);
  const quantized = qRes > 0 && !!d.grid;
  const onGrid = quantized ? ' (on the beat grid, because Quantize is on)' : '';
  const exactTip = quantized ? ' Alt-click: exactly where it is, ignoring Quantize.' : '';
  const isLeader = leader === i;
  const steps = PITCH_STEPS[d.pitchRange];

  const padLabel = (k: number): [string, string, string | undefined] => {
    switch (d.padMode) {
      case 'hot': {
        const h = d.hot[k];
        return [String(k + 1), h !== null ? formatClock(h / sr, 1) : 'empty', h !== null ? HOT_COLORS[k] : undefined];
      }
      case 'roll':
        return [fmtBeats(ROLL_BEATS[k]), 'beat', '#4fd18b'];
      case 'slicer':
        return [String(k + 1), 'slice', '#ffb347'];
      case 'jump': {
        const b = JUMP_BEATS[k];
        return [b < 0 ? `◀ ${-b}` : `${b} ▶`, b === 1 || b === -1 ? 'beat' : 'beats', '#5aa9ff'];
      }
      case 'pitch': {
        const st = steps[k];
        return [st > 0 ? `+${st}` : st === 0 ? '0' : `−${-st}`, 'st', '#a98bff'];
      }
    }
  };
  const padTip = (k: number): string => {
    switch (d.padMode) {
      case 'hot': {
        const h = d.hot[k];
        return h === null
          ? `Hot cue ${k + 1}: empty. Press to save where the deck is now${onGrid}. After that, a press jumps straight back to it.${exactTip}${d.slip ? ' Slip is on: a saved cue plays while held, then the track carries on where it would have been.' : ''}`
          : `Hot cue ${k + 1}: saved at ${at(h)}. Press to jump there and play${d.slip ? ' (Slip is on: it plays while you hold it, then the track carries on where it would have been)' : ''}. Alt-click: save the current spot here instead. Shift-click or right-click: clear it.`;
      }
      case 'roll':
        return `Roll ${fmtBeats(ROLL_BEATS[k])} beat: hold to repeat the last ${fmtBeats(ROLL_BEATS[k])} beat over and over (a stutter). Let go and the track carries on, still on the beat.`;
      case 'slicer':
        return `Slice ${k + 1} of the 8 beats (two bars) around the play head: hold to play this beat on repeat. Tap different slices to rearrange the beat; let go and the track carries on where it would have been.`;
      case 'jump': {
        const b = JUMP_BEATS[k];
        return `Jump ${b < 0 ? 'back' : 'forward'} ${Math.abs(b)} beat${Math.abs(b) > 1 ? 's' : ''}${Math.abs(b) % 4 === 0 ? ` (${Math.abs(b) / 4} bar${Math.abs(b) > 4 ? 's' : ''})` : ''} without losing the beat.${d.loop ? ' The loop moves along.' : ''}`;
      }
      case 'pitch': {
        const st = steps[k];
        return `Play hot cue ${d.pitchCue + 1} ${st === 0 ? 'at its own pitch' : `${Math.abs(st)} semitone${Math.abs(st) > 1 ? 's' : ''} ${st > 0 ? 'higher' : 'lower'}`}, at the same tempo. ${d.hot[d.pitchCue] === null ? `Hot cue ${d.pitchCue + 1} is empty: the main cue point is used.` : ''}`;
      }
    }
  };

  return (
    <section
      className={cx('ap-deck', `ap-deck-${L.toLowerCase()}`, compact && 'is-compact', isLeader && 'is-leader')}
      aria-label={`Deck ${L}`}
      onDragOver={(e) => {
        const t = e.dataTransfer.types;
        if (t.includes('application/x-audio-pro-file') || t.includes('application/x-audio-pro-library') || t.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        const lib = e.dataTransfer.getData('application/x-audio-pro-library');
        const id = e.dataTransfer.getData('application/x-audio-pro-file');
        const file = e.dataTransfer.files[0];
        if (!lib && !id && file) {
          e.preventDefault();
          e.stopPropagation();
          act.loadDropped(i, file);
          return;
        }
        if (!lib && !id) return;
        e.preventDefault();
        e.stopPropagation();
        if (lib) act.loadLibrary(i, lib);
        else act.load(i, id);
      }}
    >
      <div className="ap-deck-head">
        <span className="ap-deck-letter">{L}</span>
        <div className="ap-deck-title">
          <div className="ap-deck-loadrow">
            <select
              className="ap-deck-load"
              value={d.fileId ?? ''}
              onChange={(e) => e.target.value && act.load(i, e.target.value)}
              aria-label={`Load a track on deck ${L}`}
              title={`Pick a track from Files to put on deck ${L} (or drag one here from Files, the Library or your desktop). Its beat grid, key and stems are worked out as it loads.`}
            >
              <option value="">{d.loading ? 'Loading…' : store.files.length ? 'Load a track (or drag one here)' : 'Add files or open the Library'}</option>
              {store.files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <button type="button" className="ap-icon ap-eject" disabled={!d.fileId} onClick={() => act.eject(i)} aria-label={`Eject deck ${L}`} title={`Eject: take the track off deck ${L} (it stays in Files and the Library)`} data-control={`deck${n}.eject`}>
              <Eject size={13} />
            </button>
          </div>
          <span className="ap-deck-time" ref={refs.time} title="Time played · time left" />
        </div>
        <button
          type="button"
          className={cx('ap-deck-master', isLeader && 'is-on')}
          disabled={!d.grid}
          onClick={() => act.makeLeader(i)}
          title={isLeader ? `Deck ${L} is the Master: decks with Sync on follow its tempo and beat. Click another deck's Master to hand over.` : `Make deck ${L} the Master: decks with Sync on follow its tempo and beat (it changes nothing about this deck's own sound).`}
          data-control={`deck${n}.master`}
        >
          <Crown size={11} /> {compact ? '' : 'Master'}
        </button>
        <div className="ap-deck-bpm" title={`Tempo now, in beats per minute: the track's tempo at this point${d.grid?.dynamic ? ' (a live grid: it follows the band\'s drummer and tempo changes, so it moves)' : ''} × the tempo fader. Two tracks mix cleanly when their tempos match: move the tempo fader, or press Sync.`}>
          <b ref={refs.bpm as RefObject<HTMLElement>}>{d.grid ? (d.grid.bpm * d.tempo).toFixed(1) : '—'}</b>
          <small>{d.grid ? `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%${d.grid.dynamic ? ' · live' : ''}` : 'BPM'}</small>
        </div>
        <div
          className={cx('ap-deck-key', harmonic === true && 'is-match', harmonic === false && 'is-clash')}
          title={
            key
              ? `Key: ${key.name} (Camelot ${key.camelot})${shift ? `, moved ${shift > 0 ? '+' : ''}${shift} semitones${d.pitch ? ' by the key shift' : ''}${!d.keylock && Math.round(12 * Math.log2(d.tempo)) ? ' and by the tempo (key lock is off)' : ''}` : ''}.${harmonic === null ? '' : harmonic ? " Green: it sounds good with the Master deck's key." : " Red: it clashes with the Master deck's key (press Match to fix it)."}\nTracks sound good together when their Camelot codes are the same or next to each other (8A with 7A, 9A or 8B).`
              : 'Musical key (shown once a track is loaded)'
          }
        >
          <b>{key?.camelot ?? '—'}</b>
          <small>{key ? key.name.replace(' major', '').replace(' minor', 'm') : 'key'}</small>
        </div>
      </div>
      <div
        className="ap-deck-overview"
        onPointerDown={(e) => {
          if (!d.length || e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          act.seekFraction(i, (e.clientX - r.left) / r.width);
        }}
        title={d.fileId ? 'The whole track: the white line is where you are, coloured ticks are hot cues. Click anywhere to jump there.' : undefined}
      >
        <canvas ref={refs.over} />
        {d.hot.map((h, k) => (h !== null && d.length ? <span key={k} className="ap-ov-cue" style={{ left: `${(h / d.length) * 100}%`, background: HOT_COLORS[k] }} /> : null))}
        <div className="ap-ov-head" ref={refs.head} />
      </div>
      <div className="ap-deck-body">
        <div className="ap-deck-left">
          <Jog jogRef={refs.jog} disabled={!loaded} playing={d.playing} onScratch={(v) => act.scratch(i, v)} onBend={(v) => act.bend(i, v)} onTouch={(down) => act.touch(i, down)} control={`deck${n}.jog`} />
          <div className="ap-transport">
            <button
              type="button"
              className="ap-cue-btn"
              disabled={!loaded}
              {...pressProps((m) => act.cue(i, m.altKey))}
              title={`CUE: the cue point is at ${at(d.cue)}.\nStopped: makes where the deck is the cue point${onGrid}.${exactTip}\nPlaying: jumps back to the cue point and stops there, ready to start again (like a CDJ). To mark a spot without stopping, use a hot cue.`}
              data-control={`deck${n}.cue`}
            >
              CUE
            </button>
            <button
              type="button"
              className={cx('ap-play-btn', d.playing && 'is-on', d.armed && 'is-armed')}
              disabled={!loaded}
              {...pressProps(() => act.playPause(i))}
              aria-label={d.playing ? `Pause deck ${L}` : `Play deck ${L}`}
              title={d.armed ? `Deck ${L} is waiting for the beat of the deck that is playing, to start in time with it. Press to cancel.` : `Play / pause deck ${L}. Started while another deck plays, it waits for the beat so the two are in time (when Quantize or Sync is on).`}
              data-control={`deck${n}.play`}
            >
              {d.playing ? <Pause size={16} /> : <Play size={16} />}
            </button>
          </div>
          <div className="ap-transport ap-transport-2">
            <button
              type="button"
              className="ap-btn ap-text"
              disabled={!loaded || !d.playing}
              {...holdProps(() => act.reverse(i, true), () => act.reverse(i, false))}
              title={`Reverse (hold): plays deck ${L} backwards while held.${d.slip ? ' Slip is on, so when you let go it carries on where it would have been: a "censor" effect.' : ' Turn on Slip to have it carry on where it would have been when you let go.'}`}
              data-control={`deck${n}.reverse`}
            >
              <Rewind size={12} /> <span className="ap-lbl">Rev</span>
            </button>
            <button
              type="button"
              className={cx('ap-btn', 'ap-text', d.slip && 'is-on')}
              aria-pressed={d.slip}
              {...pressProps(() => act.toggleSlip(i))}
              title={d.slip ? 'Slip is on: scratches, loops, reverse and held hot cues play over the track while it carries on silently underneath; when they end, the deck jumps to where the track would have been, still on the beat. Press to turn it off.' : 'Slip: when it is on, scratches, loops, reverse and held hot cues are played "over" the track; when they end, the deck carries on where it would have been, as if it had never stopped. Press to turn it on.'}
              data-control={`deck${n}.slip`}
            >
              <Split size={12} /> <span className="ap-lbl">Slip</span>
            </button>
          </div>
        </div>
        <div className="ap-deck-mid">
          <div className="ap-pad-modes" role="group" aria-label={`Deck ${L} pad mode`}>
            {PAD_MODES.map((m) => (
              <button key={m.id} type="button" className={cx(d.padMode === m.id && 'is-on')} aria-pressed={d.padMode === m.id} {...pressProps(() => act.setMode(i, m.id))} title={m.tip}>
                <span className="ap-mode-full">{m.name}</span>
                <span className="ap-mode-short">{m.short}</span>
              </button>
            ))}
            {d.padMode === 'pitch' && (
              <>
                <select value={d.pitchRange} onChange={(e) => act.setPitchRange(i, e.target.value as PitchRange)} aria-label="Pitch play range" title="Which pitches the pads play: Up (0 to +7 semitones), Middle (−3 to +4) or Down (−7 to 0)">
                  <option value="up">Up</option>
                  <option value="mid">Mid</option>
                  <option value="down">Down</option>
                </select>
                <select value={d.pitchCue} onChange={(e) => act.setPitchCue(i, Number(e.target.value))} aria-label="Hot cue for pitch play" title="The hot cue the pads play at different pitches (save hot cues in Hot cue mode first)">
                  {d.hot.map((h, k) => <option key={k} value={k}>Cue {k + 1}{h === null ? ' (empty)' : ''}</option>)}
                </select>
              </>
            )}
          </div>
          <div className="ap-pads" ref={refs.pads} aria-label={`Deck ${L} pads`}>
            {d.hot.map((_, k) => {
              const [big, small, color] = padLabel(k);
              const lit = (d.padMode === 'hot' && d.hot[k] !== null) || (d.padMode === 'pitch' && Math.round(d.pitch) === steps[k]);
              return (
                <button
                  key={k}
                  type="button"
                  className={cx('ap-pad', lit && 'is-set')}
                  data-pad={k}
                  style={lit && color ? { background: color, borderColor: color } : { borderColor: color ?? HOT_COLORS[k] }}
                  disabled={!loaded}
                  {...holdProps((m) => act.padDown(i, k, m), () => act.padUp(i, k))}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (d.padMode === 'hot') act.clearHot(i, k);
                  }}
                  aria-label={`${PAD_MODES.find((m) => m.id === d.padMode)!.name} pad ${k + 1}`}
                  title={padTip(k)}
                  data-control={`deck${n}.pad${k + 1}`}
                >
                  <b>{big}</b>
                  <small>{small}</small>
                </button>
              );
            })}
          </div>
          <div className="ap-loops" aria-label="Loops">
            <button type="button" className="ap-loop-btn" disabled={!d.loop} {...pressProps(() => act.resizeLoop(i, 0.5))} title="Halve the loop: repeat a section half as long" data-control={`deck${n}.loop.halve`}>
              ½
            </button>
            {LOOP_BEATS.map((b) => (
              <button
                key={b}
                type="button"
                className={cx('ap-loop-btn', d.loop?.beats === b && 'is-on')}
                disabled={!loaded}
                {...pressProps((m) => act.autoLoop(i, b, m.altKey))}
                title={
                  d.loop?.beats === b
                    ? `Looping ${b} beat${b > 1 ? 's' : ''}. Press to leave the loop${d.slip ? ': Slip is on, so the track carries on where it would have been' : ': the music carries on from there'}.`
                    : `${b}-beat loop: repeat the next ${b} beat${b > 1 ? 's' : ''} over and over until you press again${quantized ? ', starting on the beat' : ''}. Handy to make an intro or outro last longer while you mix.${exactTip}`
                }
                data-control={`deck${n}.loop${b}`}
              >
                {b}
              </button>
            ))}
            <button type="button" className="ap-loop-btn" disabled={!d.loop} {...pressProps(() => act.resizeLoop(i, 2))} title="Double the loop: repeat a section twice as long" data-control={`deck${n}.loop.double`}>
              ×2
            </button>
          </div>
          <div className="ap-deck-btns">
            <button type="button" className={cx('ap-btn', 'ap-text', d.sync && 'is-on')} disabled={!loaded} {...pressProps(() => act.sync(i))} title={`Sync: deck ${L} takes the Master deck's tempo and moves onto its beat, then keeps following it — even through a live band's tempo changes — until you move this tempo fader or press Sync again.`} data-control={`deck${n}.sync`}>
              <Link2 size={12} /> <span className="ap-lbl ap-lbl-keep">Sync</span>
            </button>
            <button type="button" className={cx('ap-btn', 'ap-text', d.keylock && 'is-on')} aria-pressed={d.keylock} {...pressProps(() => act.toggleKeylock(i))} title={d.keylock ? 'Key lock is on: changing the tempo keeps the pitch (voices do not go higher or lower). Press to turn it off.' : 'Key lock is off: faster also sounds higher and slower lower, like a record. Press to keep the pitch when the tempo changes.'} data-control={`deck${n}.keylock`}>
              <Lock size={12} /> <span className="ap-lbl">Lock</span>
            </button>
            <span className="ap-keyshift" title="Key shift: move this deck's key up or down in semitones without changing its tempo (to make two tracks' keys match). Click the number to reset it.">
              <button type="button" disabled={!loaded} {...pressProps(() => act.setPitch(i, d.pitch - 1))} aria-label="Key down a semitone" data-control={`deck${n}.key.down`}>−</button>
              <button type="button" className="ap-keyshift-val" disabled={!d.pitch} onClick={() => act.setPitch(i, 0)} aria-label="Reset the key shift">{d.pitch > 0 ? `+${d.pitch}` : d.pitch < 0 ? `−${-d.pitch}` : 'Key'}</button>
              <button type="button" disabled={!loaded} {...pressProps(() => act.setPitch(i, d.pitch + 1))} aria-label="Key up a semitone" data-control={`deck${n}.key.up`}>+</button>
            </span>
            <button type="button" className="ap-btn ap-text" disabled={!d.key || !leaderKey || leader === i} {...pressProps(() => act.keyMatch(i))} title="Match: shifts this deck's key by the fewest semitones that make it sound good with the Master deck's key (harmonic mixing), without changing the tempo" data-control={`deck${n}.keymatch`}>
              <Music2 size={12} /> <span className="ap-lbl">Match</span>
            </button>
            <Popover
              label={`Deck ${L} beat grid`}
              disabled={!d.grid}
              button={<span title="Beat grid tools: fix a grid that is off (double / half tempo, the bar start, a small shift) and choose a live or a fixed grid"><Grid3x3 size={12} /> <span className="ap-lbl">Grid</span></span>}
            >
              {(close) => (
                <div className="ap-grid-menu">
                  <MenuItem onClick={() => { act.gridLive(i, !d.grid?.dynamic); close(); }} disabled={!d.liveGrid} hint={d.grid?.dynamic ? 'on' : 'off'}>
                    Live grid (follows tempo changes)
                  </MenuItem>
                  <MenuItem onClick={() => { act.gridDownbeat(i); close(); }}>Make this beat the start of a bar</MenuItem>
                  <MenuItem onClick={() => { act.gridScale(i, 0.5); close(); }} hint="÷2">Halve the tempo (it shows double)</MenuItem>
                  <MenuItem onClick={() => { act.gridScale(i, 2); close(); }} hint="×2">Double the tempo (it shows half)</MenuItem>
                  <MenuItem onClick={() => act.gridShift(i, -10)} hint="−10 ms">Move the grid earlier</MenuItem>
                  <MenuItem onClick={() => act.gridShift(i, 10)} hint="+10 ms">Move the grid later</MenuItem>
                </div>
              )}
            </Popover>
          </div>
          <div className="ap-stems" role="group" aria-label={`Deck ${L} stems`}>
            {STEMS.map((s, k) => (
              <button
                key={s.id}
                type="button"
                className={cx('ap-stem', d.stemOn[k] && 'is-on', d.stems !== 'ready' && 'is-pending')}
                style={{ ['--stem' as string]: s.color }}
                disabled={!loaded}
                aria-pressed={d.stemOn[k]}
                {...pressProps((m) => act.stem(i, k, m.shiftKey))}
                title={`${s.name}: ${s.tip}. ${d.stemOn[k] ? 'Heard: press to mute it' : 'Muted: press to hear it again'}; Shift-click to hear only this stem (again to hear them all).${d.stems === 'none' ? ' The track is split into stems on the first press (a few seconds).' : d.stems === 'working' ? ` Splitting the track: ${Math.round(d.stemProgress * 100)}% (the rest plays unsplit until it is done).` : d.stems === 'failed' ? ' The track could not be split.' : ''}\nStems let you mute a band's drums under your own beat, or play just the vocals.`}
                data-control={`deck${n}.stem.${s.id}`}
              >
                {s.short}
              </button>
            ))}
            <span className="ap-stem-state">{d.stems === 'working' ? `${Math.round(d.stemProgress * 100)}%` : d.stems === 'failed' ? '!' : ''}</span>
          </div>
        </div>
        <div className="ap-deck-tempo">
          <select value={d.range} onChange={(e) => act.setRange(i, Number(e.target.value))} aria-label="Tempo range" title="Tempo fader range: ±8% gives fine control (the club standard); ±16% or ±50% allow bigger changes">
            {[8, 16, 50].map((r) => <option key={r} value={r}>±{r}%</option>)}
          </select>
          <div data-control={`deck${n}.tempo`}>
            <Fader
              label={`Deck ${L} tempo`}
              value={Math.max(-d.range, Math.min(d.range, pct))}
              min={-d.range}
              max={d.range}
              reset={0}
              step={0.01}
              onChange={(v) => act.setTempoPct(i, v)}
              format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`}
              length={tempoLength}
              ticks={[0]}
              help="Speeds the track up (+) or slows it down (−). To mix two tracks, give them the same BPM (or press Sync)."
            />
          </div>
          <div className="ap-nudge">
            <button type="button" className="ap-btn" disabled={!d.playing} {...holdProps(() => act.bend(i, 0.96), () => act.bend(i, 1))} title="Nudge slower (hold): slows the deck a little while held, to pull its beat back in line with the other deck" data-control={`deck${n}.nudge.slow`}>
              −
            </button>
            <button type="button" className="ap-btn" disabled={!d.playing} {...holdProps(() => act.bend(i, 1.04), () => act.bend(i, 1))} title="Nudge faster (hold): speeds the deck up a little while held, to push its beat forward in line with the other deck" data-control={`deck${n}.nudge.fast`}>
              +
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** A platter: drag the centre to scratch (or scrub when stopped), drag the rim to bend the pitch. Each finger is its own pointer. */
function Jog({ jogRef, disabled, playing, onScratch, onBend, onTouch, control }: { jogRef: RefObject<HTMLDivElement | null>; disabled: boolean; playing: boolean; onScratch: (v: number | null) => void; onBend: (v: number) => void; onTouch: (down: boolean) => void; control: string }) {
  const st = useRef<{ mode: 'scratch' | 'bend'; a: number; t: number; idle: number; id: number } | null>(null);
  const angle = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };
  const end = (e: RPointerEvent<HTMLDivElement>) => {
    const s = st.current;
    if (!s || s.id !== e.pointerId) return;
    clearTimeout(s.idle);
    if (s.mode === 'scratch') {
      onScratch(null);
      onTouch(false);
    } else onBend(1);
    st.current = null;
  };
  return (
    <div
      className={cx('ap-jog', disabled && 'is-disabled')}
      data-control={control}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0 || st.current) return;
        capturePointer(e.currentTarget, e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        const dist = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) / (r.width / 2);
        const mode = dist > 0.72 && playing ? 'bend' : 'scratch';
        st.current = { mode, a: angle(e), t: performance.now(), idle: 0, id: e.pointerId };
        // a hand on the record stops it
        if (mode === 'scratch') {
          onTouch(true);
          onScratch(0);
        }
      }}
      onPointerMove={(e) => {
        const s = st.current;
        if (!s || s.id !== e.pointerId) return;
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
