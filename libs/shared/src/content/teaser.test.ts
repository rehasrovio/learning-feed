import { describe, expect, it } from 'vitest';
import { SUMMARY_MAX_CHARS } from '../enrichment/enrichment.js';
import { readerTeaser } from './teaser.js';

describe('readerTeaser', () => {
  it('uses the key idea when there is one', () => {
    expect(
      readerTeaser({
        keyIdea: 'Fixed costs spread over more units make each unit cheaper.',
        explanation: 'Economies of scale are cost advantages. They occur when costs fall.',
      }),
    ).toBe('Fixed costs spread over more units make each unit cheaper.');
  });

  it("uses the first sentence of a card's explanation when it has no key idea", () => {
    expect(
      readerTeaser({
        explanation: 'Economies of scale are cost advantages! They occur when costs fall.',
      }),
    ).toBe('Economies of scale are cost advantages!');
  });

  it("uses the first sentence of a lesson's first section when it has no key idea", () => {
    expect(
      readerTeaser({
        firstSectionBody: 'Why do seasons happen?\nThe Earth is tilted.',
      }),
    ).toBe('Why do seasons happen?');
  });

  it('keeps a text with no sentence end whole', () => {
    expect(readerTeaser({ explanation: '  An index is a sorted copy of a column  ' })).toBe(
      'An index is a sorted copy of a column',
    );
  });

  it('skips a blank key idea', () => {
    expect(readerTeaser({ keyIdea: '   ', explanation: 'First. Second.' })).toBe('First.');
  });

  it('returns null when there is nothing to show', () => {
    expect(readerTeaser({})).toBeNull();
    expect(readerTeaser({ keyIdea: null, explanation: null, firstSectionBody: '' })).toBeNull();
  });

  it('never returns more than the summary limit', () => {
    const teaser = readerTeaser({ explanation: 'a'.repeat(SUMMARY_MAX_CHARS + 50) });
    expect(teaser).toHaveLength(SUMMARY_MAX_CHARS);
  });
});
