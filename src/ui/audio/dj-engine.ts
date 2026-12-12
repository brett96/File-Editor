/**
 * The DJ mixer's Web Audio graph (two or four decks).
 *
 *   deck (AudioWorklet: DeckCore) → trim → 3-band isolator EQ (Linkwitz–Riley 24 dB/oct
 *   bands, each band can be killed) → filter (one knob: left = low-pass, right = high-pass)
 *   → beat FX (echo synced to the deck's tempo, or reverb) → channel fader → crossfader
 *   (each deck on side A, side B or "thru") → master → limiter → recorder → speakers
 *   pre-fader (after FX) → cue (headphone) bus
 *
 *   sampler (AudioWorklet: SamplerCore) → beat: filter → level ┐
 *                                       → pads: level ─────────┴→ master (not through the
 *   crossfader: the beat and the pads stay up whichever deck is live) and → cue bus
 *
 * Headphones = the cue bus blended with the master (the cue/master knob) at their own level,
 * sent where the DJ's setup has them:
 *   split      one stereo output: master (mono) left, headphones (mono) right — a Y-cable or
 *              split headset gives the classic pre-listen without a second sound card;
 *   outputs34  a 4-output interface or DJ controller: master on outputs 1–2, headphones on
 *              3–4, both in full stereo;
 *   device     a second sound card or headset (a second audio context on that device; it
 *              runs a few tens of milliseconds behind the master, fine for getting the next
 *              track ready). */
import workletUrl from './deck-worklet.ts?worker&url';
import type { DeckMessage, DeckReport, SamplerMessage, SamplerReport } from './deck-worklet';
import type { SamplerSound } from '../../core/audio/sampler-core';
import { beatAt, bpmAt, type BeatGrid } from '../../core/audio/beatgrid';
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
/** which side of the crossfader a deck is on ('thru': the crossfader leaves it alone) */
export type XfSide = 'A' | 'B' | 'thru';
export type CueRoute = 'off' | 'split' | 'outputs34' | 'device';
export const MAX_DECKS = 4;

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

/** The one-knob filter: −1 … 1 → [low-pass, high-pass] cut-offs (left of centre a low-pass sweeps down, right a high-pass up). */
export function filterFreqs(v: number, sampleRate: number): [number, number] {
  const dead = 0.03;
  const lpF = v < -dead ? 20000 * Math.pow(60 / 20000, (-v - dead) / (1 - dead)) : 22000;
  const hpF = v > dead ? 15 * Math.pow(9000 / 15, (v - dead) / (1 - dead)) : 10;
  return [Math.min(lpF, sampleRate / 2 - 100), hpF];
}

export class DeckChannel {
  readonly node: AudioWorkletNode;
  readonly meter: AnalyserNode;
  /** the latest report from the audio thread */
  report: DeckReport = { type: 'pos', position: 0, playing: false, speed: 0, scratching: false, time: 0, ended: false, armed: false, slip: null, stems: 0 };
  onReport: ((r: DeckReport) => void) | null = null;
  /** the mixer's own listener (the sampler's clock) */
  tap: ((r: DeckReport) => void) | null = null;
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
      this.tap?.(e.data);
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
    const [lpF, hpF] = filterFreqs(v, this.ctx.sampleRate);
    this.ramp(this.lp.frequency, lpF);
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

/**
 * The beat and the eight pads: one sampler node with two stereo outputs. In the DJ mixer it
 * feeds the master and the cue bus; the Sounds view uses one on its own to preview.
 */
export class SamplerChannel {
  readonly node: AudioWorkletNode;
  readonly meter: AnalyserNode;
  report: SamplerReport = { type: 'state', beat: 0, bps: 2, beatOn: false, pads: 0, time: 0 };
  onReport: ((r: SamplerReport) => void) | null = null;
  private beatGain: GainNode;
  private padGain: GainNode;
  private lp: BiquadFilterNode;
  private hp: BiquadFilterNode;
  private sum: GainNode;
  private cue: GainNode | null = null;

  constructor(readonly ctx: AudioContext, out: AudioNode, cueBus: AudioNode | null = null) {
    this.node = new AudioWorkletNode(ctx, 'fe-sampler', { numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 2] });
    this.node.port.onmessage = (e: MessageEvent<SamplerReport>) => {
      this.report = e.data;
      this.onReport?.(e.data);
    };
    this.lp = biquad(ctx, 'lowpass', 22000, 1.2);
    this.hp = biquad(ctx, 'highpass', 10, 1.2);
    this.beatGain = ctx.createGain();
    this.padGain = ctx.createGain();
    this.sum = ctx.createGain();
    this.node.connect(this.lp, 0).connect(this.hp).connect(this.beatGain).connect(this.sum);
    this.node.connect(this.padGain, 1).connect(this.sum);
    this.sum.connect(out);
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 1024;
    this.sum.connect(this.meter);
    if (cueBus) {
      this.cue = ctx.createGain();
      this.cue.gain.value = 0;
      this.sum.connect(this.cue).connect(cueBus);
    }
  }

  send(m: SamplerMessage, transfer: Transferable[] = []) {
    this.node.port.postMessage(m, transfer);
  }

  /** Hands a sound to the audio thread (copies: the caller keeps its own). `sustain`: the part a held one-shot loops (frames of `a`). */
  static sound(a: AudioData, loop: boolean, beats: number, sustain?: { start: number; end: number } | null): { sound: SamplerSound; transfer: Transferable[] } {
    const L = a.channels[0].slice();
    const R = (a.channels[1] ?? a.channels[0]).slice();
    return { sound: { L, R, rate: a.sampleRate, loop, beats, sustain: loop ? null : (sustain ?? null) }, transfer: [L.buffer, R.buffer] };
  }

  setBeat(a: AudioData | null, beats = 0) {
    if (!a) return this.send({ type: 'beat', sound: null });
    const { sound, transfer } = SamplerChannel.sound(a, true, beats);
    this.send({ type: 'beat', sound }, transfer);
  }

  setPad(slot: number, a: AudioData | null, loop = false, beats = 0, sustain?: { start: number; end: number } | null) {
    if (!a) return this.send({ type: 'pad', slot, sound: null });
    const { sound, transfer } = SamplerChannel.sound(a, loop, beats, sustain);
    this.send({ type: 'pad', slot, sound }, transfer);
  }

  /** a pad press (a held one-shot plays until `release`) */
  press(slot: number, quantize: boolean) {
    this.send({ type: 'trigger', slot, quantize });
  }
  release(slot: number) {
    this.send({ type: 'release', slot });
  }

  private ramp(p: AudioParam, v: number) {
    p.setTargetAtTime(v, this.ctx.currentTime, 0.012);
  }
  /** 0 … 1 (a fader's square law) */
  setBeatLevel(v: number) {
    this.ramp(this.beatGain.gain, v * v);
  }
  setPadLevel(v: number) {
    this.ramp(this.padGain.gain, v * v);
  }
  setBeatFilter(v: number) {
    const [lpF, hpF] = filterFreqs(v, this.ctx.sampleRate);
    this.ramp(this.lp.frequency, lpF);
    this.ramp(this.hp.frequency, hpF);
  }
  setCue(on: boolean) {
    if (this.cue) this.ramp(this.cue.gain, on ? 1 : 0);
  }

  dispose() {
    this.send({ type: 'stop' });
    this.node.port.onmessage = null;
    this.node.disconnect();
    this.sum.disconnect();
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
  readonly decks: DeckChannel[];
  readonly sampler: SamplerChannel;
  /** the deck the sampler's clock follows, with its track's beat grid */
  private follow: { deck: number; grid: BeatGrid } | null = null;
  private clockTick = 0;
  readonly masterMeter: AnalyserNode;
  readonly masterMeterR: AnalyserNode;
  private master: GainNode;
  private cueBus: GainNode;
  /** the master after the limiter (the recorder passes it through) */
  private rec: AudioWorkletNode;
  private out: GainNode;
  /** headphones: the cue bus and the master blended, at their own level */
  private phones: GainNode;
  private phonesCue: GainNode;
  private phonesMaster: GainNode;
  /** nodes made for the current headphone route (taken down when it changes) */
  private routeNodes: AudioNode[] = [];
  private phonesCtx: AudioContext | null = null;
  private xf = 0;
  private curve: XfCurve = 'smooth';
  private sides: XfSide[] = ['A', 'B', 'A', 'B'];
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
    this.phones = ctx.createGain();
    this.phonesCue = ctx.createGain();
    this.phonesMaster = ctx.createGain();
    this.phonesMaster.gain.value = 0;
    this.cueBus.connect(this.phonesCue).connect(this.phones);
    this.rec.connect(this.phonesMaster).connect(this.phones);
    this.decks = Array.from({ length: MAX_DECKS }, () => new DeckChannel(ctx, this.master, this.cueBus));
    this.sampler = new SamplerChannel(ctx, this.master, this.cueBus);
    this.decks.forEach((d, i) => (d.tap = (r) => this.clockFrom(i, r)));
    this.applyXf();
  }

  /**
   * Locks the sampler's clock to a deck's beat grid (a fixed or a moving one), or lets it run on
   * its own. `bpm` is the tempo it runs at whenever the deck is not playing.
   */
  followDeck(f: { deck: number; grid: BeatGrid } | null, bpm: number) {
    this.follow = f;
    this.sampler.send({ type: 'tempo', bpm });
    if (!f) this.sampler.send({ type: 'free' });
  }

  /** Passes a followed deck's beat to the sampler (every 4th report, ~45 a second) while it plays normally. */
  private clockFrom(i: number, r: DeckReport) {
    const f = this.follow;
    if (!f || f.deck !== i || !r.playing || r.scratching || r.speed < 0.5 || r.speed > 2 || ++this.clockTick % 4) return;
    // the report's position is the sample played at `time`; beat 0 of the clock is a bar start
    const t = r.position / this.ctx.sampleRate;
    this.sampler.send({ type: 'sync', beat: beatAt(f.grid, t) - f.grid.downbeat, bps: (r.speed * bpmAt(f.grid, t)) / 60, time: r.time });
  }

  static async create(ctx: AudioContext): Promise<DjMixer> {
    await loadWorklets(ctx);
    return new DjMixer(ctx);
  }

  setMaster(db: number) {
    this.master.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.012);
  }

  setCrossfader(x: number, curve: XfCurve) {
    this.xf = x;
    this.curve = curve;
    this.applyXf();
  }

  setXfSide(deck: number, side: XfSide) {
    this.sides[deck] = side;
    this.applyXf();
  }

  private applyXf() {
    const [a, b] = crossfade(this.xf, this.curve);
    this.decks.forEach((d, i) => d.setXf(this.sides[i] === 'A' ? a : this.sides[i] === 'B' ? b : 1));
  }

  /** headphones: level (dB) and the blend (0: only the cue, 1: only the master) */
  setPhones(db: number, mix: number) {
    const m = Math.max(0, Math.min(1, mix));
    const g = dbToGain(db);
    // an equal-power blend: the middle is as loud as either end
    this.phonesCue.gain.setTargetAtTime(Math.cos((m * Math.PI) / 2) * g, this.ctx.currentTime, 0.012);
    this.phonesMaster.gain.setTargetAtTime(Math.sin((m * Math.PI) / 2) * g, this.ctx.currentTime, 0.012);
  }

  /** how many outputs the sound card offers (4 or more: the headphones can go to outputs 3–4) */
  get outputChannels(): number {
    return this.ctx.destination.maxChannelCount;
  }

  /**
   * Sends the headphones where the setup has them (see the top of this file). `device`: the
   * output device's id for the 'device' route. Throws, with a message for the DJ, when it cannot
   * (the headphones are then off).
   */
  async setCueRoute(route: CueRoute, device = ''): Promise<void> {
    this.takeDownRoute();
    const ctx = this.ctx;
    if (route === 'split') {
      this.out.disconnect();
      const m = ctx.createGain();
      const c = ctx.createGain();
      for (const g of [m, c]) {
        g.channelCount = 1;
        g.channelCountMode = 'explicit';
        g.channelInterpretation = 'speakers';
      }
      const merger = ctx.createChannelMerger(2);
      this.rec.connect(m).connect(merger, 0, 0);
      this.phones.connect(c).connect(merger, 0, 1);
      merger.connect(ctx.destination);
      this.routeNodes = [m, c, merger];
    } else if (route === 'outputs34') {
      const dest = ctx.destination;
      if (dest.maxChannelCount < 4) {
        throw new Error(`This sound output has ${dest.maxChannelCount} channels. Outputs 3–4 need a sound card or DJ controller with 4 outputs (set to 4 channels / quadraphonic in the system's sound settings).`);
      }
      this.out.disconnect();
      dest.channelCount = 4;
      dest.channelCountMode = 'explicit';
      dest.channelInterpretation = 'discrete';
      const merger = ctx.createChannelMerger(4);
      const ms = ctx.createChannelSplitter(2);
      const ps = ctx.createChannelSplitter(2);
      this.rec.connect(ms);
      this.phones.connect(ps);
      ms.connect(merger, 0, 0);
      ms.connect(merger, 1, 1);
      ps.connect(merger, 0, 2);
      ps.connect(merger, 1, 3);
      merger.connect(dest);
      this.routeNodes = [ms, ps, merger];
    } else if (route === 'device') {
      const tap = ctx.createMediaStreamDestination();
      this.phones.connect(tap);
      this.routeNodes = [tap];
      try {
        const pc = new AudioContext({ latencyHint: 'interactive', sinkId: device } as AudioContextOptions);
        // engines that ignore sinkId in the options
        const withSink = pc as AudioContext & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
        if (device && withSink.setSinkId && withSink.sinkId !== device) await withSink.setSinkId(device);
        pc.createMediaStreamSource(tap.stream).connect(pc.destination);
        await pc.resume();
        this.phonesCtx = pc;
      } catch (err) {
        this.takeDownRoute();
        throw new Error(`The headphone output could not be opened: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  private takeDownRoute() {
    for (const n of this.routeNodes) {
      for (const src of [this.rec, this.phones] as AudioNode[]) {
        try {
          src.disconnect(n);
        } catch {
          /* it was not fed by this one */
        }
      }
      n.disconnect();
    }
    this.routeNodes = [];
    void this.phonesCtx?.close();
    this.phonesCtx = null;
    const dest = this.ctx.destination;
    if (dest.channelCount !== 2) {
      dest.channelCount = 2;
      dest.channelInterpretation = 'speakers';
    }
    this.out.disconnect();
    this.out.connect(dest);
  }

  /** the main output device ('' = the system default); every Audio Pro view plays through it */
  async setOutputDevice(id: string): Promise<void> {
    const c = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (!c.setSinkId) throw new Error('Choosing a sound output needs a newer version of the app.');
    await c.setSinkId(id);
  }

  /** the sound outputs (names can be missing until the system lets the app read them) */
  static async outputs(): Promise<{ id: string; label: string }[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` }));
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
    this.sampler.dispose();
    this.takeDownRoute();
    this.rec.disconnect();
    this.out.disconnect();
    this.phones.disconnect();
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
