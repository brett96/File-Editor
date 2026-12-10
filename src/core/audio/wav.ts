/**
 * WAV writing and marker reading. Pure.
 *
 * - 16 / 24-bit integer PCM with TPDF dither (on by default: truncating float audio to 16 bits
 *   without dither leaves distortion on quiet fades), or 32-bit float (lossless for the editor's
 *   own format, and it keeps levels above 0 dBFS).
 * - Markers are written as a `cue ` chunk with `LIST/adtl/labl` names: the RIFF convention
 *   Audition, Sound Forge, Reaper, Pro Tools (as regions on import), Serato and Rekordbox read.
 */
import { frames, type AudioData } from '../studio/dsp';

export type WavDepth = 16 | 24 | 32;

export interface Marker {
  /** frame position */
  frame: number;
  label: string;
}

export interface WavOptions {
  depth: WavDepth;
  /** TPDF dither for 16 / 24-bit output */
  dither?: boolean;
  markers?: Marker[];
}

export function encodeWavPro(a: AudioData, o: WavOptions): Uint8Array {
  const ch = a.channels.length;
  const n = frames(a);
  const float = o.depth === 32;
  const bps = o.depth / 8;
  const dataBytes = n * ch * bps;
  const markers = (o.markers ?? []).filter((m) => m.frame >= 0 && m.frame <= n).sort((x, y) => x.frame - y.frame);
  const enc = new TextEncoder();
  const labels = markers.map((m) => enc.encode(m.label.slice(0, 200)));
  const cueSize = markers.length ? 4 + markers.length * 24 : 0;
  // each labl: 'labl' + size + cue id + text + NUL (+ pad to even)
  const lablSizes = labels.map((l) => 4 + l.length + 1);
  const adtlSize = markers.length ? 4 + lablSizes.reduce((s, z) => s + 8 + z + (z & 1), 0) : 0;
  const fmtSize = 16;
  const factSize = float ? 4 : 0;
  const total =
    4 + (8 + fmtSize) + (factSize ? 8 + factSize : 0) + (8 + dataBytes + (dataBytes & 1)) + (cueSize ? 8 + cueSize : 0) + (adtlSize ? 8 + adtlSize : 0);
  const buf = new ArrayBuffer(8 + total);
  const v = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let p = 0;
  const str = (s: string) => {
    for (let i = 0; i < 4; i++) v.setUint8(p++, s.charCodeAt(i));
  };
  const u32 = (x: number) => {
    v.setUint32(p, x, true);
    p += 4;
  };
  const u16 = (x: number) => {
    v.setUint16(p, x, true);
    p += 2;
  };
  str('RIFF');
  u32(total);
  str('WAVE');
  str('fmt ');
  u32(fmtSize);
  u16(float ? 3 : 1);
  u16(ch);
  u32(a.sampleRate);
  u32(a.sampleRate * ch * bps);
  u16(ch * bps);
  u16(o.depth);
  if (factSize) {
    str('fact');
    u32(4);
    u32(n);
  }
  str('data');
  u32(dataBytes);
  const dither = !float && o.dither !== false;
  const full = o.depth === 16 ? 32768 : 8388608;
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const x = a.channels[c][i];
      if (float) {
        v.setFloat32(p, x, true);
        p += 4;
        continue;
      }
      // TPDF: the sum of two uniform variables, ±1 LSB
      let q = x * full + (dither ? rnd() - rnd() : 0);
      q = Math.round(q);
      if (q > full - 1) q = full - 1;
      else if (q < -full) q = -full;
      if (o.depth === 16) {
        v.setInt16(p, q, true);
        p += 2;
      } else {
        v.setUint8(p, q & 0xff);
        v.setUint8(p + 1, (q >> 8) & 0xff);
        v.setUint8(p + 2, (q >> 16) & 0xff);
        p += 3;
      }
    }
  }
  if (dataBytes & 1) v.setUint8(p++, 0);
  if (cueSize) {
    str('cue ');
    u32(cueSize);
    u32(markers.length);
    markers.forEach((m, i) => {
      u32(i + 1); // cue id
      u32(m.frame); // position
      str('data');
      u32(0); // chunk start
      u32(0); // block start
      u32(m.frame); // sample offset
    });
  }
  if (adtlSize) {
    str('LIST');
    u32(adtlSize);
    str('adtl');
    labels.forEach((l, i) => {
      str('labl');
      u32(lablSizes[i]);
      u32(i + 1);
      u8.set(l, p);
      p += l.length;
      v.setUint8(p++, 0);
      if (lablSizes[i] & 1) v.setUint8(p++, 0);
    });
  }
  return u8;
}

/** Cue points (with their labels) stored in a WAV file; empty for any other file. */
export function readWavMarkers(bytes: Uint8Array): Marker[] {
  if (bytes.length < 12) return [];
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return [];
  const cues = new Map<number, number>();
  const names = new Map<number, string>();
  const dec = new TextDecoder();
  const walk = (from: number, to: number) => {
    let o = from;
    while (o + 8 <= to) {
      const id = tag(o);
      const size = v.getUint32(o + 4, true);
      const body = o + 8;
      if (body + size > bytes.length) break;
      if (id === 'cue ' && size >= 4) {
        const count = v.getUint32(body, true);
        for (let i = 0; i < count && body + 4 + (i + 1) * 24 <= body + size; i++) {
          const e = body + 4 + i * 24;
          cues.set(v.getUint32(e, true), v.getUint32(e + 20, true));
        }
      } else if (id === 'LIST' && size >= 4 && tag(body) === 'adtl') {
        walk(body + 4, body + size);
      } else if (id === 'labl' && size >= 4) {
        const raw = bytes.subarray(body + 4, body + size);
        const end = raw.indexOf(0);
        names.set(v.getUint32(body, true), dec.decode(end >= 0 ? raw.subarray(0, end) : raw));
      }
      o = body + size + (size & 1);
    }
  };
  walk(12, bytes.length);
  return [...cues.entries()].map(([id, frame]) => ({ frame, label: names.get(id) ?? `Marker ${id}` })).sort((a, b) => a.frame - b.frame);
}
