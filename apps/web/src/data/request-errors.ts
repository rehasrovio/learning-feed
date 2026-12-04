import type { ApiErrorType } from '@learning-feed/shared';

/**
 * Why a call to the server did not give an answer the app can use. Every data-layer
 * implementation throws only these (or the caller's own abort), so screens and the outbox
 * decide what to do from the class alone.
 */

/**
 * The server refused a request it understood, for example a URL with no feed. `message`
 * is for the user; `fieldErrors` maps a field such as `url` to the messages shown next to
 * it, as in the shared error response; `type` is the shared machine-readable error type.
 */
export class RejectedRequestError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Readonly<Record<string, readonly string[]>> = {},
    readonly type: ApiErrorType = 'validation_failed',
  ) {
    super(message);
    this.name = 'RejectedRequestError';
  }
}

/**
 * The session is missing or expired (HTTP 401), or belongs to an account that is no longer
 * allowed (HTTP 403): the user has to sign in again.
 */
export class UnauthenticatedError extends Error {
  constructor(message = 'Sign in to continue.') {
    super(message);
    this.name = 'UnauthenticatedError';
  }
}

/** No answer arrived: the device is offline, the server is unreachable or it timed out. */
export class NetworkError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

/**
 * The server answered, but not with something the shared contract allows: a 5xx, a body
 * that is not JSON, or JSON that fails the schema. `requestId` is the server's
 * `X-Request-Id`, for finding the request in its logs.
 */
export class UnexpectedResponseError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly requestId: string | null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'UnexpectedResponseError';
  }
}
