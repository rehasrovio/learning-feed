import { describe, expect, it } from 'vitest';
import { withoutKey } from '../common/test-helpers.js';
import { itemFixtures } from '../fixtures/domain.js';
import {
  DEDUPE_KEY_MAX_CHARS,
  ITEM_KINDS,
  ITEM_TITLE_MAX_CHARS,
  RAW_PAYLOAD_MAX_CHARS,
  itemSchema,
} from './item.js';

const valid = itemFixtures.article;

describe('itemSchema', () => {
  it('accepts a valid item', () => {
    expect(itemSchema.parse(valid)).toEqual(valid);
  });

  it.each(ITEM_KINDS)('accepts the item kind %s', (kind) => {
    expect(itemSchema.safeParse({ ...valid, kind }).success).toBe(true);
  });

  it.each(['concept', 'resurfaced', 'podcast'])(
    'rejects %s, which is a card kind or unknown, not an item kind',
    (kind) => {
      expect(itemSchema.safeParse({ ...valid, kind }).success).toBe(false);
    },
  );

  it('keeps the raw payload exactly as received, whitespace included', () => {
    const body = '  <item>\n  <title> Spaced </title>\n</item>  ';
    const parsed = itemSchema.parse({ ...valid, rawPayload: { format: 'xml', body } });
    expect(parsed.rawPayload.body).toBe(body);
  });

  it('accepts a raw payload at the size limit and rejects a larger or empty one', () => {
    const body = 'x'.repeat(RAW_PAYLOAD_MAX_CHARS);
    expect(itemSchema.safeParse({ ...valid, rawPayload: { format: 'json', body } }).success).toBe(
      true,
    );
    expect(
      itemSchema.safeParse({ ...valid, rawPayload: { format: 'json', body: `${body}x` } }).success,
    ).toBe(false);
    expect(
      itemSchema.safeParse({ ...valid, rawPayload: { format: 'json', body: '' } }).success,
    ).toBe(false);
  });

  it('rejects a raw payload in an unknown format', () => {
    expect(
      itemSchema.safeParse({ ...valid, rawPayload: { format: 'html', body: '<p>' } }).success,
    ).toBe(false);
  });

  it('accepts a dedupe key at the length limit and rejects a longer or empty one', () => {
    const dedupeKey = 'k'.repeat(DEDUPE_KEY_MAX_CHARS);
    expect(itemSchema.safeParse({ ...valid, dedupeKey }).success).toBe(true);
    expect(itemSchema.safeParse({ ...valid, dedupeKey: `${dedupeKey}k` }).success).toBe(false);
    expect(itemSchema.safeParse({ ...valid, dedupeKey: '' }).success).toBe(false);
  });

  it('rejects an item without a dedupe key', () => {
    expect(itemSchema.safeParse(withoutKey(valid, 'dedupeKey')).success).toBe(false);
  });

  it('trims the title and rejects a blank or overlong one', () => {
    expect(itemSchema.parse({ ...valid, title: '  Queues  ' }).title).toBe('Queues');
    expect(itemSchema.safeParse({ ...valid, title: '   ' }).success).toBe(false);
    expect(
      itemSchema.safeParse({ ...valid, title: 't'.repeat(ITEM_TITLE_MAX_CHARS + 1) }).success,
    ).toBe(false);
  });

  it('accepts an unknown author and publication time', () => {
    expect(itemSchema.safeParse({ ...valid, author: null, publishedAt: null }).success).toBe(true);
  });

  it('accepts a positive whole duration and rejects zero, negative or fractional seconds', () => {
    expect(itemSchema.safeParse({ ...valid, durationSeconds: 1 }).success).toBe(true);
    for (const durationSeconds of [0, -60, 12.5]) {
      expect(itemSchema.safeParse({ ...valid, durationSeconds }).success).toBe(false);
    }
  });

  it('rejects a publication time that is not UTC', () => {
    expect(
      itemSchema.safeParse({ ...valid, publishedAt: '2026-12-03T15:00:00+01:00' }).success,
    ).toBe(false);
  });
});
