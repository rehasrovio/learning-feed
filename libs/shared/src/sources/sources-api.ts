import { z } from 'zod';
import { pageQuerySchema, pageSchema } from '../common/pagination.js';
import { httpUrlSchema, utcTimestampSchema } from '../common/primitives.js';
import {
  SOURCE_WEIGHT_DEFAULT,
  sourceNameSchema,
  sourceSchema,
  sourceTopicIdsSchema,
  sourceWeightSchema,
} from './source.js';

/** Longest fetch error message kept for display; full detail belongs in the logs. */
export const FETCH_ERROR_MAX_CHARS = 500;

/**
 * Per-source numbers the Sources screen shows next to each source.
 * - `itemsLast30Days`: items ingested from the source whose `fetchedAt` is in the last 30 days.
 * - `savedLast30Days`: of those, how many the user saved; `null` while the server does not
 *   store interactions yet (they arrive with the daily batch, LF-5), so the screen can say
 *   "not tracked yet" instead of showing a made-up zero.
 * - `lastFetchedAt` / `lastFetchError`: when the latest fetch finished and, if it failed, why.
 */
export const sourceStatsSchema = z.object({
  itemsLast30Days: z.number().int().nonnegative(),
  savedLast30Days: z.number().int().nonnegative().nullable(),
  lastFetchedAt: utcTimestampSchema.nullable(),
  lastFetchError: z.string().min(1).max(FETCH_ERROR_MAX_CHARS).nullable(),
});
export type SourceStats = z.infer<typeof sourceStatsSchema>;

/**
 * A source as the API returns it. The owner is implied by the session, so `userId` is
 * left out.
 */
export const sourceViewSchema = sourceSchema.omit({ userId: true }).extend({
  stats: sourceStatsSchema,
});
export type SourceView = z.infer<typeof sourceViewSchema>;

/** `GET /sources` query. */
export const listSourcesQuerySchema = pageQuerySchema;
export type ListSourcesQuery = z.output<typeof listSourcesQuerySchema>;

/** `GET /sources` response. */
export const listSourcesResponseSchema = pageSchema(sourceViewSchema);
export type ListSourcesResponse = z.infer<typeof listSourcesResponseSchema>;

/**
 * `POST /sources` body. The user pastes any page URL; the server detects the source type
 * and feed (LF-8). `name` defaults to the feed's own title.
 */
export const createSourceRequestSchema = z.strictObject({
  url: httpUrlSchema,
  name: sourceNameSchema.optional(),
  weight: sourceWeightSchema.default(SOURCE_WEIGHT_DEFAULT),
  topicIds: sourceTopicIdsSchema.default([]),
});
export type CreateSourceRequest = z.output<typeof createSourceRequestSchema>;
export type CreateSourceRequestInput = z.input<typeof createSourceRequestSchema>;

/** `POST /sources` response (201). */
export const createSourceResponseSchema = sourceViewSchema;
export type CreateSourceResponse = z.infer<typeof createSourceResponseSchema>;

/** `PATCH /sources/:id` body: any subset of the editable fields, but at least one. */
export const updateSourceRequestSchema = z
  .strictObject({
    name: sourceNameSchema.optional(),
    weight: sourceWeightSchema.optional(),
    muted: z.boolean().optional(),
    topicIds: sourceTopicIdsSchema.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: 'Change at least one field',
  });
export type UpdateSourceRequest = z.infer<typeof updateSourceRequestSchema>;

/** `PATCH /sources/:id` response. */
export const updateSourceResponseSchema = sourceViewSchema;
export type UpdateSourceResponse = z.infer<typeof updateSourceResponseSchema>;
