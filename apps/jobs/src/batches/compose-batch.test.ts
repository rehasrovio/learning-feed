import type { LibraryCandidate, RankedCard } from '@learning-feed/ranking';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { composeBatch, LIBRARY_SHARE_WITH_SOURCES, librarySlots } from './compose-batch.js';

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

function sourceCard(n: number): RankedCard {
  return {
    position: n,
    kind: 'article',
    itemId: `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    reason: { code: 'fresh_from_source', label: 'Fresh' },
    topicId: null,
    score: 1,
  };
}

const range = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
let ids = 0;
const newItemId = () => {
  ids += 1;
  return `30000000-0000-4000-8000-9${String(ids).padStart(11, '0')}`;
};

describe('composeBatch', () => {
  it('takes turns, library first, and renumbers positions', () => {
    const cards = composeBatch({
      library: range(5).map(libraryPick),
      sources: range(5).map(sourceCard),
      size: 4,
      newItemId,
    });

    expect(cards.map((card) => card.origin)).toEqual(['library', 'source', 'library', 'source']);
    expect(
      cards.map((card) => (card.origin === 'source' ? card.card.position : card.position)),
    ).toEqual([1, 2, 3, 4]);
  });

  it(`gives the library ${String(LIBRARY_SHARE_WITH_SOURCES * 100)}% when there are enough source cards`, () => {
    const cards = composeBatch({
      library: range(10).map(libraryPick),
      sources: range(10).map(sourceCard),
      size: 10,
      newItemId,
    });

    expect(cards.filter((card) => card.origin === 'library')).toHaveLength(librarySlots(10, true));
  });

  it('lets library content fill places the sources cannot', () => {
    const cards = composeBatch({
      library: range(10).map(libraryPick),
      sources: range(2).map(sourceCard),
      size: 10,
      newItemId,
    });

    expect(cards.map((card) => card.origin)).toEqual([
      'library',
      'source',
      'library',
      'source',
      ...range(6).map(() => 'library'),
    ]);
  });

  it('lets source cards fill places the library cannot', () => {
    const cards = composeBatch({
      library: [libraryPick(1)],
      sources: range(10).map(sourceCard),
      size: 10,
      newItemId,
    });

    expect(cards.filter((card) => card.origin === 'source')).toHaveLength(9);
  });

  it('gives each library card its own item id and its subject as the reason', () => {
    const cards = composeBatch({
      library: range(2).map(libraryPick),
      sources: [],
      size: 10,
      newItemId,
    });

    const library = cards.filter((card) => card.origin === 'library');
    expect(new Set(library.map((card) => card.itemId)).size).toBe(2);
    expect(library[0]?.reason).toEqual({ code: 'key_concept', label: 'New in Psychology' });
  });

  it('never exceeds the size, never repeats a card, and fills it while cards remain', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.constantFrom(10, 20, 30),
        (libraryCount, sourceCount, size) => {
          const cards = composeBatch({
            library: range(libraryCount).map(libraryPick),
            sources: range(sourceCount).map(sourceCard),
            size,
            newItemId,
          });
          const keys = cards.map((card) =>
            card.origin === 'source' ? card.card.itemId : card.candidate.contentItemId,
          );

          expect(cards.length).toBe(Math.min(size, libraryCount + sourceCount));
          expect(new Set(keys).size).toBe(keys.length);
        },
      ),
    );
  });
});
