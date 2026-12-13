/**
 * What a gesture or key press on the Today screen means. Kept apart from React so the
 * mapping can be tested directly.
 *
 * Swipe up: next · down: previous · tap: open. Sideways swipes mean nothing: saving or
 * skipping by swipe fired by accident when a flick to the next card drifted sideways
 * (LF-67), so Save and Skip are only the buttons and the keys.
 * Keys: ↓ or j next · ↑ or k previous · → or s save · ← or x skip · Enter or o open.
 */
export type CardIntent = 'next' | 'previous' | 'save' | 'skip' | 'open';

/**
 * Shortest movement, in CSS pixels, that counts as a swipe. Shorter movements are taps;
 * 48 px is about a fingertip's width, so a wobbly tap is not read as a swipe.
 */
export const SWIPE_MIN_DISTANCE_PX = 48;

/** A pointer that moved less than this, in CSS pixels, between down and up was a tap. */
export const TAP_MAX_DISTANCE_PX = 10;

/**
 * How much longer the vertical movement must be than the sideways one for a swipe to move
 * between cards. 2 means within about 27° of straight up or down; a flick more diagonal
 * than that is ignored rather than guessed at.
 */
export const SWIPE_MIN_VERTICAL_RATIO = 2;

/** Turns a pointer movement into an intent, or `null` when it was neither tap nor swipe. */
export function intentFromGesture(deltaXPx: number, deltaYPx: number): CardIntent | null {
  const horizontal = Math.abs(deltaXPx);
  const vertical = Math.abs(deltaYPx);
  if (horizontal < TAP_MAX_DISTANCE_PX && vertical < TAP_MAX_DISTANCE_PX) {
    return 'open';
  }
  if (Math.max(horizontal, vertical) < SWIPE_MIN_DISTANCE_PX) {
    return null;
  }
  if (vertical < horizontal * SWIPE_MIN_VERTICAL_RATIO) {
    return null;
  }
  return deltaYPx < 0 ? 'next' : 'previous';
}

const KEY_INTENTS: Readonly<Record<string, CardIntent>> = {
  ArrowDown: 'next',
  j: 'next',
  ArrowUp: 'previous',
  k: 'previous',
  ArrowRight: 'save',
  s: 'save',
  ArrowLeft: 'skip',
  x: 'skip',
  Enter: 'open',
  o: 'open',
};

/** The parts of a keyboard event the mapping looks at. */
export interface KeyPress {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** The focused element when the key was pressed. */
  target: EventTarget | null;
}

/**
 * Turns a key press into an intent. Keys typed into a field, and key combinations, keep
 * their normal meaning; Enter on a focused button or link activates that control instead.
 */
export function intentFromKey(press: KeyPress): CardIntent | null {
  if (press.altKey || press.ctrlKey || press.metaKey) {
    return null;
  }
  if (isTextEntry(press.target)) {
    return null;
  }
  if (press.key === 'Enter' && isInteractive(press.target)) {
    return null;
  }
  return KEY_INTENTS[press.key] ?? null;
}

function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function isInteractive(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('a, button') !== null;
}
