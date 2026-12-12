import type { Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestItem,
  insertTestLibraryItem,
  insertTestPublishedContent,
  insertTestSource,
} from '@learning-feed/db/testing';
import {
  apiErrorResponseSchema,
  libraryResponseSchema,
  type InteractionType,
  type LibraryResponse,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { ALLOWED_EMAIL, OTHER_EMAIL, createCapturingLogger, testConfig } from '../test-support.js';
import { call, insertAction, userIdFor } from '../today/testing/batch-test-data.js';

/** Integration tests of `GET /v1/library` (LF-19) through the whole app on PGlite. */

let db: Kysely<Database>;
let userId: string;

beforeEach(async () => {
  db = await createTestDatabase();
  userId = await userIdFor(db, ALLOWED_EMAIL);
});

afterEach(async () => {
  await db.destroy();
});

function appFor(email: string) {
  return createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: email } },
    logger: createCapturingLogger(),
    db,
  });
}

async function library(query = '', email = ALLOWED_EMAIL): Promise<LibraryResponse> {
  const response = await call(appFor(email), 'GET', `/v1/library${query}`, { email });
  expect(response.status).toBe(200);
  return libraryResponseSchema.parse(await response.json());
}

/** A library card of `owner`, titled `title`. */
async function card(title: string, owner = userId): Promise<string> {
  const content = await insertTestPublishedContent(db, { subject: 'science', title });
  return (await insertTestLibraryItem(db, { userId: owner, content, title })).id;
}

let minute = 0;
/** Records `type` on `itemId`, each action a minute after the previous one. */
async function act(itemId: string, type: InteractionType, owner = userId): Promise<string> {
  minute += 1;
  const occurredAt = new Date(Date.UTC(2026, 11, 4, 8, minute)).toISOString();
  await insertAction(db, { userId: owner, itemId, batchId: null, type, occurredAt });
  return occurredAt;
}

const titles = (page: LibraryResponse) => page.items.map((item) => item.title);

describe('GET /v1/library', () => {
  it('lists saved items newest saved first, unread by default, with what a card needs', async () => {
    const first = await card('First');
    const second = await card('Second');
    await card('Never saved');
    const savedAt = await act(first, 'save');
    await act(second, 'save');

    const page = await library();

    expect(titles(page)).toEqual(['Second', 'First']);
    expect(page.nextCursor).toBeNull();
    expect(page.items[1]).toMatchObject({
      itemId: first,
      savedAt,
      lastOpenedAt: null,
      state: 'unread',
      content: { type: 'card', subject: 'science', difficulty: 'beginner', readTimeMinutes: 1 },
    });
  });

  it('derives each state from what the user did', async () => {
    const [unread, read, done] = [await card('Unread'), await card('Read'), await card('Done')];
    for (const item of [unread, read, done]) await act(item, 'save');
    const openedAt = await act(read, 'open');
    await act(done, 'open');
    await act(done, 'done');

    expect(titles(await library('?state=unread'))).toEqual(['Unread']);
    expect((await library('?state=read')).items).toMatchObject([
      { title: 'Read', state: 'read', lastOpenedAt: openedAt },
    ]);
    expect(titles(await library('?state=done'))).toEqual(['Done']);
    expect(titles(await library('?state=all'))).toEqual(['Done', 'Read', 'Unread']);
  });

  it('drops an unsaved or later skipped item, and a new save brings it back on top', async () => {
    const [kept, unsaved, skipped] = [
      await card('Kept'),
      await card('Unsaved'),
      await card('Skipped'),
    ];
    for (const item of [unsaved, kept, skipped]) await act(item, 'save');
    await act(unsaved, 'unsave');
    await act(skipped, 'skip');

    expect(titles(await library('?state=all'))).toEqual(['Kept']);

    await act(unsaved, 'save');
    expect(titles(await library('?state=all'))).toEqual(['Unsaved', 'Kept']);
  });

  it('pages with an opaque cursor until the last page', async () => {
    const ids = [];
    for (const title of ['A', 'B', 'C', 'D', 'E']) ids.push(await card(title));
    for (const id of ids) await act(id, 'save');

    const first = await library('?limit=2');
    const second = await library(`?limit=2&cursor=${first.nextCursor ?? ''}`);
    const third = await library(`?limit=2&cursor=${second.nextCursor ?? ''}`);

    expect([titles(first), titles(second), titles(third)]).toEqual([['E', 'D'], ['C', 'B'], ['A']]);
    expect(third.nextCursor).toBeNull();
  });

  it('lists the longest-waiting first with order=oldest, paging the same way (LF-21)', async () => {
    const ids = [];
    for (const title of ['A', 'B', 'C']) ids.push(await card(title));
    for (const id of ids) await act(id, 'save');

    const first = await library('?order=oldest&limit=2');
    const second = await library(`?order=oldest&limit=2&cursor=${first.nextCursor ?? ''}`);

    expect([titles(first), titles(second)]).toEqual([['A', 'B'], ['C']]);
    expect(second.nextCursor).toBeNull();
  });

  it('lists only library content, not the source items from before LF-54', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;
    const sourceItem = (await insertTestItem(db, { userId, sourceId })).id;
    await act(sourceItem, 'save');

    expect((await library('?state=all')).items).toEqual([]);
  });

  it("never shows another user's saves", async () => {
    const otherId = await userIdFor(db, OTHER_EMAIL);
    const theirs = await card('Theirs', otherId);
    await act(theirs, 'save', otherId);
    await act(await card('Mine'), 'save');

    expect(titles(await library('?state=all'))).toEqual(['Mine']);
    expect(titles(await library('?state=all', OTHER_EMAIL))).toEqual(['Theirs']);
  });

  it.each([['?state=saved'], ['?order=random'], ['?limit=0'], ['?cursor=not-a-cursor']])(
    'refuses a bad query (%s) with 400',
    async (query) => {
      const response = await call(appFor(ALLOWED_EMAIL), 'GET', `/v1/library${query}`);

      expect(response.status).toBe(400);
      expect(apiErrorResponseSchema.parse(await response.json()).error.type).toBe(
        'validation_failed',
      );
    },
  );

  it('requires a session', async () => {
    const response = await call(appFor(ALLOWED_EMAIL), 'GET', '/v1/library', { email: null });

    expect(response.status).toBe(401);
  });
});
