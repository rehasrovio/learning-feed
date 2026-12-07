import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { SummarizerError, type SummaryRequest } from '../summarizer.js';
import {
  createGeminiSummarizer,
  GEMINI_API_REVISION,
  GEMINI_INTERACTIONS_URL,
  type GeminiSummarizerOptions,
} from './gemini-summarizer.js';

/**
 * The adapter against recorded Gemini responses in `./fixtures`, served by a fake
 * `fetch`. No test reaches the network.
 */

const FIXTURES = new URL('./fixtures/', import.meta.url);
/** A made-up key, built at runtime so the secret scanner does not flag a literal. */
const API_KEY = ['test', 'key', 'not', 'real'].join('-');
const MODEL = 'gemini-3.8-flash';

const request: SummaryRequest = {
  title: 'What we learned running queues at scale',
  kind: 'article',
  text: 'Backpressure beat bigger queues. Here is how we bounded ours.',
  preferredTags: ['distributed systems', 'databases'],
};

type Reply = { readonly fixture: string; readonly status: number } | { readonly throws: Error };

interface FakeServer {
  readonly fetch: typeof fetch;
  readonly calls: { url: string; init: RequestInit | undefined }[];
}

/** Answers each call with the next reply in order. */
function fakeServer(replies: readonly Reply[]): FakeServer {
  const calls: FakeServer['calls'] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    const reply = replies[calls.length - 1];
    if (reply === undefined) throw new Error('No more replies recorded');
    if ('throws' in reply) throw reply.throws;
    return new Response(await readFile(new URL(reply.fixture, FIXTURES), 'utf8'), {
      status: reply.status,
    });
  };
  return { fetch: fakeFetch, calls };
}

function summarizerWith(server: FakeServer, overrides: Partial<GeminiSummarizerOptions> = {}) {
  const waits: number[] = [];
  const summarizer = createGeminiSummarizer({
    apiKey: API_KEY,
    model: MODEL,
    fetch: server.fetch,
    sleep: (delayMs) => {
      waits.push(delayMs);
      return Promise.resolve();
    },
    nowMs: () => 0,
    random: () => 0.5,
    ...overrides,
  });
  return { summarizer, waits };
}

const signal = new AbortController().signal;

async function failureOf(promise: Promise<unknown>): Promise<SummarizerError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SummarizerError) return error;
    throw error;
  }
  throw new Error('Expected a SummarizerError');
}

describe('Gemini summarizer', () => {
  it('returns the text of a completed answer', async () => {
    const server = fakeServer([{ fixture: 'interaction-completed.json', status: 200 }]);
    const { summarizer } = summarizerWith(server);

    const answer = await summarizer.summarize(request, signal);

    expect(answer.finish).toBe('completed');
    expect(JSON.parse(answer.text)).toMatchObject({
      tags: ['Queues', 'backpressure', 'distributed systems'],
    });
    expect(summarizer.model).toBe(MODEL);
  });

  it('sends the key only in a header and asks for JSON without storing anything', async () => {
    const server = fakeServer([{ fixture: 'interaction-completed.json', status: 200 }]);
    const { summarizer } = summarizerWith(server);

    await summarizer.summarize(request, signal);

    const [call] = server.calls;
    expect(call?.url).toBe(GEMINI_INTERACTIONS_URL);
    expect(call?.url).not.toContain(API_KEY);
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.headers).toMatchObject({
      'x-goog-api-key': API_KEY,
      'api-revision': GEMINI_API_REVISION,
    });
    const sentBody = call?.init?.body;
    expect(typeof sentBody).toBe('string');
    const body = JSON.parse(typeof sentBody === 'string' ? sentBody : '{}') as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      model: MODEL,
      store: false,
      response_format: { type: 'text', mime_type: 'application/json' },
    });
    expect(body['input']).toContain('Title: What we learned running queues at scale');
    expect(body['input']).toContain('Preferred tags: distributed systems, databases');
    expect(body['input']).toContain('Backpressure beat bigger queues.');
  });

  it('asks for the low thinking level, which every Gemini 3 Flash model accepts', async () => {
    // gemini-3.8-flash answers HTTP 400 to thinking_level "minimal" (first live run, 2026-12-05).
    const server = fakeServer([{ fixture: 'interaction-completed.json', status: 200 }]);
    const { summarizer } = summarizerWith(server);

    await summarizer.summarize(request, signal);

    const sentBody = server.calls[0]?.init?.body;
    const body = JSON.parse(typeof sentBody === 'string' ? sentBody : '{}') as Record<
      string,
      unknown
    >;
    expect(body['generation_config']).toMatchObject({ thinking_level: 'low' });
  });

  it('returns an empty answer, with its status, when the model wrote nothing', async () => {
    const server = fakeServer([{ fixture: 'interaction-incomplete.json', status: 200 }]);
    const { summarizer } = summarizerWith(server);

    await expect(summarizer.summarize(request, signal)).resolves.toEqual({
      text: '',
      finish: 'incomplete',
    });
  });

  it('retries a per-minute 429 after the delay Google asks for, then succeeds', async () => {
    const server = fakeServer([
      { fixture: 'error-429-per-minute.json', status: 429 },
      { fixture: 'interaction-completed.json', status: 200 },
    ]);
    const { summarizer, waits } = summarizerWith(server);

    await expect(summarizer.summarize(request, signal)).resolves.toMatchObject({
      finish: 'completed',
    });
    expect(server.calls).toHaveLength(2);
    expect(waits).toContain(7_000);
  });

  it('reports the quota as exhausted at once, without retrying, when the daily quota ran out', async () => {
    const server = fakeServer([{ fixture: 'error-429-per-day.json', status: 429 }]);
    const { summarizer } = summarizerWith(server);

    const failure = await failureOf(summarizer.summarize(request, signal));

    expect(failure.failure).toBe('quota_exhausted');
    expect(server.calls).toHaveLength(1);
  });

  it('reports the quota as exhausted when per-minute 429s outlast every retry', async () => {
    const reply = { fixture: 'error-429-per-minute.json', status: 429 };
    const server = fakeServer([reply, reply, reply]);
    const { summarizer } = summarizerWith(server);

    expect((await failureOf(summarizer.summarize(request, signal))).failure).toBe(
      'quota_exhausted',
    );
    expect(server.calls).toHaveLength(3);
  });

  it('retries 503s and network errors, then reports the model unavailable', async () => {
    const server = fakeServer([
      { fixture: 'error-503.json', status: 503 },
      { throws: new TypeError('fetch failed') },
      { fixture: 'error-503.json', status: 503 },
    ]);
    const { summarizer, waits } = summarizerWith(server);

    const failure = await failureOf(summarizer.summarize(request, signal));

    expect(failure.failure).toBe('unavailable');
    expect(failure.message).toContain('overloaded');
    expect(server.calls).toHaveLength(3);
    // Full jitter with random 0.5: half of 2 s, then half of 4 s.
    expect(waits).toEqual(expect.arrayContaining([1_000, 2_000]));
  });

  it('reports a timeout as unavailable', async () => {
    const hangs: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const { summarizer } = summarizerWith(
      { fetch: hangs, calls: [] },
      { timeoutMs: 5, maxAttempts: 1 },
    );

    const failure = await failureOf(summarizer.summarize(request, signal));

    expect(failure.failure).toBe('unavailable');
    expect(failure.message).toContain('No answer within 5 ms');
  });

  it('treats a refused key as misconfigured, does not retry, and never echoes the key', async () => {
    const server = fakeServer([{ fixture: 'error-400-api-key.json', status: 400 }]);
    const { summarizer } = summarizerWith(server);

    const failure = await failureOf(summarizer.summarize(request, signal));

    expect(failure.failure).toBe('misconfigured');
    expect(failure.message).toContain('API key not valid');
    expect(failure.message).not.toContain(API_KEY);
    expect(server.calls).toHaveLength(1);
  });

  it('stops with a cancelled error when the run is stopped', async () => {
    const controller = new AbortController();
    controller.abort();
    const hangs: typeof fetch = () => Promise.reject(new DOMException('aborted', 'AbortError'));
    const { summarizer } = summarizerWith({ fetch: hangs, calls: [] });

    expect((await failureOf(summarizer.summarize(request, controller.signal))).failure).toBe(
      'cancelled',
    );
  });

  it('spaces requests at least the minimum interval apart', async () => {
    const reply = { fixture: 'interaction-completed.json', status: 200 };
    const server = fakeServer([reply, reply]);
    let clockMs = 0;
    const { summarizer, waits } = summarizerWith(server, {
      nowMs: () => clockMs,
      minIntervalMs: 6_000,
    });

    await summarizer.summarize(request, signal);
    clockMs = 1_500;
    await summarizer.summarize(request, signal);

    expect(waits).toEqual([4_500]);
  });
});
