import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  NetworkError,
  RejectedRequestError,
  UnauthenticatedError,
  UnexpectedResponseError,
} from '../request-errors.js';
import { createApiClient, eitherSignal } from './api-client.js';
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
    const client = createApiClient({ baseUrl, fetch });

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
