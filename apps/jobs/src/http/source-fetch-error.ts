import type { FetchFailureReason } from '@learning-feed/db';

/**
 * Why fetching a source failed. `reason` is the category stored with the fetch record;
 * the message is the human-readable detail. Never carries credentials or response bodies.
 */
export class SourceFetchError extends Error {
  constructor(
    readonly reason: FetchFailureReason,
    message: string,
    options: { readonly cause?: unknown; readonly httpStatus?: number } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SourceFetchError';
    this.httpStatus = options.httpStatus;
  }

  /** The response status for `http_status` failures. */
  readonly httpStatus: number | undefined;
}

/**
 * The address policy refused a target: a private, loopback or link-local address, a
 * non-web port or another scheme, on the first request or a redirect. Stored as a
 * `network` failure (the message says why); never retried, since asking again cannot
 * change the answer.
 */
export class BlockedTargetError extends SourceFetchError {
  constructor(message: string) {
    super('network', message);
    this.name = 'BlockedTargetError';
  }
}
