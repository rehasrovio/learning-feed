import { apiErrorResponseSchema } from '@learning-feed/shared';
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

export interface ApiClientOptions {
  /** The API address without a trailing slash: absolute, or a path such as `/api`. */
  readonly baseUrl: string;
  /** The browser's `fetch`; tests pass a fake. */
  readonly fetch: typeof fetch;
  readonly timeoutMs?: number;
}

export function createApiClient({
  baseUrl,
  fetch: fetchImpl,
  timeoutMs = REQUEST_TIMEOUT_MS,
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

  return {
    url,
    request: async ({ method, path, query, body, headers, schema, signal }) => {
      const timeout = AbortSignal.timeout(timeoutMs);
      const combined = signal === undefined ? timeout : eitherSignal(signal, timeout);
      let response: Response;
      try {
        response = await fetchImpl(url(path, query), {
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
        const reason = timeout.aborted
          ? `No answer from the server within ${String(timeoutMs)} ms.`
          : 'Could not reach the server.';
        throw new NetworkError(reason, { cause: error });
      }
      return readResponse(response, schema, `${method} ${path}`);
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
