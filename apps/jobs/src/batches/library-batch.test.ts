import type { Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestItem,
  insertTestPublishedContent,
  insertTestSource,
  insertTestUser,
} from '@learning-feed/db/testing';
import type { SubjectSlug } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from '../observability/logger.js';
import { runBatchBuild } from './run-batch-build.js';

/** LF-45: daily batches draw from the published library in the followed subjects. */

/** 06:10 UTC: after the build time of the default 07:00 UTC refresh. */
const DAY_ONE = new Date('2026-12-04T06:10:00Z');
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const silent: Logger = { log: () => undefined };

let db: Kysely<Database>;
let userId: string;

beforeEach(async () => {
  db = await createTestDatabase();
  userId = (await insertTestUser(db)).id;
});

afterEach(async () => {
  await db.destroy();
});

const buildDay = (day: number) =>
  runBatchBuild({ db, logger: silent, now: () => new Date(DAY_ONE.getTime() + day * DAY_MS) });

async function follow(...subjects: SubjectSlug[]): Promise<void> {
  await db
    .insertInto('user_subjects')
    .values(subjects.map((subject) => ({ user_id: userId, subject })))
    .execute();
}

/** The cards of the user's batches, in day and position order, with what backs them. */
async function servedCards(owner = userId) {
  return db
    .selectFrom('batch_items as card')
    .innerJoin('daily_batches as batch', 'batch.id', 'card.batch_id')
    .innerJoin('items as item', (join) =>
      join.onRef('item.id', '=', 'card.item_id').onRef('item.user_id', '=', 'card.user_id'),
    )
    .select([
      'batch.batch_date',
      'card.position',
      'card.kind',
      'card.reason_label',
      'item.origin',
      'item.content_item_id',
      'item.content_version_id',
    ])
    .where('card.user_id', '=', owner)
    .orderBy('batch.batch_date')
    .orderBy('card.position')
    .execute();
}

describe('library content in the daily batch', () => {
  it('serves published content from the followed subjects to a user without sources', async () => {
    await follow('science');
    const card = await insertTestPublishedContent(db, { subject: 'science' });
    await insertTestPublishedContent(db, { subject: 'technology' });

    expect(await buildDay(0)).toMatchObject({ built: 1 });

    expect(await servedCards()).toEqual([
      expect.objectContaining({
        position: 1,
        kind: 'concept',
        reason_label: 'New in Science',
        origin: 'library',
        content_item_id: card.contentItemId,
        content_version_id: card.versionId,
      }),
    ]);
  });

  it('never serves the same content twice', async () => {
    await follow('science');
    const first = await insertTestPublishedContent(db, { subject: 'science' });
    await buildDay(0);
    const second = await insertTestPublishedContent(db, { subject: 'science' });

    await buildDay(1);

    expect((await servedCards()).map((card) => card.content_item_id)).toEqual([
      first.contentItemId,
      second.contentItemId,
    ]);
  });

  it('builds nothing when everything has been served, and tries again later', async () => {
    await follow('science');
    await insertTestPublishedContent(db, { subject: 'science' });
    await buildDay(0);

    expect(await buildDay(1)).toMatchObject({ built: 0, withoutCandidates: 1 });
  });

  it('serves a prerequisite before the content that builds on it', async () => {
    await follow('science');
    const advanced = await insertTestPublishedContent(db, {
      subject: 'science',
      difficulty: 'advanced',
    });
    const builds = await insertTestPublishedContent(db, { subject: 'science' });
    await db
      .insertInto('content_relationships')
      .values({
        from_id: builds.contentItemId,
        to_id: advanced.contentItemId,
        kind: 'prerequisite',
      })
      .execute();

    await buildDay(0);

    expect((await servedCards()).map((card) => card.content_item_id)).toEqual([
      advanced.contentItemId,
      builds.contentItemId,
    ]);
  });

  it('serves at most one lesson a day', async () => {
    await follow('science');
    await insertTestPublishedContent(db, { subject: 'science', type: 'lesson' });
    await insertTestPublishedContent(db, { subject: 'science', type: 'lesson' });

    await buildDay(0);

    expect(await servedCards()).toHaveLength(1);
  });

  it('never newly serves archived content, while a batch already served keeps it', async () => {
    await follow('science');
    const served = await insertTestPublishedContent(db, { subject: 'science' });
    await buildDay(0);
    const archived = await insertTestPublishedContent(db, { subject: 'science' });
    await db
      .updateTable('content_items')
      .set({ status: 'archived' })
      .where('id', 'in', [served.contentItemId, archived.contentItemId])
      .execute();

    expect(await buildDay(1)).toMatchObject({ withoutCandidates: 1 });
    expect((await servedCards()).map((card) => card.content_item_id)).toEqual([
      served.contentItemId,
    ]);
  });

  it('serves the newest published version, and a batch already served keeps its version', async () => {
    await follow('science');
    const first = await insertTestPublishedContent(db, { subject: 'science' });
    await buildDay(0);
    const second = await insertTestPublishedContent(db, { subject: 'science' });
    const draftId = (
      await db
        .insertInto('content_versions')
        .values({
          id: '00000000-0000-4000-8000-0000000000aa',
          content_item_id: second.contentItemId,
          document: JSON.stringify({ type: 'card' }),
          read_time_minutes: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    await buildDay(1);

    const cards = await servedCards();
    expect(cards[0]?.content_version_id).toBe(first.versionId);
    // A draft of the second item is never served; its published version is.
    expect(cards[1]?.content_version_id).toBe(second.versionId);
    expect(cards[1]?.content_version_id).not.toBe(draftId);
  });

  it('mixes library and source cards, library first, for a user who follows both', async () => {
    await follow('science');
    for (let n = 0; n < 10; n += 1) await insertTestPublishedContent(db, { subject: 'science' });
    const sourceId = (await insertTestSource(db, { userId })).id;
    for (let n = 0; n < 10; n += 1) {
      await insertTestItem(db, {
        userId,
        sourceId,
        fetchedAt: new Date(DAY_ONE.getTime() - (n + 1) * HOUR_MS),
      });
    }

    await buildDay(0);

    const origins = (await servedCards()).map((card) => card.origin);
    expect(origins).toHaveLength(10);
    expect(origins.slice(0, 4)).toEqual(['library', 'source', 'library', 'source']);
    expect(origins.filter((origin) => origin === 'library')).toHaveLength(5);
  });

  it('gives a user without subjects cards from their sources only', async () => {
    await insertTestPublishedContent(db, { subject: 'science' });
    const sourceId = (await insertTestSource(db, { userId })).id;
    await insertTestItem(db, { userId, sourceId, fetchedAt: DAY_ONE });

    await buildDay(0);

    expect((await servedCards()).map((card) => card.origin)).toEqual(['source']);
  });

  it("keeps each user's copies to that user", async () => {
    await follow('science');
    const content = await insertTestPublishedContent(db, { subject: 'science' });
    const other = (await insertTestUser(db)).id;
    await db.insertInto('user_subjects').values({ user_id: other, subject: 'science' }).execute();

    await buildDay(0);

    expect((await servedCards()).map((card) => card.content_item_id)).toEqual([
      content.contentItemId,
    ]);
    expect((await servedCards(other)).map((card) => card.content_item_id)).toEqual([
      content.contentItemId,
    ]);
  });
});
