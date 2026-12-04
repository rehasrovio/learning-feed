import { sql, type Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateDown, migrateToLatest } from './migrator.js';
import { migrations } from './migrations/index.js';
import type { Database } from './schema.js';
import { createTestDatabase } from './testing/index.js';

const APPLICATION_TABLES = [
  'item_topics',
  'items',
  'source_fetches',
  'source_topics',
  'sources',
  'topics',
  'users',
];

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

    expect(steps).toEqual([{ migrationName: '20261204120000_initial_schema', direction: 'Up' }]);
    expect(await tableNames(db)).toEqual(APPLICATION_TABLES);
  });

  it('do nothing when rerun on an up-to-date database', async () => {
    db = await createTestDatabase();

    expect(await migrateToLatest(db)).toEqual([]);
    expect(await tableNames(db)).toEqual(APPLICATION_TABLES);
  });

  it('roll back down to an empty database and come back up again', async () => {
    db = await createTestDatabase();

    const downSteps = await migrateDown(db);
    expect(downSteps).toEqual([
      { migrationName: '20261204120000_initial_schema', direction: 'Down' },
    ]);
    expect(await tableNames(db)).toEqual([]);

    await migrateToLatest(db);
    expect(await tableNames(db)).toEqual(APPLICATION_TABLES);
  });
});
