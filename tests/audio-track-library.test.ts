import { describe, expect, it } from 'vitest';
import { MemoryBackend, TrackLibrary, hashBlob, type TrackAnalysis } from '../src/ui/audio/track-library';

const fake: TrackAnalysis = { duration: 180, bpm: 128, key: '8A', keyName: 'A minor', energy: 6, grid: { beats: [0.5, 1], downbeat: 0.5, bpm: 128, dynamic: false } };
const blob = (s: string) => new Blob([s], { type: 'audio/mpeg' });

async function make(analyze = async () => fake) {
  const backend = new MemoryBackend();
  const lib = await TrackLibrary.create(backend, analyze);
  return { backend, lib };
}

describe('TrackLibrary tracks', () => {
  it('adds a file, fills in the analysis and keeps the bytes', async () => {
    const { lib } = await make();
    const t = await lib.addFile('song.mp3', blob('hello'));
    expect(t.name).toBe('song.mp3');
    expect(t.size).toBe(5);
    expect(lib.track(t.id)).toMatchObject({ duration: 180, bpm: 128, key: '8A', keyName: 'A minor', energy: 6, plays: 0 });
    expect(await (await lib.blob(t.id))!.text()).toBe('hello');
  });

  it('dedupes the same bytes, even when added at the same moment', async () => {
    let runs = 0;
    const { lib } = await make(async () => (runs++, fake));
    const [a, b] = await Promise.all([lib.addFile('a.mp3', blob('same')), lib.addFile('b.mp3', blob('same'))]);
    const c = await lib.addFile('c.mp3', blob('same'));
    expect(a.id).toBe(b.id);
    expect(c.id).toBe(a.id);
    expect(lib.tracks()).toHaveLength(1);
    expect(runs).toBe(1);
    expect(await hashBlob(blob('same'))).toBe(a.id);
    expect(await hashBlob(blob('other'))).not.toBe(a.id);
  });

  it('does not analyze what the caller already knows, and survives a failing analysis', async () => {
    let runs = 0;
    const { lib } = await make(async () => (runs++, fake));
    await lib.addFile('x.mp3', blob('x'), { duration: 10, bpm: null, key: null, energy: 3 });
    expect(runs).toBe(0);
    const bad = await make(async () => {
      throw new Error('decode failed');
    });
    const t = await bad.lib.addFile('y.mp3', blob('y'));
    expect(bad.lib.track(t.id)).toBeTruthy();
    expect(bad.lib.track(t.id)!.bpm).toBeUndefined();
  });

  it('updates, counts plays, notifies subscribers and clamps ratings', async () => {
    const { lib } = await make();
    const t = await lib.addFile('s.mp3', blob('s'));
    let n = 0;
    const off = lib.subscribe(() => n++);
    await lib.update(t.id, { rating: 9, tags: ['peak'], hot: Array.from({ length: 10 }, (_, i) => ({ t: i })), cue: 12.5 });
    await lib.markPlayed(t.id);
    await lib.markPlayed(t.id);
    off();
    const u = lib.track(t.id)!;
    expect(u.rating).toBe(5);
    expect(u.hot).toHaveLength(8);
    expect(u.plays).toBe(2);
    expect(u.lastPlayed).toBeGreaterThan(0);
    expect(u.cue).toBe(12.5);
    expect(n).toBe(3);
    await lib.update(t.id, { id: 'nope' } as never);
    expect(lib.track(t.id)!.id).toBe(t.id);
  });

  it('survives a restart (a new library on the same backend)', async () => {
    const { lib, backend } = await make();
    const t = await lib.addFile('s.mp3', blob('s'));
    await lib.update(t.id, { cue: 4, comment: 'opener' });
    const c = await lib.addCrate('Warm up');
    await lib.addToCrate(c.id, [t.id]);
    const again = await TrackLibrary.create(backend);
    expect(again.track(t.id)).toMatchObject({ cue: 4, comment: 'opener', bpm: 128 });
    expect(again.crates()[0].trackIds).toEqual([t.id]);
    expect(await again.blob(t.id)).toBeTruthy();
  });

  it('removes a track from the library, its crates and storage', async () => {
    const { lib, backend } = await make();
    const t = await lib.addFile('s.mp3', blob('s'));
    const c = await lib.addCrate('A');
    await lib.addToCrate(c.id, [t.id]);
    await lib.remove(t.id);
    expect(lib.track(t.id)).toBeNull();
    expect(lib.crates()[0].trackIds).toEqual([]);
    expect(await lib.blob(t.id)).toBeNull();
    expect((await backend.load()).tracks).toHaveLength(0);
  });
});

describe('TrackLibrary crates', () => {
  it('adds, renames, orders and removes', async () => {
    const { lib } = await make();
    const ids: string[] = [];
    for (const s of ['1', '2', '3', '4']) ids.push((await lib.addFile(`${s}.mp3`, blob(s))).id);
    const c = await lib.addCrate('  Peak  ');
    expect(c.name).toBe('Peak');
    await lib.addToCrate(c.id, [ids[0], ids[1], ids[2], ids[0], 'missing']);
    expect(lib.crates()[0].trackIds).toEqual([ids[0], ids[1], ids[2]]);
    await lib.moveInCrate(c.id, 0, 2);
    expect(lib.crates()[0].trackIds).toEqual([ids[1], ids[2], ids[0]]);
    await lib.moveInCrate(c.id, 2, 99);
    expect(lib.crates()[0].trackIds).toEqual([ids[1], ids[2], ids[0]]);
    await lib.removeFromCrate(c.id, [ids[2]]);
    expect(lib.crates()[0].trackIds).toEqual([ids[1], ids[0]]);
    await lib.renameCrate(c.id, 'Closing');
    expect(lib.crates()[0].name).toBe('Closing');
    await lib.renameCrate(c.id, '   ');
    expect(lib.crates()[0].name).toBe('Closing');
    await lib.removeCrate(c.id);
    expect(lib.crates()).toHaveLength(0);
    expect(lib.tracks()).toHaveLength(4);
  });
});

describe('TrackLibrary backup', () => {
  it('exports details and crates and merges them back by id', async () => {
    const a = await make();
    const t = await a.lib.addFile('s.mp3', blob('s'));
    await a.lib.update(t.id, { tags: ['funk'], rating: 4, cue: 9, color: '#f00' });
    const c = await a.lib.addCrate('Funk');
    await a.lib.addToCrate(c.id, [t.id]);
    const json = a.lib.exportJson();
    expect(json).not.toContain('"blob"');

    const b = await make(async () => ({ ...fake, bpm: 90 }));
    await b.lib.addFile('s-renamed.mp3', blob('s'));
    await b.lib.addFile('other.mp3', blob('other'));
    const matched = await b.lib.importJson(json);
    expect(matched).toBe(1);
    expect(b.lib.track(t.id)).toMatchObject({ tags: ['funk'], rating: 4, cue: 9, color: '#f00', bpm: 128 });
    expect(b.lib.crates()[0]).toMatchObject({ name: 'Funk', trackIds: [t.id] });
    expect(await b.lib.importJson(json)).toBe(1);
    expect(b.lib.crates()).toHaveLength(1);
  });

  it('refuses things that are not a backup', async () => {
    const { lib } = await make();
    await expect(lib.importJson('nope')).rejects.toThrow(/not valid JSON/);
    await expect(lib.importJson('{"a":1}')).rejects.toThrow(/not an Audio Pro library backup/);
  });
});
