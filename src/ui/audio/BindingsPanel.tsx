/**
 * The controller mapping editor: MIDI status, every mappable control with its keyboard and MIDI
 * bindings, "Learn" per control, click-a-control learn mode, reset, export / import.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as RKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CircleDot, Download, Keyboard, MousePointerClick, Piano, Plug, RotateCcw, Search, Upload, X } from 'lucide-react';
import { bindingDetail, bindingLabel, type Binding, type ControlRegistry, type ControlTarget } from './bindings';
import './bindings.css';

const cx = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(' ');

const LEARN_TEXT = 'Press a key or move a control… (Esc to cancel)';

interface Msg {
  text: string;
  tone: 'ok' | 'warn' | 'info';
}

export function BindingsPanel(props: { registry: ControlRegistry; onClose: () => void }) {
  const { registry, onClose } = props;
  const subscribe = useCallback((fn: () => void) => registry.subscribe(fn), [registry]);
  useSyncExternalStore(subscribe, () => registry.version());

  const [query, setQuery] = useState('');
  const [pick, setPick] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);

  const learnId = registry.learning();
  const midi = registry.midiState();
  const all = registry.targets();
  const labelOf = (id: string) => registry.target(id)?.label ?? id;

  // ── focus: in on open, back where it was on close; Tab stays inside; the registry stops learning on close ──
  useEffect(() => {
    alive.current = true;
    const before = document.activeElement as HTMLElement | null;
    searchRef.current?.focus();
    return () => {
      alive.current = false;
      registry.cancelLearn();
      before?.focus?.();
    };
  }, [registry]);

  const onKeyDown = (e: RKeyboardEvent) => {
    // nothing typed in here may reach the shortcuts of the view behind
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, [tabindex]:not([tabindex="-1"])') ?? []).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // ── learning ──
  const report = (id: string, r: Awaited<ReturnType<ControlRegistry['learn']>>) => {
    if (!alive.current) return;
    if (!r) {
      if (!registry.learning()) setMsg({ text: 'Learning cancelled. Nothing was changed.', tone: 'info' });
      return;
    }
    const moved = r.movedFrom ? ` It was moved here from "${labelOf(r.movedFrom)}".` : '';
    setMsg({ text: `"${labelOf(id)}" is now ${bindingLabel(r.binding)}.${moved}`, tone: r.movedFrom ? 'warn' : 'ok' });
  };
  const startLearn = (id: string, dir?: 1 | -1) => {
    setConfirmAll(false);
    if (registry.learning() === id) {
      registry.cancelLearn();
      return;
    }
    setMsg(null);
    void registry.learn(id, dir ? { dir } : {}).then((r) => report(id, r));
  };

  // ── "click a control to map it": clicks on [data-control] elements outside the panel pick them ──
  useEffect(() => {
    if (!pick) return;
    document.body.classList.add('ap-map-picking');
    const find = (e: Event) => {
      const t = e.target as Element | null;
      if (!t || !t.closest || dialogRef.current?.contains(t)) return null;
      return t.closest<HTMLElement>('[data-control]');
    };
    const block = (e: Event) => {
      if (!find(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const click = (e: Event) => {
      const el = find(e);
      if (!el) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const id = el.dataset.control ?? '';
      if (!registry.target(id)) {
        setMsg({ text: 'That control cannot be mapped.', tone: 'warn' });
        return;
      }
      setMsg(null);
      void registry.learn(id).then((r) => report(id, r));
    };
    const types = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu', 'touchstart'];
    for (const t of types) document.addEventListener(t, block, true);
    document.addEventListener('click', click, true);
    return () => {
      document.body.classList.remove('ap-map-picking');
      for (const t of types) document.removeEventListener(t, block, true);
      document.removeEventListener('click', click, true);
      registry.cancelLearn();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, registry]);

  // outline the control being learned on the DJ view
  useEffect(() => {
    if (!learnId) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-control="${CSS.escape(learnId)}"]`));
    for (const el of els) {
      el.classList.add('ap-map-learning');
      el.setAttribute('data-map-learning', '');
    }
    return () => {
      for (const el of els) {
        el.classList.remove('ap-map-learning');
        el.removeAttribute('data-map-learning');
      }
    };
  }, [learnId]);

  // ── list ──
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, ControlTarget[]>();
    for (const t of all) {
      if (q) {
        const hay = `${t.label} ${t.group} ${t.id} ${registry.bindingsOf(t.id).map(bindingLabel).join(' ')}`.toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) continue;
      }
      const list = map.get(t.group) ?? [];
      list.push(t);
      map.set(t.group, list);
    }
    return [...map.entries()];
    // the registry bumps its version on every change, which re-renders this component
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, registry.version()]);

  const doExport = () => {
    const url = URL.createObjectURL(new Blob([registry.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'audio-pro-controls.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ text: 'Saved your controls to audio-pro-controls.json.', tone: 'ok' });
  };
  const doImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      registry.importJson(await file.text());
      setMsg({ text: `Loaded the controls from ${file.name}.`, tone: 'ok' });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'That file could not be loaded.', tone: 'warn' });
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const chip = (t: ControlTarget, b: Binding, i: number) => {
    const def = registry.isDefault(t.id, b);
    const label = bindingLabel(b);
    return (
      <span key={`${label}-${i}`} className={cx('ap-map-chip', def ? 'is-default' : 'is-custom', b.type === 'midi' && 'is-midi')} title={`${bindingDetail(b)} ${def ? 'This one comes with the app.' : 'You added or changed this one.'}`}>
        {b.type === 'midi' ? <Piano size={11} aria-hidden /> : <Keyboard size={11} aria-hidden />}
        {label}
        <button type="button" className="ap-map-chip-x" aria-label={`Remove ${label} from ${t.label}`} title={`Remove ${label} from "${t.label}". It will no longer do anything; Reset puts the built-in controls back.`} onClick={() => registry.removeBinding(t.id, b)}>
          <X size={11} aria-hidden />
        </button>
      </span>
    );
  };

  const row = (t: ControlTarget) => {
    const list = registry.bindingsOf(t.id);
    const learning = learnId === t.id;
    const changed = registry.isCustomized(t.id);
    return (
      <div key={t.id} className={cx('ap-map-row', learning && 'is-learning')} data-map-row={t.id}>
        <div className="ap-map-name" title={`${t.label} (${t.group}). ${changed ? 'You changed the controls of this one.' : 'It uses the built-in controls.'}`}>
          {t.label}
          {changed && <span className="ap-map-badge">changed</span>}
        </div>
        <div className="ap-map-chips">{list.length ? list.map((b, i) => chip(t, b, i)) : <span className="ap-map-none">Not mapped</span>}</div>
        <div className="ap-map-actions">
          <button
            type="button"
            className={cx('ap-map-btn', learning && 'is-learning')}
            onClick={() => startLearn(t.id)}
            title={
              learning
                ? 'Waiting for you. Press a key on the computer keyboard or move a knob, fader or press a pad on your MIDI controller to map it to this control. Click again or press Esc to cancel.'
                : `Map "${t.label}": click this, then press a key or move or press something on your MIDI controller. It is added to this control, and taken away from any other control that used it.${t.kind === 'range' ? ' A key you press turns this control up one step each time.' : ''}`
            }
          >
            <CircleDot size={13} aria-hidden />
            {learning ? LEARN_TEXT : 'Learn'}
          </button>
          {t.kind === 'range' && !learning && (
            <button type="button" className="ap-map-btn" onClick={() => startLearn(t.id, -1)} title={`Map a key that turns "${t.label}" down one step each time you press it. Use Learn for the key that turns it up.`}>
              Key ↓
            </button>
          )}
          {changed && !learning && (
            <button type="button" className="ap-map-btn ap-map-icon" onClick={() => registry.resetTarget(t.id)} aria-label={`Reset ${t.label}`} title={`Reset "${t.label}" to the controls that come with the app. The keys and MIDI controls you added to it are removed.`}>
              <RotateCcw size={13} aria-hidden />
            </button>
          )}
        </div>
      </div>
    );
  };

  const midiBlock = () => {
    if (!midi.available) {
      return <span className="ap-map-warn">MIDI is not available in this window, so only the computer keyboard can be mapped.</span>;
    }
    return (
      <>
        {midi.error && <span className="ap-map-warn">{midi.error}</span>}
        {!midi.started && <span>MIDI controllers are off until you connect them.</span>}
        {midi.started && !midi.error && !midi.inputs.length && <span>No MIDI controller found. Plug one in and it appears here by itself.</span>}
        {midi.inputs.map((n) => (
          <span key={n} className="ap-map-device" title={`${n} is connected. Moving its knobs and pressing its buttons controls the mixer.`}>
            <Piano size={12} aria-hidden /> {n}
          </span>
        ))}
        {(!midi.started || midi.error) && (
          <button type="button" className="ap-map-btn" onClick={() => void registry.startMidi()} title="Ask the system for access to your MIDI controllers (DJ controllers, keyboards, pad boxes). Nothing is sent to them except button lights.">
            <Plug size={13} aria-hidden /> Connect MIDI
          </button>
        )}
      </>
    );
  };

  const status = msg ?? (pick ? { text: 'Click any control in the DJ view, then press a key or move a control on your controller.', tone: 'info' as const } : null);

  return createPortal(
    <div
      className={cx('ap-map-overlay', pick && 'is-picking')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !pick) onClose();
      }}
    >
      <div ref={dialogRef} className="ap-map-dialog" role="dialog" aria-modal="true" aria-labelledby="ap-map-title" tabIndex={-1} onKeyDown={onKeyDown} onKeyUp={(e) => e.stopPropagation()}>
        <div className="ap-map-head">
          <Keyboard size={16} aria-hidden />
          <h2 id="ap-map-title">Controls</h2>
          <span className="ap-map-sub">Keyboard shortcuts and MIDI controllers</span>
          <span className="ap-map-spacer" />
          <button type="button" className="ap-map-btn ap-map-icon" onClick={onClose} aria-label="Close" title="Close this window. Your changes are already saved.">
            <X size={14} aria-hidden />
          </button>
        </div>

        <div className="ap-map-midi">{midiBlock()}</div>

        <div className="ap-map-tools">
          <label className="ap-map-search" title="Type part of a control name, a group such as Deck B, or a key to find it in the list.">
            <Search size={13} aria-hidden />
            <input ref={searchRef} type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search controls…" aria-label="Search controls" />
          </label>
          <button
            type="button"
            className={cx('ap-map-btn', pick && 'is-on')}
            aria-pressed={pick}
            onClick={() => {
              setPick((p) => !p);
              setMsg(null);
            }}
            title="Turn this on, then click any knob, fader or button in the DJ view to map it, without searching this list. Click it again to leave."
          >
            <MousePointerClick size={13} aria-hidden /> Click a control to map it
          </button>
          <button type="button" className="ap-map-btn" onClick={doExport} title="Save all your controls to a file, to back them up or use them on another computer.">
            <Download size={13} aria-hidden /> Export
          </button>
          <button type="button" className="ap-map-btn" onClick={() => fileRef.current?.click()} title="Load controls from a file you exported earlier. They replace the changes you made.">
            <Upload size={13} aria-hidden /> Import
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void doImport(e.target.files?.[0])} />
          {confirmAll ? (
            <span className="ap-map-confirm">
              Reset everything to the built-in controls?
              <button
                type="button"
                className="ap-map-btn ap-map-danger"
                onClick={() => {
                  registry.resetAll();
                  setConfirmAll(false);
                  setMsg({ text: 'Everything is back to the built-in controls.', tone: 'ok' });
                }}
                title="Yes: remove every key and MIDI control you added and bring back the built-in ones. This cannot be undone."
              >
                Yes, reset all
              </button>
              <button type="button" className="ap-map-btn" onClick={() => setConfirmAll(false)} title="No, keep my controls as they are.">
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="ap-map-btn" onClick={() => setConfirmAll(true)} disabled={!registry.hasCustomizations()} title={registry.hasCustomizations() ? 'Put every control back to the built-in keys, removing all your changes. You are asked to confirm first.' : 'Nothing to reset: you have not changed any controls yet.'}>
              <RotateCcw size={13} aria-hidden /> Reset all
            </button>
          )}
        </div>

        <div className={cx('ap-map-status', status && `is-${status.tone}`)} role="status" aria-live="polite">
          {status?.text ?? ''}
        </div>

        <div className="ap-map-list">
          {groups.map(([group, list]) => (
            <section key={group} className="ap-map-group">
              <h3>{group}</h3>
              {list.map(row)}
            </section>
          ))}
          {!groups.length && <div className="ap-map-empty">{all.length ? 'No control matches your search.' : 'No controls are available yet. Open the DJ view first.'}</div>}
        </div>

        <div className="ap-map-foot">
          <span className="ap-map-chip is-default" title="Controls that come with the app are shown like this.">
            built-in
          </span>
          <span className="ap-map-chip is-custom" title="Controls you added or changed are shown like this.">
            yours
          </span>
          <span>Changes are saved automatically. Tip: knobs and faders on a controller map best with Learn; jog wheels are detected by turning them.</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
