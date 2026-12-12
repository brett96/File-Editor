/**
 * Standard MIDI Files (.mid): a parser for format 0 (one track holding every channel), format 1
 * (several tracks played together) and format 2 files, and the step that turns them into parts:
 * one per track and channel, with its notes in beats and a built-in instrument to play them.
 *
 * Lenient where real files are sloppy: running status survives meta events, a note-on with
 * velocity 0 is a note-off, a note never released ends with its track, and a truncated file
 * gives what could be read rather than nothing.
 */
import type { InstrumentId, MtNote } from './notes';

export interface MidiNote {
  pitch: number;
  /** start, ticks from the beginning */
  tick: number;
  /** length, ticks */
  ticks: number;
  velocity: number;
  /** 0 … 15 (9 is General MIDI drums, shown as channel 10) */
  channel: number;
}

export interface MidiTrack {
  name: string;
  notes: MidiNote[];
  /** the first program (General MIDI instrument) chosen on each channel */
  programs: Record<number, number>;
  /** the track's last event, ticks */
  endTick: number;
}

export interface MidiFile {
  format: number;
  /** ticks per quarter note (one beat) */
  ppq: number;
  tracks: MidiTrack[];
  /** tempo changes in tick order (any track); empty when the file sets none (120 BPM) */
  tempos: { tick: number; bpm: number }[];
  /** the first time signature, if the file has one */
  timeSignature: { num: number; den: number } | null;
}

const latin1 = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join('');

function text(b: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return latin1(b);
  }
}

export function parseMidi(data: Uint8Array): MidiFile {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 14 || latin1(data.subarray(0, 4)) !== 'MThd') throw new Error('This is not a MIDI file: it does not start with a MIDI header.');
  const hlen = view.getUint32(4);
  if (hlen < 6) throw new Error('This MIDI file has a damaged header.');
  const format = view.getUint16(8);
  const ntrks = view.getUint16(10);
  const division = view.getUint16(12);
  let ppq: number;
  let smpte = false;
  if (division & 0x8000) {
    // timed in frames rather than beats: read it as if at 120 BPM (two beats a second)
    const fps = 256 - (division >> 8);
    ppq = Math.max(1, (fps * (division & 0xff)) / 2);
    smpte = true;
  } else ppq = division || 96;
  const tempos: { tick: number; bpm: number }[] = [];
  const sig = { value: null as MidiFile['timeSignature'] };
  const tracks: MidiTrack[] = [];
  let p = 8 + hlen;
  while (p + 8 <= data.length && tracks.length < Math.max(1, ntrks)) {
    const id = latin1(data.subarray(p, p + 4));
    const len = view.getUint32(p + 4);
    const start = p + 8;
    const end = Math.min(data.length, start + len);
    if (id === 'MTrk') tracks.push(parseTrack(data, start, end, tempos, sig));
    p = end;
  }
  if (!tracks.length) throw new Error('This MIDI file has no tracks.');
  tempos.sort((a, b) => a.tick - b.tick);
  return { format, ppq, tracks, tempos: smpte ? [] : tempos, timeSignature: sig.value };
}

function parseTrack(d: Uint8Array, start: number, end: number, tempos: MidiFile['tempos'], sig: { value: MidiFile['timeSignature'] }): MidiTrack {
  let p = start;
  let tick = 0;
  let status = 0;
  let name = '';
  const programs: Record<number, number> = {};
  const notes: MidiNote[] = [];
  /** note-ons waiting for their note-off, per channel and pitch, oldest first */
  const open = new Map<number, { tick: number; velocity: number }[]>();
  const vlq = () => {
    let v = 0;
    for (let k = 0; k < 4 && p < end; k++) {
      const b = d[p++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  };
  const close = (ch: number, pitch: number, at: number) => {
    const q = open.get(ch * 128 + pitch);
    const o = q?.shift();
    if (o) notes.push({ pitch, channel: ch, tick: o.tick, ticks: at - o.tick, velocity: o.velocity });
  };
  while (p < end) {
    tick += vlq();
    if (p >= end) break;
    let b = d[p];
    if (b & 0x80) {
      p++;
      // meta and system exclusive events leave the running status alone (strictly they cancel it,
      // but files that rely on it surviving them are common, and nothing valid is misread this way)
      if (b < 0xf0) status = b;
    } else if (status) b = status;
    else {
      p++; // a stray data byte with no status to run on
      continue;
    }
    if (b === 0xff) {
      const type = d[p++];
      const len = vlq();
      const body = d.subarray(p, Math.min(end, p + len));
      p += len;
      if (type === 0x2f) break;
      if (type === 0x03 && !name) name = text(body).replace(/\0/g, '').trim();
      else if (type === 0x51 && body.length >= 3) {
        const us = (body[0] << 16) | (body[1] << 8) | body[2];
        if (us > 0) tempos.push({ tick, bpm: 60e6 / us });
      } else if (type === 0x58 && body.length >= 2 && !sig.value) sig.value = { num: body[0], den: Math.pow(2, body[1]) };
      continue;
    }
    if (b === 0xf0 || b === 0xf7) {
      // (read the length first: vlq() moves p past it)
      const len = vlq();
      p += len;
      continue;
    }
    if (b > 0xf0) {
      // system common messages do not belong in a file; skip their data bytes
      p += b === 0xf2 ? 2 : b === 0xf1 || b === 0xf3 ? 1 : 0;
      continue;
    }
    const type = b & 0xf0;
    const ch = b & 0x0f;
    const d1 = (d[p++] ?? 0) & 0x7f;
    if (type === 0xc0 || type === 0xd0) {
      if (type === 0xc0 && programs[ch] === undefined) programs[ch] = d1;
      continue;
    }
    const d2 = (d[p++] ?? 0) & 0x7f;
    if (type === 0x90 && d2 > 0) {
      const key = ch * 128 + d1;
      const q = open.get(key);
      if (q) q.push({ tick, velocity: d2 });
      else open.set(key, [{ tick, velocity: d2 }]);
    } else if (type === 0x80 || type === 0x90) close(ch, d1, tick);
  }
  // notes never released end with their track
  for (const [key, q] of open) for (const o of q) notes.push({ pitch: key % 128, channel: Math.floor(key / 128), tick: o.tick, ticks: Math.max(0, tick - o.tick), velocity: o.velocity });
  notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  return { name, notes, programs, endTick: tick };
}

/** The file's tempo: its first tempo (120 BPM if it sets none), within the session's 30 … 300 BPM. */
export function midiTempo(m: MidiFile): number {
  const bpm = m.tempos[0]?.bpm ?? 120;
  return Math.round(Math.max(30, Math.min(300, bpm)) * 100) / 100;
}

/** General MIDI's sixteen instrument families (programs 0–7 are pianos, 32–39 basses …). */
export const GM_FAMILIES = ['Piano', 'Chromatic percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth effects', 'Ethnic', 'Percussive', 'Sound effects'];
const FAMILY_INSTRUMENT: InstrumentId[] = ['pluck', 'pluck', 'pad', 'pluck', 'sub', 'pad', 'pad', 'lead', 'lead', 'lead', 'lead', 'pad', 'pad', 'pluck', 'pluck', 'pluck'];

/**
 * Which built-in instrument should play a part: channel 10 is always drums; then the track's
 * name ("Wobble", "Bass", "Pad" …); then its General MIDI program; then how low it sits.
 */
export function guessInstrument(name: string, program: number | null, channel: number, notes: { pitch: number }[]): InstrumentId {
  if (channel === 9) return 'drums';
  const n = name.toLowerCase();
  if (/wob|wub|dubstep|growl|riddim/.test(n)) return 'wub';
  if (/drum|kit|perc|kick|snare|hat|beat/.test(n)) return 'drums';
  if (/sub|808|bass/.test(n)) return 'sub';
  if (/pad|string|choir|chord|organ|ambient|atmo/.test(n)) return 'pad';
  if (/pluck|arp|piano|keys|guitar|harp|bell|mallet/.test(n)) return 'pluck';
  if (/lead|melody|synth|saw|solo|vocal|vox|hook/.test(n)) return 'lead';
  if (program !== null) return FAMILY_INSTRUMENT[(program >> 3) & 15];
  const ps = notes.map((x) => x.pitch).sort((a, b) => a - b);
  const median = ps.length ? ps[ps.length >> 1] : 60;
  return median < 48 ? 'sub' : 'lead';
}

export interface MidiPart {
  name: string;
  channel: number;
  program: number | null;
  instrument: InstrumentId;
  /** beats from the start of the file */
  notes: MtNote[];
}

/** the shortest a note becomes (a drum hit stored with no length still sounds and can be grabbed) */
const MIN_BEATS = 1 / 32;

/**
 * Ticks to beats at the file's first tempo, following its tempo changes: a note keeps the time it
 * plays at (seconds), so a song that speeds up or slows down still sounds right on a session with
 * one tempo. With one tempo this is simply ticks / ppq. (The first tempo counts from the start,
 * as players treat it.)
 */
export function midiBeatClock(m: MidiFile): (tick: number) => number {
  const ts = m.tempos.filter((t) => t.bpm > 0);
  if (ts.length <= 1) return (tick) => tick / m.ppq;
  const first = ts[0].bpm;
  // seconds at the start of each tempo's stretch
  const at: number[] = [0];
  for (let k = 1; k < ts.length; k++) at.push(at[k - 1] + ((ts[k].tick - Math.max(0, ts[k - 1].tick)) * 60) / (ts[k - 1].bpm * m.ppq));
  return (tick) => {
    let k = 0;
    while (k + 1 < ts.length && ts[k + 1].tick <= tick) k++;
    const from = k === 0 ? 0 : ts[k].tick;
    const sec = at[k] + ((tick - from) * 60) / (ts[k].bpm * m.ppq);
    return (sec * first) / 60;
  };
}

/** One part per track and channel that has notes, in the file's order. */
export function midiParts(m: MidiFile): MidiPart[] {
  const parts: MidiPart[] = [];
  const beatOf = midiBeatClock(m);
  m.tracks.forEach((t, ti) => {
    const byCh = new Map<number, MidiNote[]>();
    for (const x of t.notes) {
      const list = byCh.get(x.channel);
      if (list) list.push(x);
      else byCh.set(x.channel, [x]);
    }
    const chans = [...byCh.keys()].sort((a, b) => a - b);
    for (const ch of chans) {
      const notes: MtNote[] = byCh.get(ch)!.map((x) => {
        const start = beatOf(x.tick);
        return { pitch: x.pitch, start, length: Math.max(MIN_BEATS, beatOf(x.tick + x.ticks) - start), velocity: Math.max(1, Math.min(127, x.velocity)) };
      });
      const program = t.programs[ch] ?? null;
      const own = t.name.trim();
      const kind = ch === 9 ? 'Drums' : program !== null ? GM_FAMILIES[(program >> 3) & 15] : null;
      // a track holding several channels (format 0) names each part by what it plays
      const name = chans.length > 1 ? `${kind ?? (own || 'Channel')} (ch ${ch + 1})` : own || kind || `Track ${ti + 1}`;
      parts.push({ name, channel: ch, program, instrument: guessInstrument(own, program, ch, notes), notes });
    }
  });
  return parts;
}

// ── writing ──

export interface MidiOutPart {
  name: string;
  /** 0 … 15 (9 is General MIDI drums) */
  channel: number;
  /** General MIDI program, if any */
  program?: number | null;
  /** beats from the start */
  notes: MtNote[];
}

/**
 * A standard MIDI file (format 1, 480 ticks a beat): a tempo track (tempo and time signature), then one
 * track per part. Notes keep their beats, so any program reads them on its own grid at this tempo.
 */
export function writeMidi(parts: MidiOutPart[], bpm: number, beatsPerBar = 4): Uint8Array {
  const ppq = 480;
  const vlq = (n: number) => {
    const out = [n & 0x7f];
    for (n = Math.floor(n / 128); n > 0; n = Math.floor(n / 128)) out.unshift((n & 0x7f) | 0x80);
    return out;
  };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const bytes = (str: string) => Array.from(new TextEncoder().encode(str));
  const chunk = (id: string, body: number[]) => [...bytes(id), ...u32(body.length), ...body];
  const metaText = (type: number, str: string) => {
    const b = bytes(str).slice(0, 127);
    return [0, 0xff, type, b.length, ...b];
  };
  const us = Math.round(60e6 / Math.max(1, bpm));
  const den = 2; // quarter notes
  const tempoTrack = [...metaText(0x03, 'Tempo'), 0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 4, Math.max(1, Math.min(255, beatsPerBar)), den, 24, 8, 0, 0xff, 0x2f, 0];
  const tracks = parts.map((p) => {
    const ch = Math.max(0, Math.min(15, p.channel)) & 15;
    const evs: { tick: number; on: boolean; pitch: number; vel: number }[] = [];
    for (const n of p.notes) {
      const t0 = Math.max(0, Math.round(n.start * ppq));
      const t1 = Math.max(t0 + 1, Math.round((n.start + n.length) * ppq));
      const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
      evs.push({ tick: t0, on: true, pitch, vel: Math.max(1, Math.min(127, Math.round(n.velocity))) }, { tick: t1, on: false, pitch, vel: 0 });
    }
    // offs before ons at the same tick, so a repeated note is not cut short
    evs.sort((a, b) => a.tick - b.tick || Number(a.on) - Number(b.on));
    const body = [...metaText(0x03, p.name)];
    if (p.program != null && ch !== 9) body.push(0, 0xc0 | ch, Math.max(0, Math.min(127, p.program)));
    let last = 0;
    for (const e of evs) {
      body.push(...vlq(e.tick - last), (e.on ? 0x90 : 0x80) | ch, e.pitch, e.on ? e.vel : 0);
      last = e.tick;
    }
    body.push(0, 0xff, 0x2f, 0);
    return chunk('MTrk', body);
  });
  const head = chunk('MThd', [0, 1, 0, tracks.length + 1, (ppq >> 8) & 255, ppq & 255]);
  return new Uint8Array([...head, ...chunk('MTrk', tempoTrack), ...tracks.flat()]);
}
