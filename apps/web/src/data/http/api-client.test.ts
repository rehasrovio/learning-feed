import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  NetworkError,
  RejectedRequestError,
  UnauthenticatedError,
  UnexpectedResponseError,
} from '../request-errors.js';
import {
  createApiClient,
  eitherSignal,
  RETRY_DELAYS_MS,
  type RequestFailure,
} from './api-client.js';
import { fakeFetch, jsonResponse } from './fake-fetch.js';

const baseUrl = 'https://api.example.com';
/** A made-up list resource: the client is tested apart from any real route. */
const noteSchema = z.object({ id: z.string(), name: z.string() });
const listNotesSchema = z.object({ items: z.array(noteSchema), nextCursor: z.string().nullable() });
const listResponse = {
  items: [
    { id: 'n1', name: 'First note' },
    { id: 'n2', name: 'Second note' },
  ],
  nextCursor: null,
};

function apiError(type: string, message: string, fieldErrors?: Record<string, string[]>) {
  return {
    error: {
      type,
      message,
      requestId: 'req-123',
      ...(fieldErrors === undefined ? {} : { fieldErrors }),
    },
  };
}

function listNotes(client: ReturnType<typeof createApiClient>, signal?: AbortSignal) {
  return client.request({
    method: 'GET',
    path: '/v1/notes',
    query: { limit: 20, cursor: undefined },
    schema: listNotesSchema,
    ...(signal === undefined ? {} : { signal }),
  });
}

describe('api client: successful answers', () => {
  it('sends the request with the session cookie and returns the validated body', async () => {
    const fetch = fakeFetch(() => jsonResponse(200, listResponse));
    const client = createApiClient({ baseUrl, fetch });

    await expect(listNotes(client)).resolves.toEqual(listResponse);

    const [call] = fetch.calls;
    expect(call?.url).toBe('https://api.example.com/v1/notes?limit=20');
    expect(call?.init.method).toBe('GET');
    expect(call?.init.credentials).toBe('include');
    expect(call?.init.body).toBeUndefined();
  });

  it('sends a body as JSON with its content type', async () => {
    const created = listResponse.items[0];
    const fetch = fakeFetch(() => jsonResponse(201, created));
    const client = createApiClient({ baseUrl, fetch });

    await client.request({
      method: 'POST',
      path: '/v1/notes',
      body: { name: 'Rust' },
      schema: noteSchema,
    });

    const [call] = fetch.calls;
    expect(call?.init.body).toBe('{"name":"Rust"}');
    expect(new Headers(call?.init.headers).get('Content-Type')).toBe('application/json');
  });

  it('builds addresses below a path base, such as an API served at /api', () => {
    const client = createApiClient({
      baseUrl: '/api',
      fetch: fakeFetch(() => jsonResponse(200, {})),
    });

    expect(client.url('/auth/signin', { callbackUrl: 'https://app.example.com/' })).toBe(
      '/api/auth/signin?callbackUrl=https%3A%2F%2Fapp.example.com%2F',
    );
  });
});

describe('api client: failures', () => {
  it('reports an offline device as a network error', async () => {
    const fetch = fakeFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    const client = createApiClient({ baseUrl, fetch, wait: noWait });

    const error = await listNotes(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).message).toBe('Could not reach the server.');
  });

  it('gives up after the timeout and reports it as a network error', async () => {
    const fetch = fakeFetch((_url, init) => neverAnswers(init.signal));
    const client = createApiClient({ baseUrl, fetch, timeoutMs: 10 });

    const error = await listNotes(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).message).toContain('within 10 ms');
  });

  it('lets the caller’s own cancellation through unchanged', async () => {
    const controller = new AbortController();
    const fetch = fakeFetch((_url, init) => neverAnswers(init.signal));
    const client = createApiClient({ baseUrl, fetch });

    const pending = listNotes(client, controller.signal).catch((caught: unknown) => caught);
    controller.abort();
    const error = await pending;

    expect(error).not.toBeInstanceOf(NetworkError);
    expect((error as Error).name).toBe('AbortError');
  });

  it('turns 401 into an unauthenticated error, with or without a JSON body', async () => {
    const withBody = createApiClient({
      baseUrl,
      fetch: fakeFetch(() => jsonResponse(401, apiError('unauthenticated', 'Sign in first.'))),
    });
    const withoutBody = createApiClient({
      baseUrl,
      fetch: fakeFetch(() => Promise.resolve(new Response('Unauthorized', { status: 401 }))),
    });

    await expect(listNotes(withBody)).rejects.toThrow(UnauthenticatedError);
    await expect(listNotes(withBody)).rejects.toThrow('Sign in first.');
    await expect(listNotes(withoutBody)).rejects.toThrow(UnauthenticatedError);
  });

  it('asks for sign-in again when the session belongs to an account no longer allowed (403)', async () => {
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(() => jsonResponse(403, apiError('forbidden', 'Not allowed.'))),
    });

    await expect(listNotes(client)).rejects.toThrow(UnauthenticatedError);
    await expect(listNotes(client)).rejects.toMatchObject({ reason: 'not_allowed' });
  });

  it('turns a refused request into a rejected-request error with its type and field errors', async () => {
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(() =>
        jsonResponse(409, apiError('conflict', 'Taken.', { name: ['You already have it.'] })),
      ),
    });

    const error = await listNotes(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RejectedRequestError);
    expect(error).toMatchObject({
      message: 'Taken.',
      type: 'conflict',
      fieldErrors: { name: ['You already have it.'] },
    });
  });

  it('reports a server error with the request id from the response header', async () => {
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(() =>
        jsonResponse(500, apiError('internal', 'Something broke.'), { 'X-Request-Id': 'req-500' }),
      ),
    });

    const error = await listNotes(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnexpectedResponseError);
    expect(error).toMatchObject({ status: 500, requestId: 'req-500' });
  });

  it('reports a body that is not JSON as an unexpected response', async () => {
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(() =>
        Promise.resolve(new Response('<html>proxy error</html>', { status: 200 })),
      ),
    });

    const error = await listNotes(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnexpectedResponseError);
    expect((error as Error).message).toContain('without a JSON body');
  });

  it('reports an answer that breaks the shared contract as an unexpected response', async () => {
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(() =>
        jsonResponse(200, { items: [{ id: 'not-a-uuid' }], nextCursor: null }),
      ),
    });

    const error = await listNotes(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnexpectedResponseError);
    expect((error as Error).message).toContain('does not match the contract');
  });

  it('reports a 4xx without the shared error shape as an unexpected response', async () => {
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(() => jsonResponse(400, { message: 'bad' })),
    });

    await expect(listNotes(client)).rejects.toThrow(UnexpectedResponseError);
  });
});

/** A request that only ends when its signal aborts, as `fetch` does. */
function neverAnswers(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
  });
}

const noWait = () => Promise.resolve();
const unreachable = () => Promise.reject(new TypeError('Load failed'));

/** A client that records its waits and failures, with the jitter fixed at its middle. */
function retryingClient(answer: Parameters<typeof fakeFetch>[0]) {
  const fetch = fakeFetch(answer);
  const waits: number[] = [];
  const failures: RequestFailure[] = [];
  const client = createApiClient({
    baseUrl,
    fetch,
    timeoutMs: 50,
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
    onRequestFailed: (failure) => failures.push(failure),
  });
  return { client, fetch, waits, failures };
}

function saveNote(
  client: ReturnType<typeof createApiClient>,
  method: 'PUT' | 'POST',
  headers = {},
) {
  return client.request({
    method,
    path: '/v1/notes/n1',
    body: { name: 'First note' },
    headers,
    schema: noteSchema,
  });
}

describe('api client: retrying when the server cannot be reached (LF-65)', () => {
  it('sends a read again after a moment without signal, and returns its answer', async () => {
    let calls = 0;
    const { client, fetch, waits, failures } = retryingClient(() => {
      calls += 1;
      return calls === 1 ? unreachable() : jsonResponse(200, listResponse);
    });

    expect(await listNotes(client)).toEqual(listResponse);
    expect(fetch.calls).toHaveLength(2);
    expect(waits).toEqual([RETRY_DELAYS_MS[0]]);
    expect(failures).toEqual([]);
  });

  it('sends a PUT again too, since repeating it changes nothing more', async () => {
    let calls = 0;
    const { client, fetch } = retryingClient(() => {
      calls += 1;
      return calls < 3 ? unreachable() : jsonResponse(200, { id: 'n1', name: 'First note' });
    });

    expect(await saveNote(client, 'PUT')).toEqual({ id: 'n1', name: 'First note' });
    expect(fetch.calls).toHaveLength(3);
  });

  it('gives up after its retries and reports the failure once', async () => {
    const { client, fetch, waits, failures } = retryingClient(unreachable);

    await expect(listNotes(client)).rejects.toBeInstanceOf(NetworkError);

    expect(fetch.calls).toHaveLength(RETRY_DELAYS_MS.length + 1);
    expect(waits).toEqual(RETRY_DELAYS_MS);
    expect(failures).toEqual([
      {
        method: 'GET',
        path: '/v1/notes',
        kind: 'unreachable',
        status: null,
        attempts: RETRY_DELAYS_MS.length + 1,
        requestId: null,
      },
    ]);
  });

  it('varies each wait by up to a quarter, so requests do not all return at once', async () => {
    const waits: number[] = [];
    const client = createApiClient({
      baseUrl,
      fetch: fakeFetch(unreachable),
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      random: () => 0,
    });

    await listNotes(client).catch(() => undefined);

    expect(waits).toEqual(RETRY_DELAYS_MS.map((ms) => ms * 0.75));
  });

  it.each([
    ['a POST, which could create twice', 'POST', {}],
    ['an edit guarded by If-Match, which would conflict with itself', 'PUT', { 'If-Match': 'v1' }],
  ] as const)('never sends %s again', async (_name, method, headers) => {
    const { client, fetch, failures } = retryingClient(unreachable);

    await expect(saveNote(client, method, headers)).rejects.toBeInstanceOf(NetworkError);

    expect(fetch.calls).toHaveLength(1);
    expect(failures).toEqual([expect.objectContaining({ kind: 'unreachable', attempts: 1 })]);
  });

  it('never sends a timed-out request again, and reports it as a timeout', async () => {
    const { client, fetch, failures } = retryingClient((_url, init) => neverAnswers(init.signal));

    await expect(listNotes(client)).rejects.toBeInstanceOf(NetworkError);

    expect(fetch.calls).toHaveLength(1);
    expect(failures).toEqual([expect.objectContaining({ kind: 'timeout', attempts: 1 })]);
  });

  it('never repeats an answered request: a refusal is not reported, a server error is', async () => {
    const refused = retryingClient(() => jsonResponse(400, apiError('validation_failed', 'No.')));
    await expect(listNotes(refused.client)).rejects.toBeInstanceOf(RejectedRequestError);
    expect(refused.fetch.calls).toHaveLength(1);
    expect(refused.failures).toEqual([]);

    const failing = retryingClient(() =>
      jsonResponse(500, apiError('internal', 'Oops'), { 'X-Request-Id': 'req-9' }),
    );
    await expect(listNotes(failing.client)).rejects.toBeInstanceOf(UnexpectedResponseError);
    expect(failing.fetch.calls).toHaveLength(1);
    expect(failing.failures).toEqual([
      expect.objectContaining({ kind: 'unexpected_response', status: 500, requestId: 'req-9' }),
    ]);
  });

  it('stops retrying once the caller cancels', async () => {
    const controller = new AbortController();
    const fetch = fakeFetch(unreachable);
    const client = createApiClient({
      baseUrl,
      fetch,
      wait: () => {
        controller.abort();
        return Promise.resolve();
      },
    });

    await expect(listNotes(client, controller.signal)).rejects.toBeDefined();

    expect(fetch.calls).toHaveLength(1);
  });
});

describe('eitherSignal', () => {
  it('combines two signals also where AbortSignal.any is missing (older Safari)', () => {
    const original = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    // Simulates Safari before 17.4, which has no AbortSignal.any.
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    try {
      const caller = new AbortController();
      const timeout = new AbortController();
      const combined = eitherSignal(caller.signal, timeout.signal);

      expect(combined.aborted).toBe(false);
      timeout.abort(new Error('timed out'));
      expect(combined.aborted).toBe(true);
      expect(eitherSignal(AbortSignal.abort('gone'), timeout.signal).aborted).toBe(true);
    } finally {
      if (original) Object.defineProperty(AbortSignal, 'any', original);
    }
  });
});
