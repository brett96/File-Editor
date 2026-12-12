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
 *
 * Stems: once the track has been split (ui/audio/stems-client.ts) the deck plays a mix of its
 * vocals, drums, bass and instruments, each with a level of its own. Only three stems are kept
 * (16-bit, in chunks: never one huge allocation on the audio thread); the instruments are what
 * is left of the track, so with every level up the deck plays the original, bit for bit.
 *
 * Slip: while a scratch, a loop, a roll or a held hot cue changes what is heard, a shadow play
 * position runs on at the tempo; when it ends the deck carries on from the shadow, as if the
 * track had played on underneath (and stays on the beat).
 *
 * Key shift: the stretch path (WSOLA, for key lock) runs at tempo ÷ pitch and a resampler then
 * reads its output `pitch` times faster: the pitch moves without the tempo (Pitch Play pads,
 * matching keys for harmonic mixing).
 */
import { Wsola } from './stretch';

export interface DeckLoop {
  start: number;
  end: number;
}

/** stems arrive in chunks of 2^18 frames (~5.5 s at 48 kHz); the last one may be shorter */
export const STEM_CHUNK_SHIFT = 18;
export const STEM_CHUNK = 1 << STEM_CHUNK_SHIFT;
const STEM_MASK = STEM_CHUNK - 1;
/** a stem sample is int16 / 16384 (core/audio/stems.ts STEM_SCALE: headroom, a stem can peak above the mix) */
const STEM_INV = 1 / 16384;
/** stem levels move at most this much per block (~30 ms from up to silent): no click */
const STEM_STEP = 1 / 12;

/** 4-point cubic (Catmull-Rom) read of a buffer that has the samples (the pitch resampler's) */
function cubicAt(ch: Float32Array, pos: number): number {
  const i = Math.floor(pos);
  const t = pos - i;
  const y0 = ch[i - 1];
  const y1 = ch[i];
  const y2 = ch[i + 1];
  const y3 = ch[i + 2];
  return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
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
  /** key shift, semitones: with key lock the pitch moves alone; without, on top of the tempo's change */
  pitch = 0;
  loop: DeckLoop | null = null;
  /** where the track would be had a scratch / loop / roll not happened (null: not slipping) */
  slipPos: number | null = null;
  /** frames from the start that have stems (they arrive in order) */
  stemsReady = 0;
  private stemChunks: (Int16Array[] | undefined)[] = [];
  /** levels of vocals, drums, bass, instruments: wanted and now */
  private stemTarget = [1, 1, 1, 1];
  private stemNow = [1, 1, 1, 1];
  /** this block's mix: kI × track + kV × vocals + kD × drums + kB × bass (instruments = track − the rest) */
  private kI = 1;
  private kV = 0;
  private kD = 0;
  private kB = 0;
  private mixing = false;
  /** the pitch resampler's input: the stretch path's output, not yet read */
  private fifoL = new Float32Array(4096);
  private fifoR = new Float32Array(4096);
  private fifoLen = 0;
  private fifoPos = 1;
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
    this.slipPos = null;
    this.stemChunks = [];
    this.stemsReady = 0;
    this.resetStretch();
  }

  private resetStretch() {
    this.wsola.reset();
    this.fifoLen = 0;
    this.fifoPos = 1;
  }

  /** key lock or a key shift: the sound goes through the stretcher */
  private get stretchy(): boolean {
    return this.keylock || this.pitch !== 0;
  }

  /** the pitch the stretch path plays at (÷ the original) */
  private pitchRatio(): number {
    const r = Math.pow(2, this.pitch / 12);
    return this.keylock ? r : r * this.tempo * this.bend;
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
    if (!this.stretchy || this.scratch !== null) return this.position;
    // every output frame made but not heard yet stands for `s` frames of the track
    const s = (this.tempo * this.bend) / this.pitchRatio();
    let p = this.position - (this.wsola.buffered + Math.max(0, this.fifoLen - this.fifoPos)) * s;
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
    this.resetStretch();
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
      this.resetStretch();
    });
  }

  setKeylock(on: boolean) {
    if (on === this.keylock) return;
    this.later(() => {
      this.keylock = on;
      this.resetStretch();
    });
  }

  /** semitones, −12 … 12 */
  setPitch(st: number) {
    const v = Math.max(-12, Math.min(12, Math.round(st * 100) / 100));
    if (v === this.pitch) return;
    // without key lock a shift moves the sound between the plain and the stretch path: through a fade
    if (!this.keylock && (v === 0) !== (this.pitch === 0)) {
      this.later(() => {
        this.pitch = v;
        this.resetStretch();
      });
    } else this.pitch = v;
  }

  /** Starts slipping (a shadow runs on from what is heard now); only while the deck plays. */
  slipStart() {
    if (this.slipPos === null && this.playing && this.length) this.slipPos = this.heard();
  }

  /** Stops slipping: the deck carries on from the shadow. */
  slipEnd() {
    const to = this.slipPos;
    if (to === null) return;
    this.slipPos = null;
    this.seek(to);
  }

  /** a chunk of the stems: [vocals L, vocals R, drums L, drums R, bass L, bass R], chunk `index` of STEM_CHUNK frames */
  addStems(index: number, data: Int16Array[]) {
    if (data.length < 6 || index < 0) return;
    this.stemChunks[index] = data;
    let ready = 0;
    for (let k = 0; k < this.stemChunks.length; k++) {
      const c = this.stemChunks[k];
      if (!c) break;
      ready = k * STEM_CHUNK + c[0].length;
      if (c[0].length < STEM_CHUNK) break;
    }
    this.stemsReady = Math.min(this.length, ready);
  }

  /** forgets the stems (through a fade when they were changing the sound) */
  clearStems() {
    const drop = () => {
      this.stemChunks = [];
      this.stemsReady = 0;
    };
    if (this.mixing) this.later(drop);
    else drop();
  }

  /** levels of vocals, drums, bass and instruments, 0 … 1 (they move there smoothly) */
  setStemLevels(levels: number[]) {
    for (let k = 0; k < 4; k++) this.stemTarget[k] = Math.max(0, Math.min(1, levels[k] ?? 1));
  }

  private stepStems() {
    const g = this.stemNow;
    for (let k = 0; k < 4; k++) {
      const d = this.stemTarget[k] - g[k];
      if (d) g[k] += Math.max(-STEM_STEP, Math.min(STEM_STEP, d));
    }
    this.mixing = this.stemsReady > 0 && (g[0] !== 1 || g[1] !== 1 || g[2] !== 1 || g[3] !== 1);
    this.kI = g[3];
    this.kV = (g[0] - g[3]) * STEM_INV;
    this.kD = (g[1] - g[3]) * STEM_INV;
    this.kB = (g[2] - g[3]) * STEM_INV;
  }

  /** the track's sample j (0 ≤ j < length) as the stems mix it */
  private mixAt(ch: 0 | 1, j: number): number {
    const o = ch ? this.R[j] : this.L[j];
    if (j >= this.stemsReady) return o;
    const c = this.stemChunks[j >>> STEM_CHUNK_SHIFT]!;
    const k = j & STEM_MASK;
    return this.kI * o + this.kV * c[ch][k] + this.kD * c[2 + ch][k] + this.kB * c[4 + ch][k];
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
    return j >= 0 && j < this.length ? (this.mixing ? this.mixAt(0, j) : this.L[j]) : 0;
  };
  private sampleR = (i: number) => {
    const j = this.wrap(i);
    return j >= 0 && j < this.length ? (this.mixing ? this.mixAt(1, j) : this.R[j]) : 0;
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

  /** the same, through the stems' mix */
  private cubicMix(ch: 0 | 1, pos: number): number {
    const i = Math.floor(pos);
    const t = pos - i;
    const n = this.length;
    const at = (k: number) => (k >= 0 && k < n ? this.mixAt(ch, k) : 0);
    const y0 = at(i - 1);
    const y1 = at(i);
    const y2 = at(i + 1);
    const y3 = at(i + 2);
    return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
  }

  /** the stretch path: WSOLA at tempo ÷ pitch into a small buffer, read `pitch` times as fast */
  private renderStretch(L: Float32Array, R: Float32Array, n: number) {
    const q = this.pitchRatio();
    const s = (this.tempo * this.bend) / q;
    const hop = this.wsola.Hs * s;
    const next = () => {
      const p = this.position;
      this.advance(hop);
      return Math.round(p);
    };
    for (let i = 0; i < n; i++) {
      while (Math.floor(this.fifoPos) + 3 > this.fifoLen) {
        if (this.fifoLen + 128 > this.fifoL.length) this.compactFifo();
        this.wsola.render(this.fifoL, this.fifoR, this.fifoLen, 128, next, this.sampleL, this.sampleR, this.sampleMono);
        this.fifoLen += 128;
      }
      L[i] = cubicAt(this.fifoL, this.fifoPos);
      R[i] = cubicAt(this.fifoR, this.fifoPos);
      this.fifoPos += q;
    }
    this.compactFifo();
  }

  /** drops what the resampler has read (keeping one sample before the read position for the cubic) */
  private compactFifo() {
    const drop = Math.floor(this.fifoPos) - 1;
    if (drop <= 0) return;
    this.fifoL.copyWithin(0, drop, this.fifoLen);
    this.fifoR.copyWithin(0, drop, this.fifoLen);
    this.fifoLen -= drop;
    this.fifoPos -= drop;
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
      // levels set while stopped are in place when it starts
      for (let k = 0; k < 4; k++) this.stemNow[k] = this.stemTarget[k];
      this.flushPending();
      return;
    }
    // the hand on the platter: follow it smoothly (a jittery pointer would crackle)
    if (this.scratch !== null) this.scratchNow += (this.scratch - this.scratchNow) * 0.35;
    else this.scratchNow = this.tempo * this.bend;
    this.stepStems();
    // the shadow of a slip runs on at the tempo while the motor runs
    if (this.slipPos !== null && this.playing) this.slipPos = Math.min(this.length - 1, this.slipPos + this.tempo * n);

    if (this.stretchy && this.scratch === null && this.playing) this.renderStretch(L, R, n);
    else if (this.mixing) {
      for (let i = 0; i < n; i++) {
        const step = this.speed;
        L[i] = this.cubicMix(0, this.position);
        R[i] = this.cubicMix(1, this.position);
        this.advance(step);
      }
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
