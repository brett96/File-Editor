/// <reference lib="webworker" />
/**
 * Runs track analysis off the main thread: tempo, key, level statistics, the
 * frequency-coloured waveform and the beat grid (every beat, for live drummers and tempo changes). A 10-minute track takes a second or two; the DJ decks and the
 * waveform keep moving meanwhile.
 */
import { bandWaveform, detectKey, detectTempo, levelStats } from '../../core/audio/analysis';
import { trackBeats } from '../../core/audio/beatgrid';
import type { AudioData } from '../../core/studio/dsp';

export interface AnalysisRequest {
  id: number;
  data: AudioData;
  want: { tempo?: boolean; key?: boolean; levels?: boolean; bands?: boolean; beats?: boolean };
  bpmRange?: [number, number];
}

self.onmessage = (e: MessageEvent<AnalysisRequest>) => {
  const { id, data, want, bpmRange } = e.data;
  try {
    const result = {
      tempo: want.tempo ? detectTempo(data, bpmRange?.[0], bpmRange?.[1]) : undefined,
      key: want.key ? detectKey(data) : undefined,
      levels: want.levels ? levelStats(data) : undefined,
      bands: want.bands ? bandWaveform(data) : undefined,
      beats: want.beats ? trackBeats(data, bpmRange ? { minBpm: bpmRange[0], maxBpm: bpmRange[1] } : {}) : undefined,
    };
    const transfer = result.bands ? [result.bands.data.buffer] : [];
    (self as unknown as Worker).postMessage({ id, ok: true, result }, transfer as Transferable[]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
