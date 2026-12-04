import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './http/api-client.js';
import { fakeFetch, jsonResponse } from './http/fake-fetch.js';
import { NetworkError, UnexpectedResponseError } from './request-errors.js';
import { createHttpSessionClient, createSessionState } from './session.js';

const signal = new AbortController().signal;

function sessionClientAnswering(answer: Parameters<typeof fakeFetch>[0]) {
  const fetch = fakeFetch(answer);
  const client = createHttpSessionClient(
    createApiClient({ baseUrl: 'https://app.example.com/api', fetch }),
  );
  return { fetch, client };
}

describe('HTTP session client', () => {
  it('renews the session by reading /auth/session and reports signed in', async () => {
    const { fetch, client } = sessionClientAnswering(() =>
      jsonResponse(200, {
        user: { email: 'reader@example.com' },
        expires: '2027-03-04T08:00:00.000Z',
      }),
    );

    await expect(client.refresh(signal)).resolves.toBe('signed_in');
    expect(fetch.calls[0]?.url).toBe('https://app.example.com/api/auth/session');
    expect(fetch.calls[0]?.init.credentials).toBe('include');
  });

  it.each([null, {}])('reports signed out when Auth.js answers %j', async (body) => {
    const { client } = sessionClientAnswering(() => jsonResponse(200, body));

    await expect(client.refresh(signal)).resolves.toBe('signed_out');
  });

  it('reports signed out on 401', async () => {
    const { client } = sessionClientAnswering(() => jsonResponse(401, {}));

    await expect(client.refresh(signal)).resolves.toBe('signed_out');
  });

  it('passes an offline device and a malformed answer on as errors, not as signed out', async () => {
    const offline = sessionClientAnswering(() => Promise.reject(new TypeError('Failed to fetch')));
    const malformed = sessionClientAnswering(() => jsonResponse(200, { user: 'someone' }));

    await expect(offline.client.refresh(signal)).rejects.toThrow(NetworkError);
    await expect(malformed.client.refresh(signal)).rejects.toThrow(UnexpectedResponseError);
  });

  it('links to the sign-in page, returning to the app afterwards', () => {
    const { client } = sessionClientAnswering(() => jsonResponse(200, null));

    expect(client.signInUrl('https://app.example.com/')).toBe(
      'https://app.example.com/api/auth/signin?callbackUrl=https%3A%2F%2Fapp.example.com%2F',
    );
  });
});

describe('session state', () => {
  it('starts unknown and tells subscribers about each change', () => {
    const state = createSessionState();
    const listener = vi.fn();
    const unsubscribe = state.subscribe(listener);

    expect(state.current()).toBe('unknown');
    state.set('signed_in');
    state.set('signed_in');
    state.set('signed_out');
    unsubscribe();
    state.set('signed_in');

    expect(listener).toHaveBeenCalledTimes(2);
    expect(state.current()).toBe('signed_in');
  });
});
