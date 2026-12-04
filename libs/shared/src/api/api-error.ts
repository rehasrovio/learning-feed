import { z } from 'zod';

/**
 * Machine-readable error types. Each maps to one HTTP status in the API's central error
 * handler: 400, 401, 403, 404, 409, 413, 429 and 500 in this order.
 */
export const API_ERROR_TYPES = [
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'payload_too_large',
  'rate_limited',
  'internal',
] as const;
export const apiErrorTypeSchema = z.enum(API_ERROR_TYPES);
export type ApiErrorType = z.infer<typeof apiErrorTypeSchema>;

export const API_ERROR_MESSAGE_MAX_CHARS = 500;
export const REQUEST_ID_MAX_CHARS = 128;

/**
 * The one shape of every error response (AGENTS.md §10). `fieldErrors` maps a field path
 * such as `topicIds.0` to its messages, so forms show errors next to the field.
 */
export const apiErrorResponseSchema = z.object({
  error: z.object({
    type: apiErrorTypeSchema,
    message: z.string().min(1).max(API_ERROR_MESSAGE_MAX_CHARS),
    requestId: z.string().min(1).max(REQUEST_ID_MAX_CHARS),
    fieldErrors: z.record(z.string(), z.array(z.string().min(1))).optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
