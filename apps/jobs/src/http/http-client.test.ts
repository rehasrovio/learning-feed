import { describe, expect, it } from 'vitest';
import { createHttpClient, type HttpClientOptions } from './http-client.js';
import { requestUrl } from '../testing/recorded-fetch.js';
import { SourceFetchError } from './source-fetch-error.js';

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
    controller.abort();
    const failure = await failureOf(pending);

    expect(failure.reason).toBe('cancelled');
    expect(calls).toHaveLength(1);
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
