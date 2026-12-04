import type { ApiErrorResponse, ApiErrorType } from '@learning-feed/shared';
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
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
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function errorResponse(context: Context<AppEnv>, type: ApiErrorType, message: string): Response {
  const body: ApiErrorResponse = {
    error: { type, message, requestId: context.get('requestId') },
  };
  return context.json(body, STATUS_BY_TYPE[type]);
}

/**
 * The one place internal errors become responses (AGENTS.md §7). Known API
 * errors keep their type and message; anything else is logged and answered as
 * a generic 500 so no internals leak to the client.
 */
export function createErrorHandler(logger: Logger): ErrorHandler<AppEnv> {
  return (error, context) => {
    if (error instanceof ApiError) {
      return errorResponse(context, error.type, error.message);
    }
    logger.log('error', 'request.failed', {
      requestId: context.get('requestId'),
      path: context.req.path,
      error: error.message,
    });
    return errorResponse(context, 'internal', 'Something went wrong.');
  };
}

export const notFoundHandler: NotFoundHandler<AppEnv> = (context) =>
  errorResponse(context, 'not_found', 'No such resource.');
