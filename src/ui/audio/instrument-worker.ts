/// <reference lib="webworker" />
/**
 * Renders note clips off the main thread: a long clip from a MIDI file can take a second or more
 * to synthesize, and the arrangement, the piano roll and playback keep moving meanwhile.
 */
import { renderNotes, type RenderJob } from '../../core/audio/notes';

export interface InstrumentRequest {
  id: number;
  job: RenderJob;
}

self.onmessage = (e: MessageEvent<InstrumentRequest>) => {
  const { id, job } = e.data;
  try {
    const channels = renderNotes(job.inst, job.notes, job.bpm, job.sr, { beat0: job.beat0 });
    const transfer = [...new Set(channels.map((c) => c.buffer))] as Transferable[];
    (self as unknown as Worker).postMessage({ id, ok: true, channels }, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
