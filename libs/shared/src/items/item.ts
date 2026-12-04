import { z } from 'zod';
import { httpUrlSchema, idSchema, utcTimestampSchema } from '../common/primitives.js';

/** What an ingested item is. Card kinds (batches) add `concept` and `resurfaced`. */
export const ITEM_KINDS = ['article', 'video', 'paper', 'discussion'] as const;
export const itemKindSchema = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof itemKindSchema>;

export const ITEM_TITLE_MAX_CHARS = 500;
export const ITEM_AUTHOR_MAX_CHARS = 200;
export const DEDUPE_KEY_MAX_CHARS = 512;

/**
 * Largest raw payload kept, in characters. One feed entry is a few kilobytes; a megabyte
 * leaves room for long full-text feeds while stopping a broken feed filling the database.
 */
export const RAW_PAYLOAD_MAX_CHARS = 1_000_000;

/** Format the source delivered: RSS and Atom are XML, Hacker News is JSON. */
export const RAW_PAYLOAD_FORMATS = ['xml', 'json'] as const;

/**
 * The entry exactly as the source sent it, kept unmodified so enrichment and fixes can be
 * rerun from the original (AGENTS.md §16). Stored as text, never re-serialised.
 */
export const rawPayloadSchema = z.object({
  format: z.enum(RAW_PAYLOAD_FORMATS),
  body: z.string().min(1).max(RAW_PAYLOAD_MAX_CHARS),
});
export type RawPayload = z.infer<typeof rawPayloadSchema>;

/**
 * One thing fetched from a source. `dedupeKey` is unique per user: the ingestion job
 * derives it from the source's own entry identifier scoped to that source (feeds only
 * promise unique ids within themselves), or the canonical URL when there is none, so
 * refetching a feed never creates a second copy.
 * `durationSeconds` is set for videos when the source reports it.
 */
export const itemSchema = z.object({
  id: idSchema,
  userId: idSchema,
  sourceId: idSchema,
  dedupeKey: z.string().min(1).max(DEDUPE_KEY_MAX_CHARS),
  kind: itemKindSchema,
  url: httpUrlSchema,
  title: z.string().trim().min(1).max(ITEM_TITLE_MAX_CHARS),
  author: z.string().trim().min(1).max(ITEM_AUTHOR_MAX_CHARS).nullable(),
  publishedAt: utcTimestampSchema.nullable(),
  fetchedAt: utcTimestampSchema,
  durationSeconds: z.number().int().positive().nullable(),
  rawPayload: rawPayloadSchema,
});
export type Item = z.infer<typeof itemSchema>;
