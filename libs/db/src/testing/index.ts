import { PGlite } from '@electric-sql/pglite';
import type { SourceType } from '@learning-feed/shared';
import { Kysely, PGliteDialect } from 'kysely';
import { newId } from '../ids.js';
import { migrateToLatest } from '../migrator.js';
import type { Database, SourceRow, UserRow } from '../schema.js';

/**
 * Test helpers: a real Postgres running in-process (PGlite), so integration tests need
 * no Docker and no network (one environment, docs/decisions/0001-one-environment.md).
 * Test-only; never imported by production code.
 */

export interface TestDatabaseOptions {
  /** Apply every migration first. Default `true`; migration tests pass `false`. */
  readonly migrate?: boolean;
}

/**
 * A fresh, empty, in-memory Postgres for one test. Call `destroy()` afterwards (it
 * closes PGlite too).
 */
export async function createTestDatabase({ migrate = true }: TestDatabaseOptions = {}): Promise<
  Kysely<Database>
> {
  const db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite: new PGlite() }) });
  if (migrate) await migrateToLatest(db);
  return db;
}

let emailCounter = 0;

/** Inserts a user with a unique email and returns the row. */
export async function insertTestUser(
  db: Kysely<Database>,
  overrides: Partial<Pick<UserRow, 'email'>> = {},
): Promise<UserRow> {
  emailCounter += 1;
  return db
    .insertInto('users')
    .values({ id: newId(), email: overrides.email ?? `user${String(emailCounter)}@example.com` })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export interface TestSourceValues {
  readonly userId: string;
  readonly type?: SourceType;
  readonly url?: string;
  readonly name?: string;
  readonly muted?: boolean;
}

let sourceCounter = 0;

/** Inserts a source for the user (an RSS feed unless told otherwise) and returns the row. */
export async function insertTestSource(
  db: Kysely<Database>,
  { userId, type = 'rss', url, name, muted = false }: TestSourceValues,
): Promise<SourceRow> {
  sourceCounter += 1;
  return db
    .insertInto('sources')
    .values({
      id: newId(),
      user_id: userId,
      type,
      name: name ?? `Source ${String(sourceCounter)}`,
      url: url ?? `https://feeds.example.com/${String(sourceCounter)}.xml`,
      muted,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}
