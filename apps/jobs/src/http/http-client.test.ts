import { describe, expect, it, vi } from 'vitest';
import { createHttpClient, type HttpClientOptions } from './http-client.js';
import {
  PUBLIC_TEST_ADDRESS,
  requestUrl,
  resolveToPublicAddress,
} from '../testing/recorded-fetch.js';
import { BlockedTargetError, SourceFetchError } from './source-fetch-error.js';

const FEED_URL = 'https://blog.example.com/feed.xml';

type Answer = Response | Error | 'hang';

/**
 * A fake `fetch` that gives the queued answers in order and records each call.
 * `'hang'` never answers until the request is aborted, like a server that went quiet.
 */
function scriptedFetch(answers: Answer[]) {
  const calls: { url: string; headers: Headers }[] = [];
  const fakeFetch: typeof fetch = (input, init) => {
    calls.push({ url: requestUrl(input), headers: new Headers(init?.headers) });
    const answer = answers.shift() ?? new Error('no scripted answer left');
    if (answer === 'hang') {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    }
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  return { fakeFetch, calls };
}

function clientWith(answers: Answer[], options: Partial<HttpClientOptions> = {}) {
  const { fakeFetch, calls } = scriptedFetch(answers);
  const delaysMs: number[] = [];
  const client = createHttpClient({
    fetch: fakeFetch,
    sleep: (delayMs) => {
      delaysMs.push(delayMs);
      return Promise.resolve();
    },
    random: () => 0.5,
    backoff: { baseDelayMs: 100, maxDelayMs: 1_000 },
    resolveHost: resolveToPublicAddress,
    ...options,
  });
  return { client, calls, delaysMs };
}

async function failureOf(promise: Promise<unknown>): Promise<SourceFetchError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SourceFetchError) return error;
    throw error;
  }
  throw new Error('expected the request to fail');
}

const neverAborted = new AbortController().signal;

describe('HTTP client', () => {
  it('returns the body of a successful response and identifies itself', async () => {
    const { client, calls } = clientWith([new Response('<rss/>')]);

    await expect(client.getText(FEED_URL, neverAborted)).resolves.toBe('<rss/>');
    expect(calls[0]?.headers.get('user-agent')).toBe('learning-feed-ingest/0.1');
  });

  it('retries a server error with growing, jittered waits and then succeeds', async () => {
    const { client, calls, delaysMs } = clientWith([
      new Response('busy', { status: 503 }),
      new Response('busy', { status: 503 }),
      new Response('<rss/>'),
    ]);

    await expect(client.getText(FEED_URL, neverAborted)).resolves.toBe('<rss/>');
    expect(calls).toHaveLength(3);
    expect(delaysMs).toEqual([50, 100]);
  });

  it('gives up after the last attempt and reports the status', async () => {
    const { client, calls } = clientWith([
      new Response('', { status: 502 }),
      new Response('', { status: 502 }),
      new Response('', { status: 502 }),
      new Response('<rss/>'),
    ]);

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('http_status');
    expect(failure.httpStatus).toBe(502);
    expect(calls).toHaveLength(3);
  });

  it('does not retry a status a retry cannot fix', async () => {
    const { client, calls } = clientWith([new Response('gone', { status: 404 })]);

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('http_status');
    expect(failure.message).toBe('HTTP 404');
    expect(calls).toHaveLength(1);
  });

  it('retries after a network error', async () => {
    const { client } = clientWith([new TypeError('fetch failed'), new Response('<rss/>')]);

    await expect(client.getText(FEED_URL, neverAborted)).resolves.toBe('<rss/>');
  });

  it('times out an attempt that does not answer, and retries it', async () => {
    const { client, calls } = clientWith(['hang', 'hang'], { timeoutMs: 5, maxAttempts: 2 });

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('timeout');
    expect(calls).toHaveLength(2);
  });

  it('stops without retrying when the run is cancelled', async () => {
    const controller = new AbortController();
    const { client, calls } = clientWith(['hang', new Response('<rss/>')]);

    const pending = client.getText(FEED_URL, controller.signal);
    // Cancel while the request is in flight (after the address check has let it through).
    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    controller.abort();
    const failure = await failureOf(pending);

    expect(failure.reason).toBe('cancelled');
    expect(calls).toHaveLength(1);
  });

  it('stops as cancelled when the run is cancelled before the request is sent', async () => {
    const controller = new AbortController();
    const { client, calls } = clientWith([new Response('<rss/>')]);

    const pending = client.getText(FEED_URL, controller.signal);
    controller.abort();

    expect((await failureOf(pending)).reason).toBe('cancelled');
    expect(calls).toEqual([]);
  });

  it('refuses a body whose declared length is over the limit, without retrying', async () => {
    const tooBig = 'x'.repeat(101);
    const { client, calls } = clientWith(
      [new Response(tooBig, { headers: { 'content-length': '101' } })],
      { maxBodyBytes: 100 },
    );

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('too_large');
    expect(calls).toHaveLength(1);
  });

  it('refuses a streamed body once it grows past the limit', async () => {
    const tooBig = 'x'.repeat(101);
    // A stream has no declared length, so the limit is enforced while reading.
    const { client } = clientWith([new Response(new Blob([tooBig]).stream())], {
      maxBodyBytes: 100,
    });

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('too_large');
  });
});

function redirectTo(location: string, status = 301): Response {
  return new Response(null, { status, headers: { location } });
}

describe('HTTP client: redirects and the address policy', () => {
  it('follows a redirect itself and returns the final body', async () => {
    const { client, calls } = clientWith([
      redirectTo('https://blog.example.com/moved/feed.xml'),
      new Response('<rss/>'),
    ]);

    await expect(client.getText('http://blog.example.com/feed.xml', neverAborted)).resolves.toBe(
      '<rss/>',
    );
    expect(calls.map(({ url }) => url)).toEqual([
      'http://blog.example.com/feed.xml',
      'https://blog.example.com/moved/feed.xml',
    ]);
  });

  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1/feed.xml',
    'http://[::1]/feed.xml',
    'http://blog.example.com:8080/feed.xml',
    'file:///etc/passwd',
  ])('refuses a redirect to %s without requesting it, and does not retry', async (location) => {
    const { client, calls } = clientWith([redirectTo(location, 302)]);

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure).toBeInstanceOf(BlockedTargetError);
    expect(failure.reason).toBe('network');
    expect(calls.map(({ url }) => url)).toEqual([FEED_URL]);
  });

  it('refuses a redirect to a host name that resolves to a private address', async () => {
    const { client, calls } = clientWith([redirectTo('https://internal.example.com/feed.xml')], {
      resolveHost: (hostname) =>
        Promise.resolve([
          { address: hostname === 'internal.example.com' ? '10.0.0.7' : PUBLIC_TEST_ADDRESS },
        ]),
    });

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure).toBeInstanceOf(BlockedTargetError);
    expect(failure.message).toBe(
      'Refused internal.example.com: it resolves to a non-public address',
    );
    expect(calls).toHaveLength(1);
  });

  it('refuses a stored source whose host resolves to a private address, before any request', async () => {
    const { client, calls } = clientWith([new Response('<rss/>')], {
      resolveHost: () =>
        Promise.resolve([{ address: PUBLIC_TEST_ADDRESS }, { address: '192.168.1.5' }]),
    });

    expect(await failureOf(client.getText(FEED_URL, neverAborted))).toBeInstanceOf(
      BlockedTargetError,
    );
    expect(calls).toEqual([]);
  });

  it('retries when the host name cannot be resolved, as a network failure', async () => {
    let lookups = 0;
    const { client } = clientWith([new Response('<rss/>')], {
      resolveHost: () => {
        lookups += 1;
        return lookups === 1
          ? Promise.reject(new Error('getaddrinfo EAI_AGAIN blog.example.com'))
          : Promise.resolve([{ address: PUBLIC_TEST_ADDRESS }]);
      },
    });

    await expect(client.getText(FEED_URL, neverAborted)).resolves.toBe('<rss/>');
    expect(lookups).toBe(2);
  });

  it('gives up after too many redirects', async () => {
    const { client, calls } = clientWith([redirectTo('/a'), redirectTo('/b'), redirectTo('/c')], {
      maxRedirects: 2,
      maxAttempts: 1,
    });

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('http_status');
    expect(failure.message).toBe('More than 2 redirects');
    expect(calls).toHaveLength(3);
  });

  it('reports a redirect without a Location as an error status', async () => {
    const { client } = clientWith([new Response(null, { status: 302 })], { maxAttempts: 1 });

    const failure = await failureOf(client.getText(FEED_URL, neverAborted));

    expect(failure.reason).toBe('http_status');
    expect(failure.httpStatus).toBe(302);
  });
});

describe('HTTP client: text encodings', () => {
  /** Bytes of `text` in ISO-8859-1, where é is the single byte 0xE9. */
  function latin1(text: string): Uint8Array {
    return Uint8Array.from(text, (character) => character.charCodeAt(0));
  }

  it('decodes a body by the charset its Content-Type names', async () => {
    const { client } = clientWith([
      new Response(latin1('<title>Café</title>'), {
        headers: { 'content-type': 'application/rss+xml; charset=ISO-8859-1' },
      }),
    ]);

    await expect(client.getText(FEED_URL, neverAborted)).resolves.toBe('<title>Café</title>');
  });

  it('decodes a feed by its XML declaration when the header names no charset', async () => {
    const feed = '<?xml version="1.0" encoding="ISO-8859-1"?><rss><title>Café</title></rss>';
    const { client } = clientWith([
      new Response(latin1(feed), { headers: { 'content-type': 'application/xml' } }),
    ]);

    await expect(client.getText(FEED_URL, neverAborted)).resolves.toBe(feed);
  });
});
