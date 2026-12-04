import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { truncateText } from './text.js';

/** Half of a surrogate pair without its other half: a broken character. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('truncateText', () => {
  it('leaves text that fits unchanged', () => {
    expect(truncateText('Systems Blog', 12)).toBe('Systems Blog');
  });

  it('cuts plain text to the limit', () => {
    expect(truncateText('Systems Blog', 7)).toBe('Systems');
  });

  it('drops half an emoji instead of leaving a broken character', () => {
    // "ab" then 🚀 (two code units): a cut at 3 would keep only its first half.
    expect(truncateText('ab🚀cd', 3)).toBe('ab');
    expect(truncateText('ab🚀cd', 4)).toBe('ab🚀');
  });

  it('never exceeds the limit and never ends in a lone surrogate', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), fc.integer({ min: 1, max: 40 }), (text, max) => {
        const cut = truncateText(text, max);
        expect(cut.length).toBeLessThanOrEqual(max);
        expect(text.startsWith(cut)).toBe(true);
        expect(LONE_SURROGATE.test(cut)).toBe(false);
      }),
    );
  });
});
