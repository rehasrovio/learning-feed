import { newId, type Database } from '@learning-feed/db';
import { createTestDatabase, insertTestSource, insertTestUser } from '@learning-feed/db/testing';
import {
  SOURCE_WEIGHT_DEFAULT,
  apiErrorResponseSchema,
  createSourceResponseSchema,
  listSourcesResponseSchema,
  updateSourceResponseSchema,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REQUEST_BODY_MAX_BYTES, createApp } from '../app.js';
import {
  ALLOWED_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';
import { recordedPageFetcher } from './feed-detection/recorded-page-fetcher.js';

const NOW = new Date('2026-12-04T08:00:00Z');
const BLOG_URL = 'https://engineering.example.com/';
const BLOG_FEED_URL = 'https://engineering.example.com/feed.xml';
const PLAIN_URL = 'https://plain.example.com/';

const web = recordedPageFetcher({
  [BLOG_URL]: { fixture: 'blog-home.html', contentType: 'text/html' },
  [BLOG_FEED_URL]: { fixture: 'blog-rss2.xml', contentType: 'application/rss+xml' },
  'https://papers.example.org/atom.xml': {
    fixture: 'papers-atom.xml',
    contentType: 'application/atom+xml',
  },
  [PLAIN_URL]: { fixture: 'no-feed.html', contentType: 'text/html' },
});

let db: Kysely<Database>;
let cookie: string;

beforeEach(async () => {
  db = await createTestDatabase();
  cookie = await sessionCookieFor({ email: ALLOWED_EMAIL });
});

afterEach(async () => {
  await db.destroy();
});

function buildApp() {
  const logger = createCapturingLogger();
  const app = createApp({
    config: testConfig,
    logger,
    db,
    pageFetcher: web.fetcher,
    now: () => NOW,
  });
  return { app, logger };
}

async function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('cookie', cookie);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  return buildApp().app.request(path, { ...init, headers });
}

function post(body: unknown) {
  return call('/v1/sources', { method: 'POST', body: JSON.stringify(body) });
}

function patch(id: string, body: unknown) {
  return call(`/v1/sources/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}

async function errorOf(response: Response) {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

async function ownerId(): Promise<string> {
  const user = await db
    .selectFrom('users')
    .select('id')
    .where('email', '=', ALLOWED_EMAIL)
    .executeTakeFirstOrThrow();
  return user.id;
}

async function addBlog() {
  const response = await post({ url: BLOG_URL });
  expect(response.status).toBe(201);
  return createSourceResponseSchema.parse(await response.json());
}

let itemCounter = 0;

async function insertItem(sourceId: string, userId: string, fetchedAt: Date): Promise<void> {
  itemCounter += 1;
  const n = String(itemCounter);
  await db
    .insertInto('items')
    .values({
      id: newId(),
      user_id: userId,
      source_id: sourceId,
      dedupe_key: `rss:item-${n}`,
      canonical_url: `https://engineering.example.com/posts/${n}`,
      content_hash: n.padStart(64, '0'),
      kind: 'article',
      url: `https://engineering.example.com/posts/${n}`,
      title: `Post ${n}`,
      author: null,
      published_at: null,
      fetched_at: fetchedAt,
      duration_seconds: null,
      raw_payload_format: 'xml',
      raw_payload_body: '<item />',
    })
    .execute();
}

describe('/v1/sources authorisation', () => {
  it('refuses a request without a session', async () => {
    const response = await buildApp().app.request('/v1/sources');

    expect(response.status).toBe(401);
  });

  it('creates the signed-in user on first use, and only once', async () => {
    await call('/v1/sources');
    await call('/v1/sources');

    const users = await db.selectFrom('users').select('email').execute();
    expect(users).toEqual([{ email: ALLOWED_EMAIL }]);
  });
});

describe('POST /v1/sources', () => {
  it('finds the feed behind a pasted site URL and stores it for the signed-in user', async () => {
    const source = await addBlog();

    expect(source).toMatchObject({
      type: 'rss',
      name: 'Example Engineering Blog',
      url: BLOG_FEED_URL,
      weight: SOURCE_WEIGHT_DEFAULT,
      muted: false,
      topicIds: [],
      createdAt: NOW.toISOString(),
      stats: {
        itemsLast30Days: 0,
        savedLast30Days: null,
        lastFetchedAt: null,
        lastFetchError: null,
      },
    });
    const stored = await db
      .selectFrom('sources')
      .select(['user_id', 'url'])
      .where('id', '=', source.id)
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ user_id: await ownerId(), url: BLOG_FEED_URL });
  });

  it('keeps the name and weight the user chose', async () => {
    const response = await post({
      url: 'https://papers.example.org/atom.xml',
      name: 'Papers',
      weight: 5,
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: 'Papers', weight: 5 });
  });

  it('files the source under the user’s own topics', async () => {
    await call('/v1/sources');
    const topicId = newId();
    await db
      .insertInto('topics')
      .values({ id: topicId, user_id: await ownerId(), name: 'Systems design' })
      .execute();

    const response = await post({ url: BLOG_URL, topicIds: [topicId] });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ topicIds: [topicId] });
  });

  it('refuses a topic that is not the user’s, next to the topics field, and stores nothing', async () => {
    const stranger = await insertTestUser(db);
    const strangersTopic = newId();
    await db
      .insertInto('topics')
      .values({ id: strangersTopic, user_id: stranger.id, name: 'Not yours' })
      .execute();

    const response = await post({ url: BLOG_URL, topicIds: [strangersTopic] });

    expect(response.status).toBe(400);
    expect((await errorOf(response)).fieldErrors).toHaveProperty('topicIds');
    expect(await db.selectFrom('sources').select('id').execute()).toEqual([]);
  });

  it('says why when a page has no feed, as an error on the url field', async () => {
    const response = await post({ url: PLAIN_URL });

    expect(response.status).toBe(400);
    const error = await errorOf(response);
    expect(error.type).toBe('validation_failed');
    expect(error.fieldErrors?.['url']?.[0]).toContain('does not link to an RSS or Atom feed');
  });

  it('logs a failed detection with the host only', async () => {
    const { app, logger } = buildApp();
    await app.request('/v1/sources', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ url: `${PLAIN_URL}?token=abc` }),
    });

    const entry = logger.entries.find(({ event }) => event === 'source.detection_failed');
    expect(entry?.fields).toMatchObject({ host: 'plain.example.com' });
    expect(JSON.stringify(entry)).not.toContain('token');
  });

  it('answers 409 on the url field when the user already follows the feed', async () => {
    await addBlog();

    const response = await post({ url: BLOG_FEED_URL });

    expect(response.status).toBe(409);
    expect((await errorOf(response)).fieldErrors).toHaveProperty('url');
  });

  it.each([
    [{ url: 'not a url' }, 'url'],
    [{ url: 'javascript:alert(1)' }, 'url'],
    [{ url: BLOG_URL, weight: 6 }, 'weight'],
    [{ url: BLOG_URL, type: 'rss' }, 'type'],
  ])('refuses the body %j with an error on %s', async (body, field) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect((await errorOf(response)).fieldErrors).toHaveProperty(field);
  });

  it('refuses a body that is not JSON', async () => {
    const response = await call('/v1/sources', { method: 'POST', body: '{"url":' });

    expect(response.status).toBe(400);
  });

  it('refuses a body over the size limit with 413', async () => {
    const response = await post({ url: BLOG_URL, name: 'x'.repeat(REQUEST_BODY_MAX_BYTES) });

    expect(response.status).toBe(413);
    expect((await errorOf(response)).type).toBe('payload_too_large');
  });
});

describe('GET /v1/sources', () => {
  it('lists newest first in pages that end with a null cursor', async () => {
    await call('/v1/sources');
    const userId = await ownerId();
    const inserted = [];
    for (let index = 0; index < 5; index += 1)
      inserted.push(await insertTestSource(db, { userId }));
    // UUIDv7 ids sort by creation time (to the millisecond), so newest first is id order.
    const newestFirst = inserted
      .map(({ id }) => id)
      .sort()
      .reverse();

    const seen: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
      const response = await call(`/v1/sources?limit=2${query}`);
      expect(response.status).toBe(200);
      const page = listSourcesResponseSchema.parse(await response.json());
      seen.push(...page.items.map(({ id }) => id));
      pageSizes.push(page.items.length);
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(pageSizes).toEqual([2, 2, 1]);
    expect(seen).toEqual(newestFirst);
  });

  it('answers an empty last page when the user has no sources', async () => {
    const response = await call('/v1/sources');

    expect(listSourcesResponseSchema.parse(await response.json())).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it.each(['cursor=not-a-cursor', 'limit=0', 'limit=101', 'limit=abc', 'sort=name'])(
    'refuses the query %s',
    async (query) => {
      const response = await call(`/v1/sources?${query}`);

      expect(response.status).toBe(400);
      expect((await errorOf(response)).type).toBe('validation_failed');
    },
  );

  it('counts items fetched in the last 30 days and shows the latest fetch and its error', async () => {
    const { id } = await addBlog();
    const userId = await ownerId();
    await insertItem(id, userId, new Date('2026-12-03T05:00:00Z'));
    await insertItem(id, userId, new Date('2026-11-05T05:00:00Z'));
    await insertItem(id, userId, new Date('2026-11-01T05:00:00Z'));
    await db
      .insertInto('source_fetches')
      .values([
        {
          id: newId(),
          user_id: userId,
          source_id: id,
          started_at: new Date('2026-12-04T02:00:00Z'),
          finished_at: new Date('2026-12-04T02:00:01Z'),
          status: 'succeeded',
        },
        {
          id: newId(),
          user_id: userId,
          source_id: id,
          started_at: new Date('2026-12-04T05:00:00Z'),
          finished_at: new Date('2026-12-04T05:00:10Z'),
          status: 'failed',
          failure_reason: 'timeout',
          failure_message: 'Timed out after 10 seconds',
        },
      ])
      .execute();

    const page = listSourcesResponseSchema.parse(await (await call('/v1/sources')).json());

    expect(page.items[0]?.stats).toEqual({
      itemsLast30Days: 2,
      savedLast30Days: null,
      lastFetchedAt: '2026-12-04T05:00:10.000Z',
      lastFetchError: 'Timed out after 10 seconds',
    });
  });

  it('describes a failed fetch by its reason when the job recorded no message', async () => {
    const { id } = await addBlog();
    await db
      .insertInto('source_fetches')
      .values({
        id: newId(),
        user_id: await ownerId(),
        source_id: id,
        started_at: new Date('2026-12-04T05:00:00Z'),
        finished_at: new Date('2026-12-04T05:00:02Z'),
        status: 'failed',
        failure_reason: 'network',
        failure_message: null,
      })
      .execute();

    const page = listSourcesResponseSchema.parse(await (await call('/v1/sources')).json());

    expect(page.items[0]?.stats.lastFetchError).toBe('Could not connect');
  });
});

describe('PATCH /v1/sources/:id', () => {
  it('stores a new weight, the value ranking multiplies scores by', async () => {
    const { id } = await addBlog();

    const response = await patch(id, { weight: 5 });

    expect(response.status).toBe(200);
    expect(updateSourceResponseSchema.parse(await response.json())).toMatchObject({ weight: 5 });
    const stored = await db
      .selectFrom('sources')
      .select(['weight', 'muted'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ weight: 5, muted: false });
  });

  it('mutes and unmutes a source; a muted source is skipped by ingestion and ranking', async () => {
    const { id } = await addBlog();

    expect(await (await patch(id, { muted: true })).json()).toMatchObject({ muted: true });
    expect(
      (
        await db
          .selectFrom('sources')
          .select('muted')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
      ).muted,
    ).toBe(true);
    expect(await (await patch(id, { muted: false })).json()).toMatchObject({ muted: false });
  });

  it('replaces the topics and leaves the other fields alone', async () => {
    const { id } = await addBlog();
    const topicId = newId();
    await db
      .insertInto('topics')
      .values({ id: topicId, user_id: await ownerId(), name: 'Reliability' })
      .execute();

    expect(await (await patch(id, { topicIds: [topicId] })).json()).toMatchObject({
      topicIds: [topicId],
      weight: SOURCE_WEIGHT_DEFAULT,
    });
    expect(await (await patch(id, { topicIds: [] })).json()).toMatchObject({ topicIds: [] });
  });

  it.each([[{}], [{ weight: 0 }], [{ weight: 2.5 }], [{ url: 'https://example.com/' }]])(
    'refuses the change %j',
    async (body) => {
      const { id } = await addBlog();

      expect((await patch(id, body)).status).toBe(400);
    },
  );

  it('answers 404 for an unknown id and 400 for one that is not an id', async () => {
    expect((await patch(newId(), { muted: true })).status).toBe(404);
    expect((await patch('not-an-id', { muted: true })).status).toBe(400);
  });
});

describe('tenant isolation', () => {
  it('never lists another user’s sources', async () => {
    const stranger = await insertTestUser(db);
    await insertTestSource(db, { userId: stranger.id });

    const page = listSourcesResponseSchema.parse(await (await call('/v1/sources')).json());

    expect(page.items).toEqual([]);
  });

  it('refuses to change another user’s source with 404 and leaves it untouched', async () => {
    const stranger = await insertTestUser(db);
    const theirs = await insertTestSource(db, { userId: stranger.id });

    const response = await patch(theirs.id, { muted: true, weight: 1 });

    expect(response.status).toBe(404);
    const stored = await db
      .selectFrom('sources')
      .select(['muted', 'weight', 'updated_at'])
      .where('id', '=', theirs.id)
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({
      muted: theirs.muted,
      weight: theirs.weight,
      updated_at: theirs.updated_at,
    });
  });

  it('lets two users follow the same feed independently', async () => {
    const stranger = await insertTestUser(db);
    await insertTestSource(db, { userId: stranger.id, url: BLOG_FEED_URL });

    expect((await post({ url: BLOG_URL })).status).toBe(201);
  });
});
