import type { ApiErrorResponse, ApiErrorType } from '@learning-feed/shared';
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  ConflictError,
  InvalidInputError,
  NotFoundError,
  type FieldErrors,
} from '../common/domain-errors.js';
import type { Logger } from '../observability/logger.js';
import type { AppEnv } from './app-env.js';

/** The status each shared error type is answered with (see `libs/shared/src/api`). */
const STATUS_BY_TYPE: Readonly<Record<ApiErrorType, ContentfulStatusCode>> = {
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  internal: 500,
};

/** A failure the API answers with a known error type and a safe message. */
export class ApiError extends Error {
  constructor(
    public readonly type: ApiErrorType,
    message: string,
    public readonly fieldErrors?: FieldErrors,
    /** Sent as `Retry-After` (whole seconds), for `rate_limited`. */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function errorResponse(context: Context<AppEnv>, error: ApiError): Response {
  const body: ApiErrorResponse = {
    error: {
      type: error.type,
      message: error.message,
      requestId: context.get('requestId'),
      ...(error.fieldErrors === undefined
        ? {}
        : {
            fieldErrors: Object.fromEntries(
              Object.entries(error.fieldErrors).map(([field, messages]) => [field, [...messages]]),
            ),
          }),
    },
  };
  if (error.retryAfterSeconds !== undefined) {
    context.header('Retry-After', String(error.retryAfterSeconds));
  }
  return context.json(body, STATUS_BY_TYPE[error.type]);
}

/** The API error a known application failure is answered with, or `undefined`. */
function toApiError(error: Error): ApiError | undefined {
  if (error instanceof ApiError) return error;
  if (error instanceof NotFoundError) return new ApiError('not_found', error.message);
  if (error instanceof ConflictError) {
    return new ApiError('conflict', error.message, error.fieldErrors);
  }
  if (error instanceof InvalidInputError) {
    return new ApiError('validation_failed', error.message, error.fieldErrors);
  }
  return undefined;
}

/**
 * The one place internal errors become responses (AGENTS.md §7). Known API and
 * application errors keep their type and message; anything else is logged and answered
 * as a generic 500 so no internals leak to the client.
 */
export function createErrorHandler(logger: Logger): ErrorHandler<AppEnv> {
  return (error, context) => {
    const known = toApiError(error);
    if (known !== undefined) return errorResponse(context, known);

    logger.log('error', 'request.failed', {
      requestId: context.get('requestId'),
      path: context.req.path,
      error: error.message,
    });
    return errorResponse(context, new ApiError('internal', 'Something went wrong.'));
  };
}

export const notFoundHandler: NotFoundHandler<AppEnv> = (context) =>
  errorResponse(context, new ApiError('not_found', 'No such resource.'));
