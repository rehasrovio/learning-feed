import {
  migrateDown,
  migrateToLatest,
  MigrationFailedError,
  type Database,
  type MigrationStep,
} from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { ConfigError, loadConfig } from './config/config.js';
import type { Fetchers } from './ingestion/fetchers/fetcher.js';
import { runIngestion } from './ingestion/run-ingestion.js';
import type { Logger } from './observability/logger.js';

/** What the jobs CLI can do: `node apps/jobs/dist/main.js <command>`. */
export const COMMANDS = ['migrate', 'migrate:down', 'ingest'] as const;
export type Command = (typeof COMMANDS)[number];

/** Process exit codes. A failed run turns the GitHub Actions job red. */
export const EXIT_CODES = { success: 0, failure: 1, usage: 2 } as const;
export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export interface CliDependencies {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly logger: Logger;
  /** Opens the database; production connects to Neon, tests to PGlite. */
  readonly openDatabase: (databaseUrl: string) => Kysely<Database>;
  readonly createFetchers: () => Fetchers;
  /** Aborted when the process is asked to stop (SIGTERM, SIGINT). */
  readonly signal: AbortSignal;
}

function isCommand(value: string | undefined): value is Command {
  return COMMANDS.some((command) => command === value);
}

function logMigrationSteps(logger: Logger, steps: readonly MigrationStep[]): void {
  logger.log('info', 'migrations.finished', {
    count: steps.length,
    migrations: steps.map((step) => `${step.direction} ${step.migrationName}`).join(', '),
  });
}

async function runCommand(
  command: Command,
  db: Kysely<Database>,
  dependencies: CliDependencies,
): Promise<ExitCode> {
  switch (command) {
    case 'migrate':
      logMigrationSteps(dependencies.logger, await migrateToLatest(db));
      return EXIT_CODES.success;
    case 'migrate:down':
      logMigrationSteps(dependencies.logger, await migrateDown(db));
      return EXIT_CODES.success;
    case 'ingest': {
      const summary = await runIngestion({
        db,
        fetchers: dependencies.createFetchers(),
        logger: dependencies.logger,
        signal: dependencies.signal,
      });
      // Some broken feeds are normal and already recorded. Every source failing points
      // at something bigger (the network, a bug), so the run is marked failed.
      const everySourceFailed = summary.sourcesFailed > 0 && summary.sourcesSucceeded === 0;
      return summary.cancelled || everySourceFailed ? EXIT_CODES.failure : EXIT_CODES.success;
    }
  }
}

/**
 * Runs one jobs command and returns the exit code. Every failure is logged here, in one
 * place, as a structured line; nothing is thrown to the caller.
 */
export async function runCli(
  args: readonly string[],
  dependencies: CliDependencies,
): Promise<ExitCode> {
  const { logger } = dependencies;
  const command = args[0];
  if (!isCommand(command)) {
    logger.log('error', 'jobs.unknown_command', { command, expected: COMMANDS.join(' | ') });
    return EXIT_CODES.usage;
  }

  let databaseUrl: string;
  try {
    databaseUrl = loadConfig(dependencies.environment).databaseUrl;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    logger.log('error', 'jobs.config_invalid', { issues: error.issues.join('; ') });
    return EXIT_CODES.usage;
  }

  const db = dependencies.openDatabase(databaseUrl);
  try {
    logger.log('info', 'jobs.started', { command });
    return await runCommand(command, db, dependencies);
  } catch (error) {
    logger.log('error', 'jobs.failed', {
      command,
      error: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
      failedMigration: error instanceof MigrationFailedError ? error.failedMigration : undefined,
      cause:
        error instanceof MigrationFailedError && error.cause instanceof Error
          ? error.cause.message
          : undefined,
    });
    return EXIT_CODES.failure;
  } finally {
    await db.destroy();
  }
}
