/**
 * Web MIDI access and message parsing for the controller mapping system. The registry in
 * bindings.ts only talks to the small MidiBackend interface, so tests feed it fake messages.
 * No SysEx is ever requested.
 */

export type MidiMessageType = 'noteon' | 'noteoff' | 'cc' | 'pitchbend';

export interface MidiMessage {
  type: MidiMessageType;
  /** 0-15 */
  channel: number;
  /** note number or CC number (0 for pitch bend) */
  number: number;
  /** velocity / CC value 0-127; pitch bend 0-16383 (8192 = centre) */
  value: number;
  /** name of the input the message came from */
  device: string;
}

export interface MidiState {
  /** the browser engine offers Web MIDI at all */
  available: boolean;
  /** access was requested (successfully or not) */
  started: boolean;
  /** names of the connected inputs */
  inputs: string[];
  /** names of the connected outputs (for LED feedback) */
  outputs: string[];
  error?: string;
}

export interface MidiBackend {
  /** asks for access once; never rejects (the reason is in state().error) */
  start(): Promise<void>;
  state(): MidiState;
  onMessage(fn: (m: MidiMessage) => void): () => void;
  /** a controller was plugged in or removed */
  onChange(fn: () => void): () => void;
  /** sends raw bytes to the output with the same name as the input (ignored when there is none) */
  send(device: string, bytes: number[]): void;
}

/** Windows adds a port prefix ("2- DDJ-400") that changes when a controller moves to another socket. */
export function normDevice(name?: string): string {
  return name ? name.replace(/^\d+\s*-\s*/, '').trim().toLowerCase() : '';
}

/** Parses the raw bytes of one MIDI message; null for anything we do not map (clock, sysex, aftertouch...). */
export function parseMidiMessage(data: ArrayLike<number>, device = ''): MidiMessage | null {
  if (!data || data.length < 2) return null;
  const status = data[0];
  if (status < 0x80 || status >= 0xf0) return null;
  const channel = status & 0x0f;
  const d1 = data[1] & 0x7f;
  const d2 = data.length > 2 ? data[2] & 0x7f : 0;
  switch (status & 0xf0) {
    case 0x90:
      return { type: d2 > 0 ? 'noteon' : 'noteoff', channel, number: d1, value: d2, device };
    case 0x80:
      return { type: 'noteoff', channel, number: d1, value: d2, device };
    case 0xb0:
      return { type: 'cc', channel, number: d1, value: d2, device };
    case 0xe0:
      return data.length > 2 ? { type: 'pitchbend', channel, number: 0, value: (d2 << 7) | d1, device } : null;
    default:
      return null;
  }
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Note names with middle C (60) called C3, like Ableton and most DJ software. */
export function noteName(n: number): string {
  return `${NOTES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 2}`;
}

interface RawPort {
  id: string;
  name?: string | null;
  state?: string;
  onmidimessage?: ((e: { data: Uint8Array | null }) => void) | null;
  send?: (bytes: number[]) => void;
}
interface RawAccess {
  inputs: { values(): Iterable<RawPort> };
  outputs: { values(): Iterable<RawPort> };
  onstatechange: (() => void) | null;
}

export function webMidiAvailable(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess === 'function';
}

/** The real thing: navigator.requestMIDIAccess without SysEx, with hot-plugging. */
export function createWebMidiBackend(): MidiBackend {
  let access: RawAccess | null = null;
  let started = false;
  let error: string | undefined;
  const msgFns = new Set<(m: MidiMessage) => void>();
  const changeFns = new Set<() => void>();

  const live = (it: Iterable<RawPort>) => [...it].filter((p) => p.state !== 'disconnected');
  const attach = () => {
    if (!access) return;
    for (const input of live(access.inputs.values())) {
      const name = input.name || 'MIDI input';
      input.onmidimessage = (ev) => {
        const m = ev.data ? parseMidiMessage(ev.data, name) : null;
        if (m) for (const f of [...msgFns]) f(m);
      };
    }
  };
  const names = (it: Iterable<RawPort>) => [...new Set(live(it).map((p) => p.name || 'MIDI device'))];

  return {
    async start() {
      if (started) return;
      started = true;
      if (!webMidiAvailable()) {
        error = 'This version of the app cannot use MIDI.';
        return;
      }
      try {
        access = (await (navigator as unknown as { requestMIDIAccess(o: { sysex: boolean }): Promise<RawAccess> }).requestMIDIAccess({ sysex: false })) as RawAccess;
        access.onstatechange = () => {
          attach();
          for (const f of [...changeFns]) f();
        };
        attach();
      } catch (e) {
        error = e instanceof Error && e.name === 'SecurityError' ? 'MIDI access was blocked.' : `MIDI could not start: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
    state() {
      return {
        available: webMidiAvailable(),
        started,
        inputs: access ? names(access.inputs.values()) : [],
        outputs: access ? names(access.outputs.values()) : [],
        error,
      };
    },
    onMessage(fn) {
      msgFns.add(fn);
      return () => void msgFns.delete(fn);
    },
    onChange(fn) {
      changeFns.add(fn);
      return () => void changeFns.delete(fn);
    },
    send(device, bytes) {
      if (!access) return;
      const want = normDevice(device);
      const out = live(access.outputs.values()).find((p) => p.name === device) ?? live(access.outputs.values()).find((p) => normDevice(p.name ?? '') === want);
      try {
        out?.send?.(bytes);
      } catch {
        /* a controller that was just unplugged */
      }
    },
  };
}
