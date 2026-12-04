import { z } from 'zod';
import {
  hasNoDuplicates,
  httpUrlSchema,
  idSchema,
  utcTimestampSchema,
} from '../common/primitives.js';

/** Kinds of source the ingestion job (LF-3) knows how to fetch. */
export const SOURCE_TYPES = ['rss', 'youtube', 'hn'] as const;
export const sourceTypeSchema = z.enum(SOURCE_TYPES);
export type SourceType = z.infer<typeof sourceTypeSchema>;

/**
 * A source's weight is a whole number on a five-step scale, shown as a slider on the
 * Sources screen (LF-8) and used as a ranking multiplier (LF-5). 3 is neutral.
 */
export const SOURCE_WEIGHT_MIN = 1;
export const SOURCE_WEIGHT_MAX = 5;
export const SOURCE_WEIGHT_DEFAULT = 3;

export const SOURCE_NAME_MAX_CHARS = 200;

/** Most topics one source can be filed under; more than this stops meaning anything. */
export const SOURCE_TOPICS_MAX = 10;

export const sourceWeightSchema = z.number().int().min(SOURCE_WEIGHT_MIN).max(SOURCE_WEIGHT_MAX);
export const sourceNameSchema = z.string().trim().min(1).max(SOURCE_NAME_MAX_CHARS);
export const sourceTopicIdsSchema = z
  .array(idSchema)
  .max(SOURCE_TOPICS_MAX)
  .refine(hasNoDuplicates, { error: 'A topic can be listed only once' });

/**
 * A place items come from, chosen by the user. `url` is what the fetcher reads: the feed
 * URL for `rss`, the channel's feed URL for `youtube`, the listing URL for `hn`.
 * A muted source keeps its history but contributes nothing to new batches.
 */
export const sourceSchema = z.object({
  id: idSchema,
  userId: idSchema,
  type: sourceTypeSchema,
  name: sourceNameSchema,
  url: httpUrlSchema,
  weight: sourceWeightSchema,
  muted: z.boolean(),
  topicIds: sourceTopicIdsSchema,
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
});
export type Source = z.infer<typeof sourceSchema>;
