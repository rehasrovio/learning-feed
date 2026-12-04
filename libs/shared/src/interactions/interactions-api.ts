import { z } from 'zod';
import { hasNoDuplicates } from '../common/primitives.js';
import { interactionSchema } from './interaction.js';

/**
 * Most actions one request may carry. The PWA queues actions while offline and sends them
 * together; a day's batch is at most 30 cards with a few actions each, so 100 covers a
 * day of offline use while keeping the payload small.
 */
export const INTERACTIONS_PER_REQUEST_MAX = 100;

/** An action as the client sends it; the owner comes from the session. */
export const interactionInputSchema = interactionSchema.omit({ userId: true }).strict();
export type InteractionInput = z.infer<typeof interactionInputSchema>;

/**
 * `POST /interactions` body. Sending the same `id` again is safe: the server answers
 * `duplicate` for it and records nothing new.
 */
export const recordInteractionsRequestSchema = z
  .strictObject({
    interactions: z.array(interactionInputSchema).min(1).max(INTERACTIONS_PER_REQUEST_MAX),
  })
  .refine((body) => hasNoDuplicates(body.interactions.map((interaction) => interaction.id)), {
    error: 'Each action id appears once per request',
    path: ['interactions'],
  });
export type RecordInteractionsRequest = z.infer<typeof recordInteractionsRequestSchema>;

export const INTERACTION_RESULT_STATUSES = ['recorded', 'duplicate'] as const;

/** `POST /interactions` response: one result per action sent, in the same order. */
export const recordInteractionsResponseSchema = z.object({
  results: z
    .array(
      z.object({
        id: interactionSchema.shape.id,
        status: z.enum(INTERACTION_RESULT_STATUSES),
      }),
    )
    .max(INTERACTIONS_PER_REQUEST_MAX),
});
export type RecordInteractionsResponse = z.infer<typeof recordInteractionsResponseSchema>;
