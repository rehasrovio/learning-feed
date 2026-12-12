import { describe, expect, it } from 'vitest';
import css from './theme.css?raw';

/**
 * Proves the colour tokens meet WCAG 2.2 contrast in both schemes: 4.5:1 for text
 * (1.4.3) and 3:1 for the progress bar against its track (1.4.11, non-text contrast).
 * Reads theme.css itself so the test cannot drift from the shipped colours.
 */

function tokensIn(block: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6});/g)) {
    const [, name, hex] = match;
    if (name !== undefined && hex !== undefined) {
      tokens.set(name, hex);
    }
  }
  return tokens;
}

const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const light = tokensIn(css.slice(0, darkStart));
const dark = new Map([...light, ...tokensIn(css.slice(darkStart))]);

/** Relative luminance, WCAG 2.2 definition. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [red = 0, green = 0, blue = 0] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

const TEXT_MIN_RATIO = 4.5;
const NON_TEXT_MIN_RATIO = 3;

const textPairs = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text-muted', 'bg'],
  ['text-muted', 'surface'],
  ['chip-text', 'chip-bg'],
  ['on-accent', 'accent'],
  ['on-strong', 'strong'],
  ['error', 'bg'],
  ['error', 'surface'],
  ['text', 'thumb'],
  ['text', 'raised'],
  ['text-body', 'surface'],
  ['text-muted', 'raised'],
  ['accent', 'bg'],
  ['accent', 'surface'],
  ['accent', 'accent-soft'],
  ['on-accent', 'accent-pressed'],
  ['toast-action', 'strong'],
  ['disabled-text', 'disabled-bg'],
] as const;

const nonTextPairs = [
  ['accent', 'track'],
  ['focus', 'bg'],
  ['focus', 'surface'],
] as const;

describe.each([
  ['light', light],
  ['dark', dark],
] as const)('%s scheme', (_scheme, tokens) => {
  function color(name: string): string {
    const value = tokens.get(name);
    if (value === undefined) {
      throw new Error(`theme.css has no --color-${name}`);
    }
    return value;
  }

  it.each(textPairs)('%s on %s is readable text (4.5:1)', (foreground, background) => {
    expect(contrast(color(foreground), color(background))).toBeGreaterThanOrEqual(TEXT_MIN_RATIO);
  });

  it.each(nonTextPairs)('%s against %s is a visible control (3:1)', (foreground, background) => {
    expect(contrast(color(foreground), color(background))).toBeGreaterThanOrEqual(
      NON_TEXT_MIN_RATIO,
    );
  });
});
