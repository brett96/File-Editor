/**
 * Writes edited audio to a file: WAV by our own writer (16 / 24-bit dithered, 32-bit float,
 * markers as cue points), every other format through Mediabunny (WebCodecs, with WASM
 * encoders for MP3 / FLAC / AAC where the browser has none). Browser only.
 */
import { CONTAINERS, type ContainerFormat } from '../media/media-formats';
import { ensureExtraEncoders, mediabunny, outputFormat } from '../media/video-engine';
import { dataToBuffer } from '../studio/audio';
import { frames, type AudioData } from '../studio/dsp';
import { resample } from './stretch';
import { encodeWavPro, type Marker, type WavDepth } from './wav';

export const AUDIO_EXPORT_FORMATS: ContainerFormat[] = ['wav', 'flac', 'mp3', 'm4a', 'aac', 'ogg', 'opus'];

export interface AudioExportOptions {
  container: ContainerFormat;
  /** WAV only */
  depth?: WavDepth;
  dither?: boolean;
  /** lossy formats, kbit/s */
  kbps?: number;
  /** convert to this rate first (null: keep) */
  sampleRate?: number | null;
  markers?: Marker[];
}

/** Rates each lossy encoder takes; anything else is resampled to the nearest of them. */
const CODEC_RATES: Partial<Record<ContainerFormat, number[]>> = {
  mp3: [32000, 44100, 48000],
  m4a: [44100, 48000],
  aac: [44100, 48000],
  ogg: [48000],
  opus: [48000],
};

export async function exportAudioData(a: AudioData, o: AudioExportOptions, onProgress?: (f: number) => void): Promise<Uint8Array> {
  let data = a;
  if (o.sampleRate && o.sampleRate !== data.sampleRate) data = resample(data, o.sampleRate);
  if (o.container === 'wav') {
    const scale = data.sampleRate / a.sampleRate;
    return encodeWavPro(data, { depth: o.depth ?? 24, dither: o.dither, markers: o.markers?.map((m) => ({ ...m, frame: Math.round(m.frame * scale) })) });
  }
  const rates = CODEC_RATES[o.container];
  if (rates && !rates.includes(data.sampleRate)) {
    const to = rates.reduce((best, r) => (Math.abs(r - data.sampleRate) < Math.abs(best - data.sampleRate) ? r : best), rates[rates.length - 1]);
    data = resample(data, to);
  }
  // lossy and FLAC encoders take mono or stereo
  if (data.channels.length > 2) data = { sampleRate: data.sampleRate, channels: data.channels.slice(0, 2) };
  const mb = await mediabunny();
  await ensureExtraEncoders(mb);
  const info = CONTAINERS[o.container];
  const codec = await mb.getFirstEncodableAudioCodec(info.audioCodecs as never, { numberOfChannels: data.channels.length, sampleRate: data.sampleRate });
  if (!codec) throw new Error(`No ${info.label} encoder is available here.`);
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: outputFormat(mb, o.container), target });
  const lossless = codec === 'flac' || codec.startsWith('pcm');
  const source = new mb.AudioBufferSource(lossless ? { codec } : { codec, bitrate: (o.kbps ?? 256) * 1000 });
  output.addAudioTrack(source);
  await output.start();
  try {
    const n = frames(data);
    const chunk = data.sampleRate; // one second at a time
    for (let s = 0; s < n; s += chunk) {
      const e = Math.min(n, s + chunk);
      await source.add(dataToBuffer({ sampleRate: data.sampleRate, channels: data.channels.map((c) => c.subarray(s, e)) }));
      onProgress?.(e / n);
    }
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  }
  if (!target.buffer) throw new Error('The encoder produced no data.');
  return new Uint8Array(target.buffer);
}
