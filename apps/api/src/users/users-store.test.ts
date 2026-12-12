import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createUsersStore } from './users-store.js';

describe('UsersStore.findOrCreateByEmail', () => {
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
    const { id, role } = await createUsersStore(db).findOrCreateByEmail('owner@example.com');

    expect(role).toBe('reader');
    expect(await userRows()).toEqual([expect.objectContaining({ id, email: 'owner@example.com' })]);
  });

  it('returns the same id on every later call without adding rows', async () => {
    const users = createUsersStore(db);
    const first = await users.findOrCreateByEmail('owner@example.com');

    expect(await users.findOrCreateByEmail('owner@example.com')).toEqual(first);
    expect(await userRows()).toHaveLength(1);
  });

  it('reuses a row that already exists', async () => {
    const existing = await insertTestUser(db, { email: 'owner@example.com' });

    expect((await createUsersStore(db).findOrCreateByEmail('owner@example.com')).id).toBe(
      existing.id,
    );
  });

  it('creates one row when several first requests arrive at once', async () => {
    const users = createUsersStore(db);

    const accounts = await Promise.all(
      Array.from({ length: 5 }, () => users.findOrCreateByEmail('owner@example.com')),
    );

    expect(new Set(accounts.map((account) => account.id)).size).toBe(1);
    expect(await userRows()).toHaveLength(1);
  });

  it('keeps different emails apart', async () => {
    const users = createUsersStore(db);

    const owner = await users.findOrCreateByEmail('owner@example.com');
    const other = await users.findOrCreateByEmail('other@example.com');

    expect(owner.id).not.toBe(other.id);
  });

  it('returns the stored role', async () => {
    const editor = await insertTestUser(db, { email: 'editor@example.com' });
    await db.updateTable('users').set({ role: 'editor' }).where('id', '=', editor.id).execute();

    expect(await createUsersStore(db).findOrCreateByEmail('editor@example.com')).toEqual({
      id: editor.id,
      role: 'editor',
      blocked: false,
    });
  });
});
