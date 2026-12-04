import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isUniqueViolation } from './errors.js';
import { newId } from './ids.js';
import type { Database } from './schema.js';
import { createTestDatabase, insertTestUser } from './testing/index.js';

async function errorFrom(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the statement to fail');
}

describe('isUniqueViolation', () => {
  let db: Kysely<Database>;
  let userId: string;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
  });

  afterEach(async () => {
    await db.destroy();
  });

  function insertTopic(name: string) {
    return db.insertInto('topics').values({ id: newId(), user_id: userId, name }).execute();
  }

  it('recognises the named unique index refusing a row', async () => {
    await insertTopic('Rust');
    const error = await errorFrom(() => insertTopic('rust'));

    expect(isUniqueViolation(error, 'topics_user_name_unique')).toBe(true);
  });

  it('does not match a violation of another constraint', async () => {
    await insertTopic('Rust');
    const error = await errorFrom(() => insertTopic('rust'));

    expect(isUniqueViolation(error, 'users_email_unique')).toBe(false);
  });

  it('does not match other database errors', async () => {
    const error = await errorFrom(() => insertTopic(''));

    expect(isUniqueViolation(error, 'topics_user_name_unique')).toBe(false);
  });

  it.each([undefined, null, 'duplicate', new Error('duplicate key')])(
    'does not match %j',
    (value) => {
      expect(isUniqueViolation(value, 'topics_user_name_unique')).toBe(false);
    },
  );
});
