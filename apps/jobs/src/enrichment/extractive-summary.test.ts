import { enrichmentSchema, SUMMARY_MAX_CHARS, TAGS_MAX } from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EXTRACTIVE_SUMMARY_TARGET_CHARS,
  extractiveSummary,
  extractiveTags,
} from './extractive-summary.js';

const title = 'What we learned running queues at scale';

describe('extractiveSummary', () => {
  it('keeps the first two sentences when they fit', () => {
    const text = 'Backpressure beat bigger queues. Here is how we bounded ours. Then more.';

    expect(extractiveSummary({ title, text })).toBe(
      'Backpressure beat bigger queues. Here is how we bounded ours.',
    );
  });

  it('keeps only the first sentence when the second would make it too long', () => {
    const second = `${'Long words '.repeat(30).trim()}.`;

    expect(extractiveSummary({ title, text: `Short opening. ${second}` })).toBe('Short opening.');
  });

  it('cuts a very long first sentence at a word, with an ellipsis', () => {
    const summary = extractiveSummary({ title, text: 'word '.repeat(400) });

    expect(summary.length).toBeLessThanOrEqual(EXTRACTIVE_SUMMARY_TARGET_CHARS * 2);
    expect(summary.endsWith('word…')).toBe(true);
  });

  it('falls back to the title when the feed gave no text', () => {
    expect(extractiveSummary({ title, text: null })).toBe(title);
    expect(extractiveSummary({ title, text: '   ' })).toBe(title);
  });

  it('always gives a summary the shared contract accepts', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 500 }).filter((value) => value.trim() !== ''),
        fc.option(fc.string({ maxLength: 5_000 }), { nil: null }),
        (anyTitle, text) => {
          const summary = extractiveSummary({ title: anyTitle, text });
          expect(summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
          expect(
            enrichmentSchema.safeParse({
              itemId: '0190f0a0-0000-7000-8000-000000000001',
              summary,
              tags: [],
              method: 'extractive',
              model: null,
              createdAt: '2026-12-04T08:00:00Z',
            }).success,
          ).toBe(true);
        },
      ),
    );
  });
});

describe('extractiveTags', () => {
  it('normalises categories, drops repeats and those that are not valid tags', () => {
    expect(
      extractiveTags(['Distributed Systems', 'queues', 'Queues', '!!!', 'x'.repeat(41)]),
    ).toEqual(['distributed systems', 'queues']);
  });

  it('keeps at most the shared number of tags', () => {
    const categories = Array.from({ length: TAGS_MAX + 3 }, (_, index) => `tag ${String(index)}`);

    expect(extractiveTags(categories)).toHaveLength(TAGS_MAX);
  });
});
