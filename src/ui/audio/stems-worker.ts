/// <reference lib="webworker" />
/**
 * Splits a track into stems off the main thread (a 4-minute track takes several seconds), sending
 * each chunk back as soon as it is ready so a deck can use the start of the track meanwhile. One
 * job per worker: the client starts a fresh worker per job, so cancelling is terminating it.
 */
import { separate, type StemChunk } from '../../core/audio/stems';

export interface StemRequest {
  L: Float32Array;
  R: Float32Array;
  sampleRate: number;
}

export type StemMessage = { type: 'chunk'; chunk: StemChunk } | { type: 'progress'; fraction: number } | { type: 'done' } | { type: 'error'; error: string };

const post = (m: StemMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<StemRequest>) => {
  const { L, R, sampleRate } = e.data;
  try {
    separate(
      L,
      R,
      sampleRate,
      (chunk) => post({ type: 'chunk', chunk }, chunk.data.map((d) => d.buffer) as Transferable[]),
      (fraction) => post({ type: 'progress', fraction }),
    );
    post({ type: 'done' });
  } catch (err) {
    post({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
