import { describe, expect, it } from 'vitest';
import {
  INSTRUMENTS,
  cleanNotes,
  defaultInstrument,
  drumName,
  instrumentValue,
  isBlackKey,
  moveNotes,
  noteLabel,
  notesInBox,
  quantizeNotes,
  regionNotes,
  renderKey,
  renderNotes,
  resizeNotes,
  snapBeat,
  transposeNotes,
  type MtNote,
} from '../src/core/audio/notes';
import { clipBeats, clipSource, newNoteClip, newSession, newTrack, withBpm, type MtSession } from '../src/core/audio/multitrack';
import { peakOf } from '../src/core/audio/synth';

const sr = 24000;
const note = (pitch: number, start: number, length: number, velocity = 100): MtNote => ({ pitch, start, length, velocity });
const rms = (c: Float32Array, a = 0, b = c.length) => {
  let s = 0;
  for (let i = Math.max(0, a); i < Math.min(b, c.length); i++) s += c[i] * c[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
/** loudness of the change between samples: how much treble there is */
const edge = (c: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = Math.max(1, a); i < b; i++) s += (c[i] - c[i - 1]) ** 2;
  return Math.sqrt(s / Math.max(1, b - a));
};
/** rising zero crossings per second between frames a and b */
const crossings = (c: Float32Array, a: number, b: number) => {
  let n = 0;
  for (let i = a + 1; i < b; i++) if (c[i - 1] < 0 && c[i] >= 0) n++;
  return (n * sr) / (b - a);
};

describe('notes', () => {
  it('names keys the way a keyboard does', () => {
    expect(noteLabel(60)).toBe('C4');
    expect(noteLabel(69)).toBe('A4');
    expect(noteLabel(42)).toBe('F♯2');
    expect(noteLabel(0)).toBe('C-1');
    expect([60, 61, 62, 63, 64, 65, 66].map(isBlackKey)).toEqual([false, true, false, true, false, false, true]);
    expect(drumName(36)).toBe('Kick');
    expect(drumName(38)).toBe('Snare');
    expect(drumName(42)).toBe('Closed hat');
    expect(drumName(100)).toBeNull();
  });

  it('a clip plays the notes that start inside its region, cut at its end', () => {
    const notes = [note(60, 0, 1), note(62, 3.5, 2), note(64, 6, 1), note(65, 8, 1)];
    expect(regionNotes(notes, 2, 8)).toEqual([note(62, 1.5, 2), note(64, 4, 1)]);
    // the last note is cut off where the region ends
    expect(regionNotes(notes, 0, 4.5)).toEqual([note(60, 0, 1), note(62, 3.5, 1)]);
    expect(cleanNotes([note(130, -1, 1, 0), note(60, 0, 0)])).toEqual([note(127, 0, 1, 100)]);
  });

  it('snaps, moves, resizes, transposes and quantizes notes', () => {
    expect(snapBeat(1.3, 0.25)).toBe(1.25);
    expect(snapBeat(1.49, 0.25, 'floor')).toBe(1.25);
    expect(snapBeat(1.5, 0.25, 'floor')).toBe(1.5);
    const notes = [note(60, 1, 1), note(64, 2, 1), note(126, 3, 1)];
    // a group stops at the keyboard's top rather than squashing together
    expect(transposeNotes(notes, null, 12).map((n) => n.pitch)).toEqual([61, 65, 127]);
    expect(transposeNotes(notes, new Set([0, 1]), -12).map((n) => n.pitch)).toEqual([48, 52, 126]);
    // moving never goes before the clip's start
    expect(moveNotes(notes, new Set([0, 1]), -5, 2).map((n) => [n.start, n.pitch])).toEqual([[0, 62], [1, 66], [3, 126]]);
    expect(resizeNotes(notes, new Set([1]), -2, 0.25)[1].length).toBe(0.25);
    const loose = [note(60, 0.12, 0.9), note(62, 1.9, 0.3)];
    expect(quantizeNotes(loose, null, 0.25).map((n) => n.start)).toEqual([0, 2]);
    expect(quantizeNotes(loose, null, 0.25, true).map((n) => [n.start, n.length])).toEqual([[0, 1], [2, 0.25]]);
    expect(quantizeNotes(loose, new Set([1]), 0.5)[0].start).toBe(0.12);
    expect(notesInBox(notes, 0.5, 2.5, 59, 65)).toEqual([0, 1]);
  });

  it('settings fall back to defaults when missing or out of range', () => {
    const wub = INSTRUMENTS.find((d) => d.id === 'wub')!;
    expect(instrumentValue(wub, {}, 'rate')).toBe('1/8');
    expect(instrumentValue(wub, { rate: '1/7' }, 'rate')).toBe('1/8');
    expect(instrumentValue(wub, { cutoff: 4 }, 'cutoff')).toBe(1);
    expect(defaultInstrument('drums').values.kit).toBe('heavy');
    for (const d of INSTRUMENTS) for (const p of d.params) expect(p.help.length).toBeGreaterThan(20);
  });
});

describe('instruments', () => {
  const line = [note(36, 0, 1), note(43, 1, 0.5), note(48, 2, 1.5)];
  const melody = [note(64, 0, 1), note(67, 1, 1), note(71, 2, 2)];
  const chord = [note(60, 0, 4), note(64, 0, 4), note(67, 0, 4), note(71, 0, 4)];
  const beat = [note(36, 0, 0.25), note(42, 0.5, 0.25), note(38, 1, 0.25), note(46, 1.5, 0.5), note(49, 2, 0.25)];
  const material: Record<string, MtNote[]> = { wub: line, sub: line, lead: melody, pluck: melody, pad: chord, drums: beat };

  for (const def of INSTRUMENTS) {
    it(`${def.name} renders the same notes the same way, at a sensible level`, () => {
      const inst = defaultInstrument(def.id);
      const notes = material[def.id];
      const a = renderNotes(inst, notes, 120, sr);
      const b = renderNotes(inst, notes, 120, sr);
      expect(a[0]).toEqual(b[0]);
      expect(a.every((c) => c.every(Number.isFinite))).toBe(true);
      const peak = peakOf(a);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(1);
      // as long as its notes and their release, not much more
      const end = Math.max(...notes.map((n) => n.start + n.length)) * 0.5;
      expect(a[0].length / sr).toBeGreaterThan(def.id === 'drums' ? 1 : end);
      expect(a[0].length / sr).toBeLessThan(end + 6.5);
    });
  }

  it('no notes: silence', () => {
    expect(renderNotes(defaultInstrument('lead'), [], 120, sr)[0].length).toBe(1);
  });

  it('a note starts on its beat', () => {
    const [L] = renderNotes(defaultInstrument('lead'), [note(60, 1, 1)], 120, sr);
    expect(rms(L, 0, sr * 0.49)).toBe(0);
    expect(rms(L, sr * 0.52, sr * 0.7)).toBeGreaterThan(0.01);
  });

  it('harder notes are louder', () => {
    const soft = renderNotes(defaultInstrument('pluck'), [note(60, 0, 1, 40)], 120, sr);
    const hard = renderNotes(defaultInstrument('pluck'), [note(60, 0, 1, 127)], 120, sr);
    expect(peakOf(hard)).toBeGreaterThan(peakOf(soft) * 2);
  });

  it('a bass plays one note at a time: the next note cuts the one before', () => {
    const inst = { id: 'sub' as const, values: { tone: 0, drive: 0, release: 0.05 } };
    // C2 held over E♭3 (beat 1, 0.5 s at 120 BPM): from then only E♭3 (155.6 Hz) sounds, not both
    const [L] = renderNotes(inst, [note(36, 0, 2), note(51, 1, 1)], 120, sr);
    expect(crossings(L, Math.round(0.1 * sr), Math.round(0.45 * sr))).toBeCloseTo(65.4, -1);
    expect(crossings(L, Math.round(0.6 * sr), Math.round(0.95 * sr))).toBeCloseTo(155.6, -1);
    // a polyphonic instrument plays both
    const [P] = renderNotes(defaultInstrument('lead'), [note(48, 0, 2), note(60, 1, 1)], 120, sr);
    expect(rms(P, Math.round(0.6 * sr), Math.round(0.9 * sr))).toBeGreaterThan(rms(P, Math.round(0.1 * sr), Math.round(0.4 * sr)) * 1.2);
  });

  it('the wub bass wobbles in time with the beat', () => {
    const inst = { id: 'wub' as const, values: { rate: '1/4', shape: 'sine', cutoff: 0.7, resonance: 0.3, drive: 0.4 } };
    const [L] = renderNotes(inst, [note(36, 0, 4)], 120, sr);
    const beat = sr / 2;
    // a sine LFO at 1/4: closed on each beat, open half-way between
    for (const b of [1, 2]) {
      const closed = edge(L, b * beat - beat / 10, b * beat + beat / 10);
      const open = edge(L, (b + 0.5) * beat - beat / 10, (b + 0.5) * beat + beat / 10);
      expect(open).toBeGreaterThan(closed * 1.5);
    }
  });

  it('drum notes play the General MIDI kit, an open hat choked by the next closed one', () => {
    const inst = defaultInstrument('drums');
    const [kick] = renderNotes(inst, [note(36, 0, 0.25)], 120, sr);
    const [hat] = renderNotes(inst, [note(42, 0, 0.25)], 120, sr);
    // a kick is mostly low (smooth), a hat all treble
    expect(edge(kick, 0, sr / 10) / rms(kick, 0, sr / 10)).toBeLessThan(edge(hat, 0, sr / 50) / rms(hat, 0, sr / 50));
    const open = renderNotes(inst, [note(46, 0, 1)], 120, sr)[0];
    const choked = renderNotes(inst, [note(46, 0, 1), note(42, 0.25, 0.25)], 120, sr)[0];
    const after = Math.round(0.3 * sr);
    expect(rms(choked, after, after + sr / 5)).toBeLessThan(rms(open, after, after + sr / 5) * 0.3);
    // notes outside the kit are silent
    expect(peakOf(renderNotes(inst, [note(100, 0, 1)], 120, sr))).toBe(0);
  });

  it('the pad\'s reverb lets it ring on', () => {
    const dry = renderNotes({ id: 'pad', values: { reverb: 0 } }, chord, 120, sr);
    const wet = renderNotes({ id: 'pad', values: { reverb: 0.8 } }, chord, 120, sr);
    expect(wet[0].length).toBeGreaterThan(dry[0].length + sr);
  });

  it('equal renders share a key; anything audible changes it', () => {
    const inst = defaultInstrument('lead');
    const k = renderKey({ inst, notes: melody, bpm: 120, sr });
    expect(renderKey({ inst: { ...inst, values: { ...inst.values } }, notes: melody.map((n) => ({ ...n })), bpm: 120, sr })).toBe(k);
    expect(renderKey({ inst, notes: [...melody, note(72, 3, 1)], bpm: 120, sr })).not.toBe(k);
    expect(renderKey({ inst: { ...inst, values: { ...inst.values, cutoff: 0.2 } }, notes: melody, bpm: 120, sr })).not.toBe(k);
    expect(renderKey({ inst, notes: melody, bpm: 128, sr })).not.toBe(k);
    // where a clip sits on the beat grid matters only to the wub's LFO, and only within a bar
    expect(renderKey({ inst, notes: melody, bpm: 120, sr, beat0: 1 })).toBe(k);
    const wub = defaultInstrument('wub');
    expect(renderKey({ inst: wub, notes: line, bpm: 120, sr, beat0: 1 })).not.toBe(renderKey({ inst: wub, notes: line, bpm: 120, sr, beat0: 0 }));
    expect(renderKey({ inst: wub, notes: line, bpm: 120, sr, beat0: 5 })).toBe(renderKey({ inst: wub, notes: line, bpm: 120, sr, beat0: 1 }));
  });
});

describe('note clips in the session', () => {
  it('a note clip plays its rendered notes, keyed by the clip', () => {
    const c = newNoteClip(2, 8, 120, [note(60, 0, 1)]);
    expect(c.length).toBe(4);
    expect(c.fileId).toBe('');
    expect(clipSource(c)).toBe(`notes:${c.id}`);
    expect(clipBeats({ ...c, offset: 1 }, 120)).toEqual({ from: 2, to: 10 });
  });

  it('a new tempo keeps note clips on their bars; clips of files keep their time', () => {
    const s: MtSession = {
      ...newSession(),
      bpm: 120,
      tracks: [
        { ...newTrack(0), clips: [{ id: 'a', fileId: 'f', start: 4, offset: 1, length: 2, gainDb: 0, fadeIn: 0, fadeOut: 0 }] },
        { ...newTrack(1), kind: 'instrument', clips: [{ ...newNoteClip(4, 8, 120), offset: 1 }] },
      ],
    };
    const t = withBpm(s, 60);
    expect(t.bpm).toBe(60);
    expect(t.tracks[0].clips[0]).toEqual(s.tracks[0].clips[0]);
    const nc = t.tracks[1].clips[0];
    // bar 3 at 120 BPM (4 s) is 8 s at 60 BPM, and 8 beats last 8 s
    expect([nc.start, nc.offset, nc.length]).toEqual([8, 2, 8]);
    expect(clipBeats(nc, 60)).toEqual(clipBeats(s.tracks[1].clips[0], 120));
    expect(withBpm(s, 120)).toBe(s);
  });
});
