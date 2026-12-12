/// <reference lib="webworker" />
/**
 * Renders beats and library sounds off the main thread (a 4-bar beat or a long pad with reverb
 * takes a few hundred milliseconds), so knobs, decks and waveforms keep moving meanwhile.
 */
import { renderBeatLoop, type BeatPattern } from '../../core/audio/beats';
import { renderSound, soundById, type SoundSettings } from '../../core/audio/sounds';

export type SynthJob =
  | { kind: 'beat'; pattern: BeatPattern; sr: number }
  | { kind: 'sound'; soundId: string; settings: SoundSettings; sr: number };

export interface SynthRequest {
  id: number;
  job: SynthJob;
}

self.onmessage = (e: MessageEvent<SynthRequest>) => {
  const { id, job } = e.data;
  try {
    let channels: Float32Array[];
    // a sound that can be held (air horn, siren): the part that loops while its pad is down
    let sustain: { start: number; end: number } | undefined;
    if (job.kind === 'beat') channels = renderBeatLoop(job.pattern, job.sr);
    else {
      const def = soundById(job.soundId);
      if (!def) throw new Error(`There is no sound called ${job.soundId}.`);
      const r = renderSound(def, job.settings, job.sr);
      channels = r.channels;
      sustain = r.sustain;
    }
    const transfer = [...new Set(channels.map((c) => c.buffer))] as Transferable[];
    (self as unknown as Worker).postMessage({ id, ok: true, data: { sampleRate: job.sr, channels, sustain } }, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
