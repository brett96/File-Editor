/**
 * Audio-thread processors for the DJ view (loaded with audioWorklet.addModule):
 *
 *   'fe-deck'      one deck: DeckCore renders 128 frames at a time, controlled by messages
 *                  (load, play, pause, seek, tempo, bend, scratch, keylock, loop); reports its
 *                  position ~190 times a second so the waveform and sync read the real play head.
 *   'fe-recorder'  copies its input to the main thread in chunks while recording (the DJ mix
 *                  recorder), and passes the input through.
 */
import { DeckCore, type DeckLoop } from '../../core/audio/deck-core';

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
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; frame: number }
  | { type: 'tempo'; value: number }
  | { type: 'bend'; value: number }
  | { type: 'scratch'; value: number | null }
  | { type: 'keylock'; value: boolean }
  | { type: 'loop'; value: DeckLoop | null };

export interface DeckReport {
  type: 'pos';
  position: number;
  playing: boolean;
  speed: number;
  /** context time of this report */
  time: number;
  ended: boolean;
}

class DeckProcessor extends AudioWorkletProcessor {
  private core = new DeckCore(sampleRate, 128);
  private blocks = 0;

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
          c.play();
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
        case 'loop':
          c.setLoop(m.value);
          break;
      }
      this.report();
    };
  }

  private report() {
    const c = this.core;
    const r: DeckReport = { type: 'pos', position: c.position, playing: c.playing, speed: c.speed, time: currentTime, ended: c.ended };
    c.ended = false;
    this.port.postMessage(r);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] ?? out[0];
    this.core.render(L, R, L.length);
    if (++this.blocks % 2 === 0 || this.core.ended) this.report();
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
registerProcessor('fe-recorder', RecorderProcessor as unknown as new () => AudioWorkletProcessor);
