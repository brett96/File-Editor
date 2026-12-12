/** Main-thread side of the stem worker: a fresh worker per job, so cancelling one is terminating it. */
import type { StemChunk } from '../../core/audio/stems';
import type { StemMessage, StemRequest } from './stems-worker';

export interface StemJob {
  cancel(): void;
  done: Promise<void>;
}

/** Takes ownership of L and R (their buffers are transferred to a worker). Chunks arrive in order; `done` resolves after the last chunk (rejects on error; a cancelled job's promise resolves and no more chunks are delivered). */
export function separateStems(L: Float32Array, R: Float32Array, sampleRate: number, onChunk: (c: StemChunk) => void, onProgress?: (fraction: number) => void): StemJob {
  const worker = new Worker(new URL('./stems-worker.ts', import.meta.url), { type: 'module' });
  let settled = false;
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const done = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const finish = (err?: Error) => {
    if (settled) return;
    settled = true;
    worker.terminate();
    if (err) reject(err);
    else resolve();
  };
  worker.onmessage = (e: MessageEvent<StemMessage>) => {
    if (settled) return;
    const m = e.data;
    try {
      if (m.type === 'chunk') onChunk(m.chunk);
      else if (m.type === 'progress') onProgress?.(m.fraction);
      else if (m.type === 'done') finish();
      else finish(new Error(m.error));
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)));
    }
  };
  worker.onerror = () => finish(new Error('The stem separator stopped.'));
  // mono passes the same array twice, and a buffer can only be transferred once
  worker.postMessage({ L, R, sampleRate } satisfies StemRequest, [...new Set([L.buffer, R.buffer])] as Transferable[]);
  return { cancel: () => finish(), done };
}
