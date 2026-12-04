import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestSource, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listActiveSources } from './active-sources.js';

describe('listActiveSources', () => {
  let db: Kysely<Database>;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  afterEach(async () => {
    await db.destroy();
  });

  it("pages through every user's unmuted sources, each exactly once", async () => {
    const first = await insertTestUser(db);
    const second = await insertTestUser(db);
    const expected: string[] = [];
    for (const userId of [first.id, second.id]) {
      for (let index = 0; index < 3; index += 1) {
        expected.push((await insertTestSource(db, { userId })).id);
      }
      await insertTestSource(db, { userId, muted: true });
    }

    const seen: string[] = [];
    let afterId: string | null = null;
    let pages = 0;
    do {
      const page = await listActiveSources(db, { afterId, limit: 4 });
      seen.push(...page.sources.map((source) => source.id));
      afterId = page.nextAfterId;
      pages += 1;
    } while (afterId !== null);

    expect(seen.sort()).toEqual(expected.sort());
    expect(pages).toBe(2);
  });

  it('returns an empty last page when there is nothing to fetch', async () => {
    await expect(listActiveSources(db, { afterId: null })).resolves.toEqual({
      sources: [],
      nextAfterId: null,
    });
  });
});
