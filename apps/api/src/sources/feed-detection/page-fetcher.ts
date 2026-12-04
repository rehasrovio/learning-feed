/** A page read over HTTP while looking for a feed. */
export interface FetchedPage {
  /** Where the body came from, after redirects. Relative links resolve against it. */
  readonly url: string;
  /** The `Content-Type` header without parameters, lower-cased; `null` when absent. */
  readonly contentType: string | null;
  readonly body: string;
}

/**
 * Reads pages for feed detection. The one place the Sources feature touches the network,
 * so tests replace it with recorded pages.
 */
export interface PageFetcher {
  /**
   * GETs `url`, following redirects, and returns the body of a 2xx answer. Throws
   * `PageFetchError` for anything else. `signal` carries the deadline (an
   * `AbortSignal.timeout`, reported as `timeout`); any other abort is `cancelled`.
   */
  get(url: string, signal: AbortSignal): Promise<FetchedPage>;
}

export const PAGE_FETCH_FAILURES = [
  /** The target is a private, loopback or otherwise non-public address, or a non-web port. */
  'blocked_address',
  'timeout',
  'network',
  /** The server answered with a status other than 2xx. */
  'http_status',
  'too_large',
  'too_many_redirects',
  'cancelled',
] as const;
export type PageFetchFailure = (typeof PAGE_FETCH_FAILURES)[number];

/** Why a page could not be read. `message` is safe to show to the user. */
export class PageFetchError extends Error {
  constructor(
    readonly reason: PageFetchFailure,
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'PageFetchError';
  }
}
