import type { Kysely } from 'kysely';
import { Migrator, type MigrationResult, type MigrationResultSet } from 'kysely/migration';
import { migrations } from './migrations/index.js';
import type { Database } from './schema.js';

/** What one migration run did, in order. Empty when there was nothing to do. */
export interface MigrationStep {
  readonly migrationName: string;
  readonly direction: 'Up' | 'Down';
}

/** Raised when a migration fails. Kysely has rolled that migration's transaction back. */
export class MigrationFailedError extends Error {
  constructor(
    readonly failedMigration: string | undefined,
    options: { cause: unknown },
  ) {
    super(`Migration ${failedMigration ?? '(unknown)'} failed`, options);
    this.name = 'MigrationFailedError';
  }
}

function createMigrator(db: Kysely<Database>): Migrator {
  return new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(migrations) },
  });
}

function toSteps({ error, results = [] }: MigrationResultSet): MigrationStep[] {
  if (error !== undefined) {
    const failed = results.find((result: MigrationResult) => result.status === 'Error');
    throw new MigrationFailedError(failed?.migrationName, { cause: error });
  }
  return results.map(({ migrationName, direction }) => ({ migrationName, direction }));
}

/**
 * Applies every migration not yet applied, each in its own transaction. Safe to rerun:
 * with nothing pending it does nothing. Throws `MigrationFailedError` on failure.
 */
export async function migrateToLatest(db: Kysely<Database>): Promise<MigrationStep[]> {
  return toSteps(await createMigrator(db).migrateToLatest());
}

/** Reverts the most recently applied migration, the one-step rollback. */
export async function migrateDown(db: Kysely<Database>): Promise<MigrationStep[]> {
  return toSteps(await createMigrator(db).migrateDown());
}
