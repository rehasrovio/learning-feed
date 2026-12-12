import { apiErrorResponseSchema, type ClientErrorKind } from '@learning-feed/shared';
import type { z } from 'zod';
import {
  NetworkError,
  RejectedRequestError,
  UnauthenticatedError,
  UnexpectedResponseError,
} from '../request-errors.js';

/**
 * How long one request may take before it counts as unreachable. The slowest call is
 * `POST /v1/sources`, whose feed detection has its own 8-second deadline on the server
 * (apps/api README), so 15 seconds leaves room for that plus a slow mobile connection.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Waits before each retry of a request that could not reach the server (LF-65): two
 * retries, about half a second and then a second and a half later, each varied by up to
 * a quarter either way so a whole screen's requests do not return at once. Long enough
 * for a phone to come back from a moment without signal or a suspended tab, short
 * enough that a real outage is reported within about two seconds.
 */
export const RETRY_DELAYS_MS: readonly number[] = [500, 1500];
const RETRY_JITTER = 0.25;

const REQUEST_ID_HEADER = 'X-Request-Id';
const HTTP_NO_CONTENT = 204;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;

export type QueryValue = string | number | undefined;

export interface ApiRequest<Schema extends z.ZodType> {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Path below the API address, starting with `/`, for example `/v1/topics`. */
  readonly path: string;
  /** Query parameters; `undefined` values are left out. */
  readonly query?: Readonly<Record<string, QueryValue>>;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** Extra request headers, such as `If-Match` for an edit that must not overwrite another. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The shared schema the successful response must match. */
  readonly schema: Schema;
  /** Cancels the request (a screen unmounting); the timeout applies on top of it. */
  readonly signal?: AbortSignal;
}

/** Calls the Learning Feed API and checks every answer against the shared contract. */
export interface ApiClient {
  /** The validated body of a successful (2xx) answer; otherwise one of `request-errors.ts`. */
  request<Schema extends z.ZodType>(request: ApiRequest<Schema>): Promise<z.output<Schema>>;
  /** An absolute or root-relative address on the API, for links such as sign-in. */
  url(path: string, query?: Readonly<Record<string, QueryValue>>): string;
}

/** A request that ended without a usable answer, for `onRequestFailed` (LF-65). */
export interface RequestFailure {
  readonly method: ApiRequest<z.ZodType>['method'];
  /** The path without its query. */
  readonly path: string;
  readonly kind: ClientErrorKind;
  readonly status: number | null;
  /** How many times it was sent, retries included. */
  readonly attempts: number;
  readonly requestId: string | null;
}

export interface ApiClientOptions {
  /** The API address without a trailing slash: absolute, or a path such as `/api`. */
  readonly baseUrl: string;
  /** The browser's `fetch`; tests pass a fake. */
  readonly fetch: typeof fetch;
  readonly timeoutMs?: number;
  /** Waits before each retry; `RETRY_DELAYS_MS` unless a test passes others. */
  readonly retryDelaysMs?: readonly number[];
  /** Waits that long; tests pass one that does not. */
  readonly wait?: (ms: number) => Promise<void>;
  /** A number in [0, 1) for the jitter; `Math.random` unless a test fixes it. */
  readonly random?: () => number;
  /**
   * Told about a request that could not be completed: unreachable after its retries, timed
   * out, or answered outside the contract. Refusals (4xx) and sign-in are not failures.
   */
  readonly onRequestFailed?: (failure: RequestFailure) => void;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Whether a request may be sent again when it could not reach the server. A first
 * attempt may still have arrived, so only requests whose repeat changes nothing more:
 * reads, and replacing or deleting state. Never a POST (it could create twice), and never
 * an edit guarded by `If-Match`, whose repeat would conflict with its own first success.
 */
function mayRetry(request: ApiRequest<z.ZodType>): boolean {
  if (request.method === 'POST') return false;
  return !Object.keys(request.headers ?? {}).some((name) => name.toLowerCase() === 'if-match');
}

/** The `fetch` failed to get an answer: no connection, or no answer in time. */
class NoAnswer {
  constructor(
    readonly timedOut: boolean,
    readonly cause: unknown,
  ) {}
}

export function createApiClient({
  baseUrl,
  fetch: fetchImpl,
  timeoutMs = REQUEST_TIMEOUT_MS,
  retryDelaysMs = RETRY_DELAYS_MS,
  wait = sleep,
  random = Math.random,
  onRequestFailed,
}: ApiClientOptions): ApiClient {
  const url: ApiClient['url'] = (path, query = {}) => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) params.set(name, String(value));
    }
    // Not `params.size`: Safari before 17 lacks it.
    const text = params.toString();
    const search = text === '' ? '' : `?${text}`;
    return `${baseUrl}${path}${search}`;
  };

  /** Sends once; an answer of any status is returned, a failure to get one is `NoAnswer`. */
  async function send(request: ApiRequest<z.ZodType>): Promise<Response | NoAnswer> {
    const { method, path, query, body, headers, signal } = request;
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal === undefined ? timeout : eitherSignal(signal, timeout);
    try {
      return await fetchImpl(url(path, query), {
        method,
        // The session cookie must travel with every call, also when the API is on
        // another origin than the app.
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: combined,
      });
    } catch (error) {
      // The caller's own cancellation is not a failure; let it through unchanged.
      if (signal?.aborted === true) throw error;
      return new NoAnswer(timeout.aborted, error);
    }
  }

  const report = (failure: RequestFailure) => {
    onRequestFailed?.(failure);
  };

  return {
    url,
    request: async (request) => {
      const { method, path, schema, signal } = request;
      const delays = mayRetry(request) ? retryDelaysMs : [];
      let attempts = 0;
      let answer: Response | NoAnswer;
      for (;;) {
        attempts += 1;
        answer = await send(request);
        // A timeout is not retried: the server may still be working on it, and the user
        // has already waited the whole timeout.
        const delay = delays[attempts - 1];
        if (!(answer instanceof NoAnswer) || answer.timedOut || delay === undefined) break;
        await wait(delay * (1 - RETRY_JITTER + 2 * RETRY_JITTER * random()));
        if (signal?.aborted === true) throw signal.reason;
      }

      if (answer instanceof NoAnswer) {
        report({
          method,
          path,
          kind: answer.timedOut ? 'timeout' : 'unreachable',
          status: null,
          attempts,
          requestId: null,
        });
        const reason = answer.timedOut
          ? `No answer from the server within ${String(timeoutMs)} ms.`
          : 'Could not reach the server.';
        throw new NetworkError(reason, { cause: answer.cause });
      }
      try {
        return await readResponse(answer, schema, `${method} ${path}`);
      } catch (error) {
        if (error instanceof UnexpectedResponseError) {
          report({
            method,
            path,
            kind: 'unexpected_response',
            status: error.status,
            attempts,
            requestId: error.requestId,
          });
        }
        throw error;
      }
    },
  };
}

/**
 * A signal that aborts when either does. `AbortSignal.any` is used where it exists; Safari
 * before 17.4 lacks it, and the app must still load its batch on those phones.
 */
export function eitherSignal(first: AbortSignal, second: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([first, second]);
  const controller = new AbortController();
  for (const signal of [first, second]) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener(
      'abort',
      () => {
        controller.abort(signal.reason);
      },
      { once: true },
    );
  }
  return controller.signal;
}

async function readResponse<Schema extends z.ZodType>(
  response: Response,
  schema: Schema,
  what: string,
): Promise<z.output<Schema>> {
  const requestId = response.headers.get(REQUEST_ID_HEADER);
  const unexpected = (message: string, cause?: unknown) =>
    new UnexpectedResponseError(
      `${what}: ${message}`,
      response.status,
      requestId,
      cause === undefined ? undefined : { cause },
    );

  // 401: no valid session. 403: a valid session for an account that is not the allowed
  // one. Either way the way forward is signing in, with another account for a 403.
  const needsSignIn = response.status === HTTP_UNAUTHORIZED || response.status === HTTP_FORBIDDEN;
  const reason = response.status === HTTP_FORBIDDEN ? 'not_allowed' : 'signed_out';

  // 204 No Content (an account deletion, LF-61): there is no body to read.
  if (response.status === HTTP_NO_CONTENT) {
    const parsed = schema.safeParse(undefined);
    if (!parsed.success) throw unexpected('answered 204 where a body was expected');
    return parsed.data;
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch (error) {
    if (needsSignIn) throw new UnauthenticatedError(undefined, reason);
    throw unexpected(`answered ${String(response.status)} without a JSON body`, error);
  }

  if (response.ok) {
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw unexpected('the answer does not match the contract', parsed.error);
    return parsed.data;
  }

  const apiError = apiErrorResponseSchema.safeParse(json);
  if (needsSignIn) {
    throw new UnauthenticatedError(
      apiError.success ? apiError.data.error.message : undefined,
      reason,
    );
  }
  if (response.status >= HTTP_SERVER_ERROR_MIN || response.status < HTTP_CLIENT_ERROR_MIN) {
    throw unexpected(`answered ${String(response.status)}`);
  }
  if (!apiError.success) {
    throw unexpected(`answered ${String(response.status)} without the shared error shape`);
  }
  const { message, fieldErrors, type } = apiError.data.error;
  throw new RejectedRequestError(message, fieldErrors ?? {}, type);
}
