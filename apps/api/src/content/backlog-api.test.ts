import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  apiErrorResponseSchema,
  backlogItemSchema,
  type CreateBacklogItemRequestInput,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createAuditStore } from '../audit/audit-store.js';
import {
  ALLOWED_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';

/** Integration tests of `POST /v1/studio/backlog` on PGlite. */

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const request: CreateBacklogItemRequestInput = {
  subject: 'science',
  concept: 'Seasons',
  type: 'card',
  difficulty: 'beginner',
  referenceUrls: ['https://spaceplace.nasa.gov/seasons/', 'https://example.org/seasons'],
};

async function post(body: unknown): Promise<Response> {
  const app = createApp({ config: testConfig, logger: createCapturingLogger(), db });
  return app.request('/v1/studio/backlog', {
    method: 'POST',
    headers: {
      cookie: await sessionCookieFor({ email: ALLOWED_EMAIL }),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

async function signInAs(role: 'reader' | 'editor'): Promise<string> {
  const app = createApp({ config: testConfig, logger: createCapturingLogger(), db });
  await app.request('/v1/me', {
    headers: { cookie: await sessionCookieFor({ email: ALLOWED_EMAIL }) },
  });
  const user = await db
    .updateTable('users')
    .set({ role })
    .where('email', '=', ALLOWED_EMAIL)
    .returning('id')
    .executeTakeFirstOrThrow();
  return user.id;
}

describe('POST /v1/studio/backlog', () => {
  it('adds a backlog item with pending references and audits it', async () => {
    const editorId = await signInAs('editor');

    const response = await post(request);

    expect(response.status).toBe(201);
    const item = backlogItemSchema.parse(await response.json());
    expect(item).toMatchObject({ subject: 'science', concept: 'Seasons', type: 'card' });
    expect(item.references).toEqual([
      { url: 'https://spaceplace.nasa.gov/seasons/', status: 'pending' },
      { url: 'https://example.org/seasons', status: 'pending' },
    ]);
    const events = await createAuditStore(db).listFor('content_item', item.itemId);
    expect(events).toEqual([
      expect.objectContaining({ actorUserId: editorId, action: 'content.created' }),
    ]);
  });

  it('reuses the concept for a lesson but refuses a second card about it with 409', async () => {
    await signInAs('editor');
    const card = backlogItemSchema.parse(await (await post(request)).json());

    const lesson = await post({ ...request, concept: 'SEASONS', type: 'lesson' });
    expect(lesson.status).toBe(201);
    expect(backlogItemSchema.parse(await lesson.json()).conceptId).toBe(card.conceptId);

    const again = await post(request);
    expect(again.status).toBe(409);
    expect(apiErrorResponseSchema.parse(await again.json()).error.type).toBe('conflict');
  });

  it.each([
    ['no references', { ...request, referenceUrls: [] }],
    [
      'six references',
      {
        ...request,
        referenceUrls: Array.from({ length: 6 }, (_, i) => `https://example.org/${String(i)}`),
      },
    ],
    [
      'a repeated reference',
      { ...request, referenceUrls: ['https://example.org/a', 'https://example.org/a'] },
    ],
    ['a non-web URL', { ...request, referenceUrls: ['file:///etc/passwd'] }],
    ['an unknown subject', { ...request, subject: 'astrology' }],
  ])('refuses %s with 400', async (_case, body) => {
    await signInAs('editor');

    expect((await post(body)).status).toBe(400);
  });

  it('refuses a reader with 403 and stores nothing', async () => {
    await signInAs('reader');

    expect((await post(request)).status).toBe(403);
    expect(await db.selectFrom('content_items').select('id').execute()).toEqual([]);
  });
});
