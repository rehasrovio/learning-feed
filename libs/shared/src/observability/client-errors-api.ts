import { z } from 'zod';

/**
 * `POST /v1/client-errors` (LF-65): requests the app could not complete, reported so they
 * reach the server's logs instead of only the user's screen. A report says what failed and
 * in what state the device was; it never carries bodies, query strings or personal data.
 */

/** Most reports one call carries; the app keeps at most this many waiting. */
export const CLIENT_ERROR_REPORTS_MAX = 20;

/** Why a request failed on the device. */
export const CLIENT_ERROR_KINDS = [
  /** `fetch` failed: no connection, or the tab was suspended mid-request. */
  'unreachable',
  /** No answer within the app's timeout. */
  'timeout',
  /** An answer outside the contract (a 5xx, or a body the schema refused). */
  'unexpected_response',
] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export const clientErrorReportSchema = z.object({
  occurredAt: z.iso.datetime(),
  method: z.enum(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']),
  /** The API path without its query, such as `/v1/subjects`. */
  path: z
    .string()
    .max(200)
    .regex(/^\/[A-Za-z0-9/_.-]*$/),
  kind: z.enum(CLIENT_ERROR_KINDS),
  /** The HTTP status of an unexpected answer; `null` when there was none. */
  status: z.number().int().min(100).max(599).nullable(),
  /** How many times the request was sent, retries included. */
  attempts: z.number().int().min(1).max(5),
  /** The server's request id, when an answer came back. */
  requestId: z.string().max(100).nullable(),
  /** `navigator.onLine` when it failed. */
  online: z.boolean().nullable(),
  /** Whether the page was on screen when it failed. */
  visibility: z.enum(['visible', 'hidden']).nullable(),
});
export type ClientErrorReport = z.infer<typeof clientErrorReportSchema>;

export const reportClientErrorsRequestSchema = z.object({
  reports: z.array(clientErrorReportSchema).min(1).max(CLIENT_ERROR_REPORTS_MAX),
});
export type ReportClientErrorsRequest = z.infer<typeof reportClientErrorsRequestSchema>;
