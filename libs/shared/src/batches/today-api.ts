import { z } from 'zod';
import { hasNoDuplicates, idSchema, localDateSchema } from '../common/primitives.js';
import { tagsSchema, SUMMARY_MAX_CHARS } from '../enrichment/enrichment.js';
import {
  contentTypeSchema,
  difficultySchema,
  quickCheckSchema,
  subjectSlugSchema,
} from '../content/content.js';
import { coverSchema } from '../content/cover.js';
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
 * The library content behind a card (LF-45): the published card or lesson the user was
 * served, read in the app through `GET /v1/content/:id`.
 */
export const todayContentSchema = z.object({
  id: idSchema,
  type: contentTypeSchema,
  subject: subjectSlugSchema,
  difficulty: difficultySchema,
  readTimeMinutes: z.number().int().min(1),
  /** The version's cover (LF-62), or `null` when it has none: the app draws its subject's. */
  cover: coverSchema.nullable().default(null),
});
export type TodayContent = z.infer<typeof todayContentSchema>;

/**
 * What a revisit card asks (LF-73): the card's quick check, and its Key idea (`null` for
 * content written before LF-60), shown once the reader answers.
 */
export const todayRevisitSchema = z.object({
  quickCheck: quickCheckSchema,
  keyIdea: z.string().trim().min(1).nullable(),
});
export type TodayRevisit = z.infer<typeof todayRevisitSchema>;

/**
 * One card as the Today screen draws it: everything for the card body and its footer
 * (source name or subject, topic chip, age from `publishedAt`, why it is here) in one
 * object, so the screen renders from the cached response alone, offline.
 *
 * A card comes from a followed source (`source` set, `item.url` its link) or from the
 * library (`content` set, `item.url` null: it is read in the app). Exactly one is set.
 */
export const todayCardSchema = z
  .object({
    position: cardPositionSchema,
    kind: cardKindSchema,
    reason: cardReasonSchema,
    item: itemSchema
      .pick({ id: true, title: true, author: true, publishedAt: true, durationSeconds: true })
      .extend({ url: itemSchema.shape.url.nullable() }),
    source: sourceSchema.pick({ id: true, name: true, type: true }).nullable(),
    content: todayContentSchema.nullable().default(null),
    topic: topicSchema.pick({ id: true, name: true }).nullable(),
    summary: z.string().trim().min(1).max(SUMMARY_MAX_CHARS).nullable(),
    tags: tagsSchema,
    decision: z.enum(CARD_DECISIONS).nullable(),
    opened: z.boolean(),
    /**
     * Finished in the reader, at any time (LF-70): the card goes to the Library's Done.
     * Defaults to false so a cached answer from before reads.
     */
    done: z.boolean().default(false),
    /**
     * Set on a revisit (`kind` `resurfaced`, LF-73): Today asks its quick check instead of
     * showing the card. Defaults to `null` so a cached answer from before reads; an app
     * from before ignores it and shows the card as usual.
     */
    revisit: todayRevisitSchema.nullable().default(null),
  })
  .refine((card) => (card.source === null) !== (card.content === null), {
    error: 'A card comes from a source or from the library, not both',
    path: ['content'],
  })
  .refine((card) => (card.source === null) === (card.item.url === null), {
    error: 'A source card has a link; a library card has none',
    path: ['item', 'url'],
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
 * Why there is no batch to show:
 * - `no_sources`: the user follows nothing to build from. Since LF-54 that means no
 *   subject; the name is kept so installed apps still read it.
 * - `not_built_yet`: the daily build has not run yet for this day (show "come back soon").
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
