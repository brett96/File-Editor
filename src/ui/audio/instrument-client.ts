/**
 * Main-thread side of the instrument worker. Clips render one at a time; a clip edited again
 * before its render has started replaces its waiting request (the old one resolves null), so a
 * burst of edits renders what they end on, not every step on the way. Where workers cannot run,
 * clips render here instead (a moment later, so the edit that asked for it finishes first).
 */
import { renderNotes, type RenderJob } from '../../core/audio/notes';

interface Pending {
  id: number;
  /** which clip it is for: a newer request for the same clip replaces a waiting one */
  slot: string;
  job: RenderJob;
  resolve: (channels: Float32Array[] | null) => void;
  reject: (e: Error) => void;
}

let worker: Worker | null = null;
let noWorker = false;
let seq = 1;
const queue: Pending[] = [];
let running: Pending | null = null;

function getWorker(): Worker | null {
  if (noWorker) return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./instrument-worker.ts', import.meta.url), { type: 'module' });
    } catch {
      noWorker = true;
      return null;
    }
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; channels?: Float32Array[]; error?: string }>) => {
      const j = running;
      running = null;
      if (j && j.id === e.data.id) {
        if (e.data.ok) j.resolve(e.data.channels!);
        else j.reject(new Error(e.data.error ?? 'The notes could not be rendered.'));
      }
      pump();
    };
    worker.onerror = () => {
      // the worker failed to load or crashed: render on this thread from now on, starting with the job it lost
      const lost = running;
      running = null;
      worker?.terminate();
      worker = null;
      noWorker = true;
      if (lost) queue.unshift(lost);
      pump();
    };
  }
  return worker;
}

function pump() {
  if (running || !queue.length) return;
  const j = queue.shift()!;
  running = j;
  const w = getWorker();
  if (w) {
    w.postMessage({ id: j.id, job: j.job });
    return;
  }
  setTimeout(() => {
    try {
      j.resolve(renderNotes(j.job.inst, j.job.notes, j.job.bpm, j.job.sr, { beat0: j.job.beat0 }));
    } catch (err) {
      j.reject(err instanceof Error ? err : new Error(String(err)));
    }
    running = null;
    pump();
  }, 0);
}

/** Renders a clip's notes to stereo channels; resolves null if a newer request for the same clip replaced it first. */
export function renderClip(slot: string, job: RenderJob): Promise<Float32Array[] | null> {
  return new Promise((resolve, reject) => {
    const i = queue.findIndex((q) => q.slot === slot);
    if (i >= 0) queue.splice(i, 1)[0].resolve(null);
    queue.push({ id: seq++, slot, job, resolve, reject });
    pump();
  });
}

/** How many renders are waiting or running (for a "Rendering…" note). */
export const rendersPending = () => queue.length + (running ? 1 : 0);
