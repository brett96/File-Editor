/**
 * One DJ deck's playback engine. Pure, so it is unit-tested in Node and runs unchanged inside
 * an AudioWorklet (ui/audio/deck-worklet.ts) on the audio thread, where it renders 128 frames
 * at a time.
 *
 * Why a sample engine instead of AudioBufferSourceNode: a deck needs reverse play and
 * scratching (negative and changing speeds), key lock (tempo without pitch: WSOLA), loops that
 * can move while playing, jumps without clicks, and the exact play position for the waveform
 * and beat sync. A buffer source does none of these exactly.
 *
 * Positions are in frames of the track, which is always at the output sample rate (the deck
 * loader resamples first).
 */
import { Wsola } from './stretch';

export interface DeckLoop {
  start: number;
  end: number;
}

export class DeckCore {
  private L: Float32Array = new Float32Array(0);
  private R: Float32Array = new Float32Array(0);
  private mono = new Float32Array(0);
  length = 0;
  position = 0;
  playing = false;
  /** tempo fader: 1 = original speed */
  tempo = 1;
  /** temporary push / pull from the jog wheel or nudge buttons (1 = none) */
  bend = 1;
  /** while the platter is held: speed set by the hand (negative = backwards); null = motor */
  scratch: number | null = null;
  private scratchNow = 0;
  keylock = false;
  loop: DeckLoop | null = null;
  /** reached the end of the track since the last check */
  ended = false;
  private wsola: Wsola;
  private rawL: Float32Array;
  private rawR: Float32Array;
  /** fades the next block in (after a jump, a start, a key-lock switch) */
  private fadeIn = false;
  /** runs at the end of a block that faded out */
  private pending: (() => void)[] = [];
  /** frames until a scheduled start (playIn); null = none */
  private startIn: number | null = null;

  constructor(readonly sampleRate: number, blockSize = 128) {
    this.wsola = new Wsola(sampleRate);
    this.rawL = new Float32Array(blockSize);
    this.rawR = new Float32Array(blockSize);
  }

  load(L: Float32Array, R: Float32Array) {
    this.L = L;
    this.R = R.length === L.length ? R : L;
    this.length = L.length;
    this.mono = new Float32Array(this.length);
    for (let i = 0; i < this.length; i++) this.mono[i] = this.L[i] + this.R[i];
    this.position = 0;
    this.playing = false;
    this.loop = null;
    this.ended = false;
    this.startIn = null;
    this.wsola.reset();
  }

  /** a start is scheduled (playIn) and has not happened yet */
  get armed(): boolean {
    return this.startIn !== null;
  }

  /** the speed the track moves at now, frames per output frame */
  get speed(): number {
    if (this.scratch !== null) return this.scratchNow;
    return this.playing ? this.tempo * this.bend : 0;
  }

  /**
   * Where the next sample out comes from, in frames of the track. With key lock the read
   * position runs ahead of the sound in whole grains (steps of ~23 ms); this one moves smoothly
   * with what is heard, so the waveform, Sync and the beat clock are not thrown about by the steps.
   */
  heard(): number {
    if (!this.keylock || this.scratch !== null) return this.position;
    let p = this.position - this.wsola.buffered * this.tempo * this.bend;
    // the read position has wrapped to the start of a loop while its end is still being heard
    const lp = this.loop;
    if (lp && p < lp.start && this.position >= lp.start && this.position < lp.end) p += lp.end - lp.start;
    return Math.max(0, p);
  }

  /** Changes made while sound is playing go through a short fade out and back in (no click). */
  private later(fn: () => void) {
    if (this.audible()) this.pending.push(fn);
    else {
      fn();
      this.fadeIn = true;
    }
  }

  private audible() {
    return this.length > 0 && (this.playing || this.scratch !== null);
  }

  play() {
    this.startIn = null;
    if (this.playing || !this.length) return;
    // from the top after the end; otherwise from what was heard last (with key lock the read
    // position ran up to a grain ahead)
    if (this.position >= this.length - 1) this.position = 0;
    else this.position = this.heard();
    this.playing = true;
    this.ended = false;
    this.fadeIn = true;
    this.wsola.reset();
  }

  /**
   * Starts playing `frames` output frames from now, to the sample: two decks given the same
   * moment start together, and a deck can be started on the other deck's next beat. Pause or
   * load cancels it.
   */
  playIn(frames: number) {
    if (this.playing || !this.length) return;
    if (!(frames > 0)) this.play();
    else this.startIn = frames;
  }

  pause() {
    this.startIn = null;
    if (!this.playing) return;
    this.later(() => {
      this.playing = false;
    });
  }

  seek(frame: number) {
    const to = Math.max(0, Math.min(this.length - 1, frame));
    this.later(() => {
      this.position = to;
      this.wsola.reset();
    });
  }

  setKeylock(on: boolean) {
    if (on === this.keylock) return;
    this.later(() => {
      this.keylock = on;
      this.wsola.reset();
    });
  }

  setLoop(loop: DeckLoop | null) {
    this.loop = loop && loop.end - loop.start >= 16 ? { start: Math.max(0, loop.start), end: Math.min(this.length, loop.end) } : null;
  }

  /** wraps a read position into the loop (when one is active and the position passed its end) */
  private wrap(i: number): number {
    const lp = this.loop;
    if (!lp) return i;
    const len = lp.end - lp.start;
    if (i >= lp.end) return lp.start + ((i - lp.start) % len);
    return i;
  }

  private sampleL = (i: number) => {
    const j = this.wrap(i);
    return j >= 0 && j < this.length ? this.L[j] : 0;
  };
  private sampleR = (i: number) => {
    const j = this.wrap(i);
    return j >= 0 && j < this.length ? this.R[j] : 0;
  };
  private sampleMono = (i: number) => {
    const j = this.wrap(i);
    return j >= 0 && j < this.length ? this.mono[j] : 0;
  };

  /** 4-point cubic (Catmull-Rom) read at a fractional position */
  private cubic(ch: Float32Array, pos: number): number {
    const i = Math.floor(pos);
    const t = pos - i;
    const n = this.length;
    const at = (k: number) => (k >= 0 && k < n ? ch[k] : 0);
    const y0 = at(i - 1);
    const y1 = at(i);
    const y2 = at(i + 1);
    const y3 = at(i + 2);
    return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
  }

  /** advances the position by `step` frames, honouring the loop and the ends of the track */
  private advance(step: number) {
    let p = this.position + step;
    const lp = this.loop;
    if (lp) {
      const len = lp.end - lp.start;
      if (step > 0 && this.position < lp.end && p >= lp.end) p -= len;
      else if (step < 0 && this.position >= lp.start && p < lp.start) p += len;
    }
    if (p >= this.length) {
      p = this.length - 1;
      if (this.scratch === null && this.playing) {
        this.playing = false;
        this.ended = true;
      }
    }
    if (p < 0) p = 0;
    this.position = p;
  }

  /** Renders `n` frames (n ≤ the block size given to the constructor). */
  render(outL: Float32Array, outR: Float32Array, n: number) {
    const s = this.startIn;
    if (s !== null && s < n) {
      // a scheduled start falls inside this block: what comes before it, then the start
      const k = Math.max(0, Math.floor(s));
      this.startIn = null;
      if (k > 0) this.renderBlock(outL.subarray(0, k), outR.subarray(0, k), k);
      this.play();
      this.renderBlock(outL.subarray(k), outR.subarray(k), n - k);
      return;
    }
    if (s !== null) this.startIn = s - n;
    this.renderBlock(outL, outR, n);
  }

  private renderBlock(outL: Float32Array, outR: Float32Array, n: number) {
    const L = this.rawL;
    const R = this.rawR;
    if (!this.audible()) {
      outL.fill(0, 0, n);
      outR.fill(0, 0, n);
      this.flushPending();
      return;
    }
    // the hand on the platter: follow it smoothly (a jittery pointer would crackle)
    if (this.scratch !== null) this.scratchNow += (this.scratch - this.scratchNow) * 0.35;
    else this.scratchNow = this.tempo * this.bend;

    if (this.keylock && this.scratch === null && this.playing) {
      const step = this.tempo * this.bend;
      const hop = this.wsola.Hs * step;
      this.wsola.render(
        L,
        R,
        0,
        n,
        () => {
          const p = this.position;
          this.advance(hop);
          return Math.round(p);
        },
        this.sampleL,
        this.sampleR,
        this.sampleMono,
      );
    } else {
      for (let i = 0; i < n; i++) {
        const step = this.speed;
        L[i] = this.cubic(this.L, this.position);
        R[i] = this.cubic(this.R, this.position);
        this.advance(step);
      }
    }

    const fadeOut = this.pending.length > 0 || this.ended;
    for (let i = 0; i < n; i++) {
      let g = 1;
      if (this.fadeIn) g *= i / n;
      if (fadeOut) g *= 1 - i / n;
      outL[i] = L[i] * g;
      outR[i] = R[i] * g;
    }
    this.fadeIn = false;
    if (fadeOut) {
      this.flushPending();
      this.fadeIn = true;
    }
  }

  private flushPending() {
    const p = this.pending;
    this.pending = [];
    for (const fn of p) fn();
  }
}
