import { z } from 'zod';
import {
  hasNoDuplicates,
  idSchema,
  localDateSchema,
  utcTimestampSchema,
} from '../common/primitives.js';
import { ITEM_KINDS } from '../items/item.js';

/** The batch sizes the user can pick. A batch never grows past its size: it has a real end. */
export const BATCH_SIZES = [10, 20, 30] as const;
export const BATCH_SIZE_DEFAULT = 10;
export const BATCH_SIZE_MAX = 30;
export const batchSizeSchema = z.literal(BATCH_SIZES);
export type BatchSize = z.infer<typeof batchSizeSchema>;

/**
 * Card types from the Product & UX spec. The first four mirror the item's kind;
 * `resurfaced` brings back a library card the user finished a few days ago as its quick
 * check (a revisit, LF-73), and `concept` presents the key idea of an item. Every card is
 * backed by an item.
 */
export const CARD_KINDS = [...ITEM_KINDS, 'concept', 'resurfaced'] as const;
export const cardKindSchema = z.enum(CARD_KINDS);
export type CardKind = z.infer<typeof cardKindSchema>;

/** Why a card is in the batch, as a stable code the ranking emits (LF-5). */
export const CARD_REASON_CODES = [
  'fresh_from_source',
  'high_source_weight',
  'topic_match',
  'more_like_this',
  'resurfaced_save',
  'key_concept',
] as const;
export const cardReasonCodeSchema = z.enum(CARD_REASON_CODES);
export type CardReasonCode = z.infer<typeof cardReasonCodeSchema>;

/** Longest "why it is here" line; it shares the card footer with source, topic and age. */
export const CARD_REASON_LABEL_MAX_CHARS = 120;

/** The reason a card is shown: a code for logic and a short line for the card footer. */
export const cardReasonSchema = z.object({
  code: cardReasonCodeSchema,
  label: z.string().trim().min(1).max(CARD_REASON_LABEL_MAX_CHARS),
});
export type CardReason = z.infer<typeof cardReasonSchema>;

/** "Why it's here" on a card served again from Unread (LF-72). */
export const WAITING_REASON: CardReason = { code: 'key_concept', label: 'Waiting in your Library' };

/** "Why it's here" on a revisit (LF-73): a short look back at something finished. */
export const REVISIT_REASON: CardReason = { code: 'key_concept', label: 'A quick look back' };

/**
 * Whether a card is served again from Unread (LF-72), the one reason Today labels (LF-77).
 * Every other library card is new in a subject the reader follows, which the card already
 * shows, and a revisit says "Look back" as its kind.
 */
export function isServedAgain(reason: CardReason): boolean {
  return reason.label === WAITING_REASON.label;
}

/** 1-based place of a card in its batch. */
export const cardPositionSchema = z.number().int().min(1).max(BATCH_SIZE_MAX);

/** One card of a stored batch. */
export const batchCardSchema = z.object({
  position: cardPositionSchema,
  kind: cardKindSchema,
  itemId: idSchema,
  reason: cardReasonSchema,
});
export type BatchCard = z.infer<typeof batchCardSchema>;

/** True when the cards are numbered 1, 2, 3 … in order, with no gaps or repeats. */
export function hasContiguousPositions(cards: readonly { position: number }[]): boolean {
  return cards.every((card, index) => card.position === index + 1);
}

/** A batch without its cards: which day it is for, how big it may get, when it was built. */
export const batchHeaderSchema = z.object({
  id: idSchema,
  userId: idSchema,
  batchDate: localDateSchema,
  size: batchSizeSchema,
  generatedAt: utcTimestampSchema,
});
export type BatchHeader = z.infer<typeof batchHeaderSchema>;

/**
 * The fixed set of cards for one user on one local day (`batchDate`). Built once and
 * never topped up. It may hold fewer cards than its size when there was not enough to
 * show, but never more; it may even be empty.
 */
export const batchSchema = batchHeaderSchema
  .extend({
    cards: z.array(batchCardSchema).max(BATCH_SIZE_MAX),
  })
  .refine((batch) => batch.cards.length <= batch.size, {
    error: 'A batch holds no more cards than its size',
    path: ['cards'],
  })
  .refine((batch) => hasContiguousPositions(batch.cards), {
    error: 'Card positions run 1, 2, 3 … in order',
    path: ['cards'],
  })
  .refine((batch) => hasNoDuplicates(batch.cards.map((card) => card.itemId)), {
    error: 'An item appears at most once in a batch',
    path: ['cards'],
  });
export type Batch = z.infer<typeof batchSchema>;
