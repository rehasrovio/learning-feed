import { backoffDelayMs, type BackoffPolicy } from './backoff.js';
import { SourceFetchError } from './source-fetch-error.js';

/** Reads text over HTTP for the fetchers. The one place the jobs touch the network. */
export interface HttpClient {
  /**
   * GETs `url` and returns the body as text. Throws `SourceFetchError` once every
   * attempt has failed, or straight away for failures a retry cannot fix.
   * Aborting `signal` stops waiting and throws a `cancelled` error.
   */
  getText(url: string, signal: AbortSignal): Promise<string>;
}

export interface HttpClientOptions {
  /** Replaces the network; tests pass a fake. */
  readonly fetch?: typeof fetch;
  /** Waits between attempts; tests pass one that returns at once. */
  readonly sleep?: (delayMs: number, signal: AbortSignal) => Promise<void>;
  /** Source of jitter in [0, 1). */
  readonly random?: () => number;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
  readonly backoff?: BackoffPolicy;
  readonly maxBodyBytes?: number;
}

/** One slow server must not hold up the run: a feed answers in well under this. */
export const DEFAULT_TIMEOUT_MS = 10_000;
/** The first try plus two retries. */
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BACKOFF: BackoffPolicy = { baseDelayMs: 1_000, maxDelayMs: 8_000 };
/**
 * Largest response read. Large full-text feeds run to a few megabytes; anything bigger
 * is refused rather than held in memory.
 */
export const DEFAULT_MAX_BODY_BYTES = 5_000_000;

/** Identifies the job to the sites it reads, without naming anyone. */
const USER_AGENT = 'learning-feed-ingest/0.1';
const ACCEPT =
  'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, application/json;q=0.9, */*;q=0.5';

/** 429 Too Many Requests and 5xx server errors may pass; other statuses will not. */
function isRetryableStatus(status: number): boolean {
  const TOO_MANY_REQUESTS = 429;
  const FIRST_SERVER_ERROR = 500;
  return status === TOO_MANY_REQUESTS || status >= FIRST_SERVER_ERROR;
}

function isRetryable(error: SourceFetchError): boolean {
  switch (error.reason) {
    case 'timeout':
    case 'network':
      return true;
    case 'http_status':
      return error.httpStatus !== undefined && isRetryableStatus(error.httpStatus);
    default:
      return false;
  }
}

function sleepFor(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, delayMs);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new SourceFetchError('cancelled', 'Cancelled while waiting to retry'));
      },
      { once: true },
    );
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readBodyWithinLimit(response: Response, maxBodyBytes: number): Promise<string> {
  const declaredBytes = Number(response.headers.get('content-length') ?? '0');
  if (declaredBytes > maxBodyBytes) {
    await response.body?.cancel();
    throw new SourceFetchError('too_large', `Response declares ${String(declaredBytes)} bytes`);
  }
  if (response.body === null) return '';

  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const decoder = new TextDecoder();
  let receivedBytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    receivedBytes += value.byteLength;
    if (receivedBytes > maxBodyBytes) {
      await reader.cancel();
      throw new SourceFetchError(
        'too_large',
        `Response is larger than ${String(maxBodyBytes)} bytes`,
      );
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * An `HttpClient` with a timeout on every attempt and bounded retries with exponential
 * backoff and jitter (AGENTS.md §15). Retries only what can pass: timeouts, network
 * errors, 429 and 5xx. A GET is idempotent, so retrying it is safe.
 */
export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const fetchFn = options.fetch ?? fetch;
  const sleep = options.sleep ?? sleepFor;
  const random = options.random ?? Math.random;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const backoff = options.backoff ?? DEFAULT_BACKOFF;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  async function attemptOnce(url: string, signal: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const attemptSignal = AbortSignal.any([signal, timeout]);
    try {
      const response = await fetchFn(url, {
        signal: attemptSignal,
        redirect: 'follow',
        headers: { accept: ACCEPT, 'user-agent': USER_AGENT },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new SourceFetchError('http_status', `HTTP ${String(response.status)}`, {
          httpStatus: response.status,
        });
      }
      return await readBodyWithinLimit(response, maxBodyBytes);
    } catch (error) {
      if (error instanceof SourceFetchError) throw error;
      if (signal.aborted) throw new SourceFetchError('cancelled', 'Cancelled', { cause: error });
      if (timeout.aborted) {
        throw new SourceFetchError('timeout', `No complete answer within ${String(timeoutMs)} ms`, {
          cause: error,
        });
      }
      throw new SourceFetchError('network', errorMessage(error), { cause: error });
    }
  }

  return {
    async getText(url, signal) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await attemptOnce(url, signal);
        } catch (error) {
          const failure =
            error instanceof SourceFetchError
              ? error
              : new SourceFetchError('unexpected', errorMessage(error), { cause: error });
          if (!isRetryable(failure) || attempt >= maxAttempts) throw failure;
          await sleep(backoffDelayMs(attempt, backoff, random), signal);
        }
      }
    },
  };
}
