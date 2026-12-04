import { z } from 'zod';
import { hasNoDuplicates, localDateSchema } from '../common/primitives.js';
import { tagsSchema, SUMMARY_MAX_CHARS } from '../enrichment/enrichment.js';
import { itemSchema } from '../items/item.js';
import { sourceSchema } from '../sources/source.js';
import { topicSchema } from '../topics/topic.js';
import {
  BATCH_SIZE_MAX,
  batchHeaderSchema,
  cardKindSchema,
  cardPositionSchema,
  cardReasonSchema,
  hasContiguousPositions,
} from './batch.js';

/**
 * `GET /today` query. `date` is the device's local day, because "today" depends on where
 * the user is; without it the server uses the user's stored time zone.
 */
export const todayQuerySchema = z.strictObject({
  date: localDateSchema.optional(),
});
export type TodayQuery = z.infer<typeof todayQuerySchema>;

/** The user's verdict on a card so far: saved, skipped, or not yet decided (`null`). */
export const CARD_DECISIONS = ['save', 'skip'] as const;

/**
 * One card as the Today screen draws it: everything for the card body and its footer
 * (source name, topic chip, age from `publishedAt`, why it is here) in one object, so the
 * screen renders from the cached response alone, offline.
 */
export const todayCardSchema = z.object({
  position: cardPositionSchema,
  kind: cardKindSchema,
  reason: cardReasonSchema,
  item: itemSchema.pick({
    id: true,
    url: true,
    title: true,
    author: true,
    publishedAt: true,
    durationSeconds: true,
  }),
  source: sourceSchema.pick({ id: true, name: true, type: true }),
  topic: topicSchema.pick({ id: true, name: true }).nullable(),
  summary: z.string().trim().min(1).max(SUMMARY_MAX_CHARS).nullable(),
  tags: tagsSchema,
  decision: z.enum(CARD_DECISIONS).nullable(),
  opened: z.boolean(),
});
export type TodayCard = z.infer<typeof todayCardSchema>;

/** Today's batch is built and ready to read. */
export const todayReadySchema = z
  .object({
    status: z.literal('ready'),
    batch: batchHeaderSchema.pick({ id: true, batchDate: true, size: true, generatedAt: true }),
    cards: z.array(todayCardSchema).max(BATCH_SIZE_MAX),
  })
  .refine((today) => today.cards.length <= today.batch.size, {
    error: 'A batch holds no more cards than its size',
    path: ['cards'],
  })
  .refine((today) => hasContiguousPositions(today.cards), {
    error: 'Card positions run 1, 2, 3 … in order',
    path: ['cards'],
  })
  .refine((today) => hasNoDuplicates(today.cards.map((card) => card.item.id)), {
    error: 'An item appears at most once in a batch',
    path: ['cards'],
  });

/**
 * Why there is no batch to show: the user has no sources yet (show onboarding), or the
 * daily build has not run yet for this day (show "come back soon").
 */
export const TODAY_NOT_READY_REASONS = ['no_sources', 'not_built_yet'] as const;

export const todayNotReadySchema = z.object({
  status: z.literal('not_ready'),
  batchDate: localDateSchema,
  reason: z.enum(TODAY_NOT_READY_REASONS),
});

/** `GET /today` response. */
export const todayResponseSchema = z.discriminatedUnion('status', [
  todayReadySchema,
  todayNotReadySchema,
]);
export type TodayResponse = z.infer<typeof todayResponseSchema>;
