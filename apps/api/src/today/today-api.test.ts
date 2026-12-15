import type { Database } from '@learning-feed/db';
import { newId } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestPublishedContent,
  insertTestSource,
} from '@learning-feed/db/testing';
import {
  apiErrorResponseSchema,
  todayResponseSchema,
  type ApiErrorResponse,
  type TodayResponse,
} from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { ALLOWED_EMAIL, OTHER_EMAIL, createCapturingLogger, testConfig } from '../test-support.js';
import { call, insertAction, seedBatch, userIdFor } from './testing/batch-test-data.js';

/**
 * Integration tests of `GET /v1/today` through the whole app (session, user resolution,
 * validation, data access) on a real Postgres in-process (PGlite).
 */

/** 09:00 UTC on 4 December 2026: still 3 December in Honolulu (UTC−10). */
const NOW = new Date('2026-12-04T09:00:00Z');

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/** The app as `email` sees it (the API allows one email; see topics-api.test.ts). */
function appFor(email: string = ALLOWED_EMAIL) {
  return createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: email } },
    logger: createCapturingLogger(),
    db,
    now: () => NOW,
  });
}

async function getToday(path = '/v1/today', email: string = ALLOWED_EMAIL): Promise<TodayResponse> {
  const response = await call(appFor(email), 'GET', path, { email });
  expect(response.status).toBe(200);
  return todayResponseSchema.parse(await response.json());
}

async function errorOf(response: Response): Promise<ApiErrorResponse['error']> {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

function readyCards(today: TodayResponse) {
  if (today.status !== 'ready') throw new Error(`Expected a ready batch, got ${today.status}`);
  return today.cards;
}

describe('GET /v1/today', () => {
  it('refuses a request without a session with 401', async () => {
    const response = await call(appFor(), 'GET', '/v1/today', { email: null });

    expect(response.status).toBe(401);
    expect((await errorOf(response)).type).toBe('unauthenticated');
  });

  it('says there is nothing to build from yet, for the user’s today', async () => {
    expect(await getToday()).toEqual({
      status: 'not_ready',
      batchDate: '2026-12-04',
      reason: 'no_sources',
    });
  });

  it('says there is nothing to build from while the user follows only sources (LF-54)', async () => {
    await insertTestSource(db, { userId: await userIdFor(db, ALLOWED_EMAIL) });

    expect(await getToday()).toMatchObject({ status: 'not_ready', reason: 'no_sources' });
  });

  it('says the batch is not built yet when the user follows a subject but has no batch for the day', async () => {
    await db
      .insertInto('user_subjects')
      .values({ user_id: await userIdFor(db, ALLOWED_EMAIL), subject: 'science' })
      .execute();

    expect(await getToday()).toEqual({
      status: 'not_ready',
      batchDate: '2026-12-04',
      reason: 'not_built_yet',
    });
  });

  it('serves the day’s batch: header and every card, in order, as the shared contract says', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    const seeded = await seedBatch(db, { userId, batchDate: '2026-12-04' });

    const today = await getToday();

    expect(today).toMatchObject({
      status: 'ready',
      batch: {
        id: seeded.batchId,
        batchDate: '2026-12-04',
        size: 10,
        generatedAt: '2026-12-04T06:05:00.000Z',
      },
    });
    const cards = readyCards(today);
    expect(cards.map((card) => card.item.id)).toEqual(seeded.itemIds);
    expect(cards[0]).toEqual({
      position: 1,
      kind: 'article',
      reason: { code: 'topic_match', label: 'About Distributed Systems, one of your topics' },
      item: {
        id: seeded.itemIds[0],
        url: expect.stringMatching(/^https:\/\/blog\.example\.com\//) as unknown,
        title: 'Post 1 of 2026-12-04',
        author: null,
        publishedAt: '2026-12-04T04:00:00.000Z',
        durationSeconds: null,
      },
      source: { id: seeded.sourceId, name: 'Systems Blog', type: 'rss' },
      content: null,
      topic: { id: seeded.topicId, name: 'Distributed Systems' },
      summary: 'How consensus works.',
      tags: ['consensus'],
      decision: null,
      opened: false,
      done: false,
      revisit: null,
    });
    expect(cards[1]).toMatchObject({ topic: null, summary: null, tags: [] });
  });

  it('serves the batch of the device’s day when `date` is given', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    await seedBatch(db, { userId, batchDate: '2026-12-04' });
    const tomorrow = await seedBatch(db, {
      userId,
      batchDate: '2026-12-05',
      topicName: 'Databases',
    });

    const today = await getToday('/v1/today?date=2026-12-05');

    expect(today).toMatchObject({ status: 'ready', batch: { id: tomorrow.batchId } });
  });

  it('without `date`, reads today in the user’s own time zone', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    await db
      .updateTable('users')
      .set({ time_zone: 'Pacific/Honolulu' })
      .where('id', '=', userId)
      .execute();

    expect(await getToday()).toMatchObject({ batchDate: '2026-12-03' });
  });

  it.each(['2026-12-02', '2026-12-06', '2025-12-04'])(
    'refuses %s, more than a day from the user’s today, naming the field',
    async (date) => {
      const response = await call(appFor(), 'GET', `/v1/today?date=${date}`);

      expect(response.status).toBe(400);
      const error = await errorOf(response);
      expect(error.type).toBe('validation_failed');
      expect(Object.keys(error.fieldErrors ?? {})).toEqual(['date']);
    },
  );

  it.each(['/v1/today?date=04-12-2026', '/v1/today?date=2026-02-30', '/v1/today?day=2026-12-04'])(
    'refuses the malformed query %s with 400',
    async (path) => {
      const response = await call(appFor(), 'GET', path);

      expect(response.status).toBe(400);
      expect((await errorOf(response)).type).toBe('validation_failed');
    },
  );

  it('shows each card’s latest save or skip and whether it was opened, from this batch only', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    const yesterday = await seedBatch(db, { userId, batchDate: '2026-12-03', topicName: 'Old' });
    const { batchId, itemIds } = await seedBatch(db, { userId, batchDate: '2026-12-04' });
    const [first = '', second = '', third = ''] = itemIds;
    const act = (itemId: string, type: 'save' | 'skip' | 'open', occurredAt: string) =>
      insertAction(db, { userId, itemId, batchId, type, occurredAt });
    await act(first, 'save', '2026-12-04T07:00:00Z');
    await act(first, 'skip', '2026-12-04T07:05:00Z');
    await act(second, 'skip', '2026-12-04T07:00:00Z');
    await act(second, 'save', '2026-12-04T07:01:00Z');
    await act(second, 'open', '2026-12-04T07:02:00Z');
    await insertAction(db, {
      userId,
      itemId: yesterday.itemIds[0] ?? '',
      batchId: yesterday.batchId,
      type: 'save',
      occurredAt: '2026-12-03T08:00:00Z',
    });
    await insertAction(db, {
      userId,
      itemId: third,
      batchId: null,
      type: 'open',
      occurredAt: '2026-12-04T07:00:00Z',
    });

    const cards = readyCards(await getToday());

    expect(cards.map(({ decision, opened }) => ({ decision, opened }))).toEqual([
      { decision: 'skip', opened: false },
      { decision: 'save', opened: true },
      { decision: null, opened: false },
    ]);
  });

  it('takes back a save removed from the Library, which is sent with no batch (LF-71)', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    const { batchId, itemIds } = await seedBatch(db, { userId, batchDate: '2026-12-04' });
    const [removed = '', kept = ''] = itemIds;
    for (const itemId of [removed, kept]) {
      await insertAction(db, {
        userId,
        itemId,
        batchId,
        type: 'save',
        occurredAt: '2026-12-04T07:00:00Z',
      });
    }
    await insertAction(db, {
      userId,
      itemId: removed,
      batchId: null,
      type: 'unsave',
      occurredAt: '2026-12-04T08:00:00Z',
    });

    const cards = readyCards(await getToday());

    expect(cards.map((card) => card.decision).slice(0, 2)).toEqual([null, 'save']);
  });

  it('counts a skip only in the batch it was made in, so a card served again starts afresh (LF-72)', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    const { batchId, itemIds } = await seedBatch(db, { userId, batchDate: '2026-12-04' });
    const [earlier = '', here = ''] = itemIds;
    await insertAction(db, {
      userId,
      itemId: earlier,
      batchId: null,
      type: 'skip',
      occurredAt: '2026-12-03T07:00:00Z',
    });
    await insertAction(db, {
      userId,
      itemId: here,
      batchId,
      type: 'skip',
      occurredAt: '2026-12-04T07:00:00Z',
    });

    const cards = readyCards(await getToday());

    expect(cards.map((card) => card.decision).slice(0, 2)).toEqual([null, 'skip']);
  });

  it('marks a card done when it was ever finished, in the batch or from the Library (LF-70)', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    const { batchId, itemIds } = await seedBatch(db, { userId, batchDate: '2026-12-04' });
    const [inBatch = '', fromLibrary = ''] = itemIds;
    await insertAction(db, {
      userId,
      itemId: inBatch,
      batchId,
      type: 'done',
      occurredAt: '2026-12-04T07:00:00Z',
    });
    await insertAction(db, {
      userId,
      itemId: fromLibrary,
      batchId: null,
      type: 'done',
      occurredAt: '2026-12-04T07:01:00Z',
    });

    const cards = readyCards(await getToday());

    expect(cards.map((card) => card.done)).toEqual([true, true, false]);
  });

  it('treats a save taken back with a later unsave as undecided', async () => {
    const userId = await userIdFor(db, ALLOWED_EMAIL);
    const { batchId, itemIds } = await seedBatch(db, { userId, batchDate: '2026-12-04' });
    const [first = '', second = ''] = itemIds;
    const act = (itemId: string, type: 'save' | 'unsave', occurredAt: string) =>
      insertAction(db, { userId, itemId, batchId, type, occurredAt });
    await act(first, 'save', '2026-12-04T07:00:00Z');
    await act(first, 'unsave', '2026-12-04T07:00:05Z');
    await act(second, 'unsave', '2026-12-04T07:00:00Z');
    await act(second, 'save', '2026-12-04T07:01:00Z');

    const cards = readyCards(await getToday());

    expect(cards.slice(0, 2).map(({ decision }) => decision)).toEqual([null, 'save']);
  });

  it('never shows one user’s batch to another', async () => {
    const ownerId = await userIdFor(db, ALLOWED_EMAIL);
    await seedBatch(db, { userId: ownerId, batchDate: '2026-12-04' });

    expect(await getToday('/v1/today', OTHER_EMAIL)).toEqual({
      status: 'not_ready',
      batchDate: '2026-12-04',
      reason: 'no_sources',
    });
  });

  describe('library cards (LF-45)', () => {
    /** A batch whose one card is the user's copy of a published science card. */
    async function seedLibraryBatch(userId: string, kind: 'concept' | 'resurfaced' = 'concept') {
      const content = await insertTestPublishedContent(db, {
        subject: 'science',
        title: 'Why the Earth has seasons',
      });
      const itemId = newId();
      await db
        .insertInto('items')
        .values({
          id: itemId,
          user_id: userId,
          origin: 'library',
          content_item_id: content.contentItemId,
          content_version_id: content.versionId,
          title: 'Why the Earth has seasons',
          fetched_at: new Date('2026-12-04T06:05:00Z'),
        })
        .execute();
      const batchId = newId();
      await db
        .insertInto('daily_batches')
        .values({
          id: batchId,
          user_id: userId,
          batch_date: '2026-12-04',
          size: 10,
          generated_at: new Date('2026-12-04T06:05:00Z'),
        })
        .execute();
      await db
        .insertInto('batch_items')
        .values({
          user_id: userId,
          batch_id: batchId,
          position: 1,
          item_id: itemId,
          kind,
          reason_code: 'key_concept',
          reason_label: 'New in Science',
          score: 1,
        })
        .execute();
      return { ...content, itemId };
    }

    it('serves a library card with its content, no source and no link', async () => {
      const userId = await userIdFor(db, ALLOWED_EMAIL);
      const seeded = await seedLibraryBatch(userId);

      const [card] = readyCards(await getToday());

      expect(card).toEqual({
        position: 1,
        kind: 'concept',
        reason: { code: 'key_concept', label: 'New in Science' },
        item: {
          id: seeded.itemId,
          url: null,
          title: 'Why the Earth has seasons',
          author: null,
          publishedAt: null,
          durationSeconds: null,
        },
        source: null,
        content: {
          id: seeded.contentItemId,
          type: 'card',
          subject: 'science',
          difficulty: 'beginner',
          readTimeMinutes: expect.any(Number) as number,
          cover: null,
        },
        topic: null,
        summary: 'The tilt of the Earth, not its distance from the Sun, makes the seasons.',
        tags: [],
        decision: null,
        opened: false,
        done: false,
        revisit: null,
      });
    });

    it("shows the first sentence of a card's explanation when it has no Key idea (LF-79)", async () => {
      const userId = await userIdFor(db, ALLOWED_EMAIL);
      const seeded = await seedLibraryBatch(userId);
      // Version 2 has no Key idea, as a card published before the reader blocks (LF-60).
      const withoutKeyIdea = newId();
      await db
        .insertInto('content_versions')
        .values({
          id: withoutKeyIdea,
          content_item_id: seeded.contentItemId,
          document: sql`(select document #- '{body,keyIdea}' from content_versions where id = ${seeded.versionId})`,
          read_time_minutes: 1,
        })
        .execute();
      await db
        .updateTable('content_versions')
        .set({ version: 2, published_at: NOW, review_state: null })
        .where('id', '=', withoutKeyIdea)
        .execute();
      await db
        .updateTable('content_items')
        .set({ published_version: 2 })
        .where('id', '=', seeded.contentItemId)
        .execute();

      const [card] = readyCards(await getToday());

      expect(card?.summary).toBe(
        'Many people think summer happens when the Earth is closer to the Sun.',
      );
    });

    it('asks a revisit card its quick check, with its Key idea (LF-73)', async () => {
      const userId = await userIdFor(db, ALLOWED_EMAIL);
      await seedLibraryBatch(userId, 'resurfaced');

      const [card] = readyCards(await getToday());

      expect(card?.kind).toBe('resurfaced');
      const body = contentVersionFixtures.science.card.document.body;
      if (!('explanation' in body)) throw new Error('The science fixture is a card');
      expect(card?.revisit).toEqual({ quickCheck: body.quickCheck, keyIdea: body.keyIdea });
    });

    it('shows the title of the latest published version', async () => {
      const userId = await userIdFor(db, ALLOWED_EMAIL);
      const seeded = await seedLibraryBatch(userId);
      // Version 2 is published after the card was served, as an editor's correction.
      const corrected = newId();
      await db
        .insertInto('content_versions')
        .values({
          id: corrected,
          content_item_id: seeded.contentItemId,
          document: sql`(select jsonb_set(document, '{title}', '"Seasons, corrected"') from content_versions where id = ${seeded.versionId})`,
          read_time_minutes: 1,
        })
        .execute();
      await db
        .updateTable('content_versions')
        .set({ version: 2, published_at: NOW, review_state: null })
        .where('id', '=', corrected)
        .execute();
      await db
        .updateTable('content_items')
        .set({ published_version: 2 })
        .where('id', '=', seeded.contentItemId)
        .execute();

      const [card] = readyCards(await getToday());

      expect(card?.item.title).toBe('Seasons, corrected');
    });
  });
});
