/**
 * Audio-thread processors for the DJ view (loaded with audioWorklet.addModule):
 *
 *   'fe-deck'      one deck: DeckCore renders 128 frames at a time, controlled by messages
 *                  (load, play, pause, seek, tempo, bend, scratch, keylock, key shift, loop, slip,
 *                  stems); reports its position ~190 times a second so the waveform and sync read
 *                  the real play head.
 *   'fe-sampler'   the beat and the sample pads (SamplerCore) on a clock of their own or locked
 *                  to a deck; two stereo outputs (0 the beat, 1 the pads); reports ~45 times a
 *                  second (beat lights, pad lights, the step under the play head).
 *   'fe-recorder'  copies its input to the main thread in chunks while recording (the DJ mix
 *                  recorder), and passes the input through.
 */
import { DeckCore, type DeckLoop } from '../../core/audio/deck-core';
import { SamplerCore, type SamplerSound, type SamplerState } from '../../core/audio/sampler-core';

// The AudioWorkletGlobalScope is not in TypeScript's libs: the little of it used here.
declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(name: string, ctor: new (options?: unknown) => AudioWorkletProcessor): void;

export type DeckMessage =
  | { type: 'load'; L: Float32Array; R: Float32Array }
  /** at: the context time to start at (to the sample); none = now */
  | { type: 'play'; at?: number }
  | { type: 'pause' }
  | { type: 'seek'; frame: number }
  | { type: 'tempo'; value: number }
  | { type: 'bend'; value: number }
  | { type: 'scratch'; value: number | null }
  | { type: 'keylock'; value: boolean }
  /** key shift, semitones */
  | { type: 'pitch'; value: number }
  | { type: 'loop'; value: DeckLoop | null }
  | { type: 'slip'; on: boolean }
  /** chunk `index` (STEM_CHUNK frames) of [vocals L, vocals R, drums L, drums R, bass L, bass R] */
  | { type: 'stems'; index: number; data: Int16Array[] }
  | { type: 'stems-clear' }
  /** vocals, drums, bass, instruments: 0 … 1 */
  | { type: 'stem-levels'; levels: number[] };

export interface DeckReport {
  type: 'pos';
  /** where the next sample out comes from (frames of the track): what is heard, moving smoothly */
  position: number;
  playing: boolean;
  speed: number;
  /** a hand is on the platter */
  scratching: boolean;
  /** the context time `position` refers to: when that sample is played (the end of the last block made) */
  time: number;
  ended: boolean;
  /** a start is scheduled (play with `at`) and has not happened yet */
  armed: boolean;
  /** while slipping: where the track would be (frames) */
  slip: number | null;
  /** frames from the start that have stems */
  stems: number;
}

export type SamplerMessage =
  | { type: 'beat'; sound: SamplerSound | null }
  | { type: 'beat-play'; on: boolean }
  | { type: 'pad'; slot: number; sound: SamplerSound | null }
  | { type: 'trigger'; slot: number; quantize: boolean }
  /** a held pad let go */
  | { type: 'release'; slot: number }
  | { type: 'stop-pads' }
  | { type: 'stop' }
  | { type: 'tempo'; bpm: number }
  | { type: 'sync'; beat: number; bps: number; time: number }
  | { type: 'free' };

export interface SamplerReport extends SamplerState {
  type: 'state';
  /** the context time `beat` refers to (the end of the last block made) */
  time: number;
}

class DeckProcessor extends AudioWorkletProcessor {
  private core = new DeckCore(sampleRate, 128);
  private blocks = 0;
  /** the context time the core's state refers to: the end of the last block it made */
  private at = currentTime;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<DeckMessage>) => {
      const m = e.data;
      const c = this.core;
      switch (m.type) {
        case 'load':
          c.load(m.L, m.R);
          break;
        case 'play':
          // `this.at` is where the next block starts
          if (m.at !== undefined) c.playIn((m.at - this.at) * sampleRate);
          else c.play();
          break;
        case 'pause':
          c.pause();
          break;
        case 'seek':
          c.seek(m.frame);
          break;
        case 'tempo':
          c.tempo = m.value;
          break;
        case 'bend':
          c.bend = m.value;
          break;
        case 'scratch':
          c.scratch = m.value;
          break;
        case 'keylock':
          c.setKeylock(m.value);
          break;
        case 'pitch':
          c.setPitch(m.value);
          break;
        case 'loop':
          c.setLoop(m.value);
          break;
        case 'slip':
          if (m.on) c.slipStart();
          else c.slipEnd();
          break;
        case 'stems':
          c.addStems(m.index, m.data);
          break;
        case 'stems-clear':
          c.clearStems();
          break;
        case 'stem-levels':
          c.setStemLevels(m.levels);
          break;
      }
      this.report();
    };
  }

  private report() {
    const c = this.core;
    const r: DeckReport = { type: 'pos', position: c.heard(), playing: c.playing, speed: c.speed, scratching: c.scratch !== null, time: this.at, ended: c.ended, armed: c.armed, slip: c.slipPos, stems: c.stemsReady };
    c.ended = false;
    this.port.postMessage(r);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] ?? out[0];
    this.core.render(L, R, L.length);
    this.at = currentTime + L.length / sampleRate;
    if (++this.blocks % 2 === 0 || this.core.ended) this.report();
    return true;
  }
}

class SamplerProcessor extends AudioWorkletProcessor {
  private core = new SamplerCore(sampleRate);
  private blocks = 0;
  /** the context time the core's state refers to: the end of the last block it made */
  private at = currentTime;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<SamplerMessage>) => {
      const m = e.data;
      const c = this.core;
      switch (m.type) {
        case 'beat':
          c.setBeat(m.sound);
          break;
        case 'beat-play':
          c.playBeat(m.on);
          break;
        case 'pad':
          c.setPad(m.slot, m.sound);
          break;
        case 'trigger':
          c.trigger(m.slot, m.quantize);
          break;
        case 'release':
          c.release(m.slot);
          break;
        case 'stop-pads':
          c.stopPads();
          break;
        case 'stop':
          c.stopAll();
          break;
        case 'tempo':
          c.setTempo(m.bpm);
          break;
        case 'sync':
          c.follow({ beat: m.beat, bps: m.bps, time: m.time });
          return; // ~45 a second: no report for each
        case 'free':
          c.follow(null);
          break;
      }
      this.report();
    };
  }

  private report() {
    const r: SamplerReport = { type: 'state', ...this.core.state(), time: this.at };
    this.port.postMessage(r);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const a = outputs[0];
    const b = outputs[1];
    const n = a[0].length;
    this.core.render([a[0], a[1] ?? new Float32Array(n), b[0], b[1] ?? new Float32Array(n)], n, currentTime);
    this.at = currentTime + n / sampleRate;
    if (++this.blocks % 8 === 0) this.report();
    return true;
  }
}

class RecorderProcessor extends AudioWorkletProcessor {
  private on = false;
  private bufL = new Float32Array(16384);
  private bufR = new Float32Array(16384);
  private fill = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ type: 'start' | 'stop' }>) => {
      if (e.data.type === 'start') {
        this.on = true;
        this.fill = 0;
      } else {
        this.flush();
        this.on = false;
        this.port.postMessage({ type: 'done' });
      }
    };
  }

  private flush() {
    if (!this.fill) return;
    const L = this.bufL.slice(0, this.fill);
    const R = this.bufR.slice(0, this.fill);
    this.port.postMessage({ type: 'chunk', L, R }, [L.buffer, R.buffer]);
    this.fill = 0;
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const inp = inputs[0];
    const out = outputs[0];
    const L = inp[0];
    const R = inp[1] ?? inp[0];
    if (L) {
      out[0]?.set(L);
      out[1]?.set(R);
      if (this.on) {
        if (this.fill + L.length > this.bufL.length) this.flush();
        this.bufL.set(L, this.fill);
        this.bufR.set(R, this.fill);
        this.fill += L.length;
      }
    }
    return true;
  }
}

registerProcessor('fe-deck', DeckProcessor as unknown as new () => AudioWorkletProcessor);
registerProcessor('fe-sampler', SamplerProcessor as unknown as new () => AudioWorkletProcessor);
registerProcessor('fe-recorder', RecorderProcessor as unknown as new () => AudioWorkletProcessor);
