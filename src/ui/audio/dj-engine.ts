/**
 * The DJ mixer's Web Audio graph.
 *
 *   deck (AudioWorklet: DeckCore) → trim → 3-band isolator EQ (Linkwitz–Riley 24 dB/oct
 *   bands, each band can be killed) → filter (one knob: left = low-pass, right = high-pass)
 *   → beat FX (echo synced to the deck's tempo, or reverb) → channel fader → crossfader
 *   → master → limiter → recorder → speakers
 *   pre-fader (after FX) → cue (headphone) bus
 *
 * With one stereo output there is no separate headphone jack, so "split cue" puts the master
 * (mono) on the left channel and the cue bus (mono) on the right: one Y-cable / split headset
 * gives the DJ the classic pre-listen without a second sound card.
 */
import workletUrl from './deck-worklet.ts?worker&url';
import type { DeckMessage, DeckReport } from './deck-worklet';
import { roomImpulse } from '../../core/audio/effects';
import type { AudioData } from '../../core/studio/dsp';

const modules = new WeakMap<BaseAudioContext, Promise<void>>();
export function loadWorklets(ctx: BaseAudioContext): Promise<void> {
  let p = modules.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(workletUrl);
    modules.set(ctx, p);
  }
  return p;
}

const dbToGain = (db: number) => Math.pow(10, db / 20);
export const EQ_KILL_DB = -26;

export type FxKind = 'off' | 'echo' | 'reverb';
export type XfCurve = 'smooth' | 'cut' | 'linear';

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, f: number, q = Math.SQRT1_2): BiquadFilterNode {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  return b;
}

/** Two Butterworth sections in series = one Linkwitz–Riley 4th-order filter. */
function lr4(ctx: BaseAudioContext, type: 'lowpass' | 'highpass', f: number): [AudioNode, AudioNode] {
  const a = biquad(ctx, type, f);
  const b = biquad(ctx, type, f);
  a.connect(b);
  return [a, b];
}

export class DeckChannel {
  readonly node: AudioWorkletNode;
  readonly meter: AnalyserNode;
  /** the latest report from the audio thread */
  report: DeckReport = { type: 'pos', position: 0, playing: false, speed: 0, time: 0, ended: false };
  onReport: ((r: DeckReport) => void) | null = null;
  private trim: GainNode;
  private bands: GainNode[];
  private lp: BiquadFilterNode;
  private hp: BiquadFilterNode;
  private echo: DelayNode;
  private echoWet: GainNode;
  private revWet: GainNode;
  private fader: GainNode;
  readonly xf: GainNode;
  private cue: GainNode;

  constructor(readonly ctx: AudioContext, master: AudioNode, cueBus: AudioNode) {
    this.node = new AudioWorkletNode(ctx, 'fe-deck', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node.port.onmessage = (e: MessageEvent<DeckReport>) => {
      this.report = e.data;
      this.onReport?.(e.data);
    };
    this.trim = ctx.createGain();
    this.node.connect(this.trim);
    // isolator: three bands summed
    const sum = ctx.createGain();
    const [l1, l2] = lr4(ctx, 'lowpass', 250);
    const [h1, h2] = lr4(ctx, 'highpass', 2500);
    const [m1, m2] = lr4(ctx, 'highpass', 250);
    const [m3, m4] = lr4(ctx, 'lowpass', 2500);
    m2.connect(m3);
    this.bands = [ctx.createGain(), ctx.createGain(), ctx.createGain()];
    this.trim.connect(l1);
    this.trim.connect(m1);
    this.trim.connect(h1);
    l2.connect(this.bands[0]).connect(sum);
    m4.connect(this.bands[1]).connect(sum);
    h2.connect(this.bands[2]).connect(sum);
    // filter
    this.lp = biquad(ctx, 'lowpass', 22000, 1.2);
    this.hp = biquad(ctx, 'highpass', 10, 1.2);
    sum.connect(this.lp).connect(this.hp);
    // FX
    const post = ctx.createGain();
    this.hp.connect(post);
    this.echo = ctx.createDelay(4);
    const fb = ctx.createGain();
    fb.gain.value = 0.45;
    const tone = biquad(ctx, 'highpass', 300);
    this.echoWet = ctx.createGain();
    this.echoWet.gain.value = 0;
    this.hp.connect(this.echoWet).connect(this.echo);
    this.echo.connect(tone).connect(fb).connect(this.echo);
    this.echo.connect(post);
    const conv = ctx.createConvolver();
    conv.buffer = roomImpulse(ctx, 3.2, 7000);
    this.revWet = ctx.createGain();
    this.revWet.gain.value = 0;
    this.hp.connect(this.revWet).connect(conv).connect(post);
    // faders
    this.fader = ctx.createGain();
    this.xf = ctx.createGain();
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 1024;
    post.connect(this.fader).connect(this.xf).connect(master);
    this.fader.connect(this.meter);
    this.cue = ctx.createGain();
    this.cue.gain.value = 0;
    post.connect(this.cue).connect(cueBus);
  }

  send(m: DeckMessage, transfer: Transferable[] = []) {
    this.node.port.postMessage(m, transfer);
  }

  /** frames played, estimated for now from the last report */
  position(): number {
    const r = this.report;
    const dt = Math.max(0, Math.min(0.1, this.ctx.currentTime - r.time));
    return r.position + r.speed * dt * this.ctx.sampleRate;
  }

  private ramp(p: AudioParam, v: number) {
    p.setTargetAtTime(v, this.ctx.currentTime, 0.012);
  }

  setTrim(db: number) {
    this.ramp(this.trim.gain, dbToGain(db));
  }
  /** band 0 low, 1 mid, 2 high; at EQ_KILL_DB the band is gone */
  setEq(band: number, db: number) {
    this.ramp(this.bands[band].gain, db <= EQ_KILL_DB ? 0 : dbToGain(db));
  }
  /** −1 … 1: left of centre a low-pass sweeps down, right of centre a high-pass sweeps up */
  setFilter(v: number) {
    const dead = 0.03;
    const lpF = v < -dead ? 20000 * Math.pow(60 / 20000, (-v - dead) / (1 - dead)) : 22000;
    const hpF = v > dead ? 15 * Math.pow(9000 / 15, (v - dead) / (1 - dead)) : 10;
    this.ramp(this.lp.frequency, Math.min(lpF, this.ctx.sampleRate / 2 - 100));
    this.ramp(this.hp.frequency, hpF);
  }
  setFx(kind: FxKind, amount: number, beats: number, bpm: number) {
    this.ramp(this.echoWet.gain, kind === 'echo' ? amount : 0);
    this.ramp(this.revWet.gain, kind === 'reverb' ? amount * 1.4 : 0);
    if (bpm > 0) this.ramp(this.echo.delayTime, Math.min(3.9, (60 / bpm) * beats));
  }
  setFader(v: number) {
    // a fader's travel is closer to how loudness is heard as a square law
    this.ramp(this.fader.gain, v * v);
  }
  setXf(g: number) {
    this.ramp(this.xf.gain, g);
  }
  setCue(on: boolean) {
    this.ramp(this.cue.gain, on ? 1 : 0);
  }

  dispose() {
    this.node.port.onmessage = null;
    this.node.disconnect();
  }
}

/** Crossfader gains for x in −1 (A) … 1 (B). */
export function crossfade(x: number, curve: XfCurve): [number, number] {
  const t = (Math.max(-1, Math.min(1, x)) + 1) / 2;
  if (curve === 'linear') return [1 - t, t];
  if (curve === 'cut') return [t <= 0.94 ? 1 : (1 - t) / 0.06, t >= 0.06 ? 1 : t / 0.06];
  return [Math.cos((t * Math.PI) / 2), Math.sin((t * Math.PI) / 2)];
}

export class DjMixer {
  readonly decks: [DeckChannel, DeckChannel];
  readonly masterMeter: AnalyserNode;
  readonly masterMeterR: AnalyserNode;
  private master: GainNode;
  private cueBus: GainNode;
  private out: GainNode;
  private split: { merger: ChannelMergerNode; m: GainNode; c: GainNode } | null = null;
  private rec: AudioWorkletNode;
  private chunks: { L: Float32Array; R: Float32Array }[] = [];
  private recDone: ((a: AudioData) => void) | null = null;

  private constructor(readonly ctx: AudioContext) {
    this.master = ctx.createGain();
    this.cueBus = ctx.createGain();
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -1;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.1;
    this.rec = new AudioWorkletNode(ctx, 'fe-recorder', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
    this.rec.port.onmessage = (e: MessageEvent<{ type: 'chunk'; L: Float32Array; R: Float32Array } | { type: 'done' }>) => {
      if (e.data.type === 'chunk') this.chunks.push({ L: e.data.L, R: e.data.R });
      else this.finishRecording();
    };
    const splitter = ctx.createChannelSplitter(2);
    this.masterMeter = ctx.createAnalyser();
    this.masterMeterR = ctx.createAnalyser();
    this.masterMeter.fftSize = this.masterMeterR.fftSize = 1024;
    this.master.connect(lim).connect(this.rec);
    this.rec.connect(splitter);
    splitter.connect(this.masterMeter, 0);
    splitter.connect(this.masterMeterR, 1);
    this.out = ctx.createGain();
    this.rec.connect(this.out).connect(ctx.destination);
    this.decks = [new DeckChannel(ctx, this.master, this.cueBus), new DeckChannel(ctx, this.master, this.cueBus)];
  }

  static async create(ctx: AudioContext): Promise<DjMixer> {
    await loadWorklets(ctx);
    return new DjMixer(ctx);
  }

  setMaster(db: number) {
    this.master.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.012);
  }

  setCrossfader(x: number, curve: XfCurve) {
    const [a, b] = crossfade(x, curve);
    this.decks[0].setXf(a);
    this.decks[1].setXf(b);
  }

  /** split cue: master on the left, cue on the right (both mono) */
  setSplitCue(on: boolean) {
    if (on === !!this.split) return;
    if (on) {
      this.out.disconnect();
      const m = this.ctx.createGain();
      const c = this.ctx.createGain();
      for (const g of [m, c]) {
        g.channelCount = 1;
        g.channelCountMode = 'explicit';
        g.channelInterpretation = 'speakers';
      }
      const merger = this.ctx.createChannelMerger(2);
      this.rec.connect(m).connect(merger, 0, 0);
      this.cueBus.connect(c).connect(merger, 0, 1);
      merger.connect(this.ctx.destination);
      this.split = { merger, m, c };
    } else if (this.split) {
      this.split.merger.disconnect();
      this.split.m.disconnect();
      this.split.c.disconnect();
      this.rec.disconnect(this.split.m);
      this.cueBus.disconnect(this.split.c);
      this.split = null;
      this.out.connect(this.ctx.destination);
    }
  }

  startRecording() {
    this.chunks = [];
    this.rec.port.postMessage({ type: 'start' });
  }

  stopRecording(): Promise<AudioData> {
    return new Promise((resolve) => {
      this.recDone = resolve;
      this.rec.port.postMessage({ type: 'stop' });
    });
  }

  private finishRecording() {
    const n = this.chunks.reduce((a, c) => a + c.L.length, 0);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    let o = 0;
    for (const c of this.chunks) {
      L.set(c.L, o);
      R.set(c.R, o);
      o += c.L.length;
    }
    this.chunks = [];
    this.recDone?.({ sampleRate: this.ctx.sampleRate, channels: [L, R] });
    this.recDone = null;
  }

  dispose() {
    for (const d of this.decks) {
      d.send({ type: 'pause' });
      d.dispose();
    }
    this.rec.disconnect();
    this.out.disconnect();
    this.split?.merger.disconnect();
  }
}

/** Converts audio to the context's rate with the browser's own resampler (fast, good quality). */
export async function toRate(a: AudioData, rate: number): Promise<AudioData> {
  if (a.sampleRate === rate) return a;
  const n = a.channels[0]?.length ?? 0;
  const len = Math.max(1, Math.ceil((n * rate) / a.sampleRate));
  const ctx = new OfflineAudioContext(a.channels.length, len, rate);
  const src = ctx.createBufferSource();
  const buf = ctx.createBuffer(a.channels.length, Math.max(1, n), a.sampleRate);
  a.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return { sampleRate: rate, channels: Array.from({ length: out.numberOfChannels }, (_, i) => out.getChannelData(i)) };
}
