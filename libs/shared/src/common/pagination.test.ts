import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CURSOR_MAX_CHARS,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  pageQuerySchema,
  pageSchema,
} from './pagination.js';

describe('pageQuerySchema', () => {
  it('uses the default limit when none is given', () => {
    expect(pageQuerySchema.parse({})).toEqual({ limit: PAGE_LIMIT_DEFAULT });
  });

  it('reads the limit from a query-string value', () => {
    expect(pageQuerySchema.parse({ limit: '50', cursor: 'abc' })).toEqual({
      limit: 50,
      cursor: 'abc',
    });
  });

  it.each([1, PAGE_LIMIT_MAX])('accepts the boundary limit %i', (limit) => {
    expect(pageQuerySchema.safeParse({ limit }).success).toBe(true);
  });

  it.each([0, PAGE_LIMIT_MAX + 1, 2.5, 'many'])('rejects the limit %j', (limit) => {
    expect(pageQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it('rejects an empty cursor and one past the length limit', () => {
    expect(pageQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(pageQuerySchema.safeParse({ cursor: 'c'.repeat(CURSOR_MAX_CHARS + 1) }).success).toBe(
      false,
    );
  });

  it('rejects unknown query parameters', () => {
    expect(pageQuerySchema.safeParse({ offset: 10 }).success).toBe(false);
  });
});

describe('pageSchema', () => {
  const numbersPage = pageSchema(z.number());

  it('accepts a last page', () => {
    expect(numbersPage.safeParse({ items: [1, 2], nextCursor: null }).success).toBe(true);
  });

  it('accepts a page with a cursor to the next one', () => {
    expect(numbersPage.safeParse({ items: [1], nextCursor: 'next' }).success).toBe(true);
  });

  it('rejects a page larger than the maximum', () => {
    const items = Array.from({ length: PAGE_LIMIT_MAX + 1 }, (_, index) => index);
    expect(numbersPage.safeParse({ items, nextCursor: null }).success).toBe(false);
  });

  it('rejects items of the wrong shape and a missing cursor', () => {
    expect(numbersPage.safeParse({ items: ['one'], nextCursor: null }).success).toBe(false);
    expect(numbersPage.safeParse({ items: [] }).success).toBe(false);
  });
});
