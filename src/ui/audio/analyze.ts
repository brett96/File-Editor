/** Main-thread side of the analysis worker (one worker, requests queued by id). */
import type { KeyResult, LevelStats, TempoResult } from '../../core/audio/analysis';
import type { BeatGrid } from '../../core/audio/beatgrid';
import type { AudioData } from '../../core/studio/dsp';
import type { AnalysisRequest } from './analysis-worker';

export interface AnalysisResult {
  tempo?: TempoResult | null;
  key?: KeyResult | null;
  levels?: LevelStats;
  bands?: { data: Float32Array; buckets: number; bucketSec: number };
  /** every beat (null: no steady beat found) */
  beats?: BeatGrid | null;
}

let worker: Worker | null = null;
let seq = 1;
const waiting = new Map<number, { resolve: (r: AnalysisResult) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./analysis-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: AnalysisResult; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.ok) w.resolve(e.data.result!);
      else w.reject(new Error(e.data.error ?? 'Analysis failed.'));
    };
    worker.onerror = () => {
      for (const w of waiting.values()) w.reject(new Error('The analysis worker stopped.'));
      waiting.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/** Analyzes a copy of the audio in the worker (the editor keeps editing its own). */
export function analyzeAudio(data: AudioData, want: AnalysisRequest['want'], bpmRange?: [number, number]): Promise<AnalysisResult> {
  const id = seq++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ id, data, want, bpmRange } satisfies AnalysisRequest);
  });
}
