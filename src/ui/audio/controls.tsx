/**
 * Hardware-style controls for Audio Pro: knobs (drag up / down, Shift for fine, double-click
 * to reset, arrow keys, wheel), vertical faders and level meters. All are keyboard accessible
 * (role="slider" with aria values) and cheap to render.
 */
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { capturePointer } from './touch';

interface SliderProps {
  value: number;
  min: number;
  max: number;
  /** value on double-click */
  reset?: number;
  step?: number;
  onChange: (v: number) => void;
  label: string;
  /** text under / beside the control */
  format?: (v: number) => string;
  /** an arc from the centre (EQ, pan) instead of from the minimum */
  bipolar?: boolean;
  disabled?: boolean;
  className?: string;
  /** logarithmic mapping (frequencies) */
  log?: boolean;
  /** what it does and how it changes the sound, for the tooltip (a beginner's explanation) */
  help?: string;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const shown = (p: SliderProps, v: number) => (p.format ? p.format(v) : String(v));

/** The tooltip: name and value, what it does, then how to work it. */
function tip(p: SliderProps, how: string): string {
  const reset = p.reset !== undefined ? ` Double-click resets it (to ${shown(p, p.reset)}).` : '';
  return `${p.label}: ${shown(p, p.value)}${p.help ? `\n${p.help}` : ''}\n${how}${reset}`;
}

function toNorm(v: number, { min, max, log }: Pick<SliderProps, 'min' | 'max' | 'log'>) {
  if (log && min > 0) return Math.log(v / min) / Math.log(max / min);
  return (v - min) / (max - min);
}

function fromNorm(t: number, { min, max, log, step }: Pick<SliderProps, 'min' | 'max' | 'log' | 'step'>) {
  const u = clamp(t, 0, 1);
  let v = log && min > 0 ? min * Math.pow(max / min, u) : min + u * (max - min);
  if (step) v = Math.round(v / step) * step;
  return clamp(Number(v.toFixed(6)), min, max);
}

function keyStep(e: KeyboardEvent, p: SliderProps): boolean {
  const t = toNorm(p.value, p);
  const d = e.shiftKey ? 0.1 : 0.01;
  let next: number | null = null;
  if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = t + d;
  else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = t - d;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = 1;
  else if ((e.key === 'Enter' || e.key === ' ') && p.reset !== undefined) {
    p.onChange(p.reset);
    return true;
  }
  if (next === null) return false;
  p.onChange(fromNorm(next, p));
  return true;
}

/** Drag vertically: 200 px from end to end (Shift: 10× finer). */
/**
 * Dragging a knob or fader. Each control follows the one pointer that grabbed it, so on a touch
 * screen every finger can work a control of its own at the same time (two EQs and a fader).
 */
function useDrag(p: SliderProps, axis: 'y' | 'x', span = 200) {
  const ref = useRef<{ y: number; t: number; id: number } | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const end = (e: RPointerEvent<HTMLElement>) => {
    if (ref.current?.id === e.pointerId) ref.current = null;
  };
  return {
    /** `jump`: moves the control to where it was pressed first (a fader's track) and gives that position, 0 … 1 */
    onPointerDown(e: RPointerEvent<HTMLElement>, jump?: () => number | undefined) {
      if (p.disabled || e.button !== 0 || ref.current) return;
      e.preventDefault();
      capturePointer(e.currentTarget as HTMLElement, e.pointerId);
      // (a second finger elsewhere then takes the focus: harmless, the drag goes on)
      (e.currentTarget as HTMLElement).focus({ preventScroll: true });
      const t = jump?.() ?? toNorm(p.value, p);
      ref.current = { y: axis === 'y' ? e.clientY : e.clientX, t: clamp(t, 0, 1), id: e.pointerId };
    },
    onPointerMove(e: RPointerEvent<HTMLElement>) {
      const s = ref.current;
      if (!s || s.id !== e.pointerId) return;
      const cur = axis === 'y' ? e.clientY : e.clientX;
      const delta = (axis === 'y' ? s.y - cur : cur - s.y) / span / (e.shiftKey ? 10 : 1);
      s.y = cur;
      s.t = clamp(s.t + delta, 0, 1);
      latest.current.onChange(fromNorm(s.t, latest.current));
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onDoubleClick() {
      if (p.reset !== undefined && !p.disabled) p.onChange(p.reset);
    },
  };
}

export function Knob(p: SliderProps & { size?: number; color?: string; children?: ReactNode }) {
  const size = p.size ?? 40;
  const drag = useDrag(p, 'y');
  const t = clamp(toNorm(p.value, p), 0, 1);
  const a0 = -135;
  const a1 = 135;
  const angle = a0 + t * (a1 - a0);
  const r = size / 2 - 4;
  const c = size / 2;
  const arc = (from: number, to: number) => {
    const rad = (d: number) => ((d - 90) * Math.PI) / 180;
    const x0 = c + r * Math.cos(rad(from));
    const y0 = c + r * Math.sin(rad(from));
    const x1 = c + r * Math.cos(rad(to));
    const y1 = c + r * Math.sin(rad(to));
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    const sweep = to > from ? 1 : 0;
    return `M${x0} ${y0} A${r} ${r} 0 ${large} ${sweep} ${x1} ${y1}`;
  };
  const centre = p.bipolar ? 0 : a0;
  const ind = ((angle - 90) * Math.PI) / 180;
  return (
    <div className={`ap-knob${p.disabled ? ' is-disabled' : ''}${p.className ? ` ${p.className}` : ''}`} style={{ '--knob': p.color } as CSSProperties}>
      <div
        role="slider"
        tabIndex={p.disabled ? -1 : 0}
        aria-label={p.label}
        aria-valuemin={p.min}
        aria-valuemax={p.max}
        aria-valuenow={Number(p.value.toFixed(3))}
        aria-valuetext={p.format ? p.format(p.value) : undefined}
        aria-disabled={p.disabled}
        title={tip(p, 'Drag up or down to turn it (hold Shift for fine moves), or use the mouse wheel or the arrow keys.')}
        className="ap-knob-dial"
        style={{ width: size, height: size }}
        onKeyDown={(e) => {
          if (!p.disabled && keyStep(e, p)) e.preventDefault();
        }}
        onWheel={(e) => {
          if (p.disabled) return;
          const t2 = toNorm(p.value, p) + (e.deltaY < 0 ? 0.02 : -0.02) * (e.shiftKey ? 0.2 : 1);
          p.onChange(fromNorm(t2, p));
        }}
        {...drag}
      >
        <svg width={size} height={size} aria-hidden="true">
          <path d={arc(a0, a1)} className="ap-knob-track" />
          {Math.abs(angle - centre) > 0.5 && <path d={angle > centre ? arc(centre, angle) : arc(angle, centre)} className="ap-knob-value" />}
          <circle cx={c} cy={c} r={r - 5} className="ap-knob-cap" />
          <line x1={c + (r - 12) * Math.cos(ind) * 0.2} y1={c + (r - 12) * Math.sin(ind) * 0.2} x2={c + (r - 6) * Math.cos(ind)} y2={c + (r - 6) * Math.sin(ind)} className="ap-knob-pointer" />
        </svg>
      </div>
      <span className="ap-knob-label">{p.children ?? p.label}</span>
      {p.format && <span className="ap-knob-value-text">{p.format(p.value)}</span>}
    </div>
  );
}

/** A vertical (or horizontal) fader. */
export function Fader(p: SliderProps & { length?: number; horizontal?: boolean; ticks?: number[] }) {
  const length = p.length ?? 140;
  const drag = useDrag(p, p.horizontal ? 'x' : 'y', length);
  const t = clamp(toNorm(p.value, p), 0, 1);
  const trackRef = useRef<HTMLDivElement>(null);
  const style = p.horizontal ? { width: length } : { height: length };
  const capStyle = p.horizontal ? { left: `calc(${t * 100}% - 9px)` } : { bottom: `calc(${t * 100}% - 7px)` };
  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={p.disabled ? -1 : 0}
      aria-label={p.label}
      aria-orientation={p.horizontal ? 'horizontal' : 'vertical'}
      aria-valuemin={p.min}
      aria-valuemax={p.max}
      aria-valuenow={Number(p.value.toFixed(3))}
      aria-valuetext={p.format ? p.format(p.value) : undefined}
      title={tip(p, p.horizontal ? 'Drag it left or right (hold Shift for fine moves), click the track to jump there, or use the arrow keys.' : 'Drag it up or down (hold Shift for fine moves), click the track to jump there, or use the arrow keys.')}
      className={`ap-fader${p.horizontal ? ' is-horizontal' : ''}${p.className ? ` ${p.className}` : ''}`}
      style={style}
      onKeyDown={(e) => {
        if (keyStep(e, p)) e.preventDefault();
      }}
      {...drag}
      onPointerDown={(e) =>
        // a click on the track jumps there; then dragging continues from it
        drag.onPointerDown(e, () => {
          const el = trackRef.current;
          if (!el || e.target !== el) return undefined;
          const r = el.getBoundingClientRect();
          const tt = clamp(p.horizontal ? (e.clientX - r.left) / r.width : 1 - (e.clientY - r.top) / r.height, 0, 1);
          p.onChange(fromNorm(tt, p));
          return tt;
        })
      }
    >
      {p.ticks?.map((v) => (
        <span key={v} className="ap-fader-tick" style={p.horizontal ? { left: `${toNorm(v, p) * 100}%` } : { bottom: `${toNorm(v, p) * 100}%` }} />
      ))}
      <span className="ap-fader-cap" style={capStyle} />
    </div>
  );
}

/** dB → meter position (−60 … +6 dBFS, IEC-style: finer near the top). */
export function meterPos(db: number): number {
  if (!Number.isFinite(db) || db <= -60) return 0;
  if (db >= 6) return 1;
  const pts: [number, number][] = [
    [-60, 0],
    [-40, 0.15],
    [-20, 0.42],
    [-10, 0.64],
    [-6, 0.75],
    [-3, 0.84],
    [0, 0.92],
    [6, 1],
  ];
  for (let i = 1; i < pts.length; i++) {
    if (db <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((db - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return 1;
}

/**
 * A level meter whose value is set imperatively every animation frame (no React render per
 * frame): call `meterRef.current?.set(db)`.
 */
export interface MeterHandle {
  set(db: number): void;
}

export function Meter({ handle, horizontal, height = 140, label }: { handle: (h: MeterHandle | null) => void; horizontal?: boolean; height?: number; label?: string }) {
  const barRef = useRef<HTMLSpanElement>(null);
  const holdRef = useRef<HTMLSpanElement>(null);
  const state = useRef({ hold: -Infinity, holdAt: 0, shown: -Infinity });
  // the callback may be a new function every render: only the latest is called
  const handleRef = useRef(handle);
  handleRef.current = handle;
  useEffect(() => {
    handleRef.current({
      set(db: number) {
        const s = state.current;
        const now = performance.now();
        // fast attack, ~20 dB/s fall (PPM-like ballistics)
        s.shown = db > s.shown ? db : Math.max(db, s.shown - 0.35);
        if (db > s.hold || now - s.holdAt > 1500) {
          s.hold = db;
          s.holdAt = now;
        }
        const p = meterPos(s.shown);
        const h = meterPos(s.hold);
        if (barRef.current) barRef.current.style.transform = horizontal ? `scaleX(${p})` : `scaleY(${p})`;
        if (holdRef.current) {
          holdRef.current.style[horizontal ? 'left' : 'bottom'] = `${h * 100}%`;
          holdRef.current.classList.toggle('is-over', s.hold > -0.1);
        }
      },
    });
    return () => handleRef.current(null);
  }, [horizontal]);
  return (
    <span className={`ap-meter${horizontal ? ' is-horizontal' : ''}`} style={horizontal ? undefined : { height }} role="img" aria-label={label ?? 'Level meter'}>
      <span ref={barRef} className="ap-meter-bar" />
      <span ref={holdRef} className="ap-meter-hold" />
    </span>
  );
}

/** Calls `fn(time)` every animation frame while `on`. */
export function useFrame(on: boolean, fn: (t: number) => void) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!on) return;
    let id = 0;
    const loop = (t: number) => {
      latest.current(t);
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [on]);
}
