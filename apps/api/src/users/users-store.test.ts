import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createUsersStore } from './users-store.js';

describe('UsersStore.findOrCreateIdByEmail', () => {
  let db: Kysely<Database>;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  afterEach(async () => {
    await db.destroy();
  });

  async function userRows() {
    return db.selectFrom('users').selectAll().execute();
  }

  it('creates the user row on first use', async () => {
    const id = await createUsersStore(db).findOrCreateIdByEmail('owner@example.com');

    expect(await userRows()).toEqual([expect.objectContaining({ id, email: 'owner@example.com' })]);
  });

  it('returns the same id on every later call without adding rows', async () => {
    const users = createUsersStore(db);
    const first = await users.findOrCreateIdByEmail('owner@example.com');

    expect(await users.findOrCreateIdByEmail('owner@example.com')).toBe(first);
    expect(await userRows()).toHaveLength(1);
  });

  it('reuses a row that already exists', async () => {
    const existing = await insertTestUser(db, { email: 'owner@example.com' });

    expect(await createUsersStore(db).findOrCreateIdByEmail('owner@example.com')).toBe(existing.id);
  });

  it('creates one row when several first requests arrive at once', async () => {
    const users = createUsersStore(db);

    const ids = await Promise.all(
      Array.from({ length: 5 }, () => users.findOrCreateIdByEmail('owner@example.com')),
    );

    expect(new Set(ids).size).toBe(1);
    expect(await userRows()).toHaveLength(1);
  });

  it('keeps different emails apart', async () => {
    const users = createUsersStore(db);

    const owner = await users.findOrCreateIdByEmail('owner@example.com');
    const other = await users.findOrCreateIdByEmail('other@example.com');

    expect(owner).not.toBe(other);
  });
});
