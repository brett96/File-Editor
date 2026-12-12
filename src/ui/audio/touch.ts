/**
 * Buttons for playing live, on a mouse or a touch screen. They act the moment a finger (or the
 * mouse) goes down, not on release like an ordinary click, and every finger is its own pointer:
 * two EQ kills, a hot cue and a pad can be pressed at the same time on a multi-touch screen.
 * (A browser click needs a whole tap and is only made for one finger at a time.)
 */
import type { FocusEvent as RFocusEvent, KeyboardEvent as RKeyboardEvent, MouseEvent as RMouseEvent, PointerEvent as RPointerEvent } from 'react';

/**
 * Follows this pointer even when it leaves the element. Capture can fail (a finger lifted before
 * its press was handled): the control then follows the pointer while it is over the element.
 */
export function capturePointer(el: Element, id: number) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* not capturable */
  }
}

export interface PressMods {
  shiftKey: boolean;
  altKey: boolean;
}

/** a button that acts on press: pointer down (each finger) or the keyboard (Enter / Space) */
export function pressProps(onPress: (m: PressMods) => void) {
  return {
    onPointerDown(e: RPointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      // no focus moves or text selection on a quick double tap
      e.preventDefault();
      onPress(e);
    },
    onClick(e: RMouseEvent<HTMLElement>) {
      // detail 0: a keyboard activation (pointer presses were handled on the way down)
      if (e.detail === 0) onPress(e);
    },
  };
}

/**
 * a button that is held: down on press, up on release, even when the finger slides off it (the
 * held state lives on the element, so a re-render while it is down does not lose the release)
 */
export function holdProps(onDown: (m: PressMods) => void, onUp: () => void) {
  const up = (el: HTMLElement) => {
    if (el.dataset.held !== '1') return;
    delete el.dataset.held;
    onUp();
  };
  return {
    onPointerDown(e: RPointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.preventDefault();
      capturePointer(e.currentTarget, e.pointerId);
      e.currentTarget.dataset.held = '1';
      onDown(e);
    },
    onPointerUp: (e: RPointerEvent<HTMLElement>) => up(e.currentTarget),
    onPointerCancel: (e: RPointerEvent<HTMLElement>) => up(e.currentTarget),
    onLostPointerCapture: (e: RPointerEvent<HTMLElement>) => up(e.currentTarget),
    onKeyDown(e: RKeyboardEvent<HTMLElement>) {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.dataset.held = '1';
        onDown(e);
      }
    },
    onKeyUp(e: RKeyboardEvent<HTMLElement>) {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        up(e.currentTarget);
      }
    },
    onBlur: (e: RFocusEvent<HTMLElement>) => up(e.currentTarget),
  };
}
