// @vitest-environment jsdom
/**
 * The Multitrack view rendered in a DOM with a stand-in AudioContext: instrument tracks and the piano roll,
 * automation lanes, the wobble insert, MIDI import, and which tracks clips may go on.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MultitrackView } from '../src/ui/audio/MultitrackView';
import { AudioStore, type AudioOut } from '../src/ui/audio/store';

class FakeParam {
  value = 0;
  events: unknown[][] = [];
  setValueAtTime(v: number, t: number) { this.events.push(['set', v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v: number, t: number, c: number) { this.events.push(['target', v, t, c]); return this; }
  cancelScheduledValues(t: number) { this.events.push(['cancel', t]); return this; }
  cancelAndHoldAtTime(t: number) { this.events.push(['hold', t]); return this; }
}
class FakeNode {
  gain = new FakeParam(); frequency = new FakeParam(); Q = new FakeParam(); detune = new FakeParam(); pan = new FakeParam();
  threshold = new FakeParam(); knee = new FakeParam(); ratio = new FakeParam(); attack = new FakeParam(); release = new FakeParam(); delayTime = new FakeParam();
  type = ''; buffer: unknown = null; curve: unknown = null; oversample = 'none'; loop = false; loopStart = 0; loopEnd = 0; fftSize = 2048;
  started: unknown[][] = []; stopped: unknown[][] = [];
  connect<T>(n: T) { return n; }
  disconnect() {}
  start(...a: unknown[]) { this.started.push(a); }
  stop(...a: unknown[]) { this.stopped.push(a); }
  getFloatTimeDomainData(a: Float32Array) { a.fill(0); }
}
class FakeAudioBuffer {
  numberOfChannels: number; length: number; sampleRate: number; private data: Float32Array[];
  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.numberOfChannels = o.numberOfChannels; this.length = o.length; this.sampleRate = o.sampleRate;
    this.data = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length));
  }
  get duration() { return this.length / this.sampleRate; }
  getChannelData(c: number) { return this.data[c]; }
  copyToChannel(src: Float32Array, c: number) { this.data[c].set(src.subarray(0, this.length)); }
}
const sources: FakeNode[] = [];
const ctx = {
  currentTime: 0, sampleRate: 48000, state: 'running', destination: new FakeNode(), resume: async () => {},
  createGain: () => new FakeNode(), createBiquadFilter: () => new FakeNode(), createDynamicsCompressor: () => new FakeNode(),
  createStereoPanner: () => new FakeNode(), createAnalyser: () => new FakeNode(), createConvolver: () => new FakeNode(),
  createDelay: () => new FakeNode(), createWaveShaper: () => new FakeNode(),
  createBufferSource: () => { const n = new FakeNode(); sources.push(n); return n; },
  createBuffer: (ch: number, len: number, sr: number) => new FakeAudioBuffer({ numberOfChannels: ch, length: len, sampleRate: sr }),
};
const out = { get ctx() { return ctx; }, created: true } as unknown as AudioOut;

beforeAll(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).AudioBuffer = FakeAudioBuffer;
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  const g2d = new Proxy({} as Record<string | symbol, unknown>, { get: (t, k) => (k in t ? t[k] : () => undefined), set: (t, k, v) => { t[k] = v; return true; } });
  HTMLCanvasElement.prototype.getContext = (() => g2d) as never;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => false;
});

const logged: string[] = [];
const origError = console.error;
const origWarn = console.warn;
console.error = (...a: unknown[]) => { logged.push("error: " + a.map(String).join(" ").slice(0, 400)); };
console.warn = (...a: unknown[]) => { logged.push("warn: " + a.map(String).join(" ").slice(0, 400)); };
let root: Root | null = null;
let host: HTMLDivElement;
const errors: string[] = [];
const infos: string[] = [];
async function mount(addFile?: (store: AudioStore, f: File) => ReturnType<AudioStore['add']> | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const store = new AudioStore();
  await act(async () => {
    root!.render(
      <MultitrackView store={store} out={out} onError={(m) => errors.push(m)} onInfo={(m) => infos.push(m)} active registerStop={() => () => {}} addFile={addFile ? async (f) => addFile(store, f) : undefined} />,
    );
  });
  return store;
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
  errors.length = 0;
  infos.length = 0;
  if (logged.length) origError("CONSOLE:\n" + logged.join("\n"));
  expect(logged).toEqual([]);
  logged.length = 0;
});
const q = <T extends Element>(sel: string) => host.querySelector<T>(sel);
const qa = <T extends Element>(sel: string) => [...host.querySelectorAll<T>(sel)];
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function pointer(el: Element, type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, detail: 1, ...extra }));
  });
}
async function key(el: Element, k: string, extra: Record<string, unknown> = {}) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
  });
}
async function choose(sel: HTMLSelectElement, value: string) {
  await act(async () => {
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function click(el: Element) {
  await act(async () => (el as HTMLElement).click());
}

describe('multitrack view (smoke)', () => {
  it('adds an instrument track, draws, transposes and deletes notes in the piano roll, renders and plays', async () => {
    await mount();
    expect(qa('.ap-mt-head').length).toBe(4);
    await choose(q<HTMLSelectElement>('select[aria-label="Add a track"]')!, 'wub');
    expect(qa('.ap-mt-head').length).toBe(5);
    expect(q('.ap-mt-head.is-inst select[aria-label="Instrument"]')).not.toBeNull();
    expect(q('.ap-pr')).not.toBeNull();
    expect(q('.ap-pr-count')!.textContent).toContain('0 notes');
    expect(qa('.ap-clip.is-notes').length).toBe(1);
    const grid = q('.ap-pr-grid')!;
    await pointer(grid, 'pointerdown', 40, 5);
    await pointer(grid, 'pointermove', 80, 5);
    await pointer(grid, 'pointerup', 80, 5);
    expect(q('.ap-pr-count')!.textContent).toContain('1 note');
    expect(q('.ap-clip.is-notes .ap-clip-name')!.textContent).toContain('1 note');
    // a second, separate note
    await pointer(grid, 'pointerdown', 200, 30);
    await pointer(grid, 'pointerup', 200, 30);
    expect(q('.ap-pr-count')!.textContent).toContain('2 notes');
    // the clip's audio renders (here on the main thread: no workers in jsdom)
    await wait(500);
    expect(errors).toEqual([]);
    expect(q('.ap-mt-rendering')).toBeNull();
    expect(q('.ap-clip.is-notes .ap-clip-name')!.textContent).not.toContain('preparing');
    // keys: transpose then delete the selected note
    const pr = q('.ap-pr')!;
    await key(pr, 'ArrowUp');
    await key(pr, 'Delete');
    expect(q('.ap-pr-count')!.textContent).toContain('1 note');
    // undo brings it back
    await key(q('.ap-mt')!, 'z', { ctrlKey: true });
    expect(q('.ap-pr-count')!.textContent).toContain('2 notes');
    // play the clip on its own, then the arrangement
    await wait(300);
    const playClip = qa<HTMLButtonElement>('.ap-pr-bar button').find((b) => b.textContent?.includes('Play clip'))!;
    await click(playClip);
    expect(errors).toEqual([]);
    expect(qa<HTMLButtonElement>('.ap-pr-bar button').some((b) => b.textContent?.includes('Stop'))).toBe(true);
    const play = qa<HTMLButtonElement>('.ap-toolbar button').find((b) => b.title.startsWith('Play / stop'))!;
    await click(play);
    await wait(50);
    await click(play);
    expect(errors).toEqual([]);
    // the keyboard column previews a note
    const before = sources.length;
    await pointer(q('.ap-pr-keys')!, 'pointerdown', 10, 20);
    expect(sources.length).toBe(before + 1);
    // switch the instrument (drums) and change a knob-less choice
    await choose(q<HTMLSelectElement>('.ap-pr-inst select')!, 'drums');
    expect(q<HTMLSelectElement>('.ap-mt-head.is-inst select')!.value).toBe('drums');
    await wait(400);
    expect(errors).toEqual([]);
  });

  it('shows automation lanes, adds and paints points, opens the wobble insert', async () => {
    await mount();
    const autoBtn = qa<HTMLButtonElement>('button[aria-label="Automation lanes"]')[0];
    await click(autoBtn);
    expect(qa('.ap-mt-lanehead').length).toBe(1);
    expect(q('.ap-mt-lanehead')!.textContent).toContain('Volume');
    expect(qa('.ap-mt-auto').length).toBe(1);
    const svg = q('.ap-mt-auto svg')!;
    await pointer(svg, 'pointerdown', 100, 20);
    await pointer(svg, 'pointerup', 100, 20);
    expect(qa('.ap-mt-auto circle').length).toBe(1);
    // drag it
    await pointer(svg, 'pointerdown', 100, 20);
    await pointer(svg, 'pointermove', 160, 10);
    expect(q('.ap-auto-tag')).not.toBeNull();
    await pointer(svg, 'pointerup', 160, 10);
    expect(q('.ap-auto-tag')).toBeNull();
    expect(qa('.ap-mt-auto circle').length).toBe(1);
    // pencil: paint a stroke
    await click(q('.ap-mt-lanehead button[aria-label="Pencil"]')!);
    await pointer(svg, 'pointerdown', 300, 30);
    for (let x = 310; x <= 500; x += 10) await pointer(svg, 'pointermove', x, 30 - (x - 300) / 10);
    await pointer(svg, 'pointerup', 500, 10);
    expect(qa('.ap-mt-auto circle').length).toBeGreaterThan(1);
    // a second lane from the add row
    await choose(q<HTMLSelectElement>('.ap-mt-addlane select')!, 'wobbleRate');
    expect(qa('.ap-mt-lanehead').length).toBe(2);
    // adding a wobble lane switched the wobble on
    expect(qa('button[aria-label="Wobble insert"]')[0].className).toContain('is-on');
    // a rate lane: step points
    const rateSvg = qa('.ap-mt-auto svg')[1];
    await pointer(rateSvg, 'pointerdown', 120, 10);
    await pointer(rateSvg, 'pointerup', 120, 10);
    expect(qa('.ap-mt-auto')[1].querySelectorAll('circle').length).toBe(1);
    // the wobble panel
    await click(qa('button[aria-label="Wobble insert"]')[0]);
    expect(q('.ap-wob')).not.toBeNull();
    expect(q<HTMLSelectElement>('.ap-wob select')!.disabled).toBe(true); // the rate lane draws the speed
    await click(q('.ap-wob input[type="checkbox"]')!);
    expect(qa('button[aria-label="Wobble insert"]')[0].className).not.toContain('is-on');
    expect(q('.ap-mt-lanehead-warn')).not.toBeNull();
    await key(document.body, 'Escape');
    expect(q('.ap-wob')).toBeNull();
    // clear and remove a lane
    await click(q('.ap-mt-lanehead button[aria-label="Clear the lane"]')!);
    expect(qa('.ap-mt-auto')[0].querySelectorAll('circle').length).toBe(0);
    await click(qa('.ap-mt-lanehead button[aria-label^="Remove the"]')[0]);
    expect(qa('.ap-mt-lanehead').length).toBe(1);
    // hide the lanes
    await click(autoBtn);
    expect(qa('.ap-mt-lanehead').length).toBe(0);
    // play with lanes and the wobble
    const play = qa<HTMLButtonElement>('.ap-toolbar button').find((b) => b.title.startsWith('Play / stop'))!;
    await click(play);
    await wait(50);
    await click(play);
    expect(errors).toEqual([]);
  });

  it('imports a MIDI file as instrument tracks', async () => {
    await mount();
    const vlq = (n: number) => { const o = [n & 0x7f]; for (n >>= 7; n > 0; n >>= 7) o.unshift((n & 0x7f) | 0x80); return o; };
    const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const chunk = (id: string, body: number[]) => [...Array.from(id, (c) => c.charCodeAt(0)), ...u32(body.length), ...body];
    const name = (s: string) => [0, 0xff, 0x03, s.length, ...Array.from(s, (c) => c.charCodeAt(0))];
    const us = Math.round(60e6 / 140);
    const bytes = [
      ...chunk('MThd', [0, 1, 0, 3, 1, 0xe0]),
      ...chunk('MTrk', [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x2f, 0]),
      ...chunk('MTrk', [...name('Bass'), 0, 0x90, 36, 100, ...vlq(480), 0x80, 36, 0, 0, 0xff, 0x2f, 0]),
      ...chunk('MTrk', [...name('Drums'), 0, 0x99, 36, 100, ...vlq(120), 0x89, 36, 0, 0, 0xff, 0x2f, 0]),
    ];
    const file = new File([new Uint8Array(bytes)], 'song.mid', { type: 'audio/midi' });
    const input = q<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await wait(100);
    expect(errors).toEqual([]);
    expect(infos.join('\n')).toContain('Imported 2 parts');
    expect(q<HTMLInputElement>('.ap-toolbar input[type="number"]')!.value).toBe('140');
    const names = qa<HTMLInputElement>('.ap-mt-name').map((i) => i.value);
    expect(names).toEqual(['Bass', 'Drums']);
    const insts = qa<HTMLSelectElement>('.ap-mt-head.is-inst select').map((s) => s.value);
    expect(insts).toEqual(['sub', 'drums']);
    // double-click a note clip: the piano roll opens on it
    const clip = qa('.ap-clip.is-notes')[1];
    await pointer(clip, 'pointerdown', 5, 5, { detail: 2 });
    expect(q('.ap-pr')).not.toBeNull();
    expect(q('.ap-pr-count')!.textContent).toContain('1 note');
    expect(q('.ap-pr-keys')).not.toBeNull();
    await wait(400);
    expect(errors).toEqual([]);
  });
  it("keeps note clips on instrument tracks and file clips off them", async () => {
    const store = await mount();
    const ch = new Float32Array(48000).map((_, i) => Math.sin(i / 10) * 0.3);
    let f!: ReturnType<typeof store.add>;
    await act(async () => {
      f = store.add("Riff.wav", { sampleRate: 48000, channels: [ch, ch] } as never, { activate: false });
      f.tempo = null;
      store.emit();
    });
    await choose(q<HTMLSelectElement>("select[aria-label=\"Add a track\"]")!, "sub");
    expect(qa(".ap-mt-head").length).toBe(5);
    const lanes = q(".ap-mt-lanes")!;
    // drop the file on the instrument track (index 4: y from 24 + 4 * 76)
    const dt = { types: ["application/x-audio-pro-file"], files: [], getData: (t: string) => (t === "application/x-audio-pro-file" ? f.id : "") };
    await act(async () => {
      const ev = new Event("drop", { bubbles: true, cancelable: true });
      Object.assign(ev, { clientX: 80, clientY: 24 + 4 * 76 + 30, dataTransfer: dt });
      lanes.dispatchEvent(ev);
    });
    expect(qa(".ap-mt-head").length).toBe(6);
    expect(qa<HTMLInputElement>(".ap-mt-name").map((i) => i.value)[5]).toBe("Riff");
    expect(qa(".ap-clip:not(.is-notes)").length).toBe(1);
    // drag the note clip up onto audio track 0: it stays on its instrument track
    const noteClip = q(".ap-clip.is-notes")!;
    await pointer(noteClip, "pointerdown", 10, 24 + 4 * 76 + 30);
    await pointer(noteClip, "pointermove", 10, 24 + 30);
    await pointer(noteClip, "pointerup", 10, 24 + 30);
    const laneEls = qa(".ap-mt-lane");
    expect(laneEls[4].querySelector(".ap-clip.is-notes")).not.toBeNull();
    expect(laneEls[0].querySelector(".ap-clip")).toBeNull();
    // drag the file clip from track 5 onto the instrument track: it stays put; onto audio track 1: it moves
    const fileClip = q(".ap-clip:not(.is-notes)")!;
    await pointer(fileClip, "pointerdown", 85, 24 + 5 * 76 + 30);
    await pointer(fileClip, "pointermove", 85, 24 + 4 * 76 + 30);
    await pointer(fileClip, "pointerup", 85, 24 + 4 * 76 + 30);
    expect(qa(".ap-mt-lane")[4].querySelectorAll(".ap-clip").length).toBe(1);
    expect(qa(".ap-mt-lane")[5].querySelector(".ap-clip:not(.is-notes)")).not.toBeNull();
    const fileClip2 = q(".ap-clip:not(.is-notes)")!;
    await pointer(fileClip2, "pointerdown", 85, 24 + 5 * 76 + 30);
    await pointer(fileClip2, "pointermove", 85, 24 + 1 * 76 + 30);
    await pointer(fileClip2, "pointerup", 85, 24 + 1 * 76 + 30);
    expect(qa(".ap-mt-lane")[1].querySelector(".ap-clip:not(.is-notes)")).not.toBeNull();
    // double-click an empty spot of the instrument track: a second note clip, opened in the piano roll
    await pointer(qa(".ap-mt-lane")[4], "pointerdown", 600, 24 + 4 * 76 + 30, { detail: 2 });
    expect(qa(".ap-mt-lane")[4].querySelectorAll(".ap-clip.is-notes").length).toBe(2);
    expect(q(".ap-clip.is-notes.is-editing")).not.toBeNull();
    // a pan lane disables the mixer's Pan knob for that track
    await click(qa<HTMLButtonElement>("button[aria-label=\"Automation lanes\"]")[0]);
    await choose(q<HTMLSelectElement>(".ap-mt-addlane select")!, "pan");
    await click(qa<HTMLButtonElement>("button[aria-label=\"Mixer\"]")[0]);
    const knobOf = () => [...qa(".ap-strip")[0].querySelectorAll("[role=\"slider\"]")].find((k) => (k.getAttribute("aria-label") ?? "").startsWith("Pan"));
    expect(knobOf()?.getAttribute("aria-disabled")).not.toBe("true"); // an empty lane leaves the knob alone
    const panSvg = qa(".ap-mt-auto svg")[1];
    await pointer(panSvg, "pointerdown", 50, 10);
    await pointer(panSvg, "pointerup", 50, 10);
    expect(knobOf()?.getAttribute("aria-disabled")).toBe("true");
    // the session plays and bounces its buffers without errors
    const play = qa<HTMLButtonElement>(".ap-toolbar button").find((b) => b.title.startsWith("Play / stop"))!;
    await wait(400);
    await click(play);
    await wait(50);
    await click(play);
    expect(errors).toEqual([]);
  });
});

describe('multitrack view: files dropped from the desktop', () => {
  const tone = () => new Float32Array(48000).map((_, i) => Math.sin(i / 10) * 0.3);
  const decode = (store: AudioStore, f: File) => {
    if (/bad/.test(f.name)) return null;
    const ch = tone();
    const a = store.add(f.name, { sampleRate: 48000, channels: [ch, ch] } as never, { activate: false });
    a.tempo = null;
    return a;
  };
  const dropFiles = async (target: Element, files: File[], x: number, y: number) => {
    await act(async () => {
      const ev = new Event('drop', { bubbles: true, cancelable: true });
      Object.assign(ev, { clientX: x, clientY: y, altKey: false, dataTransfer: { types: ['Files'], files, getData: () => '' } });
      target.dispatchEvent(ev);
    });
    await wait(50);
  };

  it('an audio file dropped on a track lands on it; several more get new tracks', async () => {
    const store = await mount(decode);
    const lanes = q('.ap-mt-lanes')!;
    expect(qa('.ap-mt-head').length).toBe(4);
    // on Track 2 (y from 24 + 1 * 76)
    await dropFiles(lanes, [new File([new Uint8Array(4)], 'Vocal.wav', { type: 'audio/wav' })], 80, 24 + 76 + 30);
    expect(store.files.map((f) => f.name)).toEqual(['Vocal.wav']);
    expect(qa('.ap-mt-head').length).toBe(4);
    expect(qa('.ap-mt-lane')[1].querySelectorAll('.ap-clip').length).toBe(1);
    // two at once on Track 1: the first goes there, the second on a new track named after it; a file that can't be read is skipped
    await dropFiles(lanes, [new File([new Uint8Array(4)], 'Drums.wav'), new File([new Uint8Array(4)], 'Guitar.wav'), new File([new Uint8Array(4)], 'bad.wav')], 80, 24 + 30);
    expect(qa('.ap-mt-lane')[0].querySelectorAll('.ap-clip').length).toBe(1);
    expect(qa('.ap-mt-head').length).toBe(5);
    expect(qa<HTMLInputElement>('.ap-mt-head input')[4]?.value ?? qa('.ap-mt-head')[4].textContent).toContain('Guitar');
    expect(errors).toEqual([]);
  });

  it('without a way to add files it says where to drop them', async () => {
    await mount();
    await dropFiles(q('.ap-mt-lanes')!, [new File([new Uint8Array(4)], 'Vocal.wav')], 80, 54);
    expect(infos.join(' ')).toMatch(/Files first/);
    expect(qa('.ap-clip').length).toBe(0);
  });
});
