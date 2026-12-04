import { describe, expect, it } from 'vitest';
import { batchFixtures, fixtureId } from '../fixtures/domain.js';
import {
  BATCH_SIZES,
  CARD_KINDS,
  CARD_REASON_LABEL_MAX_CHARS,
  type BatchCard,
  batchCardSchema,
  batchSchema,
  batchSizeSchema,
} from './batch.js';

function cards(count: number): BatchCard[] {
  return Array.from({ length: count }, (_, index) => ({
    position: index + 1,
    kind: 'article',
    itemId: fixtureId('item', 1000 + index),
    reason: { code: 'topic_match', label: 'Matches Systems design' },
  }));
}

const valid = batchFixtures.fullTen;
const card = batchFixtures.today.cards[0];

describe('batchSizeSchema', () => {
  it.each(BATCH_SIZES)('accepts the batch size %i', (size) => {
    expect(batchSizeSchema.safeParse(size).success).toBe(true);
  });

  it.each([0, 9, 11, 15, 19, 21, 29, 31, 40, '10'])('rejects the batch size %j', (size) => {
    expect(batchSizeSchema.safeParse(size).success).toBe(false);
  });
});

describe('batchSchema', () => {
  it('accepts a valid batch', () => {
    expect(batchSchema.parse(valid)).toEqual(valid);
  });

  it.each(BATCH_SIZES)('accepts a full batch of %i cards', (size) => {
    expect(batchSchema.safeParse({ ...valid, size, cards: cards(size) }).success).toBe(true);
  });

  it.each(BATCH_SIZES)('rejects one card more than the batch size %i', (size) => {
    expect(batchSchema.safeParse({ ...valid, size, cards: cards(size + 1) }).success).toBe(false);
  });

  it('accepts a batch with fewer cards than its size, including none', () => {
    expect(batchSchema.safeParse({ ...valid, size: 20, cards: cards(3) }).success).toBe(true);
    expect(batchSchema.safeParse({ ...valid, size: 30, cards: [] }).success).toBe(true);
  });

  it('rejects positions with a gap', () => {
    const [first, second] = cards(2);
    expect(
      batchSchema.safeParse({ ...valid, cards: [first, { ...second, position: 3 }] }).success,
    ).toBe(false);
  });

  it('rejects positions out of order or starting at zero', () => {
    const [first, second] = cards(2);
    expect(
      batchSchema.safeParse({
        ...valid,
        cards: [
          { ...second, position: 2 },
          { ...first, position: 1 },
        ],
      }).success,
    ).toBe(false);
    expect(batchSchema.safeParse({ ...valid, cards: [{ ...first, position: 0 }] }).success).toBe(
      false,
    );
  });

  it('rejects the same item twice in one batch', () => {
    const [first, second] = cards(2);
    expect(
      batchSchema.safeParse({
        ...valid,
        cards: [first, { ...second, itemId: first?.itemId }],
      }).success,
    ).toBe(false);
  });

  it('rejects a batch date that is a timestamp rather than a day', () => {
    expect(batchSchema.safeParse({ ...valid, batchDate: '2026-12-04T00:00:00Z' }).success).toBe(
      false,
    );
  });
});

describe('batchCardSchema', () => {
  it.each(CARD_KINDS)('accepts the card kind %s', (kind) => {
    expect(batchCardSchema.safeParse({ ...card, kind }).success).toBe(true);
  });

  it('rejects an unknown card kind', () => {
    expect(batchCardSchema.safeParse({ ...card, kind: 'ad' }).success).toBe(false);
  });

  it('accepts positions 1 and 30 and rejects 0 and 31', () => {
    expect(batchCardSchema.safeParse({ ...card, position: 1 }).success).toBe(true);
    expect(batchCardSchema.safeParse({ ...card, position: 30 }).success).toBe(true);
    expect(batchCardSchema.safeParse({ ...card, position: 0 }).success).toBe(false);
    expect(batchCardSchema.safeParse({ ...card, position: 31 }).success).toBe(false);
  });

  it('requires a known reason code and a short, non-blank label', () => {
    const label = 'l'.repeat(CARD_REASON_LABEL_MAX_CHARS);
    expect(
      batchCardSchema.safeParse({ ...card, reason: { code: 'topic_match', label } }).success,
    ).toBe(true);
    expect(
      batchCardSchema.safeParse({ ...card, reason: { code: 'topic_match', label: `${label}l` } })
        .success,
    ).toBe(false);
    expect(
      batchCardSchema.safeParse({ ...card, reason: { code: 'topic_match', label: ' ' } }).success,
    ).toBe(false);
    expect(
      batchCardSchema.safeParse({ ...card, reason: { code: 'sponsored', label: 'Paid' } }).success,
    ).toBe(false);
  });
});
