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
