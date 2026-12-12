import {
  migrateDown,
  migrateToLatest,
  MigrationFailedError,
  type Database,
  type MigrationStep,
} from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { parseArgs } from 'node:util';
import {
  ConfigError,
  loadConfig,
  loadEnrichmentConfig,
  loadGenerationConfig,
  type EnrichmentConfig,
  type GenerationConfig,
} from './config/config.js';
import type { DraftWriter } from './content/draft-writer.js';
import { contentReport, loadReportFacts } from './content/content-report.js';
import { autoApproveWaitingDrafts } from './content/draft-pipeline.js';
import {
  EXPORT_LIMIT_DEFAULT,
  EXPORT_LIMIT_MAX,
  runContentExport,
} from './content/run-content-export.js';
import { BacklogFileError, runBacklogImport } from './content/run-backlog-import.js';
import { runContentGeneration } from './content/run-content-generation.js';
import { runContentImport } from './content/run-content-import.js';
import { runBatchBuild } from './batches/run-batch-build.js';
import { runSourceCollection } from './content/run-source-collection.js';
import type { HttpClient } from './http/http-client.js';
import { runEnrichment } from './enrichment/run-enrichment.js';
import type { Summarizer } from './enrichment/summarizer.js';
import type { Fetchers } from './ingestion/fetchers/fetcher.js';
import { runIngestion } from './ingestion/run-ingestion.js';
import type { Logger } from './observability/logger.js';

/** What the jobs CLI can do: `node apps/jobs/dist/main.js <command>`. */
export const COMMANDS = [
  'migrate',
  'migrate:down',
  'ingest',
  'enrich',
  'build-batch',
  'collect-sources',
  'generate-content',
  'content-report',
  'content-export',
  'content-import',
  'content-backlog-import',
  'content-auto-approve',
] as const;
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
  /** The guarded HTTP client `collect-sources` reads reference pages with. */
  readonly createHttpClient: () => HttpClient;
  /** Builds the summarizer for `enrich`; production talks to Gemini, tests use a fake. */
  readonly createSummarizer: (config: EnrichmentConfig) => Summarizer;
  /** Builds the draft writer for `generate-content`; production talks to Gemini. */
  readonly createDraftWriter: (config: GenerationConfig) => DraftWriter;
  /** Aborted when the process is asked to stop (SIGTERM, SIGINT). */
  readonly signal: AbortSignal;
  /** The current time for `build-batch`; tests pass a fixed clock. */
  readonly now?: () => Date;
}

function isCommand(value: string | undefined): value is Command {
  return COMMANDS.some((command) => command === value);
}

/** Folder `content-export` writes to and `content-import` reads from, unless `--dir` says otherwise. */
export const CONTENT_WORK_DIRECTORY = 'content-work';

/** Options after the command; only `content-export` and `content-import` take any. */
interface CommandOptions {
  /** `--dir <folder>`: the export folder. */
  readonly directory: string;
  /** `--limit <n>`: most items `content-export` writes. */
  readonly limit: number;
  /** `--file <path>`: the backlog file; required by `content-backlog-import` only. */
  readonly file: string | null;
}

class UsageError extends Error {}

/** Reads `--dir` and `--limit`, refusing any option the command does not take. */
function parseCommandOptions(command: Command, args: readonly string[]): CommandOptions {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: { dir: { type: 'string' }, limit: { type: 'string' }, file: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const takesDirectory = command === 'content-export' || command === 'content-import';
  if (values.dir !== undefined && !takesDirectory) {
    throw new UsageError(`${command} does not take --dir`);
  }
  if (values.limit !== undefined && command !== 'content-export') {
    throw new UsageError(`${command} does not take --limit`);
  }
  if (values.file !== undefined && command !== 'content-backlog-import') {
    throw new UsageError(`${command} does not take --file`);
  }
  if (values.file === undefined && command === 'content-backlog-import') {
    throw new UsageError(`${command} needs --file <path>`);
  }
  const limit = values.limit === undefined ? EXPORT_LIMIT_DEFAULT : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > EXPORT_LIMIT_MAX) {
    throw new UsageError(`--limit must be a whole number from 1 to ${String(EXPORT_LIMIT_MAX)}`);
  }
  return { directory: values.dir ?? CONTENT_WORK_DIRECTORY, limit, file: values.file ?? null };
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
  { enrichment: enrichmentConfig, generation: generationConfig }: CommandConfig,
  options: CommandOptions,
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
    case 'enrich': {
      if (enrichmentConfig === null) {
        // runCli loads it for `enrich` before opening the database; this guards a refactor.
        throw new ConfigError(['GEMINI_API_KEY: not loaded']);
      }
      // A used-up quota or an unavailable model degrades the run but is not a failure;
      // a refused request (bad key, unknown model) throws and fails it.
      const summary = await runEnrichment({
        db,
        summarizer: dependencies.createSummarizer(enrichmentConfig),
        logger: dependencies.logger,
        signal: dependencies.signal,
      });
      return summary.cancelled ? EXIT_CODES.failure : EXIT_CODES.success;
    }
    case 'build-batch': {
      // A user whose build failed gets another try next hour, but the run is marked
      // failed so the red run is noticed.
      const summary = await runBatchBuild({
        db,
        logger: dependencies.logger,
        signal: dependencies.signal,
        ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      });
      return summary.cancelled || summary.failed > 0 ? EXIT_CODES.failure : EXIT_CODES.success;
    }
    case 'collect-sources': {
      // A broken reference is normal and recorded for the editor; only a cancelled run,
      // or one where every reference failed, is marked failed.
      const summary = await runSourceCollection({
        db,
        http: dependencies.createHttpClient(),
        logger: dependencies.logger,
        signal: dependencies.signal,
        ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      });
      const everyReferenceFailed =
        summary.failed > 0 && summary.collected === 0 && summary.reused === 0;
      return summary.cancelled || everyReferenceFailed ? EXIT_CODES.failure : EXIT_CODES.success;
    }
    case 'generate-content': {
      if (generationConfig === null) {
        // runCli loads it for `generate-content` before opening the database.
        throw new ConfigError(['GEMINI_API_KEY: not loaded']);
      }
      // A used-up quota or an outage leaves the rest for the next run; a refused request
      // (bad key, unknown model) throws and fails it.
      const summary = await runContentGeneration({
        db,
        writer: dependencies.createDraftWriter(generationConfig),
        logger: dependencies.logger,
        signal: dependencies.signal,
        ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      });
      return summary.cancelled ? EXIT_CODES.failure : EXIT_CODES.success;
    }
    case 'content-export': {
      await runContentExport({
        db,
        logger: dependencies.logger,
        directory: options.directory,
        limit: options.limit,
      });
      return EXIT_CODES.success;
    }
    case 'content-import': {
      // Quarantined and stale answers are normal and reported; a file that is not an
      // answer file at all, or a stopped run, marks the run failed.
      const summary = await runContentImport({
        db,
        logger: dependencies.logger,
        directory: options.directory,
        signal: dependencies.signal,
        ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      });
      return summary.cancelled || summary.unreadable > 0 ? EXIT_CODES.failure : EXIT_CODES.success;
    }
    case 'content-backlog-import': {
      // Duplicates are expected on a rerun; an invalid item or file marks the run failed.
      try {
        const summary = await runBacklogImport({
          db,
          logger: dependencies.logger,
          file: options.file ?? '',
        });
        return summary.invalid > 0 ? EXIT_CODES.failure : EXIT_CODES.success;
      } catch (error) {
        if (!(error instanceof BacklogFileError)) throw error;
        dependencies.logger.log('error', 'content.backlog_file_invalid', { reason: error.message });
        return EXIT_CODES.failure;
      }
    }
    case 'content-auto-approve': {
      const summary = await autoApproveWaitingDrafts(
        db,
        dependencies.logger,
        dependencies.now ?? (() => new Date()),
      );
      dependencies.logger.log('info', 'content.auto_approve_finished', { ...summary });
      return EXIT_CODES.success;
    }
    case 'content-report': {
      dependencies.logger.log('info', 'content.report', {
        ...contentReport(await loadReportFacts(db)),
      });
      return EXIT_CODES.success;
    }
  }
}

interface CommandConfig {
  readonly databaseUrl: string;
  /** Loaded for `enrich` only. */
  readonly enrichment: EnrichmentConfig | null;
  /** Loaded for `generate-content` only. */
  readonly generation: GenerationConfig | null;
}

/** Runs `load`, adding its issues to `issues` instead of throwing; `null` on failure. */
function collectIssues<T>(issues: string[], load: () => T): T | null {
  try {
    return load();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    issues.push(...error.issues);
    return null;
  }
}

/** Loads the configuration a command needs, reporting every problem at once. */
function loadCommandConfig(
  command: Command,
  environment: CliDependencies['environment'],
): CommandConfig {
  const issues: string[] = [];
  const jobs = collectIssues(issues, () => loadConfig(environment));
  const enrichment =
    command === 'enrich' ? collectIssues(issues, () => loadEnrichmentConfig(environment)) : null;
  const generation =
    command === 'generate-content'
      ? collectIssues(issues, () => loadGenerationConfig(environment))
      : null;
  if (issues.length > 0 || jobs === null) throw new ConfigError(issues);
  return { databaseUrl: jobs.databaseUrl, enrichment, generation };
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

  let options: CommandOptions;
  try {
    options = parseCommandOptions(command, args.slice(1));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    logger.log('error', 'jobs.usage_invalid', { command, message: error.message });
    return EXIT_CODES.usage;
  }

  let config: ReturnType<typeof loadCommandConfig>;
  try {
    config = loadCommandConfig(command, dependencies.environment);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    logger.log('error', 'jobs.config_invalid', { issues: error.issues.join('; ') });
    return EXIT_CODES.usage;
  }

  const db = dependencies.openDatabase(config.databaseUrl);
  try {
    logger.log('info', 'jobs.started', { command });
    return await runCommand(command, db, dependencies, config, options);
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
