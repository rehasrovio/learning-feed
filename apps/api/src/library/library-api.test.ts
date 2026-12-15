import type { Database } from '@learning-feed/db';
import { newId } from '@learning-feed/db';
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

/** Integration tests of `GET /v1/library` (LF-19, LF-58) through the whole app on PGlite. */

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

/** Serves `itemIds` to `owner` as the batch of `batchDate`, in that order (none: an empty batch). */
async function batchOf(batchDate: string, itemIds: readonly string[], owner = userId) {
  const batchId = newId();
  await db
    .insertInto('daily_batches')
    .values({
      id: batchId,
      user_id: owner,
      batch_date: batchDate,
      size: 10,
      generated_at: new Date(`${batchDate}T01:00:00Z`),
    })
    .execute();
  if (itemIds.length === 0) return batchId;
  await db
    .insertInto('batch_items')
    .values(
      itemIds.map((itemId, index) => ({
        user_id: owner,
        batch_id: batchId,
        position: index + 1,
        item_id: itemId,
        kind: 'concept' as const,
        reason_code: 'key_concept' as const,
        reason_label: 'New in Science',
        topic_id: null,
        score: 10 - index,
      })),
    )
    .execute();
  return batchId;
}

/** Dates relative to any real today: all earlier, and one far ahead (built early). */
const OLDER = '2025-12-31';
const EARLIER = '2026-01-01';
const CURRENT = '2026-01-02';
const AHEAD = '2999-01-01';

describe('GET /v1/library', () => {
  it("lists earlier batches' cards as unread by default, newest batch first, in batch order", async () => {
    const [first, second, older, today] = [
      await card('First'),
      await card('Second'),
      await card('Older'),
      await card('Today'),
    ];
    await batchOf(OLDER, [older]);
    await batchOf(EARLIER, [first, second]);
    await batchOf(CURRENT, [today]);

    const page = await library();

    expect(titles(page)).toEqual(['First', 'Second', 'Older']);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({
      itemId: first,
      saved: false,
      savedAt: null,
      lastOpenedAt: null,
      state: 'unread',
      content: { type: 'card', subject: 'science', difficulty: 'beginner', readTimeMinutes: 1 },
    });
  });

  it("shows each card's Key idea as its teaser, never the learning objective (LF-79)", async () => {
    await batchOf(EARLIER, [await card('Seasons')]);
    await batchOf(CURRENT, []);

    const [item] = (await library()).items;

    expect(item?.teaser).toBe(
      'The tilt of the Earth, not its distance from the Sun, makes the seasons.',
    );
    expect(item?.teaser).not.toBe(item?.learningObjective);
  });

  it("leaves today's batch on Today, and a batch built ahead out until its day (LF-68)", async () => {
    const [old, current, ahead] = [await card('Old'), await card('Current'), await card('Ahead')];
    await batchOf(EARLIER, [old]);
    await batchOf(CURRENT, [current]);
    await batchOf(AHEAD, [ahead]);

    expect(titles(await library('?state=unread'))).toEqual(['Old']);
  });

  it('leaves a card served again from Unread on Today for its day, once (LF-72)', async () => {
    const [waiting, other] = [await card('Waiting'), await card('Other')];
    await batchOf(OLDER, [waiting, other]);
    await batchOf(EARLIER, []);
    await batchOf(CURRENT, [waiting]);

    expect(titles(await library('?state=unread'))).toEqual(['Other']);
  });

  it('puts a card served again back in Unread, once, when the next batch comes (LF-72)', async () => {
    const [waiting, other] = [await card('Waiting'), await card('Other')];
    await batchOf(OLDER, [other, waiting]);
    await batchOf(EARLIER, [waiting]);
    await batchOf(CURRENT, []);

    expect(titles(await library('?state=unread'))).toEqual(['Waiting', 'Other']);
  });

  it('keeps opened and skipped cards in unread; finished and saved ones leave (LF-70)', async () => {
    const [opened, finished, saved, skipped, untouched] = [
      await card('Opened'),
      await card('Finished'),
      await card('Saved'),
      await card('Skipped'),
      await card('Untouched'),
    ];
    await batchOf(EARLIER, [opened, finished, saved, skipped, untouched]);
    await batchOf(CURRENT, []);
    const openedAt = await act(opened, 'open');
    await act(finished, 'open');
    await act(finished, 'done');
    await act(saved, 'save');
    await act(skipped, 'skip');

    expect((await library('?state=unread')).items).toMatchObject([
      { title: 'Opened', state: 'read', lastOpenedAt: openedAt },
      { title: 'Skipped', state: 'unread' },
      { title: 'Untouched', state: 'unread' },
    ]);
  });

  it('puts a card back in unread when its save is taken back', async () => {
    const kept = await card('Kept');
    await batchOf(EARLIER, [kept]);
    await batchOf(CURRENT, []);
    await act(kept, 'save');
    expect(titles(await library('?state=unread'))).toEqual([]);

    await act(kept, 'unsave');

    expect(titles(await library('?state=unread'))).toEqual(['Kept']);
  });

  it('keeps unread cards when no newer batch has come: the latest one stays on Today', async () => {
    const only = await card('Only');
    await batchOf(EARLIER, [only]);

    expect(titles(await library('?state=unread'))).toEqual([]);
  });

  it('lists read (opened, not finished) and done from any day, latest first', async () => {
    const [oldRead, newRead, finished] = [
      await card('Old read'),
      await card('New read'),
      await card('Finished'),
    ];
    await batchOf(EARLIER, [oldRead, finished]);
    await batchOf(CURRENT, [newRead]);
    await act(oldRead, 'open');
    await act(finished, 'open');
    const openedAt = await act(newRead, 'open');
    await act(finished, 'done');

    expect((await library('?state=read')).items).toMatchObject([
      { title: 'New read', state: 'read', lastOpenedAt: openedAt },
      { title: 'Old read', state: 'read' },
    ]);
    expect((await library('?state=done')).items).toMatchObject([
      { title: 'Finished', state: 'done' },
    ]);
  });

  it('lists saved items in any stage, last saved first; saved is a mark, not a stage', async () => {
    const [kept, finished, unsaved, skipped] = [
      await card('Kept'),
      await card('Finished'),
      await card('Unsaved'),
      await card('Skipped'),
    ];
    await batchOf(EARLIER, [kept, finished, unsaved, skipped]);
    const keptAt = await act(kept, 'save');
    for (const item of [finished, unsaved, skipped]) await act(item, 'save');
    await act(finished, 'done');
    await act(unsaved, 'unsave');
    await act(skipped, 'skip');

    const saved = await library('?state=saved');

    expect(titles(saved)).toEqual(['Finished', 'Kept']);
    expect(saved.items[0]).toMatchObject({ saved: true, state: 'done' });
    expect(saved.items[1]).toMatchObject({ saved: true, savedAt: keptAt, state: 'unread' });
    expect(titles(await library('?state=done'))).toEqual(['Finished']);
  });

  it('lists everything with state=all, most recent activity first', async () => {
    const [unread, opened, savedOld] = [
      await card('Unread'),
      await card('Opened'),
      await card('Saved old'),
    ];
    await batchOf(EARLIER, [savedOld, unread]);
    await batchOf(CURRENT, [opened, await card('Today, untouched')]);
    await act(savedOld, 'save');
    await act(opened, 'open');

    expect(titles(await library('?state=all'))).toEqual(['Opened', 'Saved old', 'Unread']);
  });

  it('pages with an opaque cursor until the last page', async () => {
    const ids = [];
    for (const title of ['A', 'B', 'C', 'D', 'E']) ids.push(await card(title));
    for (const id of ids) await act(id, 'save');

    const first = await library('?state=saved&limit=2');
    const second = await library(`?state=saved&limit=2&cursor=${first.nextCursor ?? ''}`);
    const third = await library(`?state=saved&limit=2&cursor=${second.nextCursor ?? ''}`);

    expect([titles(first), titles(second), titles(third)]).toEqual([['E', 'D'], ['C', 'B'], ['A']]);
    expect(third.nextCursor).toBeNull();
  });

  it('lists the longest-waiting first with order=oldest, paging the same way (LF-21)', async () => {
    const ids = [];
    for (const title of ['A', 'B', 'C']) ids.push(await card(title));
    for (const id of ids) await act(id, 'save');

    const first = await library('?state=saved&order=oldest&limit=2');
    const second = await library(
      `?state=saved&order=oldest&limit=2&cursor=${first.nextCursor ?? ''}`,
    );

    expect([titles(first), titles(second)]).toEqual([['A', 'B'], ['C']]);
    expect(second.nextCursor).toBeNull();
  });

  it('lists only library content, not the source items from before LF-54', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;
    const sourceItem = (await insertTestItem(db, { userId, sourceId })).id;
    await batchOf(CURRENT, [sourceItem]);
    await act(sourceItem, 'save');

    expect((await library('?state=all')).items).toEqual([]);
  });

  it("never shows another user's cards, batches or saves", async () => {
    const otherId = await userIdFor(db, OTHER_EMAIL);
    const theirs = await card('Theirs', otherId);
    const theirUnread = await card('Their unread', otherId);
    await batchOf(EARLIER, [theirUnread], otherId);
    await batchOf(CURRENT, [], otherId);
    await act(theirs, 'save', otherId);
    const [mine, myUnread] = [await card('Mine'), await card('My unread')];
    await batchOf(EARLIER, [mine, myUnread]);
    await batchOf(CURRENT, []);
    await act(mine, 'save');

    expect(titles(await library('?state=unread'))).toEqual(['My unread']);
    expect(titles(await library('?state=saved'))).toEqual(['Mine']);
    expect(titles(await library('?state=all'))).toEqual(['Mine', 'My unread']);
    expect(titles(await library('?state=unread', OTHER_EMAIL))).toEqual(['Their unread']);
    expect(titles(await library('?state=saved', OTHER_EMAIL))).toEqual(['Theirs']);
  });

  it.each([['?state=stale'], ['?order=random'], ['?limit=0'], ['?cursor=not-a-cursor']])(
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
