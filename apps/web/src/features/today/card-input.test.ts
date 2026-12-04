import { describe, expect, it } from 'vitest';
import { intentFromGesture, intentFromKey, type KeyPress } from './card-input.js';

function press(key: string, overrides: Partial<KeyPress> = {}): KeyPress {
  return {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    target: document.body,
    ...overrides,
  };
}

describe('intentFromGesture', () => {
  it.each([
    [0, -120, 'next'],
    [0, 120, 'previous'],
    [120, 0, 'save'],
    [-120, 0, 'skip'],
    [3, -2, 'open'],
  ] as const)('reads a movement of (%i, %i) as %s', (deltaX, deltaY, expected) => {
    expect(intentFromGesture(deltaX, deltaY)).toBe(expected);
  });

  it('follows the dominant direction of a diagonal swipe', () => {
    expect(intentFromGesture(90, -60)).toBe('save');
    expect(intentFromGesture(-40, -90)).toBe('next');
  });

  it('ignores a movement too long for a tap but too short for a swipe', () => {
    expect(intentFromGesture(25, 5)).toBeNull();
  });
});

describe('intentFromKey', () => {
  it.each([
    ['ArrowDown', 'next'],
    ['j', 'next'],
    ['ArrowUp', 'previous'],
    ['k', 'previous'],
    ['ArrowRight', 'save'],
    ['s', 'save'],
    ['ArrowLeft', 'skip'],
    ['x', 'skip'],
    ['Enter', 'open'],
    ['o', 'open'],
  ] as const)('maps %s to %s', (key, expected) => {
    expect(intentFromKey(press(key))).toBe(expected);
  });

  it('ignores other keys and key combinations', () => {
    expect(intentFromKey(press('q'))).toBeNull();
    expect(intentFromKey(press('s', { metaKey: true }))).toBeNull();
    expect(intentFromKey(press('j', { ctrlKey: true }))).toBeNull();
  });

  it('leaves keys typed into a text field alone', () => {
    const input = document.createElement('input');

    expect(intentFromKey(press('s', { target: input }))).toBeNull();
  });

  it('lets Enter activate a focused button rather than open the card', () => {
    const button = document.createElement('button');

    expect(intentFromKey(press('Enter', { target: button }))).toBeNull();
    expect(intentFromKey(press('s', { target: button }))).toBe('save');
  });
});
