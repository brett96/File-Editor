import { describe, expect, it } from 'vitest';
import { guessInstrument, midiParts, midiTempo, parseMidi } from '../src/core/audio/midi-file';

// ── writing small MIDI files byte by byte ──

/** a variable-length quantity: 7 bits a byte, the high bit set on all but the last */
function vlq(n: number): number[] {
  const out = [n & 0x7f];
  for (n >>= 7; n > 0; n >>= 7) out.unshift((n & 0x7f) | 0x80);
  return out;
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const chunk = (id: string, body: number[]) => [...ascii(id), ...u32(body.length), ...body];
const header = (format: number, ntrks: number, division: number) => chunk('MThd', [...u16(format), ...u16(ntrks), ...u16(division)]);
const track = (...events: number[][]) => chunk('MTrk', [...events.flat(), 0, 0xff, 0x2f, 0]);
const ev = (delta: number, ...bytes: number[]) => [...vlq(delta), ...bytes];
const tempo = (delta: number, bpm: number) => {
  const us = Math.round(60e6 / bpm);
  return ev(delta, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255);
};
const name = (delta: number, s: string) => ev(delta, 0xff, 0x03, s.length, ...ascii(s));
const file = (...parts: number[][]) => new Uint8Array(parts.flat());

describe('reading MIDI files', () => {
  it('variable-length numbers, as the files write them', () => {
    expect(vlq(0)).toEqual([0]);
    expect(vlq(0x7f)).toEqual([0x7f]);
    expect(vlq(0x80)).toEqual([0x81, 0x00]);
    expect(vlq(0x3fff)).toEqual([0xff, 0x7f]);
  });

  it('format 1: a tempo track and note tracks, played together', () => {
    const ppq = 480;
    const m = parseMidi(
      file(
        header(1, 3, ppq),
        track(name(0, 'Conductor'), tempo(0, 140), ev(0, 0xff, 0x58, 4, 3, 2, 24, 8), tempo(ppq * 8, 150)),
        track(name(0, 'Bass'), ev(0, 0x90, 36, 100), ev(ppq, 0x80, 36, 0), ev(0, 0x90, 43, 90), ev(ppq / 2, 0x80, 43, 64)),
        track(name(0, 'Lead'), ev(ppq * 2, 0x91, 72, 110), ev(ppq * 2, 0x81, 72, 0)),
      ),
    );
    expect(m.format).toBe(1);
    expect(m.ppq).toBe(480);
    expect(m.tracks.map((t) => t.name)).toEqual(['Conductor', 'Bass', 'Lead']);
    expect(m.tempos.map((t) => [t.tick, Math.round(t.bpm)])).toEqual([[0, 140], [3840, 150]]);
    expect(midiTempo(m)).toBe(140);
    expect(m.timeSignature).toEqual({ num: 3, den: 4 });
    const parts = midiParts(m);
    // the conductor track has no notes, so no part
    expect(parts.map((p) => [p.name, p.instrument, p.channel])).toEqual([['Bass', 'sub', 0], ['Lead', 'lead', 1]]);
    expect(parts[0].notes).toEqual([
      { pitch: 36, start: 0, length: 1, velocity: 100 },
      { pitch: 43, start: 1, length: 0.5, velocity: 90 },
    ]);
    expect(parts[1].notes).toEqual([{ pitch: 72, start: 2, length: 2, velocity: 110 }]);
  });

  it('format 0: one track, a part per channel; running status and note-on velocity 0 as note-off', () => {
    const ppq = 96;
    const m = parseMidi(
      file(
        header(0, 1, ppq),
        track(
          tempo(0, 174),
          ev(0, 0xc0, 81), // program: a saw lead
          // running status: one 0x90, then pairs of data bytes; velocity 0 ends the note
          ev(0, 0x90, 60, 100),
          ev(ppq, 62, 80),
          ev(0, 60, 0),
          ev(ppq, 62, 0),
          // drums on channel 10, also on running status
          ev(0, 0x99, 36, 120),
          ev(0, 42, 70),
          ev(ppq / 4, 36, 0),
          ev(0, 42, 0),
        ),
      ),
    );
    expect(midiTempo(m)).toBe(174);
    const parts = midiParts(m);
    expect(parts.map((p) => [p.name, p.instrument])).toEqual([['Synth lead (ch 1)', 'lead'], ['Drums (ch 10)', 'drums']]);
    expect(parts[0].notes).toEqual([
      { pitch: 60, start: 0, length: 1, velocity: 100 },
      { pitch: 62, start: 1, length: 1, velocity: 80 },
    ]);
    expect(parts[1].notes.map((n) => [n.pitch, n.start, n.length])).toEqual([[36, 2, 0.25], [42, 2, 0.25]]);
  });

  it('running status carries over meta and system exclusive events; those are skipped', () => {
    const m = parseMidi(
      file(
        header(0, 1, 100),
        track(ev(0, 0x90, 50, 90), ev(10, 0xff, 0x01, 3, ...ascii('hey')), ev(0, 0xf0, 3, 1, 2, 0xf7), ev(90, 50, 0)),
      ),
    );
    expect(m.tracks[0].notes).toEqual([{ pitch: 50, tick: 0, ticks: 100, velocity: 90, channel: 0 }]);
  });

  it('the same note struck twice before its release ends oldest first; one never released ends with its track', () => {
    const m = parseMidi(file(header(1, 1, 10), track(ev(0, 0x90, 60, 10), ev(5, 0x90, 60, 20), ev(5, 0x80, 60, 0), ev(5, 0x80, 60, 0), ev(0, 0x90, 64, 30), ev(20, 0xb0, 7, 100))));
    expect(m.tracks[0].notes.map((n) => [n.pitch, n.tick, n.ticks, n.velocity])).toEqual([[60, 0, 10, 10], [60, 5, 10, 20], [64, 15, 20, 30]]);
    // notes with no length get a short one, so they sound and can be grabbed
    const z = midiParts(parseMidi(file(header(1, 1, 96), track(ev(0, 0x99, 38, 100), ev(0, 0x89, 38, 0)))));
    expect(z[0].notes[0].length).toBeGreaterThan(0);
  });

  it('frame-timed files, files with no tempo, and broken ones', () => {
    // SMPTE: 25 frames × 40 ticks = 1000 ticks a second, read as 120 BPM (500 ticks a beat)
    const smpte = parseMidi(file(header(0, 1, ((256 - 25) << 8) | 40), track(ev(0, 0x90, 60, 100), ev(1000, 0x80, 60, 0))));
    expect(midiTempo(smpte)).toBe(120);
    expect(midiParts(smpte)[0].notes[0].length).toBe(2);
    expect(midiTempo(parseMidi(file(header(1, 1, 96), track())))).toBe(120);
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]))).toThrow(/not a MIDI file/);
    expect(() => parseMidi(file(header(1, 1, 96)))).toThrow(/no tracks/);
    // cut off in the middle: what was read is kept (a note whose release is missing ends with what is left)
    const whole = file(header(1, 1, 96), track(ev(0, 0x90, 60, 100), ev(96, 0x80, 60, 0), ev(0, 0x90, 62, 100), ev(96, 0x80, 62, 0)));
    const cut = parseMidi(whole.slice(0, whole.length - 8));
    expect(cut.tracks[0].notes.map((n) => [n.pitch, n.tick])).toEqual([[60, 0], [62, 96]]);
    expect(midiParts(cut)[0].notes.length).toBe(2);
  });

  it('picks a built-in instrument from the channel, the track name, the program or the range', () => {
    expect(guessInstrument('Anything', 0, 9, [])).toBe('drums');
    expect(guessInstrument('Wobble bass', null, 0, [])).toBe('wub');
    expect(guessInstrument('Sub 808', null, 0, [])).toBe('sub');
    expect(guessInstrument('Strings', null, 0, [])).toBe('pad');
    expect(guessInstrument('', 0, 0, [])).toBe('pluck'); // acoustic grand piano
    expect(guessInstrument('', 33, 0, [])).toBe('sub'); // electric bass
    expect(guessInstrument('', 89, 0, [])).toBe('pad'); // warm pad
    expect(guessInstrument('', 81, 0, [])).toBe('lead'); // saw lead
    expect(guessInstrument('', null, 0, [{ pitch: 30 }, { pitch: 36 }, { pitch: 41 }])).toBe('sub');
    expect(guessInstrument('', null, 0, [{ pitch: 72 }])).toBe('lead');
  });
});

describe('tempo changes and writing', () => {
  it('a tempo change keeps each note at the time it plays', async () => {
    const { midiBeatClock } = await import('../src/core/audio/midi-file');
    const ppq = 480;
    // 120 BPM for 4 beats, then 60 BPM: beat 5 of the file is 4 s + 1 s = 5 s in, which is beat 10 at 120
    const m = parseMidi(
      file(
        header(1, 2, ppq),
        track(tempo(0, 120), tempo(ppq * 4, 60)),
        track(name(0, 'Lead'), ev(ppq * 5, 0x90, 60, 100), ev(ppq, 0x80, 60, 0)),
      ),
    );
    const clock = midiBeatClock(m);
    expect(clock(ppq * 2)).toBeCloseTo(2, 9);
    expect(clock(ppq * 4)).toBeCloseTo(4, 9);
    expect(clock(ppq * 5)).toBeCloseTo(6, 9);
    const [part] = midiParts(m);
    expect(part.notes[0].start).toBeCloseTo(6, 9);
    expect(part.notes[0].length).toBeCloseTo(2, 9);
  });

  it('one tempo: beats are ticks over ppq, as before', async () => {
    const { midiBeatClock } = await import('../src/core/audio/midi-file');
    const m = parseMidi(file(header(0, 1, 96), track(tempo(0, 140), ev(96, 0x90, 40, 90), ev(48, 0x80, 40, 0))));
    expect(midiBeatClock(m)(96 * 3)).toBe(3);
    expect(midiParts(m)[0].notes[0]).toMatchObject({ start: 1, length: 0.5 });
  });

  it('writeMidi round-trips through parseMidi', async () => {
    const { writeMidi } = await import('../src/core/audio/midi-file');
    const bytes = writeMidi(
      [
        { name: 'Wub bass', channel: 0, program: 38, notes: [{ pitch: 36, start: 0, length: 1, velocity: 100 }, { pitch: 36, start: 1, length: 0.5, velocity: 80 }, { pitch: 43, start: 2.25, length: 0.25, velocity: 127 }] },
        { name: 'Drums', channel: 9, notes: [{ pitch: 36, start: 0, length: 0.25, velocity: 110 }, { pitch: 38, start: 1, length: 0.25, velocity: 90 }] },
      ],
      140,
      3,
    );
    const m = parseMidi(bytes);
    expect(midiTempo(m)).toBe(140);
    expect(m.timeSignature).toEqual({ num: 3, den: 4 });
    const parts = midiParts(m);
    expect(parts.map((p) => p.name)).toEqual(['Wub bass', 'Drums']);
    expect(parts[0].program).toBe(38);
    expect(parts[0].notes).toEqual([
      { pitch: 36, start: 0, length: 1, velocity: 100 },
      { pitch: 36, start: 1, length: 0.5, velocity: 80 },
      { pitch: 43, start: 2.25, length: 0.25, velocity: 127 },
    ]);
    expect(parts[1].channel).toBe(9);
    expect(parts[1].instrument).toBe('drums');
  });
});
