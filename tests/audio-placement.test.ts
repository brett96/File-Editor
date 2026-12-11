import { describe, expect, it } from 'vitest';
import { gridStep, nudgeTime, snapClipStart, snapEdge } from '../src/core/audio/multitrack';
import { formatClock, parseClock } from '../src/ui/audio/store';

describe('placing multitrack clips precisely', () => {
  // 97 BPM, as in a real session: a beat is 0.6186 s
  const s = { bpm: 97, beatsPerBar: 4, grid: 1 as const };
  const beat = 60 / 97;

  it('grid steps: a bar, a beat and its fractions', () => {
    expect(gridStep(s)).toBeCloseTo(beat, 9);
    expect(gridStep({ ...s, grid: 'bar' })).toBeCloseTo(beat * 4, 9);
    expect(gridStep({ ...s, grid: 0.25 })).toBeCloseTo(beat / 4, 9);
  });

  it('a dragged clip sticks to the playhead between grid lines, by its start or by its end', () => {
    const playhead = 12.49; // not on a beat
    const tol = 0.25;
    // near the playhead: exactly on it, whatever the grid says
    expect(snapClipStart(12.4, 30, [0, playhead], tol, beat)).toEqual({ start: playhead, guide: playhead });
    // its end near the playhead: the clip ends exactly there
    const r = snapClipStart(12.49 - 5 + 0.1, 5, [0, playhead], tol, beat);
    expect(r.start).toBeCloseTo(playhead - 5, 9);
    expect(r.guide).toBe(playhead);
    // the nearest target wins
    expect(snapClipStart(10.05, 2, [10, 10.1, 12.2], tol, beat).start).toBe(10.1);
    // nothing near: the nearest beat
    const g = snapClipStart(3.1, 2, [0, playhead], tol, beat);
    expect(g.guide).toBeNull();
    expect(g.start).toBeCloseTo(5 * beat, 9);
    // no grid: where it was put
    expect(snapClipStart(3.1, 2, [0, playhead], tol, 0)).toEqual({ start: 3.1, guide: null });
    // never before the start, even by its end
    expect(snapClipStart(-0.3, 1, [0.6], 0.5, 0).start).toBe(0);
  });

  it('a trimmed edge sticks to the nearest target, else to the grid', () => {
    expect(snapEdge(7.95, [8, 9], 0.1, beat)).toEqual({ t: 8, guide: 8 });
    const e = snapEdge(7.5, [8, 9], 0.1, beat);
    expect(e.guide).toBeNull();
    expect(e.t).toBeCloseTo(12 * beat, 9);
  });

  it('nudging moves to the next grid line, or by a fixed step', () => {
    const step = 0.5;
    expect(nudgeTime(1, 1, step, true)).toBe(1.5); // on a line: a whole step
    expect(nudgeTime(1.2, 1, step, true)).toBe(1.5); // between lines: to the next one
    expect(nudgeTime(1.2, -1, step, true)).toBe(1);
    expect(nudgeTime(1, -1, step, true)).toBe(0.5);
    expect(nudgeTime(0.2, -1, step, true)).toBe(0);
    expect(nudgeTime(1.2345, 1, 0.001, false)).toBeCloseTo(1.2355, 9);
    expect(nudgeTime(0.0005, -1, 0.001, false)).toBe(0);
  });

  it('reads typed times', () => {
    expect(parseClock('1:23.456')).toBeCloseTo(83.456, 9);
    expect(parseClock('83.456')).toBeCloseTo(83.456, 9);
    expect(parseClock(' 12 s ')).toBe(12);
    expect(parseClock('1:02:03.5')).toBeCloseTo(3723.5, 9);
    expect(parseClock('0,5')).toBe(0.5);
    expect(parseClock('.25')).toBe(0.25);
    for (const bad of ['', 'abc', '1:', ':5', '1.5:20', '1:2:3:4', '-3']) expect(parseClock(bad)).toBeNull();
    // what the field shows reads back as the same time
    expect(parseClock(formatClock(754.321, 3))).toBeCloseTo(754.321, 6);
  });
});
