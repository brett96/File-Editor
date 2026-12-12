/**
 * Multitrack automation: breakpoint envelopes ("lanes") that change a track's volume, pan,
 * filters and wobble over time: a fade drawn across a whole song, a low-pass sweep into a drop,
 * the wobble stepping from 1/4 to 1/16.
 *
 * A lane stores its points as (timeline time in seconds, height 0…1 on the lane); each parameter
 * maps a height to its own unit (dB, pan, Hz, note value). Everything here is pure, so the lane
 * editor, the live playback graph and the bounce all read the same curve, and the tests can
 * check it without Web Audio.
 */
import { lfoValue, type LfoShape } from './synth';

export type AutoParam = 'volume' | 'pan' | 'lowpass' | 'highpass' | 'wobbleRate' | 'wobbleDepth';

export interface AutoPoint {
  /** timeline time, seconds */
  t: number;
  /** height on the lane: 0 (bottom) … 1 (top) */
  v: number;
}

export interface AutoLane {
  id: string;
  param: AutoParam;
  /** sorted by time; two points may share a time (an instant jump) */
  points: AutoPoint[];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ── wobble speeds ──

/** The wobble's speeds as note values, slowest first, in cycles per beat (a triplet fits three in the time of two). */
export const WOBBLE_RATES = [
  { id: '1/1', cpb: 0.25 },
  { id: '1/2', cpb: 0.5 },
  { id: '1/2T', cpb: 0.75 },
  { id: '1/4', cpb: 1 },
  { id: '1/4T', cpb: 1.5 },
  { id: '1/8', cpb: 2 },
  { id: '1/8T', cpb: 3 },
  { id: '1/16', cpb: 4 },
  { id: '1/16T', cpb: 6 },
  { id: '1/32', cpb: 8 },
] as const;
export type WobbleRate = (typeof WOBBLE_RATES)[number]['id'];

export const rateIndex = (r: string) => Math.max(0, WOBBLE_RATES.findIndex((x) => x.id === r));
export const rateCpb = (r: string) => WOBBLE_RATES[rateIndex(r)].cpb;
/** A speed's height on a rate lane (the speeds are evenly spaced from bottom to top). */
export const rateToV = (r: string) => rateIndex(r) / (WOBBLE_RATES.length - 1);
export const vToRate = (v: number) => WOBBLE_RATES[Math.round(clamp01(v) * (WOBBLE_RATES.length - 1))];

// ── parameters ──

/**
 * The volume lane's taper: gain = (v / UNITY)³. 0 dB (the fader's own level) sits at about 80 %
 * of the lane, the top is +6 dB and the bottom silence: a fader's feel, so a straight line down
 * sounds like an even fade rather than a level that hangs on and then drops away.
 */
const UNITY = Math.cbrt(0.5);
export const volGain = (v: number) => Math.pow(clamp01(v) / UNITY, 3);
export const gainToVol = (g: number) => clamp01(UNITY * Math.cbrt(Math.max(0, g)));
/** 20 Hz (bottom) … 20 kHz (top), evenly per octave, as the ear hears pitch. */
export const vToHz = (v: number) => 20 * Math.pow(1000, clamp01(v));
export const hzToV = (hz: number) => clamp01(Math.log(Math.max(20, hz) / 20) / Math.log(1000));

const dbText = (g: number) => {
  if (g <= 1e-5) return '−∞ dB';
  const db = 20 * Math.log10(g);
  return `${db > 0.05 ? '+' : db < -0.05 ? '−' : ''}${Math.abs(db).toFixed(1)} dB`;
};
const hzText = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`);

export interface AutoParamSpec {
  id: AutoParam;
  name: string;
  color: string;
  /** ramp: a straight line between points; step: holds each value until the next point */
  mode: 'ramp' | 'step';
  /** how a ramp is scheduled on an AudioParam: exactly (linear, exponential) or as short straight pieces of the taper */
  curve: 'linear' | 'exp' | 'taper' | 'none';
  /** height → the parameter in its own unit (gain, −1…1, Hz, cycles per beat, 0…1) */
  value(v: number): number;
  format(v: number): string;
  /** the heights it can take (a rate lane's speeds); continuous ones keep theirs */
  quantize(v: number): number;
  /** a beginner's explanation for the tooltips */
  help: string;
}

const same = (v: number) => clamp01(v);

export const AUTO_PARAMS: AutoParamSpec[] = [
  {
    id: 'volume',
    name: 'Volume',
    color: '#7bd88f',
    mode: 'ramp',
    curve: 'taper',
    value: volGain,
    format: (v) => dbText(volGain(v)),
    quantize: same,
    help: 'Volume: raises or lowers the track over time on top of its fader (the line at about 80 % is the fader\'s own level). Draw a line down to the bottom for a fade-out, up from the bottom for a fade-in.',
  },
  {
    id: 'pan',
    name: 'Pan',
    color: '#4fb3ff',
    mode: 'ramp',
    curve: 'linear',
    value: (v) => clamp01(v) * 2 - 1,
    format: (v) => {
      const p = clamp01(v) * 2 - 1;
      return Math.abs(p) < 0.01 ? 'Centre' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`;
    },
    quantize: same,
    help: 'Pan: moves the track between the left (bottom) and right (top) speakers over time. While this lane has points it replaces the Pan knob.',
  },
  {
    id: 'lowpass',
    name: 'Low-pass',
    color: '#ffd166',
    mode: 'ramp',
    curve: 'exp',
    value: vToHz,
    format: (v) => (v >= 0.999 ? 'Open (20 kHz)' : hzText(vToHz(v))),
    quantize: same,
    help: 'Low-pass filter: lets only the sound below this frequency through. Top: fully open; drawing it down muffles the track (as if behind a wall), drawing it back up opens it again: the classic sweep into a drop.',
  },
  {
    id: 'highpass',
    name: 'High-pass',
    color: '#ff8a5b',
    mode: 'ramp',
    curve: 'exp',
    value: vToHz,
    format: (v) => (v <= 0.001 ? 'Off (20 Hz)' : hzText(vToHz(v))),
    quantize: same,
    help: 'High-pass filter: removes the sound below this frequency. Bottom: off; drawing it up thins the track out until only the top is left, the build-up before a drop. While this lane has points it replaces the Low cut knob.',
  },
  {
    id: 'wobbleRate',
    name: 'Wobble rate',
    color: '#c792ea',
    mode: 'step',
    curve: 'none',
    value: (v) => vToRate(v).cpb,
    format: (v) => vToRate(v).id,
    quantize: (v) => rateToV(vToRate(v).id),
    help: 'Wobble rate: the wobble\'s speed in note values, from 1/1 (one wub a bar, bottom) to 1/32 (top); triplets (T) are in between. It steps from one speed to the next at each point (no gliding), always in time with the beat. Turns the Wobble insert on.',
  },
  {
    id: 'wobbleDepth',
    name: 'Wobble depth',
    color: '#ff6b9a',
    mode: 'ramp',
    curve: 'linear',
    value: same,
    format: (v) => `${Math.round(clamp01(v) * 100)}%`,
    quantize: same,
    help: 'Wobble depth: how far the wobble opens the filter over time. Bottom: no wobble; top: the widest sweep. Turns the Wobble insert on.',
  },
];

export const autoParam = (id: AutoParam): AutoParamSpec => AUTO_PARAMS.find((p) => p.id === id) ?? AUTO_PARAMS[0];

// ── the curve ──

/** Index of the last point at or before `t` (−1 when every point is later). Points sorted. */
export function lastAtOrBefore(ps: AutoPoint[], t: number): number {
  let lo = 0;
  let hi = ps.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ps[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * The lane's height at `t`: a straight line between points (ramp) or the last point's value
 * (step); before the first point its value, after the last the last's. NaN with no points.
 * At a time two points share, the later one counts (the jump has happened).
 */
export function valueAt(ps: AutoPoint[], t: number, mode: 'ramp' | 'step'): number {
  if (!ps.length) return NaN;
  const i = lastAtOrBefore(ps, t);
  if (i < 0) return ps[0].v;
  if (i === ps.length - 1 || mode === 'step') return ps[i].v;
  const a = ps[i];
  const b = ps[i + 1];
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
}

export const sortPoints = (ps: AutoPoint[]): AutoPoint[] => [...ps].sort((a, b) => a.t - b.t);

/** Adds a point, after any already at its time; returns the points and where it went. */
export function insertPoint(ps: AutoPoint[], p: AutoPoint): { points: AutoPoint[]; index: number } {
  const index = lastAtOrBefore(ps, p.t) + 1;
  return { points: [...ps.slice(0, index), { t: Math.max(0, p.t), v: clamp01(p.v) }, ...ps.slice(index)], index };
}

export function removeIndices(ps: AutoPoint[], idx: Iterable<number>): AutoPoint[] {
  const gone = new Set(idx);
  return ps.filter((_, i) => !gone.has(i));
}

/**
 * Moves the points at `idx` by `dt` seconds and `dv` of the lane's height. In time they move
 * together and never past a point that is not moving (so the order, and the selection, hold);
 * in height each stops at the top or bottom on its own.
 */
export function moveIndices(ps: AutoPoint[], idx: Set<number>, dt: number, dv: number, quantize: (v: number) => number = same): AutoPoint[] {
  let lo = -Infinity;
  let hi = Infinity;
  for (const i of idx) {
    if (i < 0 || i >= ps.length) continue;
    let j = i - 1;
    while (j >= 0 && idx.has(j)) j--;
    const prev = j >= 0 ? ps[j].t : 0;
    let k = i + 1;
    while (k < ps.length && idx.has(k)) k++;
    const next = k < ps.length ? ps[k].t : Infinity;
    lo = Math.max(lo, prev - ps[i].t);
    hi = Math.min(hi, next - ps[i].t);
  }
  const d = Math.min(hi, Math.max(lo, dt));
  return ps.map((p, i) => (idx.has(i) ? { t: p.t + d, v: quantize(clamp01(p.v + dv)) } : p));
}

/** Indices of the points inside a box (times t0…t1, heights v0…v1, either order). */
export function pointsInBox(ps: AutoPoint[], t0: number, t1: number, v0: number, v1: number): number[] {
  const [ta, tb] = t0 < t1 ? [t0, t1] : [t1, t0];
  const [va, vb] = v0 < v1 ? [v0, v1] : [v1, v0];
  const out: number[] = [];
  ps.forEach((p, i) => {
    if (p.t >= ta && p.t <= tb && p.v >= va && p.v <= vb) out.push(i);
  });
  return out;
}

/**
 * Fewer points for the same curve (Ramer–Douglas–Peucker, measured in lane height): a point goes
 * when the line past it stays within `tol` of it. A painted stroke of hundreds of pointer samples
 * becomes a handful of points that can still be grabbed and moved.
 */
export function simplify(ps: AutoPoint[], tol: number): AutoPoint[] {
  if (ps.length <= 2) return ps.slice();
  const keep = new Uint8Array(ps.length);
  keep[0] = keep[ps.length - 1] = 1;
  const stack: [number, number][] = [[0, ps.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const pa = ps[a];
    const pb = ps[b];
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const span = pb.t - pa.t;
      const line = span > 0 ? pa.v + ((pb.v - pa.v) * (ps[i].t - pa.t)) / span : pa.v;
      const d = Math.abs(ps[i].v - line);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at >= 0 && worst > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return ps.filter((_, i) => keep[i]);
}

/** For a step lane: a point that repeats the value before it changes nothing, so it goes. */
export function simplifySteps(ps: AutoPoint[]): AutoPoint[] {
  return ps.filter((p, i) => i === 0 || Math.abs(p.v - ps[i - 1].v) > 1e-9);
}

/**
 * A painted stroke (pencil) laid onto a lane: the points within the stroke's time span are
 * replaced by the stroke, simplified (`tol` in lane height; step lanes drop repeats instead).
 */
export function paintStroke(ps: AutoPoint[], stroke: AutoPoint[], mode: 'ramp' | 'step', tol = 0.01): AutoPoint[] {
  if (!stroke.length) return ps.slice();
  const s = sortPoints(stroke).map((p) => ({ t: Math.max(0, p.t), v: clamp01(p.v) }));
  const t0 = s[0].t;
  const t1 = s[s.length - 1].t;
  const kept = ps.filter((p) => p.t < t0 || p.t > t1);
  const laid = mode === 'step' ? simplifySteps(s) : simplify(s, tol);
  const merged = sortPoints([...kept, ...laid]);
  return mode === 'step' ? simplifySteps(merged) : merged;
}

// ── playback ──

export interface AutoEvent {
  /** timeline time, seconds */
  t: number;
  kind: 'set' | 'linear' | 'exp';
  value: number;
}

/** the longest straight piece of a tapered (volume) ramp, seconds */
const TAPER_STEP = 0.02;

/**
 * What to schedule on an AudioParam to follow a lane from timeline time `from` on: the value
 * where playback starts (also in the middle of a ramp), then each later point as a ramp (or a
 * step). `map` turns a lane height into the parameter's value (the spec's own by default).
 * Volume ramps follow the fader taper in short straight pieces, so they sound as drawn.
 */
export function scheduleEvents(ps: AutoPoint[], param: AutoParam, from: number, map?: (v: number) => number): AutoEvent[] {
  if (!ps.length) return [];
  const spec = autoParam(param);
  const f = map ?? spec.value;
  const ev: AutoEvent[] = [];
  let pt = from;
  let pv = valueAt(ps, from, spec.mode);
  ev.push({ t: from, kind: 'set', value: f(pv) });
  for (const p of ps) {
    if (p.t <= from) continue;
    if (spec.mode === 'step' || spec.curve === 'none') ev.push({ t: p.t, kind: 'set', value: f(p.v) });
    else if (spec.curve === 'exp') ev.push({ t: p.t, kind: 'exp', value: f(p.v) });
    else if (spec.curve === 'taper' && Math.abs(p.v - pv) > 1e-9 && p.t > pt) {
      const n = Math.min(64, Math.max(1, Math.ceil((p.t - pt) / TAPER_STEP)));
      for (let k = 1; k <= n; k++) ev.push({ t: pt + ((p.t - pt) * k) / n, kind: 'linear', value: f(pv + ((p.v - pv) * k) / n) });
    } else ev.push({ t: p.t, kind: 'linear', value: f(p.v) });
    pt = p.t;
    pv = p.v;
  }
  return ev;
}

/** The part of AudioParam the scheduler uses (a fake one in the tests). */
export interface ParamLike {
  value: number;
  setValueAtTime(v: number, t: number): unknown;
  linearRampToValueAtTime(v: number, t: number): unknown;
  exponentialRampToValueAtTime(v: number, t: number): unknown;
  cancelScheduledValues(t: number): unknown;
  cancelAndHoldAtTime?(t: number): unknown;
}

/** Schedules events on a param: timeline time `t` happens at context time `when + (t − from)`. */
export function applyEvents(p: ParamLike, ev: AutoEvent[], from: number, when: number): void {
  for (const e of ev) {
    const at = Math.max(0, when + (e.t - from));
    if (e.kind === 'set') p.setValueAtTime(e.value, at);
    else if (e.kind === 'linear') p.linearRampToValueAtTime(e.value, at);
    // an exponential ramp can neither start nor end at zero
    else p.exponentialRampToValueAtTime(Math.max(1e-4, e.value), at);
  }
}

/**
 * A lane edited while it plays: whatever the param had scheduled from context time `at` on is
 * dropped (holding where it is then, so a ramp under way does not snap back), and it follows the
 * new events from there (built from the timeline time playing at `at`); with none, it returns to
 * `rest`, its value without automation.
 */
export function reschedule(p: ParamLike, ev: AutoEvent[], at: number, rest: number): void {
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(at);
  else p.cancelScheduledValues(at);
  if (!ev.length) p.setValueAtTime(rest, at);
  else applyEvents(p, ev, ev[0].t, at);
}

// ── the wobble's LFO ──

/**
 * The wobble's LFO as a control signal from timeline time `from`, `seconds` long at `sr` samples
 * a second: 0 (filter closed) … 1 (open). Its phase is locked to the beat grid: at any moment it
 * is where an LFO of that speed started at the very beginning of the session would be, so the
 * wubs land on the same beats wherever playback starts and whichever speed a rate lane steps to
 * (a lane holds each speed until its next point). A one-pole smoother takes the click out of a
 * speed change and the edges of the choppy (square) shape.
 */
export function wobbleLfo(o: { bpm: number; shape: LfoShape; rate: string; lane: AutoPoint[] | null; from: number; seconds: number; sr: number; smoothHz?: number }): Float32Array {
  const n = Math.max(1, Math.ceil(o.seconds * o.sr));
  const out = new Float32Array(n);
  const bps = o.bpm / 60;
  const pts = o.lane && o.lane.length ? o.lane : null;
  let k = pts ? lastAtOrBefore(pts, o.from) : -1;
  let cpb = pts ? vToRate(pts[Math.max(0, k)].v).cpb : rateCpb(o.rate);
  const a = 1 - Math.exp((-2 * Math.PI * (o.smoothHz ?? 120)) / o.sr);
  let y = NaN;
  for (let i = 0; i < n; i++) {
    const t = o.from + i / o.sr;
    if (pts) {
      while (k + 1 < pts.length && pts[k + 1].t <= t) {
        k++;
        cpb = vToRate(pts[k].v).cpb;
      }
    }
    const x = lfoValue(o.shape, t * bps * cpb);
    y = Number.isNaN(y) ? x : y + a * (x - y);
    out[i] = y;
  }
  return out;
}
