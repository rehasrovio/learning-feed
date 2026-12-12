import { recordInteractionsRequestSchema } from '@learning-feed/shared';
import {
  contentDetailFixtures,
  interactionsApiFixtures,
  libraryResponseFixtures,
  todayResponseFixtures,
} from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { NetworkError, UnauthenticatedError, UnexpectedResponseError } from '../request-errors.js';
import { createApiClient } from './api-client.js';
import { fakeFetch, jsonResponse, type FakeFetch } from './fake-fetch.js';
import { createHttpFeedSource, createHttpInteractionSender } from './http-feed-source.js';

const signal = new AbortController().signal;

function sourceAnswering(answer: Parameters<typeof fakeFetch>[0]) {
  const fetch = fakeFetch(answer);
  const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
  return { fetch, feedSource: createHttpFeedSource(api), sender: createHttpInteractionSender(api) };
}

/** The JSON text a request sent; every body the client sends is a string. */
function bodyOf(body: RequestInit['body'] | undefined): string {
  if (typeof body !== 'string') throw new Error('The request has no JSON body');
  return body;
}

function onlyCall(fetch: FakeFetch) {
  expect(fetch.calls).toHaveLength(1);
  const [call] = fetch.calls;
  if (call === undefined) throw new Error('No request was sent');
  return { url: call.url, method: call.init.method, body: call.init.body };
}

describe('HTTP feed source: today', () => {
  it('asks for the device’s own day and returns the validated batch', async () => {
    const { fetch, feedSource } = sourceAnswering(() =>
      jsonResponse(200, todayResponseFixtures.ready),
    );

    await expect(feedSource.getToday('2026-12-04', signal)).resolves.toEqual(
      todayResponseFixtures.ready,
    );
    expect(onlyCall(fetch)).toMatchObject({
      url: 'https://api.example.com/v1/today?date=2026-12-04',
      method: 'GET',
    });
  });

  it('refuses a batch that breaks the contract instead of drawing it', async () => {
    const { feedSource } = sourceAnswering(() =>
      jsonResponse(200, { ...todayResponseFixtures.ready, cards: 'none' }),
    );

    await expect(feedSource.getToday('2026-12-04', signal)).rejects.toThrow(
      UnexpectedResponseError,
    );
  });

  it('reports a lost session and an offline device as their own errors', async () => {
    const signedOut = sourceAnswering(() => jsonResponse(401, {}));
    const offline = sourceAnswering(() => Promise.reject(new TypeError('Failed to fetch')));

    await expect(signedOut.feedSource.getToday('2026-12-04', signal)).rejects.toThrow(
      UnauthenticatedError,
    );
    await expect(offline.feedSource.getToday('2026-12-04', signal)).rejects.toThrow(NetworkError);
  });
});

describe('HTTP feed source: content (LF-46)', () => {
  it('reads one published item from its route and validates it', async () => {
    const detail = contentDetailFixtures.science.lesson;
    const { fetch, feedSource } = sourceAnswering(() => jsonResponse(200, detail));

    await expect(feedSource.getContent(detail.id, signal)).resolves.toEqual(detail);
    expect(onlyCall(fetch)).toMatchObject({
      url: `https://api.example.com/v1/content/${detail.id}`,
      method: 'GET',
    });
  });

  it('refuses an answer that breaks the content contract', async () => {
    const { feedSource } = sourceAnswering(() =>
      jsonResponse(200, { ...contentDetailFixtures.science.card, document: { type: 'card' } }),
    );

    await expect(
      feedSource.getContent(contentDetailFixtures.science.card.id, signal),
    ).rejects.toBeInstanceOf(UnexpectedResponseError);
  });
});

describe('HTTP feed source: library (LF-20)', () => {
  it('reads a page of the Library with its filter and cursor', async () => {
    const { fetch, feedSource } = sourceAnswering(() =>
      jsonResponse(200, libraryResponseFixtures.all),
    );

    await expect(feedSource.getLibrary({ state: 'done', cursor: 'abc' }, signal)).resolves.toEqual(
      libraryResponseFixtures.all,
    );
    expect(onlyCall(fetch)).toMatchObject({
      url: 'https://api.example.com/v1/library?state=done&cursor=abc',
      method: 'GET',
    });
  });
});

describe('HTTP feed source: subjects (LF-45)', () => {
  it('reads and replaces the followed subjects', async () => {
    const { fetch, feedSource } = sourceAnswering(() =>
      jsonResponse(200, { followed: ['science'] }),
    );

    await expect(feedSource.updateSubjects({ followed: ['science'] })).resolves.toEqual({
      followed: ['science'],
    });
    const call = onlyCall(fetch);
    expect(call).toMatchObject({ url: 'https://api.example.com/v1/subjects', method: 'PUT' });
    expect(JSON.parse(bodyOf(call.body))).toEqual({ followed: ['science'] });
  });

  it('refuses an answer with a subject not in the catalogue', async () => {
    const { feedSource } = sourceAnswering(() => jsonResponse(200, { followed: ['astrology'] }));

    await expect(feedSource.getSubjects(signal)).rejects.toThrow(UnexpectedResponseError);
  });
});

describe('HTTP interaction sender', () => {
  it('posts queued actions with their client ids and returns the server’s results', async () => {
    const { fetch, sender } = sourceAnswering(() =>
      jsonResponse(200, interactionsApiFixtures.syncResponse),
    );

    await expect(sender.send(interactionsApiFixtures.syncRequest, signal)).resolves.toEqual(
      interactionsApiFixtures.syncResponse,
    );

    const call = onlyCall(fetch);
    expect(call).toMatchObject({ url: 'https://api.example.com/v1/interactions', method: 'POST' });
    const sent = recordInteractionsRequestSchema.parse(JSON.parse(bodyOf(call.body)));
    expect(sent.interactions.map((action) => action.id)).toEqual(
      interactionsApiFixtures.syncRequest.interactions.map((action) => action.id),
    );
  });

  it('refuses results that do not match the contract', async () => {
    const { sender } = sourceAnswering(() =>
      jsonResponse(200, { results: [{ id: 'x', status: 'stored' }] }),
    );

    await expect(sender.send(interactionsApiFixtures.syncRequest, signal)).rejects.toThrow(
      UnexpectedResponseError,
    );
  });
});
