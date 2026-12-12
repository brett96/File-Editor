/**
 * Controller mapping for the DJ view: a registry of mappable controls (decks, EQs, faders, pads),
 * user-editable keyboard and MIDI bindings on top of a built-in layout, keyboard + MIDI dispatch,
 * "learn", and persistence.
 */
import { createWebMidiBackend, noteName, normDevice, webMidiAvailable, type MidiBackend, type MidiMessage, type MidiState } from './midi';

export type ControlKind = 'button' | 'toggle' | 'range' | 'jog';

export interface ControlTarget {
  /** stable id, e.g. 'deck1.play', 'deck3.eq.low', 'deck2.hot5', 'deck1.stem.vocals', 'mixer.crossfader', 'mixer.master', 'pads.p3' (decks are numbered 1-4) */
  id: string;
  /** e.g. 'Play / pause' */
  label: string;
  /** e.g. 'Deck A', 'Mixer', 'Pads' (the panel groups by it) */
  group: string;
  kind: ControlKind;
  /** range: current value 0..1 */
  get?(): number;
  /** range: set from 0..1 (absolute MIDI knobs/faders, 14-bit pitch faders) */
  set?(v: number): void;
  /** range/jog: move by a relative amount (range: in 0..1 units; jog: in revolutions of the platter, + = forward) */
  nudge?(delta: number): void;
  /** button/toggle/jog-touch: pressed and released (a toggle acts on press only; a button gets both) */
  press?(): void;
  release?(): void;
  /** for MIDI LED feedback: is it lit now (playing, on, set) */
  lit?(): boolean;
}

export type KeyBinding = {
  type: 'key';
  /** KeyboardEvent.code */
  code: string;
  shift?: boolean;
  alt?: boolean;
  ctrl?: boolean;
  /** range targets: -1 / +1 = step down / up per press (key repeat allowed) */
  dir?: 1 | -1;
  /** range: size of one step in 0..1 units (default 1/20); jog: revolutions per press (default 1/32) */
  step?: number;
};

export type MidiBinding = {
  type: 'midi';
  /** input name; absent = any */
  device?: string;
  /** 0-15 */
  channel: number;
  kind: 'cc' | 'note' | 'pitchbend';
  number: number;
  /** cc: absolute (0-127), relative 'offset' (64 = none, 65 = +1, 63 = -1) or 'twos' (1 = +1, 127 = -1) for jogs/encoders */
  mode?: 'absolute' | 'offset' | 'twos';
  /** 14-bit CC pair: number + 32 is the LSB */
  fine?: boolean;
  /** relative jog: ticks of one full platter turn (default 128) */
  ticksPerTurn?: number;
};

export type Binding = KeyBinding | MidiBinding;
export interface Mapping {
  target: string;
  binding: Binding;
}

export const STORAGE_KEY = 'fe.audio.bindings.v1';
/** one key press moves a range by this much (1/20 of its travel) */
export const KEY_STEP = 1 / 20;
export const KEY_JOG_STEP = 1 / 32;
export const DEFAULT_TICKS_PER_TURN = 128;
/** a relative encoder tick moves a (non-jog) range by this much */
export const RANGE_PER_TICK = 1 / 64;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// ── binding helpers ─────────────────────────────────────────────────────────────

const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn']);
export const isModifierCode = (code: string) => MODIFIER_CODES.has(code);

/** Same physical input (a key with the same modifiers; the same MIDI note / CC / pitch bend), ignoring direction and mode. */
export function sameSource(a: Binding, b: Binding): boolean {
  if (a.type === 'key' && b.type === 'key') return a.code === b.code && !!a.shift === !!b.shift && !!a.alt === !!b.alt && !!a.ctrl === !!b.ctrl;
  if (a.type === 'midi' && b.type === 'midi') return a.kind === b.kind && a.channel === b.channel && a.number === b.number && normDevice(a.device) === normDevice(b.device);
  return false;
}

/** Exactly the same binding including direction and mode. */
export function sameBinding(a: Binding, b: Binding): boolean {
  if (!sameSource(a, b)) return false;
  if (a.type === 'key' && b.type === 'key') return (a.dir ?? 0) === (b.dir ?? 0);
  if (a.type === 'midi' && b.type === 'midi') return (a.mode ?? 'absolute') === (b.mode ?? 'absolute') && !!a.fine === !!b.fine;
  return false;
}

const KEY_NAMES: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Num Enter',
  Escape: 'Esc',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
};

export function keyName(code: string): string {
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
  return code;
}

export function bindingLabel(b: Binding): string {
  if (b.type === 'key') {
    const mods = `${b.ctrl ? 'Ctrl+' : ''}${b.alt ? 'Alt+' : ''}${b.shift ? 'Shift+' : ''}`;
    return `${mods}${keyName(b.code)}${b.dir === 1 ? ' (up)' : b.dir === -1 ? ' (down)' : ''}`;
  }
  const ch = b.channel + 1;
  if (b.kind === 'note') return `MIDI ch ${ch} note ${noteName(b.number)}`;
  if (b.kind === 'pitchbend') return `MIDI ch ${ch} pitch bend`;
  if (b.mode === 'offset' || b.mode === 'twos') return `MIDI jog ch${ch} CC ${b.number} (relative)`;
  return `MIDI ch ${ch} CC ${b.number}${b.fine ? ' (14-bit)' : ''}`;
}

/** Longer description for tooltips: what the binding is and where it comes from. */
export function bindingDetail(b: Binding): string {
  if (b.type === 'key') return `The keyboard shortcut ${bindingLabel(b)}.`;
  const dev = b.device ? ` from "${b.device}"` : ' from any MIDI controller';
  return `${bindingLabel(b)}${dev}.`;
}

/**
 * Tells absolute CC values from relative jog / encoder ones. Relative controllers send values
 * next to 64 (offset: 63 / 65) or next to 0 and 127 (two's complement: 1 / 127).
 */
export function detectCcMode(values: number[]): 'absolute' | 'offset' | 'twos' {
  if (!values.length) return 'absolute';
  if (values.every((v) => v >= 61 && v <= 67) && values.some((v) => v !== 64)) return 'offset';
  const small = (v: number) => v >= 1 && v <= 3;
  const big = (v: number) => v >= 125 && v <= 127;
  if (values.every((v) => small(v) || big(v))) {
    // both directions seen, or one direction repeated; a lone 127 is just a button and a slow fader starts 1, 2, 3
    if (values.some(small) && values.some(big)) return 'twos';
    if (values.length >= 2 && values.every(big)) return 'twos';
    if (values.length >= 3 && values.every((v) => v <= 2)) return 'twos';
  }
  return 'absolute';
}

function sanitizeBinding(x: unknown): Binding | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (o.type === 'key') {
    if (typeof o.code !== 'string' || !o.code) return null;
    const b: KeyBinding = { type: 'key', code: o.code };
    if (o.shift === true) b.shift = true;
    if (o.alt === true) b.alt = true;
    if (o.ctrl === true) b.ctrl = true;
    if (o.dir === 1 || o.dir === -1) b.dir = o.dir;
    if (typeof o.step === 'number' && o.step > 0 && o.step <= 1) b.step = o.step;
    return b;
  }
  if (o.type === 'midi') {
    const int = (v: unknown, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null);
    const channel = int(o.channel, 15);
    const number = int(o.number, 127);
    if (channel === null || number === null) return null;
    if (o.kind !== 'cc' && o.kind !== 'note' && o.kind !== 'pitchbend') return null;
    const b: MidiBinding = { type: 'midi', channel, kind: o.kind, number };
    if (typeof o.device === 'string' && o.device) b.device = o.device;
    if (o.mode === 'offset' || o.mode === 'twos') b.mode = o.mode;
    if (o.fine === true) b.fine = true;
    if (typeof o.ticksPerTurn === 'number' && o.ticksPerTurn > 0 && o.ticksPerTurn <= 4096) b.ticksPerTurn = o.ticksPerTurn;
    return b;
  }
  return null;
}

function sanitizeList(x: unknown): Binding[] {
  const out: Binding[] = [];
  if (Array.isArray(x)) for (const item of x) {
    const b = sanitizeBinding(item);
    if (b && !out.some((o) => sameBinding(o, b))) out.push(b);
  }
  return out;
}

// ── the registry ────────────────────────────────────────────────────────────────

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RegistryOptions {
  /** where user changes are kept (default: localStorage when there is one) */
  storage?: StorageLike | null;
  /** MIDI access (default: Web MIDI, created on first use) */
  midi?: MidiBackend | null;
  /** how long learn listens to one CC to tell absolute from relative (default 400 ms) */
  settleMs?: number;
}

export interface LearnResult {
  binding: Binding;
  /** the id of the target that had this input before; it was moved here */
  movedFrom?: string;
}

interface LearnState {
  targetId: string;
  dir?: 1 | -1;
  resolve: (r: LearnResult | null) => void;
  cc: { device: string; channel: number; first: number; samples: Map<number, number[]>; timer: ReturnType<typeof setTimeout> } | null;
}

export class ControlRegistry {
  private targetMap = new Map<string, ControlTarget>();
  private defaults: Record<string, Binding[]> = {};
  private custom: Record<string, Binding[]> = {};
  private listeners = new Set<() => void>();
  private ver = 0;
  private flat: Mapping[] | null = null;
  private storage: StorageLike | null;
  private backend: MidiBackend | null;
  private backendMade: boolean;
  private midiOn = false;
  private offMsg: (() => void) | null = null;
  private offChange: (() => void) | null = null;
  private learnState: LearnState | null = null;
  private settleMs: number;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  /** keys whose button targets are down, released on key up (whatever the modifiers have become) */
  private heldKeys = new Map<string, ControlTarget[]>();
  private midiHeld = new Map<string, ControlTarget[]>();
  private fineState = new Map<string, { msb: number; lsb: number }>();
  private lightCache = new Map<string, boolean>();

  constructor(opts: RegistryOptions = {}) {
    this.storage = opts.storage !== undefined ? opts.storage : defaultStorage();
    this.backend = opts.midi ?? null;
    this.backendMade = opts.midi !== undefined;
    this.settleMs = opts.settleMs ?? 400;
    this.load();
  }

  // ── targets ──
  register(targets: ControlTarget[]): () => void {
    for (const t of targets) this.targetMap.set(t.id, t);
    this.changed(false);
    return () => {
      let any = false;
      for (const t of targets) if (this.targetMap.get(t.id) === t) {
        this.targetMap.delete(t.id);
        any = true;
      }
      if (any) this.changed(false);
    };
  }
  targets(): ControlTarget[] {
    return [...this.targetMap.values()];
  }
  target(id: string): ControlTarget | undefined {
    return this.targetMap.get(id);
  }

  // ── bindings ──
  setDefaults(mappings: Mapping[]): void {
    const d: Record<string, Binding[]> = {};
    for (const m of mappings) {
      const b = sanitizeBinding(m.binding);
      if (!b) continue;
      const list = (d[m.target] ??= []);
      if (!list.some((x) => sameBinding(x, b))) list.push(b);
    }
    this.defaults = d;
    this.changed(false);
  }
  /** all bindings now in force (the defaults of targets the user left alone, plus the user's own) */
  mappings(): Mapping[] {
    if (!this.flat) {
      const out: Mapping[] = [];
      const ids = new Set([...Object.keys(this.defaults), ...Object.keys(this.custom)]);
      for (const id of ids) for (const binding of this.bindingsOf(id)) out.push({ target: id, binding });
      this.flat = out;
    }
    return this.flat;
  }
  bindingsOf(id: string): Binding[] {
    return this.custom[id] ?? this.defaults[id] ?? [];
  }
  /** is this exact binding part of the built-in layout of the target */
  isDefault(id: string, b: Binding): boolean {
    return (this.defaults[id] ?? []).some((d) => sameBinding(d, b));
  }
  /** has the user changed this target from the built-in layout */
  isCustomized(id: string): boolean {
    return id in this.custom;
  }
  hasCustomizations(): boolean {
    return Object.keys(this.custom).length > 0;
  }
  /** a bumped number on every change, for useSyncExternalStore */
  version(): number {
    return this.ver;
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  addBinding(targetId: string, b: Binding): void {
    const nb = sanitizeBinding(b);
    if (nb) this.commit(targetId, nb);
  }
  removeBinding(targetId: string, b: Binding): void {
    const list = this.bindingsOf(targetId).filter((x) => !sameBinding(x, b));
    if (list.length === this.bindingsOf(targetId).length) return;
    this.setList(targetId, list);
    this.changed();
  }
  resetTarget(targetId: string): void {
    if (!(targetId in this.custom)) return;
    delete this.custom[targetId];
    this.changed();
  }
  resetAll(): void {
    this.custom = {};
    this.changed();
  }

  /** puts the binding on the target, taking it away from any other target that used the same input */
  private commit(targetId: string, nb: Binding): string | undefined {
    let movedFrom: string | undefined;
    for (const m of this.mappings()) {
      if (m.target !== targetId && sameSource(m.binding, nb)) {
        const rest = this.bindingsOf(m.target).filter((x) => !sameSource(x, nb));
        this.setList(m.target, rest);
        movedFrom ??= m.target;
      }
    }
    const own = this.bindingsOf(targetId).filter((x) => !sameSource(x, nb));
    this.setList(targetId, [...own, nb]);
    this.changed();
    return movedFrom;
  }
  private setList(id: string, list: Binding[]) {
    // equal to the built-in layout again: no override needed
    const def = this.defaults[id] ?? [];
    if (list.length === def.length && list.every((b) => def.some((d) => sameBinding(d, b)))) delete this.custom[id];
    else this.custom[id] = list;
    this.flat = null;
  }

  // ── persistence ──
  private load() {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return;
      const j = JSON.parse(raw) as { custom?: Record<string, unknown> };
      for (const [id, list] of Object.entries(j.custom ?? {})) this.custom[id] = sanitizeList(list);
    } catch {
      /* damaged storage: start from the defaults */
    }
  }
  private save() {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify({ version: 1, custom: this.custom }));
    } catch {
      /* storage full or unavailable */
    }
  }
  private changed(persist = true) {
    this.flat = null;
    if (persist) this.save();
    this.notify();
  }
  private notify() {
    this.ver++;
    for (const f of [...this.listeners]) f();
  }

  exportJson(): string {
    return JSON.stringify({ app: 'audio-pro-controls', version: 1, custom: this.custom }, null, 2);
  }
  /** replaces the user's changes with the file's; throws an Error with a plain message when it is not a controls file */
  importJson(json: string): void {
    let j: unknown;
    try {
      j = JSON.parse(json);
    } catch {
      throw new Error('This file is not valid JSON.');
    }
    const next: Record<string, Binding[]> = {};
    if (Array.isArray(j)) {
      // a plain list of mappings: a full layout
      const grouped: Record<string, Binding[]> = {};
      for (const m of j) {
        const b = sanitizeBinding((m as Mapping)?.binding);
        const t = (m as Mapping)?.target;
        if (b && typeof t === 'string') (grouped[t] ??= []).push(b);
      }
      for (const id of Object.keys(this.defaults)) grouped[id] ??= [];
      Object.assign(next, grouped);
    } else if (j && typeof j === 'object' && (j as { custom?: unknown }).custom && typeof (j as { custom: unknown }).custom === 'object') {
      for (const [id, list] of Object.entries((j as { custom: Record<string, unknown> }).custom)) next[id] = sanitizeList(list);
    } else {
      throw new Error('This file does not look like a controls layout exported from Audio Pro.');
    }
    this.custom = {};
    for (const [id, list] of Object.entries(next)) this.setList(id, list);
    this.changed();
  }

  // ── keyboard ──
  handleKey(e: KeyboardEvent, phase: 'down' | 'up'): boolean {
    if (this.learnState) return phase === 'down' ? this.learnKey(e) : false;
    const code = e.code;
    let handled = false;
    if (phase === 'up') {
      const held = this.heldKeys.get(code);
      if (held) {
        this.heldKeys.delete(code);
        for (const t of held) t.release?.();
        handled = true;
      }
    }
    if (!code || isModifierCode(code) || e.metaKey) return handled;
    const hits = this.mappings().filter((m) => {
      const b = m.binding;
      return b.type === 'key' && b.code === code && !!b.shift === e.shiftKey && !!b.alt === e.altKey && !!b.ctrl === e.ctrlKey;
    });
    for (const { target, binding } of hits) {
      const t = this.targetMap.get(target);
      if (!t || binding.type !== 'key') continue;
      handled = true;
      if (phase === 'up') continue;
      const dir = binding.dir ?? 1;
      if (t.kind === 'range') {
        stepRange(t, dir * (binding.step ?? KEY_STEP));
      } else if (t.kind === 'jog' && binding.dir) {
        t.nudge?.(binding.dir * (binding.step ?? KEY_JOG_STEP));
      } else if (!e.repeat) {
        t.press?.();
        if (t.kind !== 'toggle') {
          const held = this.heldKeys.get(code) ?? [];
          held.push(t);
          this.heldKeys.set(code, held);
        }
      }
    }
    return handled;
  }

  /** lets go of everything held by key or MIDI note (call when the DJ view loses focus) */
  releaseAll(): void {
    const keys = [...this.heldKeys.values(), ...this.midiHeld.values()].flat();
    this.heldKeys.clear();
    this.midiHeld.clear();
    for (const t of keys) t.release?.();
  }

  // ── MIDI ──
  private getBackend(): MidiBackend {
    if (!this.backend) this.backend = createWebMidiBackend();
    return this.backend;
  }
  async startMidi(): Promise<void> {
    const be = this.getBackend();
    if (!this.midiOn) {
      this.midiOn = true;
      this.offMsg = be.onMessage((m) => this.handleMidi(m));
      this.offChange = be.onChange(() => {
        this.lightCache.clear();
        this.notify();
        this.refreshLights();
      });
    }
    try {
      await be.start();
    } catch {
      /* the backend reports its own errors in state() */
    }
    this.lightCache.clear();
    this.notify();
    this.refreshLights();
  }
  stopMidi(): void {
    this.offMsg?.();
    this.offChange?.();
    this.offMsg = this.offChange = null;
    this.midiOn = false;
  }
  midiState(): MidiState {
    return this.backend ? this.backend.state() : { available: webMidiAvailable(), started: false, inputs: [], outputs: [] };
  }

  /** feeds one MIDI message in (the backend calls this; tests too) */
  handleMidi(msg: MidiMessage): void {
    if (this.learnState) {
      this.learnMidi(msg);
      return;
    }
    for (const { target: id, binding: b } of this.mappings()) {
      if (b.type !== 'midi' || b.channel !== msg.channel) continue;
      if (b.device && normDevice(b.device) !== normDevice(msg.device)) continue;
      const t = this.targetMap.get(id);
      if (!t) continue;
      if (b.kind === 'note') {
        if ((msg.type === 'noteon' || msg.type === 'noteoff') && msg.number === b.number) this.midiButton(t, msg.type === 'noteon', `${msg.device}|${msg.channel}|n${b.number}|${id}`);
      } else if (b.kind === 'pitchbend') {
        if (msg.type === 'pitchbend') {
          const v = msg.value / 16383;
          if (t.kind === 'range') t.set?.(v);
          else if (t.kind === 'button' || t.kind === 'toggle') this.midiAbsButton(t, v >= 0.75, `${msg.device}|${msg.channel}|pb|${id}`);
        }
      } else if (msg.type === 'cc') {
        this.midiCc(t, id, b, msg);
      }
    }
  }

  private midiButton(t: ControlTarget, down: boolean, key: string) {
    if (t.kind === 'range') {
      t.set?.(down ? 1 : 0);
    } else if (t.kind === 'toggle') {
      if (down) t.press?.();
    } else if (down) {
      t.press?.();
      this.midiHeld.set(key, [t]);
    } else {
      this.midiHeld.delete(key);
      t.release?.();
    }
  }
  /** a CC or pitch bend used as a switch: acts on the change across the middle */
  private midiAbsButton(t: ControlTarget, down: boolean, key: string) {
    const was = this.midiHeld.has(key);
    if (down === was) return;
    if (down) this.midiHeld.set(key, []);
    else this.midiHeld.delete(key);
    this.midiButton(t, down, key);
  }

  private midiCc(t: ControlTarget, id: string, b: MidiBinding, msg: MidiMessage) {
    const mode = b.mode ?? 'absolute';
    if (mode === 'absolute') {
      if (b.fine && t.kind === 'range') {
        const key = `${normDevice(msg.device)}|${msg.channel}|${b.number}`;
        const st = this.fineState.get(key) ?? { msb: 0, lsb: 0 };
        if (msg.number === b.number) st.msb = msg.value;
        else if (msg.number === b.number + 32) st.lsb = msg.value;
        else return;
        this.fineState.set(key, st);
        t.set?.(clamp01(((st.msb << 7) | st.lsb) / 16383));
        return;
      }
      if (msg.number !== b.number) return;
      if (t.kind === 'range') t.set?.(msg.value / 127);
      else if (t.kind === 'button' || t.kind === 'toggle') this.midiAbsButton(t, msg.value >= 64, `${msg.device}|${msg.channel}|cc${b.number}|${id}`);
      return;
    }
    if (msg.number !== b.number) return;
    const ticks = mode === 'offset' ? msg.value - 64 : msg.value < 64 ? msg.value : msg.value - 128;
    if (!ticks) return;
    if (t.kind === 'jog') t.nudge?.(ticks / (b.ticksPerTurn ?? DEFAULT_TICKS_PER_TURN));
    else if (t.kind === 'range') stepRange(t, ticks * RANGE_PER_TICK);
    else {
      t.press?.();
      if (t.kind === 'button') t.release?.();
    }
  }

  /** sends LED states for every note-bound target that has lit(); call after state changes */
  refreshLights(): void {
    const be = this.backend;
    if (!be || !this.midiOn) return;
    for (const { target: id, binding: b } of this.mappings()) {
      if (b.type !== 'midi' || b.kind !== 'note' || !b.device) continue;
      const t = this.targetMap.get(id);
      if (!t?.lit) continue;
      const on = !!t.lit();
      const key = `${b.device}|${b.channel}|${b.number}`;
      if (this.lightCache.get(key) === on) continue;
      this.lightCache.set(key, on);
      be.send(b.device, [0x90 | b.channel, b.number, on ? 127 : 0]);
    }
  }

  // ── learn ──
  /** the id of the target waiting for an input, or null */
  learning(): string | null {
    return this.learnState?.targetId ?? null;
  }
  learn(targetId: string, opts: { dir?: 1 | -1 } = {}): Promise<LearnResult | null> {
    this.cancelLearn();
    return new Promise((resolve) => {
      this.learnState = { targetId, dir: opts.dir, resolve, cc: null };
      if (typeof window !== 'undefined') {
        this.keyHandler = (e) => {
          // capture phase: the next key belongs to learn, whatever has focus
          e.preventDefault();
          e.stopImmediatePropagation();
          e.stopPropagation();
          if (e.type === 'keydown') this.learnKey(e);
        };
        window.addEventListener('keydown', this.keyHandler, true);
        window.addEventListener('keyup', this.keyHandler, true);
      }
      this.notify();
    });
  }
  cancelLearn(): void {
    this.finishLearn(null);
  }
  private finishLearn(result: LearnResult | null) {
    const s = this.learnState;
    if (!s) return;
    if (s.cc) clearTimeout(s.cc.timer);
    this.learnState = null;
    if (this.keyHandler && typeof window !== 'undefined') {
      const h = this.keyHandler;
      window.removeEventListener('keydown', h, true);
      // keep swallowing the key-up of the key just learned
      setTimeout(() => window.removeEventListener('keyup', h, true), 0);
    }
    this.keyHandler = null;
    s.resolve(result);
    this.notify();
  }
  private learnDone(binding: Binding) {
    const s = this.learnState;
    if (!s) return;
    const movedFrom = this.commit(s.targetId, binding);
    this.finishLearn({ binding, movedFrom });
  }
  private learnKey(e: KeyboardEvent): boolean {
    if (e.repeat) return true;
    const code = e.code;
    if (code === 'Escape' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      this.finishLearn(null);
      return true;
    }
    if (!code || isModifierCode(code)) return true;
    const t = this.targetMap.get(this.learnState?.targetId ?? '');
    const b: KeyBinding = { type: 'key', code };
    if (e.shiftKey) b.shift = true;
    if (e.altKey) b.alt = true;
    if (e.ctrlKey) b.ctrl = true;
    if (t?.kind === 'range') b.dir = this.learnState?.dir ?? 1;
    this.learnDone(b);
    return true;
  }
  private learnMidi(msg: MidiMessage) {
    const s = this.learnState;
    if (!s) return;
    if (s.cc) {
      if (msg.type === 'cc' && msg.device === s.cc.device && msg.channel === s.cc.channel) {
        const list = s.cc.samples.get(msg.number) ?? [];
        list.push(msg.value);
        s.cc.samples.set(msg.number, list);
      }
      return;
    }
    if (msg.type === 'noteon') {
      this.learnDone({ type: 'midi', device: msg.device || undefined, channel: msg.channel, kind: 'note', number: msg.number });
    } else if (msg.type === 'pitchbend') {
      this.learnDone({ type: 'midi', device: msg.device || undefined, channel: msg.channel, kind: 'pitchbend', number: 0 });
    } else if (msg.type === 'cc') {
      // keep listening a moment: a jog sends small steps around 64 / 0 / 127, a fader sweeps
      const cc = { device: msg.device, channel: msg.channel, first: msg.number, samples: new Map<number, number[]>([[msg.number, [msg.value]]]), timer: setTimeout(() => this.finishCc(), this.settleMs) };
      s.cc = cc;
    }
  }
  private finishCc() {
    const cc = this.learnState?.cc;
    if (!cc) return;
    let number = cc.first;
    let fine = false;
    for (const n of cc.samples.keys()) {
      if (n < 32 && cc.samples.has(n + 32)) {
        number = n;
        fine = true;
        break;
      }
    }
    const mode = fine ? 'absolute' : detectCcMode(cc.samples.get(number) ?? []);
    const b: MidiBinding = { type: 'midi', device: cc.device || undefined, channel: cc.channel, kind: 'cc', number };
    if (!b.device) delete b.device;
    if (mode !== 'absolute') b.mode = mode;
    if (fine) b.fine = true;
    this.learnDone(b);
  }
}

function stepRange(t: ControlTarget, d: number) {
  if (t.nudge) t.nudge(d);
  else if (t.get && t.set) t.set(clamp01(t.get() + d));
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** the app-wide registry */
export const controls = new ControlRegistry();
