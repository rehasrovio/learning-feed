import { PGlite } from '@electric-sql/pglite';
import type { ItemKind, SourceType } from '@learning-feed/shared';
import { Kysely, PGliteDialect } from 'kysely';
import { POSTGRES_DATE_TYPE_ID, keepDateText } from '../date-type.js';
import { newId } from '../ids.js';
import { migrateToLatest } from '../migrator.js';
import type { Database, ItemRow, SourceRow, UserRow } from '../schema.js';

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
  const db = new Kysely<Database>({
    dialect: new PGliteDialect({
      pglite: new PGlite({ parsers: { [POSTGRES_DATE_TYPE_ID]: keepDateText } }),
    }),
  });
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
  /** 1 to 5; the column default (3) when omitted. */
  readonly weight?: number;
}

let sourceCounter = 0;

/** Inserts a source for the user (an RSS feed unless told otherwise) and returns the row. */
export async function insertTestSource(
  db: Kysely<Database>,
  { userId, type = 'rss', url, name, muted = false, weight }: TestSourceValues,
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
      weight,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export interface TestItemValues {
  readonly userId: string;
  readonly sourceId: string;
  readonly title?: string;
  readonly kind?: ItemKind;
  readonly publishedAt?: Date | null;
  /** Default 2026-12-04T05:00:00Z. */
  readonly fetchedAt?: Date;
}

let itemCounter = 0;

/** Inserts an item as ingestion would (an RSS entry by default) and returns the row. */
export async function insertTestItem(
  db: Kysely<Database>,
  { userId, sourceId, title, kind = 'article', publishedAt = null, fetchedAt }: TestItemValues,
): Promise<ItemRow> {
  itemCounter += 1;
  const n = String(itemCounter);
  return db
    .insertInto('items')
    .values({
      id: newId(),
      user_id: userId,
      source_id: sourceId,
      dedupe_key: `test:${n}`,
      canonical_url: `https://blog.example.com/${n}`,
      content_hash: n.padStart(64, '0'),
      kind,
      url: `https://blog.example.com/${n}`,
      title: title ?? `Post ${n}`,
      author: null,
      published_at: publishedAt,
      fetched_at: fetchedAt ?? new Date('2026-12-04T05:00:00Z'),
      duration_seconds: null,
      raw_payload_format: 'xml',
      raw_payload_body: '<item/>',
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}
