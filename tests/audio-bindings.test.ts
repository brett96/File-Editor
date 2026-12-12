// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { bindingLabel, ControlRegistry, detectCcMode, STORAGE_KEY, type Binding, type ControlTarget, type Mapping } from '../src/ui/audio/bindings';
import { noteName, parseMidiMessage, type MidiBackend, type MidiMessage } from '../src/ui/audio/midi';

class FakeStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

class FakeMidi implements MidiBackend {
  msgs = new Set<(m: MidiMessage) => void>();
  changes = new Set<() => void>();
  sent: Array<[string, number[]]> = [];
  inputs = ['DDJ-400'];
  async start() {}
  state() {
    return { available: true, started: true, inputs: this.inputs, outputs: this.inputs };
  }
  onMessage(fn: (m: MidiMessage) => void) {
    this.msgs.add(fn);
    return () => void this.msgs.delete(fn);
  }
  onChange(fn: () => void) {
    this.changes.add(fn);
    return () => void this.changes.delete(fn);
  }
  send(device: string, bytes: number[]) {
    this.sent.push([device, bytes]);
  }
  feed(bytes: number[], device = 'DDJ-400') {
    const m = parseMidiMessage(bytes, device);
    if (m) for (const f of this.msgs) f(m);
  }
}

function fakeTargets() {
  const log: string[] = [];
  const state = { vol: 0.5, playing: false, jog: 0 };
  const t: Record<string, ControlTarget> = {
    play: { id: 'deck1.play', label: 'Play', group: 'Deck A', kind: 'button', press: () => log.push('play down'), release: () => log.push('play up'), lit: () => state.playing },
    sync: { id: 'deck1.sync', label: 'Sync', group: 'Deck A', kind: 'toggle', press: () => log.push('sync') , release: () => log.push('sync up') },
    vol: { id: 'deck1.vol', label: 'Volume', group: 'Deck A', kind: 'range', get: () => state.vol, set: (v) => void (state.vol = v) },
    eq: { id: 'deck1.eq.low', label: 'Low', group: 'Deck A', kind: 'range', nudge: (d) => log.push(`nudge ${d.toFixed(3)}`) },
    jog: { id: 'deck1.jog', label: 'Jog', group: 'Deck A', kind: 'jog', nudge: (d) => void (state.jog += d), press: () => log.push('touch'), release: () => log.push('untouch') },
    cue: { id: 'deck2.cue', label: 'Cue', group: 'Deck B', kind: 'button', press: () => log.push('cue down'), release: () => log.push('cue up') },
  };
  return { t, log, state, all: Object.values(t) };
}

const key = (code: string, mods: Partial<{ shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; repeat: boolean }> = {}) =>
  ({ code, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, repeat: false, ...mods }) as unknown as KeyboardEvent;

function setup(defaults: Mapping[] = [], storage = new FakeStorage()) {
  const midi = new FakeMidi();
  const reg = new ControlRegistry({ storage, midi, settleMs: 5 });
  const f = fakeTargets();
  reg.register(f.all);
  reg.setDefaults(defaults);
  return { reg, midi, storage, ...f };
}

const kb = (code: string, extra: Partial<Extract<Binding, { type: 'key' }>> = {}): Binding => ({ type: 'key', code, ...extra });
const cc = (number: number, extra: Partial<Extract<Binding, { type: 'midi' }>> = {}): Binding => ({ type: 'midi', device: 'DDJ-400', channel: 0, kind: 'cc', number, ...extra });
const note = (number: number, channel = 0): Binding => ({ type: 'midi', device: 'DDJ-400', channel, kind: 'note', number });

describe('midi parsing', () => {
  it('reads notes, velocity-0 note-ons, CCs and pitch bend', () => {
    expect(parseMidiMessage([0x90, 60, 100], 'x')).toEqual({ type: 'noteon', channel: 0, number: 60, value: 100, device: 'x' });
    expect(parseMidiMessage([0x91, 60, 0])).toMatchObject({ type: 'noteoff', channel: 1 });
    expect(parseMidiMessage([0x82, 61, 40])).toMatchObject({ type: 'noteoff', channel: 2, number: 61 });
    expect(parseMidiMessage([0xb3, 7, 99])).toMatchObject({ type: 'cc', channel: 3, number: 7, value: 99 });
    expect(parseMidiMessage([0xe0, 0x00, 0x40])).toMatchObject({ type: 'pitchbend', value: 8192 });
    expect(parseMidiMessage([0xe0, 0x7f, 0x7f])).toMatchObject({ value: 16383 });
  });
  it('ignores clock, sysex and short messages', () => {
    expect(parseMidiMessage([0xf8])).toBeNull();
    expect(parseMidiMessage([0xf0, 1, 2, 0xf7])).toBeNull();
    expect(parseMidiMessage([0xb0])).toBeNull();
    expect(parseMidiMessage([0xd0, 5])).toBeNull();
  });
  it('names notes with middle C as C3', () => {
    expect(noteName(60)).toBe('C3');
    expect(noteName(61)).toBe('C#3');
    expect(noteName(0)).toBe('C-2');
  });
});

describe('binding labels', () => {
  it('describes keys and MIDI inputs', () => {
    expect(bindingLabel(kb('KeyQ', { shift: true }))).toBe('Shift+Q');
    expect(bindingLabel(kb('Digit1', { ctrl: true, alt: true, shift: true }))).toBe('Ctrl+Alt+Shift+1');
    expect(bindingLabel(kb('Space'))).toBe('Space');
    expect(bindingLabel(kb('ArrowLeft', { dir: -1 }))).toBe('← (down)');
    expect(bindingLabel(cc(7))).toBe('MIDI ch 1 CC 7');
    expect(bindingLabel({ type: 'midi', channel: 1, kind: 'note', number: 60 })).toBe('MIDI ch 2 note C3');
    expect(bindingLabel(cc(33, { mode: 'twos' }))).toBe('MIDI jog ch1 CC 33 (relative)');
    expect(bindingLabel(cc(9, { fine: true }))).toBe('MIDI ch 1 CC 9 (14-bit)');
    expect(bindingLabel({ type: 'midi', channel: 0, kind: 'pitchbend', number: 0 })).toBe('MIDI ch 1 pitch bend');
  });
});

describe('defaults, overrides and persistence', () => {
  it('uses defaults until a target is changed, then stores only the change', () => {
    const { reg, storage } = setup([
      { target: 'deck1.play', binding: kb('KeyQ') },
      { target: 'deck2.cue', binding: kb('KeyW') },
    ]);
    expect(reg.bindingsOf('deck1.play')).toEqual([kb('KeyQ')]);
    expect(reg.isDefault('deck1.play', kb('KeyQ'))).toBe(true);
    expect(reg.isCustomized('deck1.play')).toBe(false);
    reg.addBinding('deck1.play', kb('KeyZ'));
    expect(reg.bindingsOf('deck1.play')).toEqual([kb('KeyQ'), kb('KeyZ')]);
    expect(reg.isCustomized('deck1.play')).toBe(true);
    expect(reg.isDefault('deck1.play', kb('KeyZ'))).toBe(false);
    expect(reg.bindingsOf('deck2.cue')).toEqual([kb('KeyW')]);
    const saved = JSON.parse(storage.data.get(STORAGE_KEY)!);
    expect(Object.keys(saved.custom)).toEqual(['deck1.play']);
  });

  it('round-trips through storage and layers on later defaults', () => {
    const { reg, storage } = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    reg.removeBinding('deck1.play', kb('KeyQ'));
    reg.addBinding('deck1.vol', cc(7));
    const again = new ControlRegistry({ storage, midi: new FakeMidi() });
    again.setDefaults([{ target: 'deck1.play', binding: kb('KeyQ') }, { target: 'deck2.cue', binding: kb('KeyW') }]);
    expect(again.bindingsOf('deck1.play')).toEqual([]);
    expect(again.bindingsOf('deck1.vol')).toEqual([cc(7)]);
    expect(again.bindingsOf('deck2.cue')).toEqual([kb('KeyW')]);
  });

  it('drops a customisation that equals the defaults again, and resets', () => {
    const { reg } = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    reg.addBinding('deck1.play', kb('KeyZ'));
    reg.removeBinding('deck1.play', kb('KeyZ'));
    expect(reg.isCustomized('deck1.play')).toBe(false);
    reg.addBinding('deck1.play', kb('KeyZ'));
    reg.resetTarget('deck1.play');
    expect(reg.bindingsOf('deck1.play')).toEqual([kb('KeyQ')]);
    reg.addBinding('deck1.vol', cc(1));
    reg.resetAll();
    expect(reg.hasCustomizations()).toBe(false);
    expect(reg.mappings()).toEqual([{ target: 'deck1.play', binding: kb('KeyQ') }]);
  });

  it('survives damaged storage', () => {
    const s = new FakeStorage();
    s.setItem(STORAGE_KEY, '{nope');
    expect(() => new ControlRegistry({ storage: s })).not.toThrow();
    s.setItem(STORAGE_KEY, JSON.stringify({ custom: { a: [{ type: 'key' }, { type: 'key', code: 'KeyA' }, 5] } }));
    expect(new ControlRegistry({ storage: s }).bindingsOf('a')).toEqual([kb('KeyA')]);
  });

  it('exports and imports', () => {
    const a = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    a.reg.removeBinding('deck1.play', kb('KeyQ'));
    a.reg.addBinding('deck1.vol', cc(7, { fine: true }));
    const json = a.reg.exportJson();
    const b = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    b.reg.addBinding('deck2.cue', kb('KeyC'));
    b.reg.importJson(json);
    expect(b.reg.bindingsOf('deck1.play')).toEqual([]);
    expect(b.reg.bindingsOf('deck1.vol')).toEqual([cc(7, { fine: true })]);
    expect(b.reg.bindingsOf('deck2.cue')).toEqual([]);
    expect(() => b.reg.importJson('not json')).toThrow(/JSON/);
    expect(() => b.reg.importJson('{"x":1}')).toThrow(/controls/);
    expect(b.reg.bindingsOf('deck1.vol')).toEqual([cc(7, { fine: true })]);
  });
});

describe('keyboard dispatch', () => {
  it('matches modifiers exactly', () => {
    const { reg, log } = setup([
      { target: 'deck1.play', binding: kb('KeyQ') },
      { target: 'deck2.cue', binding: kb('KeyQ', { shift: true }) },
    ]);
    expect(reg.handleKey(key('KeyQ'), 'down')).toBe(true);
    expect(log).toEqual(['play down']);
    reg.handleKey(key('KeyQ'), 'up');
    reg.handleKey(key('KeyQ', { shiftKey: true }), 'down');
    expect(log).toEqual(['play down', 'play up', 'cue down']);
    expect(reg.handleKey(key('KeyQ', { altKey: true }), 'down')).toBe(false);
    expect(reg.handleKey(key('KeyQ', { ctrlKey: true }), 'down')).toBe(false);
    expect(reg.handleKey(key('KeyQ', { metaKey: true }), 'down')).toBe(false);
    expect(reg.handleKey(key('KeyX'), 'down')).toBe(false);
  });

  it('presses buttons on down, releases on up even after the modifier let go, ignores repeats', () => {
    const { reg, log } = setup([{ target: 'deck2.cue', binding: kb('KeyW', { shift: true }) }]);
    reg.handleKey(key('KeyW', { shiftKey: true }), 'down');
    expect(reg.handleKey(key('KeyW', { shiftKey: true, repeat: true }), 'down')).toBe(true);
    expect(log).toEqual(['cue down']);
    expect(reg.handleKey(key('KeyW'), 'up')).toBe(true);
    expect(log).toEqual(['cue down', 'cue up']);
    reg.handleKey(key('KeyW'), 'up');
    expect(log).toHaveLength(2);
  });

  it('toggles act on press only', () => {
    const { reg, log } = setup([{ target: 'deck1.sync', binding: kb('KeyE') }]);
    reg.handleKey(key('KeyE'), 'down');
    reg.handleKey(key('KeyE', { repeat: true }), 'down');
    reg.handleKey(key('KeyE'), 'up');
    expect(log).toEqual(['sync']);
  });

  it('steps ranges by 1/20 per press and repeat, in both directions, via set or nudge', () => {
    const { reg, state, log } = setup([
      { target: 'deck1.vol', binding: kb('ArrowUp', { dir: 1 }) },
      { target: 'deck1.vol', binding: kb('ArrowDown', { dir: -1 }) },
      { target: 'deck1.eq.low', binding: kb('KeyL', { dir: -1, step: 0.1 }) },
    ]);
    reg.handleKey(key('ArrowUp'), 'down');
    reg.handleKey(key('ArrowUp', { repeat: true }), 'down');
    expect(state.vol).toBeCloseTo(0.6);
    reg.handleKey(key('ArrowDown'), 'down');
    expect(state.vol).toBeCloseTo(0.55);
    for (let i = 0; i < 40; i++) reg.handleKey(key('ArrowUp'), 'down');
    expect(state.vol).toBe(1);
    reg.handleKey(key('KeyL'), 'down');
    expect(log).toEqual(['nudge -0.100']);
  });

  it('releaseAll lets go of held buttons', () => {
    const { reg, log } = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    reg.handleKey(key('KeyQ'), 'down');
    reg.releaseAll();
    expect(log).toEqual(['play down', 'play up']);
  });

  it('ignores bindings of targets that are not registered', () => {
    const { reg } = setup([{ target: 'deck9.play', binding: kb('KeyZ') }]);
    expect(reg.handleKey(key('KeyZ'), 'down')).toBe(false);
  });
});

describe('MIDI dispatch', () => {
  it('maps notes to buttons, toggles and momentary ranges', async () => {
    const { reg, midi, log, state } = setup([
      { target: 'deck1.play', binding: note(36) },
      { target: 'deck1.sync', binding: note(37) },
      { target: 'deck1.vol', binding: note(38) },
    ]);
    await reg.startMidi();
    midi.feed([0x90, 36, 127]);
    midi.feed([0x90, 36, 0]);
    midi.feed([0x90, 37, 100]);
    midi.feed([0x80, 37, 0]);
    midi.feed([0x90, 38, 90]);
    expect(state.vol).toBe(1);
    midi.feed([0x80, 38, 0]);
    expect(state.vol).toBe(0);
    midi.feed([0x91, 36, 127]); // other channel
    midi.feed([0x90, 36, 127], 'Other Device');
    expect(log).toEqual(['play down', 'play up', 'sync']);
  });

  it('device-less bindings match any device; named ones only theirs (ignoring Windows port prefixes)', async () => {
    const { reg, midi, log } = setup([
      { target: 'deck1.play', binding: { type: 'midi', channel: 0, kind: 'note', number: 1 } },
      { target: 'deck2.cue', binding: { type: 'midi', device: '2- DDJ-400', channel: 0, kind: 'note', number: 2 } },
    ]);
    await reg.startMidi();
    midi.feed([0x90, 1, 1], 'Anything');
    midi.feed([0x90, 2, 1], 'DDJ-400');
    midi.feed([0x90, 2, 1], 'Nope');
    expect(log).toEqual(['play down', 'cue down']);
  });

  it('maps absolute CCs to ranges and CC switches to buttons', async () => {
    const { reg, midi, log, state } = setup([
      { target: 'deck1.vol', binding: cc(7) },
      { target: 'deck1.play', binding: cc(20) },
    ]);
    await reg.startMidi();
    midi.feed([0xb0, 7, 127]);
    expect(state.vol).toBe(1);
    midi.feed([0xb0, 7, 0]);
    expect(state.vol).toBe(0);
    midi.feed([0xb0, 20, 127]);
    midi.feed([0xb0, 20, 127]);
    midi.feed([0xb0, 20, 63]);
    expect(log).toEqual(['play down', 'play up']);
  });

  it('reads relative CCs for jogs (offset and two\'s complement)', async () => {
    const { reg, midi, state } = setup([
      { target: 'deck1.jog', binding: cc(33, { mode: 'offset' }) },
      { target: 'deck2.cue', binding: cc(1) },
    ]);
    await reg.startMidi();
    midi.feed([0xb0, 33, 65]);
    midi.feed([0xb0, 33, 65]);
    midi.feed([0xb0, 33, 63]);
    expect(state.jog).toBeCloseTo(1 / 128);
    midi.feed([0xb0, 33, 64]);
    expect(state.jog).toBeCloseTo(1 / 128);
    reg.removeBinding('deck1.jog', cc(33, { mode: 'offset' }));
    reg.addBinding('deck1.jog', cc(34, { mode: 'twos', ticksPerTurn: 64 }));
    midi.feed([0xb0, 34, 1]);
    midi.feed([0xb0, 34, 127]);
    midi.feed([0xb0, 34, 127]);
    expect(state.jog).toBeCloseTo(1 / 128 - 1 / 64);
  });

  it('presses the jog touch sensor from a note', async () => {
    const { reg, midi, log } = setup([{ target: 'deck1.jog', binding: note(54) }]);
    await reg.startMidi();
    midi.feed([0x90, 54, 127]);
    midi.feed([0x80, 54, 0]);
    expect(log).toEqual(['touch', 'untouch']);
  });

  it('combines 14-bit CC pairs (MSB then LSB at number + 32)', async () => {
    const { reg, midi, state } = setup([{ target: 'deck1.vol', binding: cc(9, { fine: true }) }]);
    await reg.startMidi();
    midi.feed([0xb0, 9, 127]);
    midi.feed([0xb0, 41, 127]);
    expect(state.vol).toBe(1);
    midi.feed([0xb0, 9, 64]);
    midi.feed([0xb0, 41, 0]);
    expect(state.vol).toBeCloseTo(8192 / 16383);
    midi.feed([0xb0, 41, 64]);
    expect(state.vol).toBeCloseTo((8192 + 64) / 16383);
  });

  it('maps pitch bend to a range', async () => {
    const { reg, midi, state } = setup([{ target: 'deck1.vol', binding: { type: 'midi', device: 'DDJ-400', channel: 0, kind: 'pitchbend', number: 0 } }]);
    await reg.startMidi();
    midi.feed([0xe0, 0x7f, 0x7f]);
    expect(state.vol).toBe(1);
    midi.feed([0xe0, 0x00, 0x00]);
    expect(state.vol).toBe(0);
  });

  it('sends LED states for lit note targets once per change', async () => {
    const { reg, midi, state } = setup([{ target: 'deck1.play', binding: note(11) }]);
    await reg.startMidi();
    expect(midi.sent).toEqual([['DDJ-400', [0x90, 11, 0]]]);
    reg.refreshLights();
    expect(midi.sent).toHaveLength(1);
    state.playing = true;
    reg.refreshLights();
    expect(midi.sent[1]).toEqual(['DDJ-400', [0x90, 11, 127]]);
  });
});

describe('learn', () => {
  it('detects relative CC modes', () => {
    expect(detectCcMode([1, 1, 1])).toBe('twos');
    expect(detectCcMode([1, 127, 1])).toBe('twos');
    expect(detectCcMode([127, 127])).toBe('twos');
    expect(detectCcMode([65, 65, 63])).toBe('offset');
    expect(detectCcMode([63])).toBe('offset');
    expect(detectCcMode([10, 30, 80])).toBe('absolute');
    expect(detectCcMode([127])).toBe('absolute');
    expect(detectCcMode([0, 127])).toBe('absolute');
    expect(detectCcMode([1, 2, 3, 20])).toBe('absolute');
    expect(detectCcMode([64, 64])).toBe('absolute');
  });

  it('learns a key, with modifiers and a direction for ranges', async () => {
    const { reg } = setup();
    const p = reg.learn('deck1.play');
    reg.handleKey(key('ShiftLeft', { shiftKey: true }), 'down');
    expect(reg.learning()).toBe('deck1.play');
    reg.handleKey(key('KeyA', { shiftKey: true }), 'down');
    expect(await p).toEqual({ binding: kb('KeyA', { shift: true }), movedFrom: undefined });
    expect(reg.learning()).toBeNull();
    expect(reg.bindingsOf('deck1.play')).toEqual([kb('KeyA', { shift: true })]);

    const q = reg.learn('deck1.vol', { dir: -1 });
    reg.handleKey(key('KeyS'), 'down');
    expect((await q)?.binding).toEqual(kb('KeyS', { dir: -1 }));
  });

  it('Escape cancels and changes nothing', async () => {
    const { reg } = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    const p = reg.learn('deck1.play');
    reg.handleKey(key('Escape'), 'down');
    expect(await p).toBeNull();
    expect(reg.hasCustomizations()).toBe(false);
    const q = reg.learn('deck1.play');
    reg.cancelLearn();
    expect(await q).toBeNull();
  });

  it('moves a binding another target used and reports where it came from', async () => {
    const { reg } = setup([{ target: 'deck1.play', binding: kb('KeyQ') }]);
    const p = reg.learn('deck2.cue');
    reg.handleKey(key('KeyQ'), 'down');
    const r = await p;
    expect(r?.movedFrom).toBe('deck1.play');
    expect(reg.bindingsOf('deck1.play')).toEqual([]);
    expect(reg.bindingsOf('deck2.cue')).toEqual([kb('KeyQ')]);
    // the same goes for addBinding
    reg.addBinding('deck1.sync', kb('KeyQ'));
    expect(reg.bindingsOf('deck2.cue')).toEqual([]);
  });

  it('learns notes and pitch bend at once', async () => {
    const { reg, midi } = setup();
    await reg.startMidi();
    const p = reg.learn('deck1.play');
    midi.feed([0x91, 40, 0]); // note-off alone does nothing
    expect(reg.learning()).toBe('deck1.play');
    midi.feed([0x91, 40, 99]);
    expect((await p)?.binding).toEqual({ type: 'midi', device: 'DDJ-400', channel: 1, kind: 'note', number: 40 });
    const q = reg.learn('deck1.vol');
    midi.feed([0xe2, 0, 64]);
    expect((await q)?.binding).toMatchObject({ kind: 'pitchbend', channel: 2 });
  });

  it('learns an absolute CC, a relative jog and a 14-bit pair', async () => {
    const { reg, midi } = setup();
    await reg.startMidi();
    let p = reg.learn('deck1.vol');
    for (const v of [3, 20, 55, 90]) midi.feed([0xb0, 7, v]);
    expect((await p)?.binding).toEqual({ type: 'midi', device: 'DDJ-400', channel: 0, kind: 'cc', number: 7 });

    p = reg.learn('deck1.jog');
    for (const v of [1, 1, 127, 2]) midi.feed([0xb1, 33, v]);
    expect((await p)?.binding).toMatchObject({ channel: 1, number: 33, mode: 'twos' });

    p = reg.learn('deck1.jog');
    for (const v of [65, 65, 63]) midi.feed([0xb1, 34, v]);
    expect((await p)?.binding).toMatchObject({ number: 34, mode: 'offset' });

    p = reg.learn('deck1.eq.low');
    midi.feed([0xb0, 41, 3]); // LSB first
    midi.feed([0xb0, 9, 50]);
    midi.feed([0xb0, 41, 9]);
    const b = (await p)?.binding;
    expect(b).toMatchObject({ number: 9, fine: true });
    expect((b as { mode?: string }).mode).toBeUndefined();
  });

  it('a learned MIDI binding then works, and starting a second learn cancels the first', async () => {
    const { reg, midi, log } = setup();
    await reg.startMidi();
    const first = reg.learn('deck1.play');
    const second = reg.learn('deck2.cue');
    expect(await first).toBeNull();
    midi.feed([0x90, 5, 127]);
    await second;
    midi.feed([0x90, 5, 127]);
    midi.feed([0x90, 5, 0]);
    expect(log).toEqual(['cue down', 'cue up']);
  });
});

describe('registry bookkeeping', () => {
  it('replaces targets with the same id and unregisters only its own', () => {
    const reg = new ControlRegistry({ storage: null, midi: new FakeMidi() });
    const a: ControlTarget = { id: 'x', label: 'A', group: 'G', kind: 'button' };
    const b: ControlTarget = { id: 'x', label: 'B', group: 'G', kind: 'button' };
    const offA = reg.register([a]);
    const offB = reg.register([b]);
    offA();
    expect(reg.target('x')).toBe(b);
    offB();
    expect(reg.target('x')).toBeUndefined();
  });

  it('notifies subscribers on change', () => {
    const { reg } = setup();
    const fn = vi.fn();
    const off = reg.subscribe(fn);
    reg.addBinding('deck1.play', kb('KeyA'));
    expect(fn).toHaveBeenCalled();
    const v = reg.version();
    off();
    reg.resetAll();
    expect(reg.version()).toBeGreaterThan(v);
  });
});
