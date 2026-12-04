import { z } from 'zod';

/**
 * Machine-readable error types the API can answer with. Clients branch on
 * `type`, never on `message`, so messages can be reworded freely.
 */
export const apiErrorTypeSchema = z.enum(['unauthenticated', 'forbidden', 'not_found', 'internal']);

export type ApiErrorType = z.infer<typeof apiErrorTypeSchema>;

/**
 * The one shape every API error has (AGENTS.md §10). `requestId` matches the
 * `X-Request-Id` response header, so a report can be traced to its log lines.
 */
export const apiErrorResponseSchema = z.object({
  error: z.object({
    type: apiErrorTypeSchema,
    message: z.string().min(1),
    requestId: z.string().min(1),
  }),
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
