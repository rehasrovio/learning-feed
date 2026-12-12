import type { LibraryCandidate } from '@learning-feed/ranking';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { composeBatch } from './compose-batch.js';

function libraryPick(n: number): LibraryCandidate {
  const id = String(n).padStart(12, '0');
  return {
    contentItemId: `d0000000-0000-4000-8000-${id}`,
    versionId: `e0000000-0000-4000-8000-${id}`,
    type: 'card',
    subject: 'psychology',
    difficulty: 'beginner',
    title: `Card ${id}`,
    publishedAt: new Date('2026-12-01T00:00:00Z'),
    prerequisiteIds: [],
  };
}

const range = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
let ids = 0;
const newItemId = () => {
  ids += 1;
  return `30000000-0000-4000-8000-9${String(ids).padStart(11, '0')}`;
};

describe('composeBatch', () => {
  it('keeps the picks in reading order at positions 1, 2, 3 …', () => {
    const cards = composeBatch({ library: range(3).map(libraryPick), size: 10, newItemId });

    expect(cards.map((card) => card.position)).toEqual([1, 2, 3]);
    expect(cards.map((card) => card.candidate.title)).toEqual([
      'Card 000000000001',
      'Card 000000000002',
      'Card 000000000003',
    ]);
  });

  it('gives each card its own item id and its subject as the reason', () => {
    const cards = composeBatch({ library: range(2).map(libraryPick), size: 10, newItemId });

    expect(new Set(cards.map((card) => card.itemId)).size).toBe(2);
    expect(cards[0]?.reason).toEqual({ code: 'key_concept', label: 'New in Psychology' });
  });

  it('never exceeds the size, never repeats a card, and fills it while picks remain', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 40 }), fc.constantFrom(10, 20, 30), (count, size) => {
        const cards = composeBatch({ library: range(count).map(libraryPick), size, newItemId });
        const keys = cards.map((card) => card.candidate.contentItemId);

        expect(cards.length).toBe(Math.min(size, count));
        expect(new Set(keys).size).toBe(keys.length);
      }),
    );
  });
});
