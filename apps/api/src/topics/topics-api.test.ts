import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  FRESHNESS_HALF_LIFE_HOURS_DEFAULT,
  apiErrorResponseSchema,
  createTopicResponseSchema,
  listTopicsResponseSchema,
  updateTopicResponseSchema,
  type ApiErrorResponse,
  type TopicView,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REQUEST_BODY_MAX_BYTES, createApp } from '../app.js';
import {
  ALLOWED_EMAIL,
  OTHER_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';

/**
 * Integration tests of `/v1/topics` through the whole app (session, user resolution,
 * validation, data access) on a real Postgres in-process (PGlite).
 */

const UNKNOWN_TOPIC_ID = '01900000-0000-7000-8000-000000000000';

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/**
 * The app as one user sees it. The API allows exactly one email, so a second user is
 * the same database served with that user's email allowed (as after `ALLOWED_EMAIL`
 * changes); data isolation must still hold between the two rows in `users`.
 */
function appFor(email: string) {
  const logger = createCapturingLogger();
  const app = createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: email } },
    logger,
    db,
  });
  return { app, logger };
}

interface CallOptions {
  readonly email?: string | null;
  readonly body?: unknown;
  readonly rawBody?: string;
}

/** Calls the app with a session for `email` (the allowed user by default; `null` for none). */
async function call(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  { email = ALLOWED_EMAIL, body, rawBody }: CallOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (email !== null) headers['cookie'] = await sessionCookieFor({ email });
  const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: payload }),
  });
}

async function errorOf(response: Response): Promise<ApiErrorResponse['error']> {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

async function createTopic(
  app: ReturnType<typeof createApp>,
  body: unknown,
  email: string = ALLOWED_EMAIL,
): Promise<TopicView> {
  const response = await call(app, 'POST', '/v1/topics', { email, body });
  expect(response.status).toBe(201);
  return createTopicResponseSchema.parse(await response.json());
}

async function listAll(app: ReturnType<typeof createApp>, email: string = ALLOWED_EMAIL) {
  const response = await call(app, 'GET', '/v1/topics?limit=100', { email });
  expect(response.status).toBe(200);
  return listTopicsResponseSchema.parse(await response.json()).items;
}

async function userCount(): Promise<number> {
  return (await db.selectFrom('users').select('id').execute()).length;
}

/** A valid body for methods that carry one; GET requests cannot. */
function bodyFor(method: string): unknown {
  return method === 'GET' ? undefined : { name: 'Rust' };
}

describe('/v1/topics authorisation', () => {
  it.each([
    ['GET', '/v1/topics'],
    ['POST', '/v1/topics'],
    ['PATCH', `/v1/topics/${UNKNOWN_TOPIC_ID}`],
  ])('refuses %s %s without a session with 401 and creates no user', async (method, path) => {
    const { app } = appFor(ALLOWED_EMAIL);

    const response = await call(app, method, path, { email: null, body: bodyFor(method) });

    expect(response.status).toBe(401);
    expect((await errorOf(response)).type).toBe('unauthenticated');
    expect(await userCount()).toBe(0);
  });

  it.each([
    ['GET', '/v1/topics'],
    ['POST', '/v1/topics'],
    ['PATCH', `/v1/topics/${UNKNOWN_TOPIC_ID}`],
  ])('refuses %s %s for an email outside the allow-list with 403', async (method, path) => {
    const { app } = appFor(ALLOWED_EMAIL);

    const response = await call(app, method, path, {
      email: OTHER_EMAIL,
      body: bodyFor(method),
    });

    expect(response.status).toBe(403);
    expect((await errorOf(response)).type).toBe('forbidden');
    expect(await userCount()).toBe(0);
  });

  it('creates the user row on the first authorised request, once', async () => {
    const { app } = appFor(ALLOWED_EMAIL);

    await call(app, 'GET', '/v1/topics');
    await call(app, 'GET', '/v1/topics');

    const users = await db.selectFrom('users').select('email').execute();
    expect(users).toEqual([{ email: ALLOWED_EMAIL }]);
  });
});

describe('another user', () => {
  it('cannot see the first user’s topics', async () => {
    const owner = appFor(ALLOWED_EMAIL).app;
    await createTopic(owner, { name: 'Rust' });

    expect(await listAll(appFor(OTHER_EMAIL).app, OTHER_EMAIL)).toEqual([]);
  });

  it('cannot rename the first user’s topic: 404, and the topic is unchanged', async () => {
    const owner = appFor(ALLOWED_EMAIL).app;
    const topic = await createTopic(owner, { name: 'Rust' });

    const response = await call(appFor(OTHER_EMAIL).app, 'PATCH', `/v1/topics/${topic.id}`, {
      email: OTHER_EMAIL,
      body: { name: 'Taken over' },
    });

    expect(response.status).toBe(404);
    expect((await errorOf(response)).type).toBe('not_found');
    expect(await listAll(owner)).toEqual([topic]);
  });

  it('may use a name the first user already has, and each sees only their own', async () => {
    const owner = appFor(ALLOWED_EMAIL).app;
    const other = appFor(OTHER_EMAIL).app;
    const ownersTopic = await createTopic(owner, { name: 'Rust' });

    const othersTopic = await createTopic(other, { name: 'Rust' }, OTHER_EMAIL);

    expect(othersTopic.id).not.toBe(ownersTopic.id);
    expect(await listAll(owner)).toEqual([ownersTopic]);
    expect(await listAll(other, OTHER_EMAIL)).toEqual([othersTopic]);
  });
});

describe('POST /v1/topics', () => {
  it('creates a topic with the default half-life and answers 201 with it', async () => {
    const { app } = appFor(ALLOWED_EMAIL);

    const topic = await createTopic(app, { name: '  Rust ' });

    expect(topic).toEqual({
      id: expect.any(String) as string,
      name: 'Rust',
      freshnessHalfLifeHours: FRESHNESS_HALF_LIFE_HOURS_DEFAULT,
      createdAt: expect.any(String) as string,
    });
    expect(await listAll(app)).toEqual([topic]);
  });

  it('keeps the half-life the client sets', async () => {
    const { app } = appFor(ALLOWED_EMAIL);

    const topic = await createTopic(app, { name: 'Security', freshnessHalfLifeHours: 24 });

    expect(topic.freshnessHalfLifeHours).toBe(24);
  });

  it('logs the creation with the request id', async () => {
    const { app, logger } = appFor(ALLOWED_EMAIL);

    const response = await call(app, 'POST', '/v1/topics', { body: { name: 'Rust' } });
    const topic = createTopicResponseSchema.parse(await response.json());

    expect(logger.entries).toContainEqual({
      level: 'info',
      event: 'topic.created',
      fields: {
        requestId: response.headers.get('x-request-id'),
        userId: expect.any(String) as string,
        topicId: topic.id,
      },
    });
  });

  it('refuses a name the user already has, ignoring case, with 409', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    await createTopic(app, { name: 'Rust' });

    const response = await call(app, 'POST', '/v1/topics', { body: { name: 'rust' } });

    expect(response.status).toBe(409);
    const error = await errorOf(response);
    expect(error.type).toBe('conflict');
    expect(error.fieldErrors).toEqual({ name: ['You already have a topic with this name'] });
    expect(error.requestId).toBe(response.headers.get('x-request-id'));
    expect(await listAll(app)).toHaveLength(1);
  });

  it('creates one topic when the same create is retried at once', async () => {
    const { app } = appFor(ALLOWED_EMAIL);

    const statuses = await Promise.all(
      Array.from({ length: 3 }, async () => {
        const response = await call(app, 'POST', '/v1/topics', { body: { name: 'Rust' } });
        return response.status;
      }),
    );

    expect(statuses.sort()).toEqual([201, 409, 409]);
    expect(await listAll(app)).toHaveLength(1);
  });

  it.each([
    ['a missing name', {}, 'name'],
    ['a blank name', { name: '   ' }, 'name'],
    ['a name over 60 characters', { name: 'n'.repeat(61) }, 'name'],
    ['a half-life of zero', { name: 'Rust', freshnessHalfLifeHours: 0 }, 'freshnessHalfLifeHours'],
    ['an unknown field', { name: 'Rust', userId: UNKNOWN_TOPIC_ID }, 'userId'],
  ])('refuses %s with 400 and says which field', async (_case, body, field) => {
    const { app } = appFor(ALLOWED_EMAIL);

    const response = await call(app, 'POST', '/v1/topics', { body });

    expect(response.status).toBe(400);
    const error = await errorOf(response);
    expect(error.type).toBe('validation_failed');
    expect(Object.keys(error.fieldErrors ?? {})).toEqual([field]);
    expect(await listAll(app)).toEqual([]);
  });

  it('refuses a body that is not JSON with 400', async () => {
    const { app } = appFor(ALLOWED_EMAIL);

    const response = await call(app, 'POST', '/v1/topics', { rawBody: '{"name": ' });

    expect(response.status).toBe(400);
    expect((await errorOf(response)).type).toBe('validation_failed');
  });

  it('refuses a body over the size limit with 413', async () => {
    const { app } = appFor(ALLOWED_EMAIL);

    const response = await call(app, 'POST', '/v1/topics', {
      body: { name: 'x'.repeat(REQUEST_BODY_MAX_BYTES) },
    });

    expect(response.status).toBe(413);
    expect((await errorOf(response)).type).toBe('payload_too_large');
  });
});

describe('GET /v1/topics', () => {
  it('answers an empty last page for a user with no topics', async () => {
    const response = await call(appFor(ALLOWED_EMAIL).app, 'GET', '/v1/topics');

    expect(response.status).toBe(200);
    expect(listTopicsResponseSchema.parse(await response.json())).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('lists topics in name order, ignoring case', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    for (const name of ['systems design', 'AI research', 'Rust', 'databases']) {
      await createTopic(app, { name });
    }

    const names = (await listAll(app)).map((topic) => topic.name);

    expect(names).toEqual(['AI research', 'databases', 'Rust', 'systems design']);
  });

  it('pages through every topic exactly once, ending with a null cursor', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    const names = ['e', 'B', 'a', 'D', 'c'];
    for (const name of names) await createTopic(app, { name });

    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? '' : `&cursor=${cursor}`;
      const response = await call(app, 'GET', `/v1/topics?limit=2${query}`);
      expect(response.status).toBe(200);
      const page = listTopicsResponseSchema.parse(await response.json());
      pages.push(page.items.map((topic) => topic.name));
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(pages).toEqual([['a', 'B'], ['c', 'D'], ['e']]);
  });

  it('answers a null cursor when the last page is exactly full', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    await createTopic(app, { name: 'a' });
    await createTopic(app, { name: 'b' });

    const response = await call(app, 'GET', '/v1/topics?limit=2');

    expect(listTopicsResponseSchema.parse(await response.json()).nextCursor).toBeNull();
  });

  it.each([
    ['a limit over the maximum', 'limit=101', 'limit'],
    ['a limit that is not a number', 'limit=many', 'limit'],
    ['a cursor the API did not issue', 'cursor=forged', 'cursor'],
    ['an unknown parameter', 'offset=20', 'offset'],
  ])('refuses %s with 400', async (_case, query, field) => {
    const response = await call(appFor(ALLOWED_EMAIL).app, 'GET', `/v1/topics?${query}`);

    expect(response.status).toBe(400);
    const error = await errorOf(response);
    expect(error.type).toBe('validation_failed');
    expect(Object.keys(error.fieldErrors ?? {})).toEqual([field]);
  });
});

describe('PATCH /v1/topics/:id', () => {
  it('renames the topic and answers with it', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    const topic = await createTopic(app, { name: 'Systems', freshnessHalfLifeHours: 168 });

    const response = await call(app, 'PATCH', `/v1/topics/${topic.id}`, {
      body: { name: ' Distributed systems ' },
    });

    expect(response.status).toBe(200);
    const renamed = updateTopicResponseSchema.parse(await response.json());
    expect(renamed).toEqual({ ...topic, name: 'Distributed systems' });
    expect(await listAll(app)).toEqual([renamed]);
  });

  it('allows changing only the case of the topic’s own name', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    const topic = await createTopic(app, { name: 'rust' });

    const response = await call(app, 'PATCH', `/v1/topics/${topic.id}`, {
      body: { name: 'Rust' },
    });

    expect(response.status).toBe(200);
  });

  it('logs the rename with the request id', async () => {
    const { app, logger } = appFor(ALLOWED_EMAIL);
    const topic = await createTopic(app, { name: 'Rust' });

    const response = await call(app, 'PATCH', `/v1/topics/${topic.id}`, {
      body: { name: 'Rust lang' },
    });

    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        event: 'topic.renamed',
        fields: expect.objectContaining({
          requestId: response.headers.get('x-request-id'),
          topicId: topic.id,
        }) as unknown,
      }),
    );
  });

  it('refuses the name of another of the user’s topics with 409 and changes nothing', async () => {
    const { app } = appFor(ALLOWED_EMAIL);
    const rust = await createTopic(app, { name: 'Rust' });
    const go = await createTopic(app, { name: 'Go' });

    const response = await call(app, 'PATCH', `/v1/topics/${go.id}`, { body: { name: 'RUST' } });

    expect(response.status).toBe(409);
    const error = await errorOf(response);
    expect(error.type).toBe('conflict');
    expect(error.fieldErrors).toEqual({ name: ['You already have a topic with this name'] });
    expect(await listAll(app)).toEqual([go, rust]);
  });

  it('answers 404 for a topic that does not exist', async () => {
    const response = await call(
      appFor(ALLOWED_EMAIL).app,
      'PATCH',
      `/v1/topics/${UNKNOWN_TOPIC_ID}`,
      { body: { name: 'Rust' } },
    );

    expect(response.status).toBe(404);
    expect((await errorOf(response)).type).toBe('not_found');
  });

  it('refuses an id that is not a UUID with 400', async () => {
    const response = await call(appFor(ALLOWED_EMAIL).app, 'PATCH', '/v1/topics/42', {
      body: { name: 'Rust' },
    });

    expect(response.status).toBe(400);
    expect((await errorOf(response)).fieldErrors).toHaveProperty('id');
  });

  it.each([
    ['an empty body', {}],
    ['a blank name', { name: '' }],
    ['a field that cannot be changed here', { name: 'Rust', id: UNKNOWN_TOPIC_ID }],
  ])('refuses %s with 400', async (_case, body) => {
    const { app } = appFor(ALLOWED_EMAIL);
    const topic = await createTopic(app, { name: 'Go' });

    const response = await call(app, 'PATCH', `/v1/topics/${topic.id}`, { body });

    expect(response.status).toBe(400);
    expect((await errorOf(response)).type).toBe('validation_failed');
    expect(await listAll(app)).toEqual([topic]);
  });
});
