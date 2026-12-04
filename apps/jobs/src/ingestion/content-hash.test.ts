import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contentHash } from './content-hash.js';

describe('contentHash', () => {
  it('is a 64-character lower-case hex SHA-256 digest', () => {
    expect(contentHash('Queues at scale', 'What we learned')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores case, spacing and Unicode compatibility differences', () => {
    expect(contentHash('  Queues   at Scale ', 'What  we\nlearned')).toBe(
      contentHash('queues at scale', 'what we learned'),
    );
    expect(contentHash('ｆｕｌｌ width', null)).toBe(contentHash('full width', null));
  });

  it('tells apart items whose title or text differs', () => {
    expect(contentHash('Queues at scale', 'Part one')).not.toBe(
      contentHash('Queues at scale', 'Part two'),
    );
    expect(contentHash('Part one', null)).not.toBe(contentHash('Part two', null));
  });

  it('treats missing text and empty text the same', () => {
    expect(contentHash('Title', null)).toBe(contentHash('Title', '   '));
  });

  it('is unchanged by re-spacing the same words', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { minLength: 1, maxLength: 6 }),
        fc.constantFrom(' ', '  ', '\n', '\t '),
        (words, separator) => {
          expect(contentHash(words.join(separator), null)).toBe(contentHash(words.join(' '), null));
        },
      ),
    );
  });
});
