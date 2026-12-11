/**
 * Audio Pro ▸ Edit: a destructive waveform editor in the manner of Audition's waveform view
 * or Sound Forge. One file at a time (pick it in the Files list), any length: drawing reads a
 * min/max pyramid, so zooming from the whole hour down to single samples stays instant.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import {
  Activity,
  ArrowLeftRight,
  AudioWaveform,
  Bookmark,
  ChevronDown,
  Clipboard,
  Copy,
  Crop,
  FlipHorizontal2,
  Magnet,
  Pause,
  Play,
  Redo2,
  Repeat,
  Scissors,
  Square,
  Trash2,
  Undo2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { cx } from '../components';
import {
  frames,
  generate,
  invert,
  makeSplice,
  matchChannels,
  mixInto,
  nearestZeroCrossing,
  removeDc,
  reverse,
  silence,
  slice,
  swapChannels,
  toMono,
  toStereo,
  type AudioData,
  type Splice,
  type ToneShape,
} from '../../core/audio/edit';
import { columnPeaks, spectrumDb, type LevelStats } from '../../core/audio/analysis';
import { EFFECTS, defaultParams, effectDef, eqResponse, processEffect, type EffectId } from '../../core/audio/effects';
import { noiseProfile } from '../../core/studio/dsp';
import { resample } from '../../core/audio/stretch';
import type { Marker } from '../../core/audio/wav';
import { analyzeAudio } from './analyze';
import { Meter, useFrame, type MeterHandle } from './controls';
import { analyserPeakDb, formatClock, dbText, useStore, type AudioFile, type AudioOut, type AudioStore } from './store';

/** the clipboard is shared by every file (and every Audio Pro tab) */
let clipboard: AudioData | null = null;

type MarkedSplice = Splice & { markersBefore?: Marker[]; markersAfter?: Marker[] };

const RULER = 22;
const MIN_SPP = 1 / 16;

interface View {
  /** first frame at the left edge */
  start: number;
  /** frames per pixel */
  spp: number;
}

interface Playing {
  src: AudioBufferSourceNode;
  t0: number;
  from: number;
  /** loop bounds in frames, when looping */
  loop: [number, number] | null;
  /** maps buffer frames to file frames (preview plays a rendered piece of the selection) */
  base: number;
  end: number;
}

const GENERATORS: { id: ToneShape | 'silence'; label: string }[] = [
  { id: 'sine', label: 'Sine tone' },
  { id: 'square', label: 'Square wave' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'white-noise', label: 'White noise' },
  { id: 'pink-noise', label: 'Pink noise' },
  { id: 'silence', label: 'Silence' },
];

/** Tooltips of the effect list, for beginners (the short descriptions in effects.ts show in the panel). */
const EFFECT_TIPS: Partial<Record<EffectId, string>> = {
  amplify: 'Amplify: makes it louder or quieter by a fixed amount, in decibels (dB). Turned up too far, the peaks clip (distort)',
  normalize: 'Normalize: makes the loudest peak, or the average loudness (LUFS, the measure streaming services use), reach the level you pick. The easy way to make a quiet recording louder',
  'fade-in': 'Fade in: the selection rises smoothly from silence to full level. Select the first second or two, then apply it',
  'fade-out': 'Fade out: the selection sinks smoothly from full level to silence. Select the last few seconds, then apply it',
  eq: 'Parametric EQ: turns chosen ranges of pitch (bass, middle, treble) up or down, to fix a muddy, boomy or harsh sound. A curve shows what it does',
  filter: 'Filter: keeps or removes part of the frequency range: Low-pass muffles, High-pass thins out the bass, Band-pass sounds like a telephone, Notch cuts one narrow band such as a hum',
  compressor: 'Compressor: evens out the level by turning down whatever is louder than the threshold, so the quiet and loud parts sit closer together',
  limiter: 'Limiter: raises the level while holding every peak under the ceiling you set, so nothing clips. Usually the last step before export',
  gate: 'Noise gate: silences the quiet gaps between phrases (breaths, room noise, headphone bleed) and leaves the louder parts alone',
  'noise-reduction': 'Noise reduction: removes steady background noise such as hiss, hum or air conditioning. First select a moment of noise alone and press Capture noise print',
  reverb: 'Reverb: places the sound in a room, from a small booth to a cathedral. The reverb stops at the end of the selection, so include some silence after the sound',
  delay: 'Delay / echo: adds repeats of the sound, which can bounce between the speakers. The echoes stop at the end of the selection, so include some silence after the sound',
  chorus: 'Chorus: thickens the sound with slightly detuned, delayed copies, like several singers or instruments playing together',
  flanger: 'Flanger: the sweeping jet-plane sound of two copies drifting against each other',
  tremolo: 'Tremolo: makes the volume pulse up and down in a steady rhythm',
  distortion: 'Saturation: adds warmth and grit, from gentle tape-style colour to hard distortion',
  stereo: 'Stereo width & pan: narrows the sound towards mono, widens it, or moves it left or right. Stereo files only',
  pitch: 'Pitch shift: makes it higher or lower (a different key) without changing its speed or length',
  tempo: 'Change tempo: makes it faster or slower without changing the pitch, so its length changes. Set a percentage, or a target BPM once the tempo is known (Analysis tab)',
  speed: 'Change speed (varispeed): like a turntable or tape running faster or slower: faster is also higher, slower is lower, and the length changes',
};

/** Tooltips of each effect setting (`effect.param`), for beginners. */
const PARAM_TIPS: Record<string, string> = {
  'amplify.gain': 'Gain: how much louder (+) or quieter (−) to make it, in dB. +6 dB doubles the level, −6 dB halves it',
  'normalize.mode': 'Measure: Peak brings the single loudest moment to the target; Loudness (LUFS) brings the average loudness to it, as streaming services measure it. Loudness can push peaks over 0 dB, so follow it with the Limiter',
  'normalize.target': 'Target: the level to reach. For Peak, in dBFS (−1 leaves a little room below the maximum); for Loudness, in LUFS (−14 for Spotify and YouTube, −16 for podcasts)',
  'normalize.independent': 'Channels (Peak only): Linked changes every channel by the same amount and keeps the stereo balance; Each on its own brings each channel to the target separately, which can shift the balance',
  'fade-in.curve': 'Curve: the shape of the fade. Equal power sounds smooth and natural; Linear is a straight ramp; S-curve starts and ends gently; Fast start rises quickly, then levels off; Slow start stays quiet longer, then rises',
  'fade-out.curve': 'Curve: the shape of the fade. Equal power sounds smooth and natural; Linear is a straight ramp; S-curve starts and ends gently; Slow start (log) holds the level, then drops quickly at the end; Fast start (exp) drops quickly, then tails away',
  'eq.hpf': 'High-pass: removes everything below this frequency, such as rumble, traffic and microphone thumps. 0 turns it off; 80–100 Hz suits most voices',
  'eq.lowFreq': 'Low shelf: the frequency below which Low gain turns the bass up or down',
  'eq.lowGain': 'Low gain: turns everything below the Low shelf frequency up (+, fuller, boomier) or down (−, lighter, less muddy). 0 is off',
  'eq.mid1Freq': 'Bell 1: the centre of the first adjustable band; Bell 1 gain turns the frequencies around it up or down. Muddiness and boxiness are usually around 200–500 Hz',
  'eq.mid1Gain': 'Bell 1 gain: turns the frequencies around Bell 1 up (+) or down (−). 0 is off',
  'eq.mid1Q': 'Bell 1 Q: the width of the band. Low values change a wide range gently; high values a narrow slice, for example to remove one ringing note',
  'eq.mid2Freq': 'Bell 2: the centre of the second adjustable band; Bell 2 gain turns the frequencies around it up or down. Presence, clarity and harshness are usually around 2–5 kHz',
  'eq.mid2Gain': 'Bell 2 gain: turns the frequencies around Bell 2 up (+) or down (−). 0 is off',
  'eq.mid2Q': 'Bell 2 Q: the width of the band. Low values change a wide range gently; high values a narrow slice, for example to remove one whistle',
  'eq.highFreq': 'High shelf: the frequency above which High gain turns the treble up or down',
  'eq.highGain': 'High gain: turns everything above the High shelf frequency up (+, brighter, more air) or down (−, darker, less hiss). 0 is off',
  'eq.lpf': 'Low-pass: removes everything above this frequency, making the sound darker and taking away hiss. 0 turns it off',
  'filter.type': 'Type: Low-pass keeps the lows (muffled); High-pass keeps the highs (thin); Band-pass keeps a band around the frequency (telephone sound); Notch removes a narrow band (a hum or whistle)',
  'filter.freq': 'Frequency: where the filter acts: the cut-off point for Low-pass and High-pass, the centre for Band-pass and Notch',
  'filter.q': 'Resonance (Q): for Low-pass and High-pass, higher values add a ringing peak at the cut-off; for Band-pass and Notch, higher values make the band narrower',
  'compressor.threshold': 'Threshold: the level above which the compressor starts turning the sound down. Lower it to compress more of the sound',
  'compressor.ratio': 'Ratio: how strongly sound above the threshold is turned down. At 4 : 1, going 4 dB over the threshold comes out only 1 dB over; 1 : 1 does nothing',
  'compressor.knee': 'Knee: how gradually compression begins around the threshold. 0 dB starts abruptly; higher values start gently and sound smoother',
  'compressor.attack': 'Attack: how fast it reacts when the sound goes over the threshold. Fast tames sudden peaks; slower lets the start of each note or drum hit through, for more punch',
  'compressor.release': 'Release: how fast it lets go once the sound falls back under the threshold. Very short can sound pumping; long keeps the sound held down',
  'compressor.makeup': 'Make-up gain: turns the whole result up afterwards, to win back the loudness that compression took away',
  'limiter.input': 'Input gain: how much to turn the sound up before limiting. More is louder, but too much squashes it flat',
  'limiter.ceiling': 'Ceiling: the highest level any peak may reach. −1 dB is the usual choice for streaming',
  'limiter.release': 'Release: how fast the limiter recovers after a peak. Short is louder but can distort; long is smoother',
  'gate.threshold': 'Threshold: sound quieter than this is silenced. Set it above the background noise but below the quietest words or notes',
  'gate.attack': 'Attack: how fast the gate opens when the sound rises above the threshold. Too slow cuts off the start of words',
  'gate.hold': 'Hold: how long the gate stays open after the sound drops below the threshold, so word endings are not chopped off',
  'gate.release': 'Release: how slowly the sound fades to silence once the gate closes',
  'noise-reduction.strength': 'Reduction: how much of the captured noise to remove. Higher removes more but can leave a watery, hollow sound; listen with Preview',
  'reverb.size': 'Decay: how long the reverb rings on, in seconds. Under 1 s is a small room, around 2 s a hall, 5 s or more a cathedral',
  'reverb.predelay': 'Pre-delay: a short gap before the reverb starts, which keeps the original sound clear in front of the room',
  'reverb.damping': 'Damping (high cut): how quickly the treble of the reverb dies away. Lower values give a darker, warmer room; higher a brighter one',
  'reverb.mix': 'Wet: how much reverb you hear. 0 % is the original only, 100 % the reverb only',
  'delay.time': 'Time: the gap between the sound and each echo, in milliseconds (1000 ms is one second)',
  'delay.feedback': 'Feedback: how much of each echo is fed back to make the next one. 0 % gives a single echo; higher values give more repeats that die away slowly',
  'delay.mix': 'Wet: how loud the echoes are. 0 % is the original only, 100 % the echoes only',
  'delay.tone': 'Repeats high cut: takes treble off the echoes, so each repeat sounds a little darker than the one before',
  'delay.pingpong': 'Stereo: Straight keeps the echoes where the sound is; Ping-pong bounces them between the left and right speakers (stereo files only)',
  'chorus.rate': 'Rate: how fast the copies drift in pitch, in wobbles per second',
  'chorus.depth': 'Depth: how far the copies drift. More depth gives a stronger, more detuned wobble',
  'chorus.delay': 'Delay: how far behind the original the copies play. Longer sounds more like a second performer',
  'chorus.mix': 'Wet: how much of the chorus copies you hear. 0 % is the original only, 100 % the copies only',
  'flanger.rate': 'Rate: how fast the sweep moves up and down, in sweeps per second',
  'flanger.depth': 'Depth: how wide the sweep is',
  'flanger.delay': 'Delay: the basic gap between the two copies, which sets the colour of the sweep',
  'flanger.feedback': 'Feedback: feeds the effect back into itself for a sharper, more metallic, ringing sweep',
  'flanger.mix': 'Wet: how much of the moving copy is mixed with the original. Around 50 % gives the deepest sweep',
  'tremolo.rate': 'Rate: how many times a second the volume pulses',
  'tremolo.depth': 'Depth: how far the volume dips on each pulse. 100 % dips to silence, 0 % does nothing',
  'distortion.drive': 'Drive: how hard the sound is pushed into saturation. Low values add warmth; high values give heavy distortion',
  'distortion.tone': 'Tone (high cut): softens the harsh top end that the distortion adds. Lower values sound darker',
  'distortion.mix': 'Wet: how much of the saturated sound is mixed with the original. Below 100 % adds grit while keeping the original clear',
  'stereo.width': 'Width: 0 % is mono (both speakers the same), 100 % leaves it as it is, above 100 % spreads it wider',
  'stereo.pan': 'Pan: moves the sound towards the left (−100) or right (+100) speaker. 0 is the centre',
  'pitch.semitones': 'Semitones: how many half steps (piano keys) to move the pitch up (+) or down (−). 12 is a whole octave',
  'pitch.cents': 'Cents: fine tuning in hundredths of a semitone, for example to correct a slightly out-of-tune recording',
  'tempo.percent': 'Tempo: the new speed as a percentage of the original, with the pitch unchanged. 200 % is twice as fast (half as long), 50 % half as fast (twice as long)',
  'speed.percent': 'Speed: the new playback speed. Above 100 % is faster and higher, below is slower and lower; 200 % is twice as fast and an octave up',
};

/** Inferno-like colour map for the spectrogram (dark → purple → orange → yellow). */
const SPECTRO_LUT: Uint8ClampedArray = (() => {
  const stops: [number, number, number, number][] = [
    [0, 0, 0, 4],
    [0.25, 60, 15, 110],
    [0.5, 180, 40, 90],
    [0.75, 250, 130, 20],
    [1, 252, 255, 164],
  ];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (k < stops.length - 1 && stops[k][0] < t) k++;
    const [t0, r0, g0, b0] = stops[k - 1];
    const [t1, r1, g1, b1] = stops[k];
    const u = (t - t0) / (t1 - t0);
    lut[i * 3] = r0 + (r1 - r0) * u;
    lut[i * 3 + 1] = g0 + (g1 - g0) * u;
    lut[i * 3 + 2] = b0 + (b1 - b0) * u;
  }
  return lut;
})();

export function WaveEditor({ store, out, onError, active }: { store: AudioStore; out: AudioOut; onError: (msg: string) => void; active: boolean }) {
  useStore(store);
  const file = store.active;
  const wrapRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const overviewRef = useRef<HTMLCanvasElement>(null);
  const specRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 300 });
  const [view, setView] = useState<View>({ start: 0, spp: 256 });
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [spectro, setSpectro] = useState(false);
  const [snapZero, setSnapZero] = useState(true);
  const [panel, setPanel] = useState<'effects' | 'analysis' | 'markers'>('effects');
  const [effect, setEffect] = useState<{ id: EffectId; params: Record<string, number> } | null>(null);
  const [gen, setGen] = useState<{ shape: ToneShape | 'silence'; freq: number; seconds: number; db: number } | null>(null);
  const [profile, setProfile] = useState<Float64Array | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [stats, setStats] = useState<{ fileRev: string; scope: string; levels: LevelStats } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const playRef = useRef<Playing | null>(null);
  const meters = useRef<{ l: MeterHandle | null; r: MeterHandle | null }>({ l: null, r: null });
  const graph = useRef<{ split: ChannelSplitterNode; l: AnalyserNode; r: AnalyserNode; spec: AnalyserNode; scratch: Float32Array<ArrayBuffer>; bins: Float32Array<ArrayBuffer> } | null>(null);
  const fileKey = file ? `${file.id}:${file.rev}` : '';

  const n = file ? frames(file.data) : 0;
  const sr = file?.data.sampleRate ?? 48000;
  const chCount = file?.data.channels.length ?? 1;

  // ── sizing ──
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(200, el.clientWidth), h: Math.max(120, el.clientHeight) }));
    ro.observe(el);
    return () => ro.disconnect();
    // the waveform is rendered only once a file is there
  }, [!!file]);

  // a different file: show all of it
  const fitAll = useCallback(() => {
    if (!n) return;
    setView({ start: 0, spp: Math.max(MIN_SPP, n / size.w) });
  }, [n, size.w]);
  const fileId = file?.id;
  useEffect(() => {
    stop();
    setSel(null);
    setCursor(0);
    setStats(null);
    fitAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);
  const prevW = useRef(size.w);
  useEffect(() => {
    // after a width change: a view of the whole file stays the whole file; others stay inside it
    const wasAll = view.start <= 0 && view.spp * prevW.current >= n * 0.999;
    prevW.current = size.w;
    setView((v) => (wasAll && n ? { start: 0, spp: Math.max(MIN_SPP, n / size.w) } : clampView(v)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, n]);

  const clampView = (v: View): View => {
    const spp = Math.max(MIN_SPP, Math.min(v.spp, Math.max(MIN_SPP, n / size.w) * 1.0001));
    const maxStart = Math.max(0, n - spp * size.w);
    return { spp, start: Math.max(0, Math.min(maxStart, v.start)) };
  };

  const xOf = (frame: number) => (frame - view.start) / view.spp;
  const frameAt = (x: number) => Math.max(0, Math.min(n, Math.round(view.start + x * view.spp)));

  // ── drawing: waveform / spectrogram, selection, markers ──
  const lanesTop = RULER;
  const laneH = (size.h - RULER) / chCount;

  useEffect(() => {
    const cv = baseRef.current;
    if (!cv || !file) return;
    const dpr = window.devicePixelRatio || 1;
    const W = size.w;
    const H = size.h;
    if (cv.width !== W * dpr || cv.height !== H * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#12161d';
    g.fillRect(0, 0, W, H);

    // the selection, under the waveform (over the spectrogram)
    const drawSel = (top: number, h: number, alpha: number) => {
      if (!sel || sel[1] <= sel[0]) return;
      const x0 = Math.max(0, xOf(sel[0]));
      const x1 = Math.min(W, xOf(sel[1]));
      g.fillStyle = `rgba(90, 160, 255, ${alpha})`;
      g.fillRect(x0, top, Math.max(1, x1 - x0), h);
    };

    if (spectro && specRef.current) {
      g.imageSmoothingEnabled = false;
      g.drawImage(specRef.current, 0, RULER, W, H - RULER);
      drawSel(RULER, H - RULER, 0.28);
    } else {
      const levels = store.pyramid(file);
      const mn = new Float32Array(W);
      const mx = new Float32Array(W);
      for (let c = 0; c < chCount; c++) {
        const top = lanesTop + c * laneH;
        const mid = top + laneH / 2;
        const amp = laneH / 2 - 4;
        // lane background, 0 dB and −6 dB lines
        g.fillStyle = c % 2 ? '#141922' : '#151b24';
        g.fillRect(0, top, W, laneH);
        drawSel(top, laneH, 0.2);
        g.strokeStyle = 'rgba(255,255,255,0.06)';
        g.beginPath();
        for (const lv of [0.5, -0.5]) {
          g.moveTo(0, mid - lv * amp);
          g.lineTo(W, mid - lv * amp);
        }
        g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.14)';
        g.beginPath();
        g.moveTo(0, mid);
        g.lineTo(W, mid);
        g.stroke();
        const ch = file.data.channels[c];
        if (view.spp >= 1) {
          columnPeaks(ch, levels[c], view.start, view.spp, W, mn, mx);
          const selA = sel ? xOf(sel[0]) : -1;
          const selB = sel ? xOf(sel[1]) : -1;
          for (let x = 0; x < W; x++) {
            const lo = Math.max(-1.05, mn[x]);
            const hi = Math.min(1.05, mx[x]);
            const clip = mx[x] >= 0.999 || mn[x] <= -0.999;
            g.fillStyle = clip ? '#ff5d5d' : x >= selA && x <= selB ? '#9cd3ff' : '#38c7a0';
            const y0 = mid - hi * amp;
            const y1 = mid - lo * amp;
            g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
          }
        } else {
          // sample level: a line through the samples, dots when they are far apart
          g.strokeStyle = '#38c7a0';
          g.lineWidth = 1.5;
          g.beginPath();
          const i0 = Math.max(0, Math.floor(view.start) - 1);
          const i1 = Math.min(ch.length, Math.ceil(view.start + W * view.spp) + 2);
          for (let i = i0; i < i1; i++) {
            const x = xOf(i);
            const y = mid - Math.max(-1.05, Math.min(1.05, ch[i])) * amp;
            if (i === i0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          g.lineWidth = 1;
          if (view.spp < 1 / 6) {
            g.fillStyle = '#9ff0d6';
            for (let i = i0; i < i1; i++) g.fillRect(xOf(i) - 1.5, mid - ch[i] * amp - 1.5, 3, 3);
          }
        }
        if (chCount > 1) {
          g.fillStyle = 'rgba(255,255,255,0.35)';
          g.font = '600 10px system-ui, sans-serif';
          g.fillText(chCount === 2 ? (c === 0 ? 'L' : 'R') : `${c + 1}`, 6, top + 13);
        }
      }
    }

    // ruler
    g.fillStyle = '#0d1016';
    g.fillRect(0, 0, W, RULER);
    const secPerPx = view.spp / sr;
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    const step = steps.find((s) => s / secPerPx >= 90) ?? 3600;
    const t0 = Math.floor(view.start / sr / step) * step;
    g.font = '10px ui-monospace, Consolas, monospace';
    g.textBaseline = 'middle';
    for (let t = t0; t <= (view.start + W * view.spp) / sr; t += step) {
      const x = Math.round(xOf(t * sr)) + 0.5;
      g.strokeStyle = 'rgba(255,255,255,0.25)';
      g.beginPath();
      g.moveTo(x, RULER - 8);
      g.lineTo(x, RULER);
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.04)';
      g.beginPath();
      g.moveTo(x, RULER);
      g.lineTo(x, H);
      g.stroke();
      g.fillStyle = '#8c95a3';
      g.fillText(formatClock(t, step < 0.01 ? 3 : step < 1 ? 2 : 0), x + 3, 8);
    }
    // markers
    for (const m of file.markers) {
      const x = Math.round(xOf(m.frame)) + 0.5;
      if (x < -50 || x > W) continue;
      g.strokeStyle = 'rgba(255, 196, 80, 0.8)';
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(x, RULER);
      g.lineTo(x, H);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#ffc450';
      g.beginPath();
      g.moveTo(x, RULER - 1);
      g.lineTo(x, RULER - 9);
      g.lineTo(x + 6, RULER - 5);
      g.fill();
      g.fillStyle = '#ffd98a';
      g.fillText(m.label, x + 8, RULER - 6);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey, view, size, sel, spectro, chCount, store.version]);

  // ── spectrogram (computed for the columns on screen, when the view settles) ──
  useEffect(() => {
    if (!spectro || !file) return;
    const id = window.setTimeout(() => {
      const W = Math.min(size.w, 1600);
      const H = Math.max(64, Math.round(size.h - RULER));
      const N = 2048;
      const cv = specRef.current ?? (specRef.current = document.createElement('canvas'));
      cv.width = W;
      cv.height = H;
      const g = cv.getContext('2d')!;
      const img = g.createImageData(W, H);
      const re = new Float64Array(N);
      const im = new Float64Array(N);
      const win = new Float64Array(N);
      for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
      const spec = new Float32Array(N / 2);
      const nyq = sr / 2;
      const fMin = 30;
      // row → FFT bin on a log-frequency axis
      const rowBin = new Float32Array(H);
      for (let y = 0; y < H; y++) {
        const t = 1 - y / (H - 1);
        rowBin[y] = (fMin * Math.pow(nyq / fMin, t) / nyq) * (N / 2);
      }
      const colScale = (size.w / W) * view.spp;
      for (let x = 0; x < W; x++) {
        const center = view.start + (x + 0.5) * colScale;
        spectrumDb(file.data, Math.round(center - N / 2), N, re, im, win, spec);
        for (let y = 0; y < H; y++) {
          const b = rowBin[y];
          const b0 = Math.floor(b);
          const v = b0 + 1 < spec.length ? spec[b0] + (spec[b0 + 1] - spec[b0]) * (b - b0) : -120;
          const k = Math.max(0, Math.min(255, Math.round(((v + 100) / 100) * 255)));
          const o = (y * W + x) * 4;
          img.data[o] = SPECTRO_LUT[k * 3];
          img.data[o + 1] = SPECTRO_LUT[k * 3 + 1];
          img.data[o + 2] = SPECTRO_LUT[k * 3 + 2];
          img.data[o + 3] = 255;
        }
      }
      g.putImageData(img, 0, 0);
      setView((v) => ({ ...v })); // redraw the base layer with the new image
    }, 120);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spectro, fileKey, view.start, view.spp, size.w, size.h]);

  // ── overview (whole file) ──
  useEffect(() => {
    const cv = overviewRef.current;
    if (!cv || !file) return;
    const dpr = window.devicePixelRatio || 1;
    const W = size.w;
    const H = 34;
    cv.width = W * dpr;
    cv.height = H * dpr;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0d1016';
    g.fillRect(0, 0, W, H);
    const levels = store.pyramid(file);
    const spp = Math.max(1, n / W);
    const mn = new Float32Array(W);
    const mx = new Float32Array(W);
    const accMin = new Float32Array(W).fill(0);
    const accMax = new Float32Array(W).fill(0);
    for (let c = 0; c < chCount; c++) {
      columnPeaks(file.data.channels[c], levels[c], 0, spp, W, mn, mx);
      for (let x = 0; x < W; x++) {
        accMin[x] = Math.min(accMin[x], mn[x]);
        accMax[x] = Math.max(accMax[x], mx[x]);
      }
    }
    g.fillStyle = '#2a7f6a';
    for (let x = 0; x < W; x++) {
      const y0 = H / 2 - accMax[x] * (H / 2 - 2);
      const y1 = H / 2 - accMin[x] * (H / 2 - 2);
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    const v0 = (view.start / n) * W;
    const v1 = ((view.start + view.spp * size.w) / n) * W;
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(v0, 0, Math.max(2, v1 - v0), H);
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.strokeRect(v0 + 0.5, 0.5, Math.max(2, v1 - v0) - 1, H - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey, view, size.w]);

  // ── overlay: cursor and playhead (redrawn every frame while playing) ──
  const drawOverlay = () => {
    const cv = overRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = size.w;
    const H = size.h;
    if (cv.width !== W * dpr || cv.height !== H * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const cx0 = Math.round(xOf(cursor)) + 0.5;
    g.strokeStyle = '#ffd166';
    g.beginPath();
    g.moveTo(cx0, 0);
    g.lineTo(cx0, H);
    g.stroke();
    const ph = playhead();
    if (ph !== null) {
      const x = Math.round(xOf(ph)) + 0.5;
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, H);
      g.stroke();
      g.lineWidth = 1;
    }
  };
  useEffect(drawOverlay);

  const playhead = (): number | null => {
    const p = playRef.current;
    if (!p || !out.created) return null;
    let pos = p.from + (out.ctx.currentTime - p.t0) * sr;
    if (p.loop) {
      const [a, b] = p.loop;
      if (pos >= b) pos = a + ((pos - a) % (b - a));
    }
    return p.base + pos;
  };

  // meters, spectrum, playhead and auto-scroll while playing
  const specCanvas = useRef<HTMLCanvasElement>(null);
  useFrame(playing && active, () => {
    drawOverlay();
    const gr = graph.current;
    if (gr) {
      meters.current.l?.set(analyserPeakDb(gr.l, gr.scratch));
      meters.current.r?.set(analyserPeakDb(gr.r, gr.scratch));
      drawSpectrum(gr.spec, gr.bins);
    }
    const ph = playhead();
    if (ph !== null && !previewing) {
      const x = xOf(ph);
      if (x > size.w * 0.92 || x < 0) setView((v) => clampView({ ...v, start: ph - size.w * v.spp * 0.1 }));
    }
  });

  const drawSpectrum = (an: AnalyserNode, bins: Float32Array<ArrayBuffer>) => {
    const cv = specCanvas.current;
    if (!cv) return;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== W * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    an.getFloatFrequencyData(bins);
    g.clearRect(0, 0, W, H);
    const nyq = an.context.sampleRate / 2;
    const bars = Math.floor(W / 4);
    for (let i = 0; i < bars; i++) {
      const f0 = 20 * Math.pow(nyq / 20, i / bars);
      const f1 = 20 * Math.pow(nyq / 20, (i + 1) / bars);
      const b0 = Math.floor((f0 / nyq) * bins.length);
      const b1 = Math.max(b0 + 1, Math.floor((f1 / nyq) * bins.length));
      let m = -140;
      for (let b = b0; b < b1 && b < bins.length; b++) m = Math.max(m, bins[b]);
      const h = Math.max(0, Math.min(1, (m + 90) / 90)) * H;
      g.fillStyle = `hsl(${170 - (i / bars) * 140} 70% 55%)`;
      g.fillRect(i * 4, H - h, 3, h);
    }
  };

  // ── playback ──
  function stop() {
    const p = playRef.current;
    if (p) {
      try {
        p.src.stop();
      } catch {
        /* already stopped */
      }
      p.src.disconnect();
    }
    playRef.current = null;
    setPlaying(false);
    setPreviewing(false);
    meters.current.l?.set(-Infinity);
    meters.current.r?.set(-Infinity);
  }
  useEffect(() => () => stop(), []);
  // a tab sent to the background goes quiet
  useEffect(() => {
    if (!active) stop();
  }, [active]);

  const output = (): AudioNode => {
    const ctx = out.ctx;
    if (!graph.current || graph.current.split.context !== ctx) {
      const split = ctx.createChannelSplitter(2);
      const l = ctx.createAnalyser();
      const r = ctx.createAnalyser();
      l.fftSize = r.fftSize = 2048;
      const spec = ctx.createAnalyser();
      spec.fftSize = 4096;
      spec.smoothingTimeConstant = 0.75;
      split.connect(l, 0);
      split.connect(r, 1);
      const bus = ctx.createGain();
      bus.connect(ctx.destination);
      bus.connect(split);
      bus.connect(spec);
      graph.current = { split, l, r, spec, scratch: new Float32Array(2048), bins: new Float32Array(spec.frequencyBinCount) };
      (graph.current as unknown as { bus: GainNode }).bus = bus;
    }
    return (graph.current as unknown as { bus: GainNode }).bus;
  };

  const startBuffer = (buf: AudioBuffer, base: number, from: number, end: number, loopRange: [number, number] | null, preview: boolean) => {
    stop();
    const ctx = out.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (loopRange) {
      src.loop = true;
      src.loopStart = loopRange[0] / buf.sampleRate;
      src.loopEnd = loopRange[1] / buf.sampleRate;
    }
    // mono plays in both speakers
    if (buf.numberOfChannels === 1) {
      const up = ctx.createGain();
      up.channelCount = 2;
      up.channelCountMode = 'explicit';
      src.connect(up).connect(output());
    } else src.connect(output());
    src.start(0, from / buf.sampleRate, loopRange ? undefined : Math.max(0, (end - from) / buf.sampleRate));
    const p: Playing = { src, t0: ctx.currentTime, from, loop: loopRange, base, end };
    src.onended = () => {
      if (playRef.current === p) {
        playRef.current = null;
        setPlaying(false);
        setPreviewing(false);
      }
    };
    playRef.current = p;
    setPlaying(true);
    setPreviewing(preview);
  };

  const play = () => {
    if (!file) return;
    if (playing) {
      const ph = playhead();
      stop();
      if (ph !== null && !previewing) setCursor(Math.round(ph));
      return;
    }
    const hasSel = sel && sel[1] - sel[0] > 0;
    const from = hasSel ? sel![0] : cursor >= n - 1 ? 0 : cursor;
    const end = hasSel ? sel![1] : n;
    startBuffer(store.buffer(file), 0, from, end, loop && hasSel ? [sel![0], sel![1]] : null, false);
  };

  // ── edits ──
  const range = (): [number, number] => (sel && sel[1] > sel[0] ? [sel[0], sel[1]] : [0, n]);

  const snap = (s: number, e: number): [number, number] => {
    if (!file || !snapZero) return [s, e];
    return [s <= 0 ? 0 : nearestZeroCrossing(file.data, s), e >= n ? n : nearestZeroCrossing(file.data, e)];
  };

  const shiftMarkers = (markers: Marker[], s: number, e: number, newLen: number): Marker[] => {
    const delta = newLen - (e - s);
    return markers
      .filter((m) => !(delta < 0 && m.frame > s + newLen && m.frame < e))
      .map((m) => (m.frame >= e ? { ...m, frame: m.frame + delta } : m));
  };

  /** Replaces [s, e) of the active file with `ins` as one undo step. */
  /** `markers`: the markers after this edit, when the edit decides them itself (Trim); otherwise they follow the splice */
  const commit = (label: string, s: number, e: number, ins: AudioData, nextSel?: [number, number] | null, markers?: Marker[]) => {
    if (!file) return;
    stop();
    const sp: MarkedSplice = makeSplice(label, file.data, s, e, ins);
    sp.markersBefore = file.markers;
    const whole = sp.start === 0 && frames(sp.removed) === n && (ins.sampleRate !== file.data.sampleRate || ins.channels.length !== file.data.channels.length);
    file.markers = markers ?? (whole ? file.markers : shiftMarkers(file.markers, s, e, frames(ins)));
    sp.markersAfter = file.markers;
    store.setData(file, file.history.apply(file.data, sp));
    if (nextSel !== undefined) setSel(nextSel);
    setStats(null);
  };

  const run = async (label: string, fn: () => Promise<void> | void) => {
    setBusy(label);
    await new Promise((r) => setTimeout(r, 16));
    try {
      await fn();
    } catch (err) {
      onError(err instanceof Error ? err.message : `${label} failed.`);
    } finally {
      setBusy(null);
    }
  };

  const undo = () => {
    if (!file || !file.history.canUndo) return;
    stop();
    const sp = file.history.peekUndo() as MarkedSplice | null;
    store.setData(file, file.history.undo(file.data));
    if (sp?.markersBefore) file.markers = sp.markersBefore;
    setSel(null);
    store.emit();
  };
  const redo = () => {
    if (!file || !file.history.canRedo) return;
    stop();
    const sp = file.history.peekRedo() as MarkedSplice | null;
    store.setData(file, file.history.redo(file.data));
    if (sp?.markersAfter) file.markers = sp.markersAfter;
    setSel(null);
    store.emit();
  };

  const empty = (len = 0): AudioData => ({ sampleRate: sr, channels: Array.from({ length: chCount }, () => new Float32Array(len)) });

  const copy = () => {
    if (!file || !sel || sel[1] <= sel[0]) return;
    clipboard = slice(file.data, sel[0], sel[1]);
  };
  const cut = () => {
    if (!file || !sel || sel[1] <= sel[0]) return;
    const [s, e] = snap(sel[0], sel[1]);
    clipboard = slice(file.data, s, e);
    commit('Cut', s, e, empty(), null);
    setCursor(s);
  };
  const del = () => {
    if (!file || !sel || sel[1] <= sel[0]) return;
    const [s, e] = snap(sel[0], sel[1]);
    commit('Delete', s, e, empty(), null);
    setCursor(s);
  };
  const clipFor = (): AudioData | null => {
    if (!clipboard || !file) return null;
    let c = clipboard;
    if (c.sampleRate !== sr) c = resample(c, sr);
    return matchChannels(c, chCount);
  };
  const paste = () => {
    const c = clipFor();
    if (!c || !file) return;
    const [s, e] = sel && sel[1] > sel[0] ? snap(sel[0], sel[1]) : [cursor, cursor];
    commit('Paste', s, e, c, [s, s + frames(c)]);
  };
  const pasteMix = () => {
    const c = clipFor();
    if (!c || !file) return;
    const s = sel ? sel[0] : cursor;
    const len = Math.min(frames(c), n - s);
    if (len <= 0) return;
    commit('Mix paste', s, s + len, mixInto(slice(file.data, s, s + len), slice(c, 0, len)), [s, s + len]);
  };
  const trim = () => {
    if (!file || !sel || sel[1] <= sel[0]) return;
    const [s, e] = snap(sel[0], sel[1]);
    // two splices would be two undo steps: one replacement of the whole file instead
    // the markers inside the kept part move with it (and Undo / Redo restore exactly these lists)
    const kept = file.markers.filter((m) => m.frame >= s && m.frame <= e).map((m) => ({ ...m, frame: m.frame - s }));
    commit('Trim to selection', 0, n, slice(file.data, s, e), null, kept);
    setCursor(0);
    setView({ start: 0, spp: Math.max(MIN_SPP, (e - s) / size.w) });
  };
  const rangeOp = (label: string, fn: (a: AudioData) => AudioData) => {
    if (!file) return;
    const [s, e] = range();
    const outSeg = fn(slice(file.data, s, e));
    commit(label, s, e, outSeg, sel ? [s, s + frames(outSeg)] : null);
  };
  const wholeOp = (label: string, fn: (a: AudioData) => AudioData) => {
    if (!file) return;
    commit(label, 0, n, fn(file.data), null);
  };

  const addMarker = () => {
    if (!file) return;
    const at = playing ? Math.round(playhead() ?? cursor) : cursor;
    file.markers = [...file.markers, { frame: at, label: `Marker ${file.markers.length + 1}` }].sort((a, b) => a.frame - b.frame);
    file.dirty = true;
    store.onEdit?.();
    store.emit();
  };

  // ── effects: preview renders a few seconds of the selection and plays them ──
  const previewSeq = useRef(0);
  const renderPreview = async (id: EffectId, params: Record<string, number>, restartAt?: number) => {
    if (!file) return;
    const [s, e] = range();
    const def = effectDef(id);
    // previews are kept short so knob changes are heard quickly
    const len = Math.min(e - s, Math.round(sr * 12));
    const seq = ++previewSeq.current;
    try {
      const piece = await processEffect(id, params, slice(file.data, s, s + len), profile);
      if (seq !== previewSeq.current) return;
      const buf = new AudioBuffer({ numberOfChannels: piece.channels.length, length: Math.max(1, frames(piece)), sampleRate: piece.sampleRate });
      piece.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      const plen = frames(piece);
      const at = restartAt !== undefined ? Math.min(plen - 1, Math.max(0, restartAt)) : 0;
      startBuffer(buf, def.changesLength ? 0 : s, at, plen, [0, plen], true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Preview failed.');
      stop();
    }
  };
  // a parameter change while previewing re-renders and carries on from the same spot
  const effectKey = effect ? JSON.stringify(effect) : '';
  useEffect(() => {
    if (!previewing || !effect) return;
    const p = playRef.current;
    const pos = p ? p.from + ((out.ctx.currentTime - p.t0) * sr) % Math.max(1, (p.loop?.[1] ?? 1) - (p.loop?.[0] ?? 0)) : 0;
    const id = window.setTimeout(() => void renderPreview(effect.id, effect.params, pos), 180);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectKey]);

  const applyEffect = () => {
    if (!file || !effect) return;
    const def = effectDef(effect.id);
    void run(`Applying ${def.label}…`, async () => {
      const [s, e] = range();
      const outSeg = await processEffect(effect.id, effect.params, slice(file.data, s, e), profile);
      commit(def.label, s, e, outSeg, sel ? [s, s + frames(outSeg)] : null);
    });
  };

  const captureNoise = () => {
    if (!file || !sel || sel[1] - sel[0] < sr * 0.1) {
      onError('Select at least a tenth of a second of noise alone (a pause), then Capture noise print.');
      return;
    }
    setProfile(noiseProfile(slice(file.data, sel[0], sel[1])));
  };

  const insertGenerated = () => {
    if (!file || !gen) return;
    const a = gen.shape === 'silence' ? empty(Math.round(gen.seconds * sr)) : matchChannels(generate(gen.shape, sr, 1, gen.seconds, gen.freq, gen.db), chCount);
    const [s, e] = sel && sel[1] > sel[0] ? sel : [cursor, cursor];
    commit(`Generate ${GENERATORS.find((g) => g.id === gen.shape)?.label.toLowerCase()}`, s, e, a, [s, s + frames(a)]);
  };

  const analyze = () => {
    if (!file) return;
    const [s, e] = range();
    const scope = sel && sel[1] > sel[0] ? 'Selection' : 'Whole file';
    const whole = !(sel && sel[1] > sel[0]);
    const key = `${file.id}:${file.rev}`;
    file.analyzing = true;
    store.emit();
    setBusy('Analyzing…');
    analyzeAudio(slice(file.data, s, e), { levels: true, tempo: whole, key: whole })
      .then((r) => {
        if (r.levels) setStats({ fileRev: key, scope, levels: r.levels });
        if (whole) {
          if (r.tempo !== undefined) file.tempo = r.tempo;
          if (r.key !== undefined) file.key = r.key;
        }
      })
      .catch((err) => onError(err instanceof Error ? err.message : 'Analysis failed.'))
      .finally(() => {
        file.analyzing = false;
        setBusy(null);
        store.emit();
      });
  };

  // ── keyboard ──
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea, [role="slider"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    let handled = true;
    if (k === ' ') play();
    else if (mod && k === 'z' && !e.shiftKey) undo();
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
    else if (mod && k === 'a') setSel([0, n]);
    else if (mod && k === 'c') copy();
    else if (mod && k === 'x') cut();
    else if (mod && k === 'v' && e.shiftKey) pasteMix();
    else if (mod && k === 'v') paste();
    else if (mod && k === 't') trim();
    else if (k === 'delete' || k === 'backspace') del();
    else if (k === 'm' && !mod) addMarker();
    else if (k === 'home') {
      setCursor(0);
      setView((v) => clampView({ ...v, start: 0 }));
    } else if (k === 'end') {
      setCursor(n);
      setView((v) => clampView({ ...v, start: n }));
    }
    else if ((k === '=' || k === '+') && !mod) zoom(0.5);
    else if (k === '-' && !mod) zoom(2);
    else if (k === 'escape') setSel(null);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const zoom = (factor: number, aroundX = size.w / 2) => {
    setView((v) => {
      const at = v.start + aroundX * v.spp;
      const spp = v.spp * factor;
      return clampView({ spp, start: at - aroundX * spp });
    });
  };
  const zoomSel = () => {
    if (!sel || sel[1] <= sel[0]) return fitAll();
    const pad = (sel[1] - sel[0]) * 0.05;
    setView(clampView({ start: sel[0] - pad, spp: (sel[1] - sel[0] + 2 * pad) / size.w }));
  };

  // ── pointer: click = cursor, drag = select, Shift = extend, ruler = seek ──
  const drag = useRef<{ anchor: number; moved: boolean; x: number } | null>(null);
  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!file || e.button !== 0) return;
    wrapRef.current?.focus();
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const f = frameAt(x);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.shiftKey) {
      const anchor = sel ? (Math.abs(f - sel[0]) < Math.abs(f - sel[1]) ? sel[1] : sel[0]) : cursor;
      setSel([Math.min(anchor, f), Math.max(anchor, f)]);
      drag.current = { anchor, moved: true, x };
      return;
    }
    drag.current = { anchor: f, moved: false, x };
  };
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (!d.moved && Math.abs(x - d.x) < 3) return;
    d.moved = true;
    const f = frameAt(Math.max(0, Math.min(size.w, x)));
    setSel([Math.min(d.anchor, f), Math.max(d.anchor, f)]);
  };
  const onUp = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const r = e.currentTarget.getBoundingClientRect();
    const f = frameAt(e.clientX - r.left);
    setSel(null);
    setCursor(f);
    if (playing && !previewing && file) startBuffer(store.buffer(file), 0, f, n, null, false);
  };
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoom(e.deltaY > 0 ? 1.25 : 0.8, e.clientX - r.left);
    else setView((v) => clampView({ ...v, start: v.start + (e.deltaX || e.deltaY) * v.spp }));
  };
  // the wheel must not scroll the page while zooming
  useEffect(() => {
    const el = overRef.current;
    if (!el) return;
    const stopScroll = (e: WheelEvent) => e.preventDefault();
    el.addEventListener('wheel', stopScroll, { passive: false });
    return () => el.removeEventListener('wheel', stopScroll);
  }, [!!file]);
  const onOverview = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.buttons !== 1 && e.type !== 'pointerdown') return;
    const r = e.currentTarget.getBoundingClientRect();
    const f = ((e.clientX - r.left) / r.width) * n;
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
    setView((v) => clampView({ ...v, start: f - (size.w * v.spp) / 2 }));
  };

  const selLen = sel ? sel[1] - sel[0] : 0;
  const def = effect ? effectDef(effect.id) : null;
  const groups = useMemo(() => [...new Set(EFFECTS.map((e) => e.group))], []);
  const eqCurve = useMemo(() => {
    if (!effect || effect.id !== 'eq') return null;
    const N = 160;
    const freqs = new Float32Array(N);
    for (let i = 0; i < N; i++) freqs[i] = 20 * Math.pow(1000, i / (N - 1));
    try {
      const r = eqResponse(effect.params, freqs, sr);
      return Array.from(r, (db, i) => `${(i / (N - 1)) * 100},${50 - Math.max(-24, Math.min(24, db)) * 2}`).join(' ');
    } catch {
      return null;
    }
  }, [effect, sr]);

  if (!file) return <div className="ap-empty">Add an audio file to start editing.</div>;

  return (
    <div className="ap-edit" onKeyDown={onKey}>
      <div className="ap-toolbar" role="toolbar" aria-label="Waveform editing">
        <div className="ap-group">
          <button type="button" className={cx('ap-btn', 'ap-play', playing && !previewing && 'is-on')} onClick={play} aria-label={playing && !previewing ? 'Pause' : 'Play'} title="Play / pause (Space): plays from the cursor to the end, or just the selection when there is one. Pausing moves the cursor to where playback stopped">
            {playing && !previewing ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button type="button" className="ap-btn" onClick={stop} aria-label="Stop" title="Stop: ends playback and leaves the cursor where it was (Pause, on the Play button, moves it to where playback stopped)">
            <Square size={14} />
          </button>
          <button type="button" className={cx('ap-btn', loop && 'is-on')} aria-pressed={loop} onClick={() => setLoop((v) => !v)} aria-label="Loop" title="Loop: when on, playing a selection repeats it until you stop. Switch it on before pressing Play; it does nothing without a selection">
            <Repeat size={15} />
          </button>
        </div>
        <div className="ap-clock" title="Cursor time (the yellow line), in minutes:seconds.milliseconds. With a selection, the line below shows its start – end · length">
          <span>{formatClock(cursor / sr)}</span>
          {selLen > 0 && (
            <small>
              {formatClock(sel![0] / sr)} – {formatClock(sel![1] / sr)} · {formatClock(selLen / sr)}
            </small>
          )}
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" disabled={!file.history.canUndo} onClick={undo} aria-label="Undo" title={file.history.undoLabel ? `Undo ${file.history.undoLabel} (Ctrl+Z): takes back your last edit; press again to go further back` : 'Undo (Ctrl+Z): takes back your last edit. Nothing to undo yet'}>
            <Undo2 size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!file.history.canRedo} onClick={redo} aria-label="Redo" title={file.history.redoLabel ? `Redo ${file.history.redoLabel} (Ctrl+Y or Ctrl+Shift+Z): puts back the edit you just undid` : 'Redo (Ctrl+Y or Ctrl+Shift+Z): puts back an edit you undid. Nothing to redo'}>
            <Redo2 size={15} />
          </button>
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" disabled={!selLen} onClick={cut} aria-label="Cut" title={`Cut (Ctrl+X): removes the selection and keeps it on the clipboard to paste elsewhere; the audio after it moves up to close the gap${selLen ? '' : '. Nothing is selected: drag across the waveform first'}`}>
            <Scissors size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selLen} onClick={copy} aria-label="Copy" title={`Copy (Ctrl+C): copies the selection to the clipboard without changing the file. You can paste it into any file in the session${selLen ? '' : '. Nothing is selected: drag across the waveform first'}`}>
            <Copy size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={paste} aria-label="Paste" title="Paste (Ctrl+V): inserts the clipboard at the cursor, pushing the rest later, or replaces the selection with it. The pasted part is then selected">
            <Clipboard size={15} />
          </button>
          <button type="button" className="ap-btn ap-text" onClick={pasteMix} title="Mix paste (Ctrl+Shift+V): mixes the clipboard into the audio from the cursor (or the start of the selection), so you hear both at once. Nothing moves; the file keeps its length">
            Mix
          </button>
          <button type="button" className="ap-btn" disabled={!selLen} onClick={del} aria-label="Delete selection" title={`Delete (Del or Backspace): removes the selection; the audio after it moves up to close the gap. Nothing goes to the clipboard${selLen ? '' : '. Nothing is selected: drag across the waveform first'}`}>
            <Trash2 size={15} />
          </button>
          <button type="button" className="ap-btn" disabled={!selLen} onClick={trim} aria-label="Trim to selection" title={`Trim to selection (Ctrl+T): keeps only the selection and removes everything before and after it${selLen ? '' : '. Nothing is selected: drag across the waveform first'}`}>
            <Crop size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={() => rangeOp('Silence', silence)} aria-label="Silence" title="Silence: replaces the selection with silence, keeping its length (the whole file when nothing is selected)">
            <VolumeX size={15} />
          </button>
        </div>
        <details className="ap-menu">
          <summary className="ap-btn ap-text" title="Process: more one-click edits: reverse, invert polarity, remove DC offset, mono or stereo conversion, swap channels and resampling">
            Process <ChevronDown size={13} />
          </summary>
          <div className="ap-menu-list" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute('open')}>
            <button type="button" onClick={() => rangeOp('Reverse', reverse)} title="Reverse: makes the selection (or the whole file) play backwards">
              <FlipHorizontal2 size={14} /> Reverse
            </button>
            <button type="button" onClick={() => rangeOp('Invert polarity', invert)} title="Invert polarity: flips the wave upside down (selection or whole file). It sounds the same on its own; it matters when it is mixed with another recording of the same sound">
              <ArrowLeftRight size={14} /> Invert polarity
            </button>
            <button type="button" onClick={() => rangeOp('Remove DC offset', removeDc)} title="Remove DC offset: re-centres a wave that sits above or below the centre line, a recorder fault that can cause clicks at edits (selection or whole file)">
              <Activity size={14} /> Remove DC offset
            </button>
            <hr />
            <button type="button" disabled={chCount === 1} onClick={() => wholeOp('Convert to mono', toMono)} title={chCount === 1 ? 'Convert to mono: the file is already mono' : 'Convert to mono: mixes the channels into one (whole file); both speakers then play the same sound'}>
              Convert to mono
            </button>
            <button type="button" disabled={chCount === 2} onClick={() => wholeOp('Convert to stereo', toStereo)} title={chCount === 2 ? 'Convert to stereo: the file is already stereo' : chCount === 1 ? 'Convert to stereo: copies the single channel to the left and right (whole file); it still sounds centred' : 'Convert to stereo: keeps the first two channels and drops the rest (whole file)'}>
              Convert to stereo
            </button>
            <button type="button" disabled={chCount < 2} onClick={() => wholeOp('Swap channels', swapChannels)} title={chCount < 2 ? 'Swap left and right: needs a stereo file' : 'Swap left and right: exchanges the left and right channels (whole file)'}>
              Swap left and right
            </button>
            <hr />
            {[44100, 48000, 88200, 96000].map((r) => (
              <button
                key={r}
                type="button"
                disabled={r === sr}
                onClick={() => void run('Resampling…', () => wholeOp(`Resample to ${r / 1000} kHz`, (a) => resample(a, r)))}
                title={r === sr ? `Resample to ${r / 1000} kHz: the file is already at this sample rate` : `Resample to ${r / 1000} kHz: converts the whole file to ${r} samples per second${r === 44100 ? ' (the CD standard)' : r === 48000 ? ' (the video standard)' : ''}; the pitch and length stay the same`}
              >
                Resample to {r / 1000} kHz
              </button>
            ))}
          </div>
        </details>
        <span className="ap-spacer" />
        <div className="ap-group">
          <button type="button" className={cx('ap-btn', snapZero && 'is-on')} aria-pressed={snapZero} onClick={() => setSnapZero((v) => !v)} aria-label="Snap to zero crossings" title="Snap to zero crossings: when on, Cut, Delete, Trim and Paste over a selection nudge its edges to the nearest point where the wave crosses the centre line, so the edit does not click">
            <Magnet size={15} />
          </button>
          <button type="button" className={cx('ap-btn', spectro && 'is-on')} aria-pressed={spectro} onClick={() => setSpectro((v) => !v)} aria-label="Spectral view" title="Spectral view: shows frequency over time instead of the waveform: low pitches at the bottom, high at the top, brighter is louder. Good for spotting hum, clicks and sibilance (harsh s sounds)">
            <AudioWaveform size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={addMarker} aria-label="Add marker" title="Add marker (M): puts a marker at the cursor, or at the playhead while playing. Markers show as flags on the ruler and are listed in the Markers tab">
            <Bookmark size={15} />
          </button>
        </div>
        <div className="ap-group">
          <button type="button" className="ap-btn" onClick={() => zoom(0.5)} aria-label="Zoom in" title="Zoom in (+, or Ctrl+wheel on the waveform): shows less time across the screen in more detail, down to single samples">
            <ZoomIn size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={() => zoom(2)} aria-label="Zoom out" title="Zoom out (−, or Ctrl+wheel on the waveform): shows more time across the screen, up to the whole file">
            <ZoomOut size={15} />
          </button>
          <button type="button" className="ap-btn" onClick={zoomSel} aria-label="Zoom to selection" title="Zoom to selection: fills the view with the selection, or shows the whole file when nothing is selected">
            <Maximize2 size={15} />
          </button>
        </div>
      </div>

      <div className="ap-edit-body">
        <div className="ap-wave-col">
          <canvas ref={overviewRef} className="ap-overview" style={{ height: 34 }} onPointerDown={onOverview} onPointerMove={onOverview} aria-label="Whole file overview: click to move the view" title="Overview of the whole file: the bright box is the part shown in the waveform below. Click or drag here to move the view" />
          <div className="ap-wave" ref={wrapRef} tabIndex={0} aria-label={`Waveform of ${file.name}`}>
            <canvas ref={baseRef} className="ap-wave-base" style={{ width: size.w, height: size.h }} />
            <canvas
              ref={overRef}
              className="ap-wave-over"
              style={{ width: size.w, height: size.h }}
              title={'Waveform: click to set the cursor (while playing, playback jumps there), drag to select, Shift+click to extend the selection, double-click or Ctrl+A to select everything, Esc to deselect.\nMouse wheel: scroll through time. Ctrl+wheel: zoom in and out.\nRed marks peaks that reach the maximum level (clipping), which sounds distorted.'}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onDoubleClick={() => setSel([0, n])}
              onWheel={onWheel}
            />
            {busy && (
              <div className="ap-busy" role="status">
                <span className="spinner" /> {busy}
              </div>
            )}
          </div>
          <div className="ap-meterbar">
            <div className="ap-meter-pair" title="Playback level of the left (L) and right (R) channels. The thin line holds the latest peak; red means the maximum (0 dB), where the sound can distort">
              <span>L</span>
              <Meter horizontal handle={(h) => (meters.current.l = h)} label="Left level" />
              <span>R</span>
              <Meter horizontal handle={(h) => (meters.current.r = h)} label="Right level" />
            </div>
            <canvas ref={specCanvas} className="ap-spectrum" aria-label="Spectrum analyzer" title="Spectrum: while playing, shows how loud each range of pitches is, bass on the left and treble on the right" />
            <span className="ap-fileinfo" title="This file: sample rate (samples per second), channels, the 32-bit float format it is edited in (edits lose no quality), and its length">
              {sr / 1000} kHz · {chCount === 1 ? 'mono' : chCount === 2 ? 'stereo' : `${chCount} ch`} · 32-bit float · {formatClock(n / sr, 2)}
            </span>
          </div>
        </div>

        <aside className="ap-side">
          <div className="ap-tabs" role="tablist">
            {(['effects', 'analysis', 'markers'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={panel === t}
                className={cx(panel === t && 'is-active')}
                onClick={() => setPanel(t)}
                title={
                  t === 'effects'
                    ? 'Effects: change the sound of the selection or the whole file (level, EQ, dynamics, noise removal, reverb, pitch, tempo), or generate a tone or silence'
                    : t === 'analysis'
                      ? 'Analysis: measure loudness, peaks and clipping, and detect the tempo and key'
                      : 'Markers: named points in the file. Jump to one, rename it or remove it'
                }
              >
                {t === 'effects' ? 'Effects' : t === 'analysis' ? 'Analysis' : `Markers (${file.markers.length})`}
              </button>
            ))}
          </div>

          {panel === 'effects' && !effect && !gen && (
            <div className="ap-fx-list">
              <p className="ap-hint">Effects apply to the selection, or to the whole file when nothing is selected.</p>
              {groups.map((g) => (
                <section key={g}>
                  <h4>{g}</h4>
                  {EFFECTS.filter((e) => e.group === g).map((e) => (
                    <button key={e.id} type="button" className="ap-fx-item" onClick={() => setEffect({ id: e.id, params: defaultParams(e.id) })} title={EFFECT_TIPS[e.id] ?? e.description}>
                      {e.label}
                    </button>
                  ))}
                </section>
              ))}
              <section>
                <h4>Generate</h4>
                <button type="button" className="ap-fx-item" onClick={() => setGen({ shape: 'sine', freq: 440, seconds: 1, db: -12 })} title="Generate: makes a test tone, noise or a stretch of silence and inserts it at the cursor, or in place of the selection">
                  Tone, noise or silence…
                </button>
              </section>
            </div>
          )}

          {panel === 'effects' && effect && def && (
            <div className="ap-fx-edit">
              <button type="button" className="ap-back" title="Back to the list of effects without applying this one (stops the preview)" onClick={() => {
                if (previewing) stop();
                setEffect(null);
              }}>
                ← All effects
              </button>
              <h3>{def.label}</h3>
              <p className="ap-hint">{def.description}</p>
              {eqCurve && (
                <svg className="ap-eq-curve" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="EQ frequency response">
                  <title>EQ curve: how much each frequency is turned up (above the line) or down (below it), from 20 Hz on the left to 20 kHz on the right</title>
                  <line x1="0" y1="50" x2="100" y2="50" />
                  <polyline points={eqCurve} />
                </svg>
              )}
              {def.needsNoiseProfile && (
                <div className="ap-noise">
                  <button type="button" className="ap-btn ap-text" onClick={captureNoise} title="Capture noise print: select at least a tenth of a second of background noise alone (a pause), then press this, so Noise reduction knows what to remove">
                    Capture noise print
                  </button>
                  <span title={profile ? 'A noise print is stored: Noise reduction removes that kind of noise' : 'No noise print yet: select a moment of noise alone and press Capture noise print'}>{profile ? 'Noise print captured' : 'No noise print yet'}</span>
                </div>
              )}
              {def.params.map((p) => (
                <label key={p.key} className="ap-param" title={PARAM_TIPS[`${def.id}.${p.key}`] ?? p.label}>
                  <span>{p.label}</span>
                  {p.options ? (
                    <select value={effect.params[p.key]} onChange={(e) => setEffect({ ...effect, params: { ...effect.params, [p.key]: Number(e.target.value) } })}>
                      {p.options.map((o, i) => <option key={o} value={i}>{o}</option>)}
                    </select>
                  ) : (
                    <>
                      <input
                        type="range"
                        min={p.log ? 0 : p.min}
                        max={p.log ? 1000 : p.max}
                        step={p.log ? 1 : p.step}
                        value={p.log ? logToSlider(effect.params[p.key], p.min, p.max) : effect.params[p.key]}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          const v = p.log ? sliderToLog(raw, p.min, p.max) : raw;
                          setEffect({ ...effect, params: { ...effect.params, [p.key]: v } });
                        }}
                      />
                      <input
                        type="number"
                        className="ap-num"
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        value={Number(effect.params[p.key].toFixed(p.step < 1 ? 2 : 0))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) setEffect({ ...effect, params: { ...effect.params, [p.key]: Math.min(p.max, Math.max(p.min, v)) } });
                        }}
                      />
                      {p.unit && <em>{p.unit}</em>}
                    </>
                  )}
                </label>
              ))}
              {effect.id === 'tempo' && file.tempo && (
                <label className="ap-param" title="Target BPM: type the tempo you want, in beats per minute; the Tempo percentage above is worked out from the detected tempo">
                  <span>Target BPM (now {file.tempo.bpm})</span>
                  <input
                    type="number"
                    className="ap-num"
                    step={0.01}
                    defaultValue={file.tempo.bpm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (v > 0) setEffect({ ...effect, params: { percent: Math.round((v / file.tempo!.bpm) * 10000) / 100 } });
                    }}
                  />
                </label>
              )}
              <div className="ap-fx-actions">
                <button
                  type="button"
                  className={cx('ap-btn', 'ap-text', previewing && 'is-on')}
                  onClick={() => (previewing ? stop() : void renderPreview(effect.id, effect.params))}
                  title={previewing ? 'Stop preview: stops playing the preview; nothing has been changed' : 'Preview: plays up to 12 seconds of the selection (or of the file) with the effect, over and over. Change the settings while it plays to hear the difference; nothing changes until you press Apply'}
                >
                  {previewing ? <Square size={13} /> : <Play size={13} />} {previewing ? 'Stop preview' : 'Preview'}
                </button>
                <button type="button" className="ap-btn ap-text" onClick={() => setEffect({ ...effect, params: defaultParams(effect.id) })} title="Reset: puts all of this effect's settings back to their defaults">
                  Reset
                </button>
                <button type="button" className="ap-btn ap-primary" disabled={!!busy} onClick={applyEffect} title={`Apply: changes the ${selLen ? 'selection' : 'whole file'} with these settings. Undo (Ctrl+Z) takes it back`}>
                  Apply to {selLen ? 'selection' : 'whole file'}
                </button>
              </div>
            </div>
          )}

          {panel === 'effects' && gen && (
            <div className="ap-fx-edit">
              <button type="button" className="ap-back" onClick={() => setGen(null)} title="Back to the list of effects without inserting anything">
                ← All effects
              </button>
              <h3>Generate</h3>
              <p className="ap-hint">Inserts at the cursor, or replaces the selection. Test tones, room tone, gaps.</p>
              <label className="ap-param" title="Signal: Sine is a pure test tone; Square and Sawtooth are buzzy tones, Triangle a softer one; White noise is an even hiss; Pink noise is a softer, deeper hiss; Silence is an empty gap">
                <span>Signal</span>
                <select value={gen.shape} onChange={(e) => setGen({ ...gen, shape: e.target.value as ToneShape | 'silence' })}>
                  {GENERATORS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                </select>
              </label>
              {gen.shape !== 'silence' && !gen.shape.includes('noise') && (
                <label className="ap-param" title="Frequency: the pitch of the tone in hertz (vibrations per second). 440 Hz is the A above middle C; 1000 Hz is a common test tone">
                  <span>Frequency</span>
                  <input type="number" className="ap-num" min={1} max={sr / 2} value={gen.freq} onChange={(e) => setGen({ ...gen, freq: Number(e.target.value) || 440 })} />
                  <em>Hz</em>
                </label>
              )}
              <label className="ap-param" title="Length: how long the generated sound is, in seconds">
                <span>Length</span>
                <input type="number" className="ap-num" min={0.01} max={3600} step={0.1} value={gen.seconds} onChange={(e) => setGen({ ...gen, seconds: Math.max(0.01, Number(e.target.value) || 1) })} />
                <em>s</em>
              </label>
              {gen.shape !== 'silence' && (
                <label className="ap-param" title="Level: how loud it is, in dBFS. 0 is the most a file can hold; every −6 dB halves the level">
                  <span>Level</span>
                  <input type="number" className="ap-num" min={-96} max={0} step={0.5} value={gen.db} onChange={(e) => setGen({ ...gen, db: Math.min(0, Number(e.target.value) || -12) })} />
                  <em>dBFS</em>
                </label>
              )}
              <div className="ap-fx-actions">
                <button type="button" className="ap-btn ap-primary" onClick={insertGenerated} title="Insert: puts the generated sound at the cursor, pushing the rest later, or replaces the selection with it">
                  Insert
                </button>
              </div>
            </div>
          )}

          {panel === 'analysis' && (
            <div className="ap-analysis">
              <button
                type="button"
                className="ap-btn ap-primary"
                disabled={!!file.analyzing}
                onClick={analyze}
                title={selLen ? 'Analyze selection: measures the loudness, peaks, DC offset and clipping of the selection (tempo and key need the whole file: press Esc to deselect first)' : 'Analyze whole file: measures loudness, peaks, DC offset and clipping, and detects the tempo (BPM) and musical key'}
              >
                {file.analyzing ? 'Analyzing…' : `Analyze ${selLen ? 'selection' : 'whole file'}`}
              </button>
              {(file.tempo || file.key) && (
                <dl className="ap-stats">
                  {file.tempo && (
                    <>
                      <dt title="Tempo: the detected speed of the beat, in beats per minute (BPM)">Tempo</dt>
                      <dd>
                        {file.tempo.bpm.toFixed(2)} BPM
                        <span className="ap-inline-btns">
                          <button type="button" onClick={() => ((file.tempo = { ...file.tempo!, bpm: file.tempo!.bpm * 2 }), store.emit())} aria-label="Double the tempo" title="Double the detected tempo: use it when the detected tempo is half the real one (for example 87 for a track at 174)">×2</button>
                          <button type="button" onClick={() => ((file.tempo = { ...file.tempo!, bpm: file.tempo!.bpm / 2 }), store.emit())} aria-label="Halve the tempo" title="Halve the detected tempo: use it when the detected tempo is double the real one (for example 170 for a track at 85)">÷2</button>
                        </span>
                      </dd>
                    </>
                  )}
                  {file.key && (
                    <>
                      <dt title="Key: the detected musical key, then its Camelot and Open Key codes, which DJs use to find tracks that sound good mixed together">Key</dt>
                      <dd>
                        {file.key.name} · <b>{file.key.camelot}</b> · {file.key.openKey}
                      </dd>
                    </>
                  )}
                </dl>
              )}
              {stats && stats.fileRev === `${file.id}:${file.rev}` && (
                <dl className="ap-stats">
                  <dt title="What these figures were measured on: the selection or the whole file. They clear after the next edit">Measured</dt>
                  <dd>{stats.scope}</dd>
                  <dt title="Integrated loudness: how loud it sounds overall, in LUFS, the unit streaming services and broadcasters use. Closer to 0 is louder">Integrated loudness</dt>
                  <dd>{Number.isFinite(stats.levels.lufs) ? `${stats.levels.lufs.toFixed(1)} LUFS` : '—'}</dd>
                  <dt title="Sample peak: the highest single sample, in dBFS. 0 dBFS is the most a file can hold">Sample peak</dt>
                  <dd>{dbText(stats.levels.peakDb)} dBFS</dd>
                  <dt title="True peak: the highest level including the peaks between samples (what a player can actually output), in dBTP. Shown as a warning above −1 dBTP">True peak</dt>
                  <dd className={stats.levels.truePeakDb > -1 ? 'is-warn' : ''}>{dbText(stats.levels.truePeakDb)} dBTP</dd>
                  <dt title="RMS: the average level, in dBFS: a rough guide to how loud it sounds">RMS</dt>
                  <dd>{dbText(stats.levels.rmsDb)} dBFS</dd>
                  <dt title="DC offset: how far the wave sits off the centre line, as a percentage of full scale. Fix it with Process ▸ Remove DC offset">DC offset</dt>
                  <dd>{stats.levels.dcOffsetPct.toFixed(3)} %</dd>
                  <dt title="Clipping: places where the wave is stuck at the maximum for 3 or more samples in a row, which sounds like crackle or harsh distortion">Clipping</dt>
                  <dd className={stats.levels.clippedRuns ? 'is-warn' : ''}>{stats.levels.clippedRuns ? `${stats.levels.clippedRuns} places` : 'None'}</dd>
                </dl>
              )}
              <p className="ap-hint">
                Streaming targets: −14 LUFS and −1 dBTP (Spotify, YouTube), −16 LUFS (Apple Music, podcasts), −23 LUFS (EBU R128 broadcast). Use Normalize ▸ Loudness, then Limiter with a −1 dB ceiling.
              </p>
            </div>
          )}

          {panel === 'markers' && (
            <div className="ap-markers">
              <button type="button" className="ap-btn ap-text" onClick={addMarker} title="Add marker (M): puts a marker at the cursor, or at the playhead while playing">
                <Bookmark size={13} /> Add at cursor (M)
              </button>
              {file.markers.length === 0 && <p className="ap-hint">Markers are saved in WAV files as cue points, which DAWs and DJ software read.</p>}
              <ul>
                {file.markers.map((m, i) => (
                  <li key={`${m.frame}-${i}`}>
                    <button type="button" className="ap-marker-time" title="Go to this marker: moves the cursor here and scrolls the waveform to show it" onClick={() => {
                      setCursor(m.frame);
                      setView((v) => clampView({ ...v, start: m.frame - (size.w * v.spp) / 3 }));
                    }}>
                      {formatClock(m.frame / sr)}
                    </button>
                    <input
                      value={m.label}
                      aria-label="Marker name"
                      title="Marker name: type to rename it. Names are saved with the markers in WAV files"
                      onChange={(e) => {
                        file.markers = file.markers.map((x, j) => (j === i ? { ...x, label: e.target.value } : x));
                        file.dirty = true;
                        store.emit();
                      }}
                    />
                    <button type="button" className="ap-icon" aria-label="Remove marker" title="Remove this marker (the audio is not changed)" onClick={() => {
                      file.markers = file.markers.filter((_, j) => j !== i);
                      file.dirty = true;
                      store.emit();
                    }}>
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

const logToSlider = (v: number, min: number, max: number) => {
  const lo = Math.max(1, min);
  if (v <= lo) return 0;
  return Math.round((Math.log(v / lo) / Math.log(max / lo)) * 1000);
};
const sliderToLog = (s: number, min: number, max: number) => {
  const lo = Math.max(1, min);
  if (s <= 0) return min;
  return Math.round(lo * Math.pow(max / lo, s / 1000));
};

export type { AudioFile };
