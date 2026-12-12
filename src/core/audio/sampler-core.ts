/**
 * The DJ sampler's engine: a beat loop and eight sample pads played against a beat clock. The
 * clock runs on its own (at the beat's tempo) or follows a deck: it is phase-locked to the
 * deck's beat grid, so a beat started over a record stays on that record's beat while the DJ
 * rides the tempo fader. Pure, so it is unit-tested in Node and runs unchanged inside the
 * AudioWorklet (ui/audio/deck-worklet.ts).
 *
 * Loops are mapped onto the clock: a loop B beats long plays, at clock beat b, the point
 * (b mod B) / B of the way through. Whenever it is started it is in phase with the bar, and when
 * the tempo changes it is read faster or slower and stays in time until a copy rendered at the
 * new tempo replaces it (a short cross-fade, in phase, so the swap is seamless).
 *
 * One-shots play from their start: at once, or (tempo-tied ones such as a riser) on the next
 * beat, read at the clock's speed so a riser started on a beat still ends on the drop. They play
 * while the pad is held (like a gate): a sound with a sustain part (an air horn, a siren) loops
 * it for as long as the pad is down and plays its tail when let go; any other is faded out on
 * release.
 */

export interface SamplerSound {
  L: Float32Array;
  R: Float32Array;
  /** the buffer's sample rate (it may differ from the output's) */
  rate: number;
  /** a loop repeats until stopped; a one-shot plays once */
  loop: boolean;
  /** its length in beats when it is tied to the tempo; 0 = it plays at its own speed */
  beats: number;
  /** a one-shot that lasts while held: frames [start, end) of the sound loop until release */
  sustain?: { start: number; end: number } | null;
  /** a one-shot that plays to its end even when let go */
  latch?: boolean;
}

export interface ClockSync {
  /** the deck's beat (beats since its first beat) at `time` */
  beat: number;
  /** beats per second */
  bps: number;
  /** audio-context time, seconds */
  time: number;
}

export interface SamplerState {
  beat: number;
  bps: number;
  /** the beat loop is playing (or waiting for its first beat) */
  beatOn: boolean;
  /** bit k: pad k is playing */
  pads: number;
}

interface Voice {
  /** −1 = the beat loop, else the pad slot */
  slot: number;
  s: SamplerSound;
  /** the sound being cross-faded out after a swap */
  old: SamplerSound | null;
  xf: number;
  /** read position (frames) of sounds not mapped onto the clock */
  pos: number;
  oldPos: number;
  /** clock beat at which it is first heard */
  from: number;
  gain: number;
  /** 1 = sounding, 0 = fading out (then removed) */
  target: number;
  done: boolean;
  /** a one-shot whose pad is still down */
  held: boolean;
  /** let go before its end: a slightly longer fade than a cut */
  fadeSlow?: boolean;
  /** let go before it was first heard (waiting for the beat): frames it still plays once it starts */
  releaseIn?: number;
}

export const PAD_SLOTS = 8;
/** how far a followed clock may stray before it jumps instead of catching up (beats) */
const JUMP = 0.25;
/** a followed deck that has said nothing for this long (s) is not playing: run on */
const STALE = 0.5;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** 4-point (Catmull-Rom) read; loops wrap, one-shots read silence past their ends. */
function cubic(ch: Float32Array, p: number, wrap: boolean): number {
  const n = ch.length;
  if (!n) return 0;
  const i = Math.floor(p);
  const t = p - i;
  let y0: number;
  let y1: number;
  let y2: number;
  let y3: number;
  if (wrap) {
    const k = ((i % n) + n) % n;
    y0 = ch[(k + n - 1) % n];
    y1 = ch[k];
    y2 = ch[(k + 1) % n];
    y3 = ch[(k + 2) % n];
  } else {
    y0 = i - 1 >= 0 && i - 1 < n ? ch[i - 1] : 0;
    y1 = i >= 0 && i < n ? ch[i] : 0;
    y2 = i + 1 >= 0 && i + 1 < n ? ch[i + 1] : 0;
    y3 = i + 2 >= 0 && i + 2 < n ? ch[i + 2] : 0;
  }
  return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
}

const mapped = (s: SamplerSound) => s.loop && s.beats > 0;

export class SamplerCore {
  /** the clock: beats since it started, or the followed deck's beat */
  beat = 0;
  /** beats per second now */
  bps = 2;
  private freeBps = 2;
  private sync: ClockSync | null = null;
  private pads: (SamplerSound | null)[] = new Array(PAD_SLOTS).fill(null);
  private beatSound: SamplerSound | null = null;
  private voices: Voice[] = [];
  /** a jump of the followed clock, made at the end of the block (which fades the loops out) */
  private jumpTo: number | null = null;
  private fadeInNext = false;
  private readonly up: number;
  private readonly down: number;
  /** the fade of a one-shot let go before its end */
  private readonly release_: number;
  private readonly xfStep: number;
  private l = 0;
  private r = 0;

  constructor(readonly sampleRate: number) {
    this.up = 1 / (0.002 * sampleRate);
    this.down = 1 / (0.012 * sampleRate);
    this.release_ = 1 / (0.04 * sampleRate);
    this.xfStep = 1 / (0.03 * sampleRate);
  }

  /** The tempo the clock runs at on its own (and while a followed deck is stopped). */
  setTempo(bpm: number) {
    this.freeBps = clamp(bpm, 20, 400) / 60;
    if (!this.sync) this.bps = this.freeBps;
  }

  /** Follows a deck (from now on its reports arrive here), or runs on its own again. */
  follow(s: ClockSync | null) {
    this.sync = s;
    if (!s) this.bps = this.freeBps;
  }

  private anyPlaying() {
    return this.voices.some((v) => v.target > 0);
  }

  /** The next beat, or this one when it has only just gone by (a press a hair late). */
  private nextBeat(): number {
    const f = this.beat - Math.floor(this.beat);
    return f < 0.03 ? this.beat : Math.ceil(this.beat);
  }

  private voice(slot: number, s: SamplerSound, from: number): Voice {
    return { slot, s, old: null, xf: 1, pos: 0, oldPos: 0, from, gain: 0, target: 1, done: false, held: !s.loop };
  }

  private swap(v: Voice, s: SamplerSound) {
    if (v.s === s) return;
    v.old = v.s;
    v.oldPos = v.pos;
    // a loop not tied to the clock keeps its place, in proportion
    if (!mapped(s) && v.s.L.length) v.pos = (v.pos / v.s.L.length) * s.L.length;
    v.s = s;
    v.xf = 0;
  }

  /** Replaces the beat loop (cross-fading in phase if it is playing); null removes it. */
  setBeat(s: SamplerSound | null) {
    this.beatSound = s;
    for (const v of this.voices) {
      if (v.slot !== -1 || v.target === 0) continue;
      if (s) this.swap(v, s);
      else v.target = 0;
    }
  }

  /** Starts the beat on the next beat (in phase with the clock), or stops it. */
  playBeat(on: boolean) {
    const v = this.voices.find((x) => x.slot === -1 && x.target > 0);
    if (!on) {
      if (v) v.target = 0;
      return;
    }
    if (v || !this.beatSound) return;
    // nothing else playing on a free clock: the pattern starts from its top, now
    if (!this.sync && !this.anyPlaying()) this.beat = 0;
    this.voices.push(this.voice(-1, this.beatSound, this.nextBeat()));
  }

  setPad(slot: number, s: SamplerSound | null) {
    if (slot < 0 || slot >= PAD_SLOTS) return;
    this.pads[slot] = s;
    for (const v of this.voices) {
      if (v.slot !== slot || v.target === 0) continue;
      if (!s) v.target = 0;
      else if (s.loop && v.s.loop) this.swap(v, s);
      // a one-shot under way finishes with the sound it started with
    }
  }

  /** A pad press: a loop starts on the next beat or stops; a one-shot (re)starts. */
  trigger(slot: number, quantize = true) {
    const s = this.pads[slot];
    if (!s) return;
    const on = this.voices.find((v) => v.slot === slot && v.target > 0);
    if (s.loop) {
      if (on) on.target = 0;
      else this.voices.push(this.voice(slot, s, quantize ? this.nextBeat() : this.beat));
      return;
    }
    if (on) on.target = 0; // the previous hit is cut (a quick fade)
    this.voices.push(this.voice(slot, s, quantize && s.beats > 0 ? this.nextBeat() : this.beat));
  }

  /**
   * A pad let go: a one-shot with a sustain part leaves its loop and plays its tail; any other
   * one-shot fades out (unless it latches). Loops ignore it (a press starts, the next one stops).
   */
  release(slot: number) {
    for (const v of this.voices) {
      if (v.slot !== slot || !v.held || v.releaseIn) continue;
      // a tap shorter than the wait for the beat still sounds, briefly, when the beat comes
      if (v.gain === 0 && v.target > 0) v.releaseIn = Math.round(0.15 * this.sampleRate);
      else this.letGo(v);
    }
  }

  private letGo(v: Voice) {
    v.held = false;
    v.releaseIn = 0;
    if (v.s.latch) return;
    const sus = v.s.sustain;
    if (sus && !mapped(v.s)) {
      // straight on to the tail (cross-faded from wherever it is), so a tap is a short blast
      if (v.pos < sus.end && v.s.L.length > sus.end) {
        v.old = v.s;
        v.oldPos = v.pos;
        v.pos = sus.end;
        v.xf = 0;
      }
      return;
    }
    v.target = 0;
    v.fadeSlow = true;
  }

  stopPads() {
    for (const v of this.voices) if (v.slot >= 0) v.target = 0;
  }

  stopAll() {
    for (const v of this.voices) v.target = 0;
  }

  state(): SamplerState {
    let pads = 0;
    for (const v of this.voices) if (v.slot >= 0 && v.target > 0) pads |= 1 << v.slot;
    return { beat: this.beat, bps: this.bps, beatOn: this.voices.some((v) => v.slot === -1 && v.target > 0), pads };
  }

  /**
   * Locks to the followed deck: small errors are caught up (proportionally, a time constant of
   * ⅓ s, never more than ±3 % speed: a slight bend, not a wobble), large ones jumped. The deck's
   * own speed changes (tempo fader, nudges) arrive with each report and are followed at once.
   */
  private clock(now: number, n: number) {
    const s = this.sync;
    if (!s) return;
    // the deck has stopped: run on at the tempo it is set to (without a catch-up left in)
    if (now - s.time > STALE) {
      this.bps = this.freeBps;
      return;
    }
    const target = s.beat + s.bps * (now - s.time);
    const err = target - this.beat;
    if (Math.abs(err) > JUMP) {
      this.bps = s.bps;
      this.jumpTo = target + (s.bps * n) / this.sampleRate;
    } else this.bps = s.bps + clamp(3 * err, -0.03 * s.bps, 0.03 * s.bps);
  }

  private tap(s: SamplerSound, b: number, pos: number) {
    let p = pos;
    if (mapped(s)) {
      const u = b / s.beats;
      p = (u - Math.floor(u)) * s.L.length;
    }
    this.l = cubic(s.L, p, s.loop);
    this.r = cubic(s.R, p, s.loop);
  }

  /** frames of `s` per output frame */
  private step(s: SamplerSound): number {
    return s.beats > 0 ? (this.bps * s.L.length) / (s.beats * this.sampleRate) : s.rate / this.sampleRate;
  }

  /**
   * Renders `n` frames: the beat into out[0] / out[1], the pads into out[2] / out[3].
   * `now` is the audio-context time of the first frame.
   */
  render(out: Float32Array[], n: number, now: number) {
    for (const o of out) o.fill(0, 0, n);
    this.clock(now, n);
    const dB = this.bps / this.sampleRate;
    const jumping = this.jumpTo !== null;
    const fadingIn = this.fadeInNext;
    this.fadeInNext = false;
    for (const v of this.voices) {
      const L = out[v.slot === -1 ? 0 : 2];
      const R = out[v.slot === -1 ? 1 : 3];
      const onClock = mapped(v.s);
      for (let i = 0; i < n; i++) {
        if (v.target === 0 && v.gain === 0) {
          v.done = true;
          break;
        }
        const b = this.beat + i * dB;
        if (b < v.from) continue;
        v.gain = v.gain < v.target ? Math.min(v.target, v.gain + this.up) : Math.max(v.target, v.gain - (v.fadeSlow ? this.release_ : this.down));
        let g = v.gain;
        if (onClock && jumping) g *= 1 - i / n;
        else if (onClock && fadingIn) g *= i / n;
        this.tap(v.s, b, v.pos);
        let l = this.l;
        let r = this.r;
        if (v.old) {
          this.tap(v.old, b, v.oldPos);
          l = l * v.xf + this.l * (1 - v.xf);
          r = r * v.xf + this.r * (1 - v.xf);
          if (!mapped(v.old)) v.oldPos += this.step(v.old);
          v.xf += this.xfStep;
          if (v.xf >= 1) v.old = null;
        }
        L[i] += l * g;
        R[i] += r * g;
        if (v.releaseIn && --v.releaseIn === 0) this.letGo(v);
        if (!onClock) {
          v.pos += this.step(v.s);
          const len = v.s.L.length;
          // held: round the sustain part again
          const sus = v.s.sustain;
          if (v.held && sus && v.pos >= sus.end && sus.end - sus.start > 32) v.pos -= sus.end - sus.start;
          if (v.pos >= len) {
            if (v.s.loop) v.pos -= len;
            else {
              v.done = true;
              break;
            }
          }
        }
      }
    }
    if (this.voices.some((v) => v.done)) this.voices = this.voices.filter((v) => !v.done);
    this.beat += n * dB;
    if (this.jumpTo !== null) {
      this.beat = this.jumpTo;
      this.jumpTo = null;
      this.fadeInNext = true;
      // starts still waiting move to the next beat of the new place
      const next = this.nextBeat();
      for (const v of this.voices) if (v.gain === 0 && v.target > 0) v.from = next;
    }
  }
}
