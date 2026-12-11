/**
 * Main-thread side of the synth worker. One job runs at a time; a job given a key replaces an
 * older one of the same key still waiting, and a finished job whose key has a newer one queued
 * resolves null — so a knob being turned renders what it ends on, not every value it passed.
 */
import type { AudioData } from '../../core/studio/dsp';
import type { SynthJob, SynthRequest } from './synth-worker';

interface Job {
  id: number;
  key: string | null;
  job: SynthJob;
  resolve: (d: AudioData | null) => void;
  reject: (e: Error) => void;
}

let worker: Worker | null = null;
let seq = 1;
const queue: Job[] = [];
let running: Job | null = null;

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./synth-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; data?: AudioData; error?: string }>) => {
      const j = running;
      running = null;
      if (j && j.id === e.data.id) {
        if (!e.data.ok) j.reject(new Error(e.data.error ?? 'The sound could not be made.'));
        else if (j.key && queue.some((q) => q.key === j.key)) j.resolve(null);
        else j.resolve(e.data.data!);
      }
      pump();
    };
    worker.onerror = () => {
      const lost = [...(running ? [running] : []), ...queue.splice(0)];
      running = null;
      for (const j of lost) j.reject(new Error('The sound engine stopped.'));
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

function pump() {
  if (running || !queue.length) return;
  running = queue.shift()!;
  getWorker().postMessage({ id: running.id, job: running.job } satisfies SynthRequest);
}

export function synthRender(job: SynthJob, key: string | null = null): Promise<AudioData | null> {
  return new Promise((resolve, reject) => {
    if (key) {
      const i = queue.findIndex((j) => j.key === key);
      if (i >= 0) queue.splice(i, 1)[0].resolve(null);
    }
    queue.push({ id: seq++, key, job, resolve, reject });
    pump();
  });
}

/** Repeats a loop `times` times (it loops seamlessly, so the copy does too). */
export function tile(a: AudioData, times: number): AudioData {
  const k = Math.max(1, Math.round(times));
  if (k === 1) return { sampleRate: a.sampleRate, channels: a.channels.map((c) => c.slice()) };
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c) => {
      const out = new Float32Array(c.length * k);
      for (let i = 0; i < k; i++) out.set(c, i * c.length);
      return out;
    }),
  };
}
