import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { highlightQuotes } from './highlight-quotes.js';

describe('highlightQuotes', () => {
  it('marks each quote where it appears, ignoring case and spacing', () => {
    const text = 'The axis is   tilted. Days are longer in SUMMER.';

    expect(highlightQuotes(text, ['axis is tilted', 'longer in summer'])).toEqual([
      { text: 'The ', claim: null },
      { text: 'axis is   tilted', claim: 0 },
      { text: '. Days are ', claim: null },
      { text: 'longer in SUMMER', claim: 1 },
      { text: '.', claim: null },
    ]);
  });

  it('leaves a quote it cannot find unmarked, and treats regex characters literally', () => {
    expect(highlightQuotes('Costs rose (a lot).', ['fell', '(a lot)'])).toEqual([
      { text: 'Costs rose ', claim: null },
      { text: '(a lot)', claim: 1 },
      { text: '.', claim: null },
    ]);
  });

  it('always gives back the whole text, in order (property)', () => {
    fc.assert(
      fc.property(fc.string(), fc.array(fc.string(), { maxLength: 4 }), (text, quotes) => {
        const segments = highlightQuotes(text, quotes);
        return segments.map((segment) => segment.text).join('') === text;
      }),
    );
  });
});
