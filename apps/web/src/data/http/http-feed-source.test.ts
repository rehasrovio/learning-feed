import { recordInteractionsRequestSchema } from '@learning-feed/shared';
import {
  interactionsApiFixtures,
  sourcesApiFixtures,
  todayResponseFixtures,
  topicFixtures,
  topicsApiFixtures,
} from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { SUGGESTED_TOPIC_NAMES, STARTER_SOURCES } from '../onboarding-catalogue.js';
import { NetworkError, UnauthenticatedError, UnexpectedResponseError } from '../request-errors.js';
import { createApiClient } from './api-client.js';
import { fakeFetch, jsonResponse, type FakeFetch } from './fake-fetch.js';
import { createHttpFeedSource, createHttpInteractionSender } from './http-feed-source.js';

const signal = new AbortController().signal;
const [firstSource] = sourcesApiFixtures.listResponse.items;
const [firstTopic] = topicsApiFixtures.listResponse.items;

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

describe('HTTP feed source: topics and sources', () => {
  it('lists topics a page at a time with the cursor', async () => {
    const { fetch, feedSource } = sourceAnswering(() =>
      jsonResponse(200, topicsApiFixtures.listResponse),
    );

    await feedSource.listTopics({ cursor: 'abc', limit: 50 }, signal);

    expect(onlyCall(fetch).url).toBe('https://api.example.com/v1/topics?cursor=abc&limit=50');
  });

  it('creates a topic by name', async () => {
    const { fetch, feedSource } = sourceAnswering(() => jsonResponse(201, firstTopic));

    await expect(feedSource.createTopic({ name: 'Rust' })).resolves.toEqual(firstTopic);
    expect(onlyCall(fetch)).toEqual({
      url: 'https://api.example.com/v1/topics',
      method: 'POST',
      body: '{"name":"Rust"}',
    });
  });

  it('lists, adds and changes sources on their routes', async () => {
    const { fetch, feedSource } = sourceAnswering((_url, init) =>
      init.method === 'GET'
        ? jsonResponse(200, sourcesApiFixtures.listResponse)
        : jsonResponse(init.method === 'POST' ? 201 : 200, firstSource),
    );
    const sourceId = firstSource?.id ?? '';

    await feedSource.listSources({ limit: 20 }, signal);
    await feedSource.addSource({
      url: 'https://blog.example.net/',
      topicIds: [topicFixtures.systemsDesign.id],
    });
    await feedSource.updateSource(sourceId, { muted: true });

    expect(fetch.calls.map((call) => `${String(call.init.method)} ${call.url}`)).toEqual([
      'GET https://api.example.com/v1/sources?limit=20',
      'POST https://api.example.com/v1/sources',
      `PATCH https://api.example.com/v1/sources/${sourceId}`,
    ]);
    expect(JSON.parse(bodyOf(fetch.calls[1]?.init.body))).toEqual({
      url: 'https://blog.example.net/',
      topicIds: [topicFixtures.systemsDesign.id],
    });
    expect(fetch.calls[2]?.init.body).toBe('{"muted":true}');
  });

  it('offers the user’s own topics first, then the suggestions they do not have', async () => {
    const { feedSource } = sourceAnswering(() => jsonResponse(200, topicsApiFixtures.listResponse));

    const options = await feedSource.getOnboardingOptions(signal);

    expect(options.topics.slice(0, 2)).toEqual(
      topicsApiFixtures.listResponse.items.map(({ id, name }) => ({ id, name })),
    );
    // "Systems design" and "AI research" are already the user's, so not offered twice.
    expect(options.topics.filter((topic) => topic.id === null).map((topic) => topic.name)).toEqual(
      SUGGESTED_TOPIC_NAMES.filter((name) => name !== 'Systems design' && name !== 'AI research'),
    );
    expect(options.starterSources).toEqual(STARTER_SOURCES);
  });

  it('reads every page of topics for onboarding', async () => {
    const [aiResearch, systemsDesign] = topicsApiFixtures.listResponse.items;
    const { fetch, feedSource } = sourceAnswering((url) =>
      jsonResponse(
        200,
        url.includes('cursor=')
          ? { items: [systemsDesign], nextCursor: null }
          : { items: [aiResearch], nextCursor: 'page-2' },
      ),
    );

    const options = await feedSource.getOnboardingOptions(signal);

    expect(fetch.calls).toHaveLength(2);
    expect(options.topics.filter((topic) => topic.id !== null)).toHaveLength(2);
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
