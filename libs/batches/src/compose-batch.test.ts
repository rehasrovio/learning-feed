import type { LibraryCandidate } from '@learning-feed/ranking';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PlannedBatchCard, UnreadPool } from './batch-store.js';
import {
  composeBatch,
  REVISIT_REASON,
  revisitPlaces,
  UNREAD_BACKLOG_LIMIT,
  unreadPlaces,
  WAITING_REASON,
} from './compose-batch.js';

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

/** Unread with `total` cards, the first `available` of them still published. */
function unreadOf(total: number, available = total): UnreadPool {
  return {
    total,
    itemIds: range(Math.min(available, 30)).map(
      (n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    ),
  };
}

const NO_UNREAD = unreadOf(0);

function titlesOf(cards: readonly PlannedBatchCard[]): string[] {
  return cards.map((card) =>
    card.source === 'new' ? card.candidate.title : `unread ${card.itemId.slice(-2)}`,
  );
}

let ids = 0;
const newItemId = () => {
  ids += 1;
  return `30000000-0000-4000-8000-9${String(ids).padStart(11, '0')}`;
};

describe('composeBatch', () => {
  it('keeps the picks in reading order at positions 1, 2, 3 …', () => {
    const cards = composeBatch({
      library: range(3).map(libraryPick),
      unread: NO_UNREAD,
      size: 10,
      newItemId,
    });

    expect(cards.map((card) => card.position)).toEqual([1, 2, 3]);
    expect(titlesOf(cards)).toEqual([
      'Card 000000000001',
      'Card 000000000002',
      'Card 000000000003',
    ]);
  });

  it('gives each card its own item id and its subject as the reason', () => {
    const cards = composeBatch({
      library: range(2).map(libraryPick),
      unread: NO_UNREAD,
      size: 10,
      newItemId,
    });

    expect(new Set(cards.map((card) => card.itemId)).size).toBe(2);
    expect(cards[0]?.reason).toEqual({ code: 'key_concept', label: 'New in Psychology' });
  });

  it('never exceeds the size, never repeats a card, and fills it while picks remain', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 40 }), fc.constantFrom(10, 20, 30), (count, size) => {
        const cards = composeBatch({
          library: range(count).map(libraryPick),
          unread: NO_UNREAD,
          size,
          newItemId,
        });
        const keys = cards.map((card) => card.itemId);

        expect(cards.length).toBe(Math.min(size, count));
        expect(new Set(keys).size).toBe(keys.length);
      }),
    );
  });
});

describe('drawing on Unread (LF-72)', () => {
  it('leaves Unread alone at or below the limit', () => {
    for (const total of [0, 1, UNREAD_BACKLOG_LIMIT]) {
      const cards = composeBatch({
        library: range(10).map(libraryPick),
        unread: unreadOf(total),
        size: 5,
        newItemId,
      });
      expect(cards.every((card) => card.source === 'new')).toBe(true);
      expect(cards).toHaveLength(5);
    }
    expect(unreadPlaces(8, UNREAD_BACKLOG_LIMIT)).toBe(0);
  });

  it('past the limit, gives Unread half the places, rounded down, after the new ideas', () => {
    const cards = composeBatch({
      library: range(10).map(libraryPick),
      unread: unreadOf(UNREAD_BACKLOG_LIMIT + 1),
      size: 5,
      newItemId,
    });

    expect(titlesOf(cards)).toEqual([
      'Card 000000000001',
      'Card 000000000002',
      'Card 000000000003',
      'unread 01',
      'unread 02',
    ]);
    expect(cards.map((card) => card.position)).toEqual([1, 2, 3, 4, 5]);
    const waiting = cards.filter((card) => card.source === 'unread');
    expect(waiting.every((card) => card.reason === WAITING_REASON)).toBe(true);
    expect([3, 5, 8].map((size) => unreadPlaces(size, 40))).toEqual([1, 2, 4]);
  });

  it('past the limit, fills from Unread what new ideas cannot', () => {
    const cards = composeBatch({
      library: range(1).map(libraryPick),
      unread: unreadOf(20),
      size: 8,
      newItemId,
    });

    expect(cards.filter((card) => card.source === 'new')).toHaveLength(1);
    expect(cards.filter((card) => card.source === 'unread')).toHaveLength(7);
  });

  it('never exceeds the size, repeats a card, or gives Unread more than half when new ideas remain', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 30 }),
        fc.constantFrom(3, 5, 8),
        (fresh, total, available, size) => {
          const cards = composeBatch({
            library: range(fresh).map(libraryPick),
            unread: unreadOf(total, Math.min(available, total)),
            size,
            newItemId,
          });
          const keys = cards.map((card) => card.itemId);
          const waiting = cards.filter((card) => card.source === 'unread').length;

          expect(cards.length).toBeLessThanOrEqual(size);
          expect(new Set(keys).size).toBe(keys.length);
          if (total <= UNREAD_BACKLOG_LIMIT) expect(waiting).toBe(0);
          if (fresh >= size) expect(waiting).toBeLessThanOrEqual(Math.floor(size / 2));
        },
      ),
    );
  });
});

describe('revisits (LF-73)', () => {
  const revisitIds = range(5).map((n) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`);

  it('gives revisits up to a third of the places, rounded down, at the end', () => {
    expect([3, 5, 8].map((size) => revisitPlaces(size, 10))).toEqual([1, 1, 2]);
    expect(revisitPlaces(8, 1)).toBe(1);

    const cards = composeBatch({
      library: range(10).map(libraryPick),
      unread: NO_UNREAD,
      revisits: revisitIds,
      size: 8,
      newItemId,
    });

    expect(cards.map((card) => card.source)).toEqual([
      'new',
      'new',
      'new',
      'new',
      'new',
      'new',
      'revisit',
      'revisit',
    ]);
    expect(cards.slice(6).map((card) => card.itemId)).toEqual(revisitIds.slice(0, 2));
    expect(cards.at(-1)?.reason).toBe(REVISIT_REASON);
  });

  it('shares the places with Unread past its limit, new ideas first', () => {
    const cards = composeBatch({
      library: range(10).map(libraryPick),
      unread: unreadOf(UNREAD_BACKLOG_LIMIT + 1),
      revisits: revisitIds,
      size: 8,
      newItemId,
    });

    expect(cards.map((card) => card.source)).toEqual([
      'new',
      'new',
      'new',
      'unread',
      'unread',
      'unread',
      'revisit',
      'revisit',
    ]);
  });

  it('never exceeds the size or repeats a card with revisits in the mix', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 5 }),
        fc.constantFrom(3, 5, 8),
        (fresh, total, due, size) => {
          const cards = composeBatch({
            library: range(fresh).map(libraryPick),
            unread: unreadOf(total),
            revisits: revisitIds.slice(0, due),
            size,
            newItemId,
          });
          const keys = cards.map((card) => card.itemId);

          expect(cards.length).toBeLessThanOrEqual(size);
          expect(new Set(keys).size).toBe(keys.length);
          expect(cards.filter((card) => card.source === 'revisit').length).toBe(
            Math.min(Math.floor(size / 3), due),
          );
        },
      ),
    );
  });
});
