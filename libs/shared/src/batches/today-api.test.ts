import { describe, expect, it } from 'vitest';
import { todayResponseFixtures } from '../fixtures/api.js';
import { fixtureId } from '../fixtures/domain.js';
import { BATCH_SIZES } from './batch.js';
import {
  type TodayCard,
  todayCardSchema,
  todayQuerySchema,
  todayResponseSchema,
} from './today-api.js';

const ready = todayResponseFixtures.ready;

function firstCard(): TodayCard {
  const [first] = ready.cards;
  if (first === undefined) {
    throw new Error('The ready Today fixture needs at least one card');
  }
  return first;
}
const card = firstCard();

/** `count` copies of a card with positions 1…count and distinct item ids. */
function cards(count: number): TodayCard[] {
  return Array.from({ length: count }, (_, index) => ({
    ...card,
    position: index + 1,
    item: { ...card.item, id: fixtureId('item', 2000 + index) },
  }));
}

describe('todayQuerySchema', () => {
  it('accepts no date and a local day', () => {
    expect(todayQuerySchema.parse({})).toEqual({});
    expect(todayQuerySchema.parse({ date: '2026-12-04' })).toEqual({ date: '2026-12-04' });
  });

  it('rejects a timestamp and unknown parameters', () => {
    expect(todayQuerySchema.safeParse({ date: '2026-12-04T06:00:00Z' }).success).toBe(false);
    expect(todayQuerySchema.safeParse({ page: 2 }).success).toBe(false);
  });
});

describe('todayResponseSchema', () => {
  it('accepts a ready batch', () => {
    expect(todayResponseSchema.parse(ready)).toEqual(ready);
  });

  it.each([todayResponseFixtures.noSources, todayResponseFixtures.notBuiltYet])(
    'accepts a day with no batch yet (%o)',
    (response) => {
      expect(todayResponseSchema.parse(response)).toEqual(response);
    },
  );

  it.each(BATCH_SIZES)('accepts a full batch of %i cards', (size) => {
    const response = { ...ready, batch: { ...ready.batch, size }, cards: cards(size) };
    expect(todayResponseSchema.safeParse(response).success).toBe(true);
  });

  it.each(BATCH_SIZES)('rejects one card more than the batch size %i', (size) => {
    const response = { ...ready, batch: { ...ready.batch, size }, cards: cards(size + 1) };
    expect(todayResponseSchema.safeParse(response).success).toBe(false);
  });

  it('rejects a batch size that is not 10, 20 or 30', () => {
    expect(
      todayResponseSchema.safeParse({ ...ready, batch: { ...ready.batch, size: 15 } }).success,
    ).toBe(false);
  });

  it('rejects cards with a gap in their positions', () => {
    const [first, second] = cards(2);
    const response = { ...ready, cards: [first, { ...second, position: 3 }] };
    expect(todayResponseSchema.safeParse(response).success).toBe(false);
  });

  it('rejects the same item on two cards', () => {
    const [first, second] = cards(2);
    const response = { ...ready, cards: [first, { ...second, item: first?.item }] };
    expect(todayResponseSchema.safeParse(response).success).toBe(false);
  });

  it('rejects an unknown status and an unknown not-ready reason', () => {
    expect(todayResponseSchema.safeParse({ ...ready, status: 'stale' }).success).toBe(false);
    expect(
      todayResponseSchema.safeParse({ ...todayResponseFixtures.noSources, reason: 'later' })
        .success,
    ).toBe(false);
  });

  it('rejects a ready response without its batch', () => {
    expect(todayResponseSchema.safeParse({ status: 'ready', cards: [] }).success).toBe(false);
  });
});

describe('todayCardSchema', () => {
  it('accepts a card with no topic, summary or decision yet', () => {
    expect(
      todayCardSchema.safeParse({ ...card, topic: null, summary: null, tags: [], decision: null })
        .success,
    ).toBe(true);
  });

  it.each(['save', 'skip'])('accepts the decision %s', (decision) => {
    expect(todayCardSchema.safeParse({ ...card, decision }).success).toBe(true);
  });

  it.each(['open', 'more_like_this', 'maybe'])(
    'rejects %s as a decision, which is an action or unknown, not a verdict',
    (decision) => {
      expect(todayCardSchema.safeParse({ ...card, decision }).success).toBe(false);
    },
  );

  it('rejects a card missing its source name', () => {
    expect(
      todayCardSchema.safeParse({ ...card, source: { id: fixtureId('source', 9), type: 'rss' } })
        .success,
    ).toBe(false);
  });

  it('reads a card cached before library cards existed as a source card', () => {
    const cachedShape: Record<string, unknown> = { ...card };
    delete cachedShape['content'];

    expect(todayCardSchema.parse(cachedShape).content).toBeNull();
  });

  describe('library cards (LF-45)', () => {
    const libraryCard = {
      ...card,
      kind: 'concept',
      item: { ...card.item, url: null },
      source: null,
      topic: null,
      content: {
        id: fixtureId('content', 40),
        type: 'card',
        subject: 'science',
        difficulty: 'beginner',
        readTimeMinutes: 2,
      },
    };

    it('accepts a card from the library with no source and no link', () => {
      expect(todayCardSchema.safeParse(libraryCard).success).toBe(true);
    });

    it.each([
      ['both a source and content', { source: card.source }],
      ['neither a source nor content', { content: null }],
      ['a library card with a link', { item: card.item }],
    ])('rejects %s', (_case, change) => {
      expect(todayCardSchema.safeParse({ ...libraryCard, ...change }).success).toBe(false);
    });
  });
});
