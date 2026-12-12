/**
 * Stem separation for the DJ decks: splits a finished stereo track into vocals, drums, bass and
 * the rest ("instruments") with classic signal processing, so there is no model to download. A
 * learned separator can take its place behind `separate` later.
 *
 * A short-time Fourier transform (Hann frames of ~85 ms, 75 % overlap, both channels in one
 * complex FFT), then soft masks that sum to 1 in every bin, so the four stems add back up to the
 * original exactly; each mask is applied to both channels, which keeps the stereo image.
 *  - drums: clearly percussive bins. A median across frequency (vertical lines: hits) well above
 *    the median across time (horizontal lines: notes) is median-filter HPSS (Fitzgerald 2010);
 *    Driedger's (2014) separation factor keeps out bins that are neither, like the noise of a
 *    distorted guitar. Below ~150 Hz a bin's rise above its time median counts too: a kick's
 *    body is a short low tone, not a vertical line.
 *  - bass: tonal bins (harmonic, and half the in-between) below ~200 Hz that are not hard-panned.
 *  - vocals: tonal bins from ~150 Hz to ~12 kHz that are centre-panned (inter-channel similarity,
 *    Avendano & Jot 2002): rock mixes put the voice in the middle and double-tracked guitars hard
 *    left and right.
 *  - instruments: the rest.
 * Frames stream through ring buffers (the time median looks ~0.2 s ahead), so memory does not
 * grow with the track.
 */

/** int16 sample / STEM_SCALE = float sample (headroom ×2: stems can peak above the mix) */
export const STEM_SCALE = 16384;

export interface StemChunk {
  /** first frame of the chunk in the track */
  offset: number;
  length: number;
  /** [vocals L, vocals R, drums L, drums R, bass L, bass R], each `length` long, int16 / STEM_SCALE (clamped) */
  data: Int16Array[];
}

// ── FFT ──────────────────────────────────────────────────────────────────

/**
 * In-place complex FFT of one power-of-two size, unscaled; `run(im, re)` is the inverse. Pairs of
 * radix-2 stages are fused and the twiddles tabled: twice the speed of dsp.ts's general FFT, which
 * matters at four 4096-point transforms per hop.
 */
class Fft {
  private readonly swaps: Uint32Array;
  private readonly odd: boolean;
  private readonly spans: number[] = [];
  private readonly tw: Float64Array;

  constructor(readonly n: number) {
    const bits = Math.round(Math.log2(n));
    const pairs: number[] = [];
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      if (i < r) pairs.push(i, r);
    }
    this.swaps = Uint32Array.from(pairs);
    this.odd = bits % 2 === 1;
    for (let h = this.odd ? 2 : 4; h * 4 <= n; h *= 4) this.spans.push(h);
    this.tw = new Float64Array(this.spans.reduce((s, h) => s + 4 * h, 0));
    let o = 0;
    for (const h of this.spans) {
      for (let j = 0; j < h; j++) {
        this.tw[o++] = Math.cos((Math.PI * j) / h);
        this.tw[o++] = -Math.sin((Math.PI * j) / h);
        this.tw[o++] = Math.cos((Math.PI * j) / (2 * h));
        this.tw[o++] = -Math.sin((Math.PI * j) / (2 * h));
      }
    }
  }

  run(re: Float64Array, im: Float64Array): void {
    const n = this.n;
    const sw = this.swaps;
    for (let k = 0; k < sw.length; k += 2) {
      const i = sw[k];
      const j = sw[k + 1];
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
    if (this.odd) {
      for (let i = 0; i < n; i += 2) {
        const ar = re[i];
        const ai = im[i];
        re[i] = ar + re[i + 1];
        im[i] = ai + im[i + 1];
        re[i + 1] = ar - re[i + 1];
        im[i + 1] = ai - im[i + 1];
      }
    } else {
      // the first two stages, whose twiddles are all 1 or −i
      for (let p = 0; p < n; p += 4) {
        const a0r = re[p] + re[p + 1];
        const a0i = im[p] + im[p + 1];
        const a1r = re[p] - re[p + 1];
        const a1i = im[p] - im[p + 1];
        const b0r = re[p + 2] + re[p + 3];
        const b0i = im[p + 2] + im[p + 3];
        const b1r = re[p + 2] - re[p + 3];
        const b1i = im[p + 2] - im[p + 3];
        re[p] = a0r + b0r;
        im[p] = a0i + b0i;
        re[p + 2] = a0r - b0r;
        im[p + 2] = a0i - b0i;
        re[p + 1] = a1r + b1i;
        im[p + 1] = a1i - b1r;
        re[p + 3] = a1r - b1i;
        im[p + 3] = a1i + b1r;
      }
    }
    // stages of span h and 2h at once: x1, x3 turn by W(2h)^j, then the sums by W(4h)^j (the
    // differences by −i times that)
    const tw = this.tw;
    let o = 0;
    for (const h of this.spans) {
      for (let base = 0; base < n; base += 4 * h) {
        for (let j = 0, t = o; j < h; j++, t += 4) {
          const p0 = base + j;
          const p1 = p0 + h;
          const p2 = p1 + h;
          const p3 = p2 + h;
          const ar = tw[t];
          const ai = tw[t + 1];
          const br = tw[t + 2];
          const bi = tw[t + 3];
          const x1r = re[p1] * ar - im[p1] * ai;
          const x1i = re[p1] * ai + im[p1] * ar;
          const x3r = re[p3] * ar - im[p3] * ai;
          const x3i = re[p3] * ai + im[p3] * ar;
          const a0r = re[p0] + x1r;
          const a0i = im[p0] + x1i;
          const a1r = re[p0] - x1r;
          const a1i = im[p0] - x1i;
          const b0r = re[p2] + x3r;
          const b0i = im[p2] + x3i;
          const b1r = re[p2] - x3r;
          const b1i = im[p2] - x3i;
          const c0r = b0r * br - b0i * bi;
          const c0i = b0r * bi + b0i * br;
          const c1r = b1r * br - b1i * bi;
          const c1i = b1r * bi + b1i * br;
          re[p0] = a0r + c0r;
          im[p0] = a0i + c0i;
          re[p2] = a0r - c0r;
          im[p2] = a0i - c0i;
          re[p1] = a1r + c1i;
          im[p1] = a1i - c1r;
          re[p3] = a1r - c1i;
          im[p3] = a1i + c1r;
        }
      }
      o += 4 * h;
    }
  }
}

// ── running medians ──────────────────────────────────────────────────────

/** Replaces one `out` with `inp` in the sorted run w[o, o + len), keeping it sorted. */
function slide(w: Float32Array, o: number, len: number, out: number, inp: number): void {
  let lo = o;
  let hi = o + len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (w[mid] < out) lo = mid + 1;
    else hi = mid;
  }
  let i = lo;
  if (inp > out) {
    const last = o + len - 1;
    while (i < last && w[i + 1] < inp) {
      w[i] = w[i + 1];
      i++;
    }
  } else {
    while (i > o && w[i - 1] > inp) {
      w[i] = w[i - 1];
      i--;
    }
  }
  w[i] = inp;
}

// ── separation ───────────────────────────────────────────────────────────

/** Time-median length: a bin held for more than half of it is a note (harmonic). */
const HARMONIC_SEC = 0.4;
/** …below LOW_HZ, where a kick's body rings for a quarter second and must not count as held. */
const LOW_HARMONIC_SEC = 1;
/** Frequency-median width: a bin whose frame is loud across more than half of it is a hit. */
const PERCUSSIVE_HZ = 300;
/** Smoothing of the centre measure (± seconds), so double-tracked guitars average out. */
const CENTRE_SEC = 0.085;
/** Centre measure ψ over which a bin counts as centre-panned (ramp from the first to the second value). */
const VOCAL_PSI: [number, number] = [0.65, 0.95];
const BASS_PSI: [number, number] = [0.5, 0.9];
/** Soft band edges (Hz): bass below the crossover, vocals above it up to the air band. */
const BASS_HZ: [number, number] = [150, 250];
const VOCAL_LOW_HZ: [number, number] = [100, 200];
const VOCAL_HIGH_HZ: [number, number] = [8000, 14000];
/** Band where a kick's body can sit, and how much later (s) a held note still sounds and a kick has died away. */
const LOW_HZ: [number, number] = [150, 250];
const LATER_SEC: [number, number] = [0.15, 0.25];

/** Raised-cosine step on a log-frequency axis: 0 at or below f0, 1 at or above f1. */
function rise(f: number, [f0, f1]: [number, number]): number {
  if (f <= f0) return 0;
  if (f >= f1) return 1;
  return 0.5 - 0.5 * Math.cos((Math.PI * Math.log(f / f0)) / Math.log(f1 / f0));
}

const smoothstep = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** FFT size of ~85 ms (4096 at 44.1 and 48 kHz): fine enough in frequency to resolve bass notes. */
const fftSize = (sampleRate: number) => 2 ** Math.max(9, Math.round(Math.log2(sampleRate * 0.09)));

/**
 * The separator. Calls `emit` with consecutive pieces of the stems (vocals, drums, bass and, with
 * `stems` 4, instruments; two channels each), reusing the arrays for the next piece.
 */
function run(L: Float32Array, R: Float32Array, sampleRate: number, stems: 3 | 4, chunkFrames: number, emit: (offset: number, length: number, out: Float32Array[]) => void, onProgress?: (fraction: number) => void): void {
  const len = L.length;
  if (!len) return;
  const n = fftSize(sampleRate);
  const hop = n / 4;
  const half = n / 2;
  const bins = half + 1;
  const wrap = n - 1;
  const fft = new Fft(n);
  const binHz = sampleRate / n;
  const frames = (sec: number) => Math.round((sec * sampleRate) / hop);

  const win = new Float64Array(n);
  const syn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    // Hann × Hann at 75 % overlap sums to 1.5, and the inverse FFT is unscaled
    syn[i] = win[i] / (1.5 * n);
  }
  const low = new Float32Array(bins);
  const voc = new Float32Array(bins);
  const kick = new Float32Array(bins);
  let lowBins = 0;
  for (let k = 0; k < bins; k++) {
    const f = Math.max(k, 0.5) * binHz;
    low[k] = 1 - rise(f, BASS_HZ);
    voc[k] = (1 - low[k]) * rise(f, VOCAL_LOW_HZ) * (1 - rise(f, VOCAL_HIGH_HZ));
    kick[k] = 1 - rise(f, LOW_HZ);
    if (kick[k] > 0) lowBins = k + 1;
  }

  // time-median half-lengths; the low bins' window is the longer one and sets the look-ahead
  const aH = Math.max(2, Math.round(frames(HARMONIC_SEC) / 2));
  const a = Math.max(aH, Math.round(frames(LOW_HARMONIC_SEC) / 2));
  const wt = 2 * a + 1;
  const wtH = 2 * aH + 1;
  const b = Math.max(2, Math.round(PERCUSSIVE_HZ / binHz / 2));
  const wf = 2 * b + 1;
  const d = Math.min(a - 1, frames(CENTRE_SEC));
  const later1 = Math.min(a, frames(LATER_SEC[0]));
  const later2 = Math.min(a, frames(LATER_SEC[1]));
  const vPsi = 1 / (VOCAL_PSI[1] - VOCAL_PSI[0]);
  const bPsi = 1 / (BASS_PSI[1] - BASS_PSI[0]);

  // spectra of the last a + 1 frames (a frame is resynthesized a frames after it is analysed)
  const ring = a + 1;
  const zr = new Float64Array(ring * n);
  const zi = new Float64Array(ring * n);
  // per frame and bin, the last wt frames: power |L|² + |R|² and cross term Re(L·R*)
  const pow = new Float32Array(wt * bins);
  const cross = new Float32Array(wt * bins);
  const cur = new Float32Array(bins);
  // each bin's time-median window, kept sorted: wt frames for the low bins, wtH for the rest
  const sorted = new Float32Array(lowBins * wt + (bins - lowBins) * wtH);
  const harm = new Float32Array(bins);
  const fwin = new Float32Array(wf);
  // running sums of both centre-measure terms over frames m − d … m + d
  const cs = new Float64Array(bins);
  const ps = new Float64Array(bins);
  const spec = Array.from({ length: 2 * stems }, () => new Float64Array(n));
  const [vr, vi, dr, di, br, bi, ir, ii] = spec;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const acc = Array.from({ length: 2 * stems }, () => new Float64Array(n));
  const size = Math.max(1, Math.min(chunkFrames, len));
  const out = Array.from({ length: 2 * stems }, () => new Float32Array(size));
  let chunkStart = 0;
  let filled = 0;

  // frame f covers [f·hop − (n − hop), f·hop + hop): every sample gets its full overlap
  const total = Math.ceil((len + n - hop) / hop);
  const steps = total + a;
  let reported = 0;
  for (let step = 0; step < steps; step++) {
    // ── analysis of frame `step` (silence past the end)
    const so = (step % wt) * bins;
    if (step < total) {
      const p = step * hop - (n - hop);
      for (let i = 0; i < n; i++) {
        const t = p + i;
        if (t >= 0 && t < len) {
          re[i] = L[t] * win[i];
          im[i] = R[t] * win[i];
        } else {
          re[i] = 0;
          im[i] = 0;
        }
      }
      fft.run(re, im);
      const zo = (step % ring) * n;
      zr.set(re, zo);
      zi.set(im, zo);
      for (let k = 0; k < bins; k++) {
        // the two channels' spectra, untangled from the one complex FFT
        const j = (n - k) & wrap;
        const lr = (re[k] + re[j]) * 0.5;
        const li = (im[k] - im[j]) * 0.5;
        const rr = (im[k] + im[j]) * 0.5;
        const ri = (re[j] - re[k]) * 0.5;
        cur[k] = lr * lr + li * li + rr * rr + ri * ri;
        cross[so + k] = lr * rr + li * ri;
      }
    } else {
      cur.fill(0);
      cross.fill(0, so, so + bins);
    }
    // slide the time-median windows: the low bins' take this frame and drop frame step − wt (whose
    // slot is about to be reused); the others' stay centred on the same frame, step − a
    for (let k = 0; k < lowBins; k++) {
      const old = pow[so + k];
      if (old !== cur[k]) slide(sorted, k * wt, wt, old, cur[k]);
    }
    const sIn = ((((step - a + aH) % wt) + wt) % wt) * bins;
    const sOut = ((((step - a - aH - 1) % wt) + wt) % wt) * bins;
    for (let k = lowBins, o = lowBins * wt; k < bins; k++, o += wtH) {
      const x = aH === a ? cur[k] : pow[sIn + k];
      const old = pow[sOut + k];
      if (old !== x) slide(sorted, o, wtH, old, x);
    }
    pow.set(cur, so);
    const fIn = step - a + d;
    if (fIn >= 0) {
      const o = (fIn % wt) * bins;
      for (let k = 0; k < bins; k++) {
        cs[k] += cross[o + k];
        ps[k] += pow[o + k];
      }
    }
    const fOut = step - a - d - 1;
    if (fOut >= 0) {
      const o = (fOut % wt) * bins;
      for (let k = 0; k < bins; k++) {
        cs[k] -= cross[o + k];
        ps[k] -= pow[o + k];
      }
    }

    const m = step - a;
    if (m >= 0) {
      // ── masks for frame m, whose windows are now complete: the time median (harmonic) and the
      // frequency median (percussive, mirrored at both ends) of the power spectrogram
      const mo = (m % wt) * bins;
      for (let k = 0; k < lowBins; k++) harm[k] = sorted[k * wt + a];
      for (let k = lowBins, o = lowBins * wt + aH; k < bins; k++, o += wtH) harm[k] = sorted[o];
      for (let j = -b; j <= b; j++) fwin[j + b] = pow[mo + (j < 0 ? -j : j)];
      fwin.sort();
      const o1 = ((m + later1) % wt) * bins;
      const o2 = ((m + later2) % wt) * bins;
      const zo = (m % ring) * n;
      for (let k = 0; k < bins; k++) {
        if (k > 0) {
          const jOut = k - 1 - b;
          const jIn = k + b;
          const x = pow[mo + (jIn > half ? 2 * half - jIn : jIn)];
          const old = pow[mo + (jOut < 0 ? -jOut : jOut)];
          if (old !== x) slide(fwin, 0, wf, old, x);
        }
        const u = harm[k];
        const v = fwin[b];
        // a low bin far above what it still holds 150–250 ms later is a kick's body: Wiener split
        // between that excess and the lasting level
        let mk = 0;
        if (k < lowBins) {
          const lasting = Math.max(u, Math.min(pow[o1 + k], pow[o2 + k]));
          const ex = Math.sqrt(pow[mo + k]) - Math.sqrt(lasting);
          if (ex > 0) {
            const e = ex * ex * kick[k];
            mk = e / (e + lasting);
          }
        }
        // harmonic u², percussive v² and the in-between class u·v (magnitudes to the 4th power):
        // only clearly percussive bins become drums, the rest is tonal
        const sum = u * u + v * v + u * v;
        let gd = mk;
        let gv = 0;
        let gb = 0;
        if (sum > 0) {
          const rest = (1 - mk) / sum;
          const tonal = (u * u + u * v) * rest;
          gd += v * v * rest;
          const k0 = k > 0 ? k - 1 : 1;
          const k1 = k < half ? k + 1 : half - 1;
          const e = ps[k0] + ps[k] + ps[k1];
          // inter-channel similarity: 1 for identical channels, 0 for one side only or opposite phase
          const psi = e > 0 ? (2 * (cs[k0] + cs[k] + cs[k1])) / e : 0;
          gv = tonal * voc[k] * smoothstep((psi - VOCAL_PSI[0]) * vPsi);
          gb = tonal * low[k] * smoothstep((psi - BASS_PSI[0]) * bPsi);
        }
        // the same real mask on both channels is the mask on the packed spectrum, at k and n − k
        const j = (n - k) & wrap;
        const xr = zr[zo + k];
        const xi = zi[zo + k];
        const yr = zr[zo + j];
        const yi = zi[zo + j];
        vr[k] = gv * xr;
        vi[k] = gv * xi;
        vr[j] = gv * yr;
        vi[j] = gv * yi;
        dr[k] = gd * xr;
        di[k] = gd * xi;
        dr[j] = gd * yr;
        di[j] = gd * yi;
        br[k] = gb * xr;
        bi[k] = gb * xi;
        br[j] = gb * yr;
        bi[j] = gb * yi;
        if (stems === 4) {
          const gi = 1 - gv - gd - gb;
          ir[k] = gi * xr;
          ii[k] = gi * xi;
          ir[j] = gi * yr;
          ii[j] = gi * yi;
        }
      }

      // ── resynthesis, overlap-added; samples [p, p + hop) are then complete
      const p = m * hop - (n - hop);
      for (let s = 0; s < stems; s++) {
        const sr = spec[2 * s];
        const si = spec[2 * s + 1];
        // inverse FFT: the real part is the left channel, the imaginary part the right
        fft.run(si, sr);
        const al = acc[2 * s];
        const ar = acc[2 * s + 1];
        for (let i = 0; i < n; i++) {
          const t = (p + i) & wrap;
          al[t] += sr[i] * syn[i];
          ar[t] += si[i] * syn[i];
        }
      }
      let t = Math.max(p, 0);
      const end = Math.min(p + hop, len);
      while (t < end) {
        const k = Math.min(end - t, size - filled);
        const from = t & wrap;
        for (let c = 0; c < out.length; c++) out[c].set(acc[c].subarray(from, from + k), filled);
        filled += k;
        t += k;
        if (filled === size || t === len) {
          emit(chunkStart, filled, out);
          chunkStart += filled;
          filled = 0;
        }
      }
      const from = p & wrap;
      for (const c of acc) c.fill(0, from, from + hop);
    }
    if (onProgress && ((step + 1) / steps >= reported + 0.01 || step === steps - 1)) {
      reported = (step + 1) / steps;
      onProgress(reported);
    }
  }
}

/**
 * Separates a stereo track (mono: pass the same array twice); chunks are emitted in order from the
 * start, contiguous, covering exactly [0, L.length). L and R have the same length.
 */
export function separate(L: Float32Array, R: Float32Array, sampleRate: number, onChunk: (c: StemChunk) => void, onProgress?: (fraction: number) => void, chunkFrames = 1 << 16): void {
  run(
    L,
    R,
    sampleRate,
    3,
    chunkFrames,
    (offset, length, out) => {
      const data = out.map((c) => {
        const q = new Int16Array(length);
        for (let i = 0; i < length; i++) {
          // rounded half up, clamped (|0 truncates, so it works on the offset, positive value)
          const v = c[i] * STEM_SCALE + 32768.5;
          q[i] = v <= 0 ? -32768 : v >= 65535 ? 32767 : (v | 0) - 32768;
        }
        return q;
      });
      onChunk({ offset, length, data });
    },
    onProgress,
  );
}

/** Test/analysis helper: full float stems including the derived instruments. */
export function separateAll(L: Float32Array, R: Float32Array, sampleRate: number): { vocals: [Float32Array, Float32Array]; drums: [Float32Array, Float32Array]; bass: [Float32Array, Float32Array]; instruments: [Float32Array, Float32Array] } {
  const len = L.length;
  const full = Array.from({ length: 8 }, () => new Float32Array(len));
  run(L, R, sampleRate, 4, 1 << 16, (offset, length, out) => out.forEach((c, i) => full[i].set(c.subarray(0, length), offset)));
  return { vocals: [full[0], full[1]], drums: [full[2], full[3]], bass: [full[4], full[5]], instruments: [full[6], full[7]] };
}
