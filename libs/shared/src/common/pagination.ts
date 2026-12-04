import { z } from 'zod';

/** Most records one page may hold. Every list is paginated (AGENTS.md §9). */
export const PAGE_LIMIT_MAX = 100;

/** Page size when the client does not ask for one. */
export const PAGE_LIMIT_DEFAULT = 20;

/** Longest opaque cursor accepted; cursors are server-issued and short. */
export const CURSOR_MAX_CHARS = 512;

const cursorSchema = z.string().min(1).max(CURSOR_MAX_CHARS);

/**
 * Query of every list endpoint: an opaque `cursor` from the previous page and a `limit`.
 * `limit` is coerced because it arrives as a query-string value.
 */
export const pageQuerySchema = z.strictObject({
  cursor: cursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
});
export type PageQuery = z.output<typeof pageQuerySchema>;
export type PageQueryInput = z.input<typeof pageQuerySchema>;

/**
 * Response of every list endpoint: up to `PAGE_LIMIT_MAX` records and the cursor of the
 * next page, or `null` on the last page.
 */
export function pageSchema<Item extends z.ZodType>(item: Item) {
  return z.object({
    items: z.array(item).max(PAGE_LIMIT_MAX),
    nextCursor: cursorSchema.nullable(),
  });
}
