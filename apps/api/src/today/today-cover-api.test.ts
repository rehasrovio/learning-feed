import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestPublishedContent } from '@learning-feed/db/testing';
import { todayResponseSchema, type TodayCard } from '@learning-feed/shared';
import { seasonsCoverFixture } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createCapturingLogger, testConfig } from '../test-support.js';
import { call } from './testing/batch-test-data.js';

/** Integration tests of the covers on Today's cards (LF-62). */

const EMAIL = 'reader@example.org';
const NOW = new Date('2026-12-13T09:00:00Z');

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const app = () =>
  createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: null } },
    logger: createCapturingLogger(),
    db,
    now: () => NOW,
  });

async function setCover(contentItemId: string, cover: unknown): Promise<void> {
  await db
    .insertInto('content_covers')
    .values({ content_item_id: contentItemId, cover: JSON.stringify(cover), writer: 'test' })
    .execute();
}

/** Follows science, opens Today (which builds the first batch) and returns its cards. */
async function todayCards(): Promise<TodayCard[]> {
  const follow = await call(app(), 'PUT', '/v1/subjects', {
    email: EMAIL,
    body: { followed: ['science'] },
  });
  expect(follow.status).toBe(200);
  const response = await call(app(), 'GET', '/v1/today?date=2026-12-13', { email: EMAIL });
  const today = todayResponseSchema.parse(await response.json());
  if (today.status !== 'ready') throw new Error(`Today is ${today.status}`);
  return today.cards;
}

const coverOf = (cards: readonly TodayCard[], title: string) =>
  cards.find((card) => card.item.title === title)?.content?.cover;

describe('covers on Today’s cards', () => {
  it('come with the cards that have one, and are null for the others', async () => {
    const seasons = await insertTestPublishedContent(db, { subject: 'science', title: 'Seasons' });
    await insertTestPublishedContent(db, { subject: 'science', title: 'Tides' });
    await setCover(seasons.contentItemId, seasonsCoverFixture);

    const cards = await todayCards();

    expect(coverOf(cards, 'Seasons')).toEqual(seasonsCoverFixture);
    expect(coverOf(cards, 'Tides')).toBeNull();
  });

  it('leave out a stored cover that breaks the contract instead of failing Today', async () => {
    const seasons = await insertTestPublishedContent(db, { subject: 'science', title: 'Seasons' });
    await setCover(seasons.contentItemId, { motif: 'Broken', background: 'neon', shapes: [] });

    expect(coverOf(await todayCards(), 'Seasons')).toBeNull();
  });
});
