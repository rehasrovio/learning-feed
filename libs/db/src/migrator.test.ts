import { sql, type Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateDown, migrateToLatest } from './migrator.js';
import { migrations } from './migrations/index.js';
import type { Database } from './schema.js';
import { createTestDatabase } from './testing/index.js';

const CONTENT_LIBRARY_TABLES = [
  'audit_events',
  'concepts',
  'content_items',
  'content_references',
  'content_version_checks',
  'content_relationships',
  'content_reviews',
  'content_sources',
  'content_version_sources',
  'content_versions',
  'generation_runs',
  'subjects',
];

/** What the first three migrations create, so reverting the content library leaves these. */
const BATCH_SCHEMA_TABLES = [
  'batch_items',
  'daily_batches',
  'enrichment_quarantine',
  'interactions',
  'item_enrichments',
  'item_topics',
  'items',
  'source_fetches',
  'source_topics',
  'sources',
  'topics',
  'users',
];

/** Every table up to the draft review state (LF-41). */
const APPLICATION_TABLES = [...BATCH_SCHEMA_TABLES, ...CONTENT_LIBRARY_TABLES].sort();

/** Every table up to LF-19: followed subjects came with library items (LF-45). */
const LIBRARY_TABLES = [...APPLICATION_TABLES, 'user_subjects'].sort();

/** Every table today: request counters came with open sign-in (LF-61). */
const SIGN_IN_TABLES = [...LIBRARY_TABLES, 'request_counts'].sort();
const LATEST_TABLES = [...SIGN_IN_TABLES, 'content_covers'].sort();

/** What the first two migrations create, so reverting the third leaves exactly these. */
const ENRICHMENT_SCHEMA_TABLES = BATCH_SCHEMA_TABLES.filter(
  (table) => !['batch_items', 'daily_batches', 'interactions'].includes(table),
);

/** What the first migration creates, so reverting the second leaves exactly these. */
const INITIAL_SCHEMA_TABLES = ENRICHMENT_SCHEMA_TABLES.filter(
  (table) => table !== 'enrichment_quarantine' && table !== 'item_enrichments',
);

async function userColumns(db: Kysely<Database>): Promise<string[]> {
  const { rows } = await sql<{ column_name: string }>`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users'
    ORDER BY column_name
  `.execute(db);
  return rows.map((row) => row.column_name);
}

async function tableNames(db: Kysely<Database>): Promise<string[]> {
  const { rows } = await sql<{ table_name: string }>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name NOT LIKE 'kysely_%'
    ORDER BY table_name
  `.execute(db);
  return rows.map((row) => row.table_name);
}

describe('migrations', () => {
  let db: Kysely<Database> | undefined;

  afterEach(async () => {
    await db?.destroy();
    db = undefined;
  });

  it('are named by UTC timestamp so they run in the order they were written', () => {
    for (const name of Object.keys(migrations)) {
      expect(name).toMatch(/^\d{14}_[a-z0-9_]+$/);
    }
  });

  it('create every table on an empty database', async () => {
    db = await createTestDatabase({ migrate: false });

    const steps = await migrateToLatest(db);

    expect(steps).toEqual([
      { migrationName: '20261204120000_initial_schema', direction: 'Up' },
      { migrationName: '20261204160000_item_enrichments', direction: 'Up' },
      { migrationName: '20261204200000_daily_batches', direction: 'Up' },
      { migrationName: '20261210120000_content_library', direction: 'Up' },
      { migrationName: '20261210130000_user_roles_and_audit', direction: 'Up' },
      { migrationName: '20261210140000_content_references', direction: 'Up' },
      { migrationName: '20261210150000_generation_run_attempts', direction: 'Up' },
      { migrationName: '20261210160000_content_version_checks', direction: 'Up' },
      { migrationName: '20261210170000_draft_review_state', direction: 'Up' },
      { migrationName: '20261212120000_library_items_and_followed_subjects', direction: 'Up' },
      { migrationName: '20261212150000_interaction_done', direction: 'Up' },
      { migrationName: '20261212200000_interaction_unsave', direction: 'Up' },
      { migrationName: '20261213090000_open_sign_in', direction: 'Up' },
      { migrationName: '20261213120000_content_covers', direction: 'Up' },
      { migrationName: '20261213150000_daily_pace', direction: 'Up' },
      { migrationName: '20261213180000_interaction_answer', direction: 'Up' },
    ]);
    expect(await tableNames(db)).toEqual(LATEST_TABLES);
  });

  it('do nothing when rerun on an up-to-date database', async () => {
    db = await createTestDatabase();

    expect(await migrateToLatest(db)).toEqual([]);
    expect(await tableNames(db)).toEqual(LATEST_TABLES);
  });

  it('roll back one step at a time down to an empty database and come back up again', async () => {
    db = await createTestDatabase();

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261213180000_interaction_answer', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(LATEST_TABLES);

    expect(await userColumns(db)).toContain('pace_minutes');
    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261213150000_daily_pace', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(LATEST_TABLES);
    expect(await userColumns(db)).not.toContain('pace_minutes');

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261213120000_content_covers', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(SIGN_IN_TABLES);

    expect(await userColumns(db)).toContain('blocked_at');
    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261213090000_open_sign_in', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(LIBRARY_TABLES);
    expect(await userColumns(db)).not.toContain('blocked_at');

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261212200000_interaction_unsave', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(LIBRARY_TABLES);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261212150000_interaction_done', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(LIBRARY_TABLES);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261212120000_library_items_and_followed_subjects', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(APPLICATION_TABLES);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261210170000_draft_review_state', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(APPLICATION_TABLES);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261210160000_content_version_checks', direction: 'Down' },
    ]);
    const beforeChecks = APPLICATION_TABLES.filter((table) => table !== 'content_version_checks');
    expect(await tableNames(db)).toEqual(beforeChecks);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261210150000_generation_run_attempts', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(beforeChecks);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261210140000_content_references', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(
      APPLICATION_TABLES.filter(
        (table) => table !== 'content_references' && table !== 'content_version_checks',
      ),
    );

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261210130000_user_roles_and_audit', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(
      APPLICATION_TABLES.filter(
        (table) =>
          table !== 'audit_events' &&
          table !== 'content_references' &&
          table !== 'content_version_checks',
      ),
    );
    expect(await userColumns(db)).not.toContain('role');

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261210120000_content_library', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(BATCH_SCHEMA_TABLES);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261204200000_daily_batches', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(ENRICHMENT_SCHEMA_TABLES);
    expect(await userColumns(db)).toEqual(['created_at', 'email', 'id']);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261204160000_item_enrichments', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual(INITIAL_SCHEMA_TABLES);

    expect(await migrateDown(db)).toEqual([
      { migrationName: '20261204120000_initial_schema', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual([]);

    await migrateToLatest(db);
    expect(await tableNames(db)).toEqual(LATEST_TABLES);
  });
});
