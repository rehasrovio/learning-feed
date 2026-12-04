import type { Database, NewItemRow } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { mapWithConcurrency } from '../common/map-with-concurrency.js';
import { SourceFetchError } from '../http/source-fetch-error.js';
import type { Logger } from '../observability/logger.js';
import { listActiveSources } from '../sources/active-sources.js';
import type { FeedEntry, Fetchers, SourceToFetch } from './fetchers/fetcher.js';
import { recordFetch, storeNewItems, type FetchOutcome } from './ingestion-store.js';
import { prepareItems } from './prepare-items.js';

/** Sources fetched at once: enough to finish quickly, few enough to stay polite. */
export const SOURCE_CONCURRENCY = 4;
/**
 * Longest one source may take, retries included. Hacker News makes 31 requests, each with
 * its own 10-second timeout, five at a time; two minutes bounds even a slow day.
 */
export const SOURCE_DEADLINE_MS = 120_000;

export interface IngestionDependencies {
  readonly db: Kysely<Database>;
  readonly fetchers: Fetchers;
  readonly logger: Logger;
  readonly now?: () => Date;
  /** Aborted on shutdown: sources not yet started are skipped, running ones cancelled. */
  readonly signal?: AbortSignal;
  readonly sourceConcurrency?: number;
  readonly sourceDeadlineMs?: number;
}

export interface IngestionSummary {
  readonly sourcesSucceeded: number;
  readonly sourcesFailed: number;
  readonly itemsStored: number;
  readonly itemsRejected: number;
  /** True when shutdown stopped the run before every source was fetched. */
  readonly cancelled: boolean;
}

type SourceResult = FetchOutcome | { readonly status: 'skipped' };

interface RunContext {
  readonly db: Kysely<Database>;
  readonly fetchers: Fetchers;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly signal: AbortSignal;
  readonly sourceDeadlineMs: number;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Fetches one source; a failure here is about the source, so it becomes an outcome. */
async function fetchEntries(
  source: SourceToFetch,
  context: RunContext,
): Promise<FeedEntry[] | Extract<FetchOutcome, { status: 'failed' }>> {
  const deadline = AbortSignal.timeout(context.sourceDeadlineMs);
  try {
    return await context.fetchers[source.type](source, AbortSignal.any([context.signal, deadline]));
  } catch (error) {
    if (deadline.aborted && !context.signal.aborted) {
      return {
        status: 'failed',
        failureReason: 'timeout',
        failureMessage: `Source took longer than ${String(context.sourceDeadlineMs)} ms`,
      };
    }
    if (error instanceof SourceFetchError) {
      return { status: 'failed', failureReason: error.reason, failureMessage: error.message };
    }
    // Not a known source failure: most likely a defect. Recorded, and logged as an error.
    context.logger.log('error', 'ingestion.source_unexpected_error', {
      sourceId: source.id,
      userId: source.userId,
      error: error instanceof Error ? error.name : typeof error,
      message: describeError(error),
    });
    return { status: 'failed', failureReason: 'unexpected', failureMessage: describeError(error) };
  }
}

/**
 * Stores one source's prepared items. Validation should stop anything the database would
 * refuse, so a failure here is a defect or an outage: it is logged as an error and
 * recorded against this source, so one source's data cannot stop the others. If the
 * database itself is down, recording the fetch fails too and the run still fails.
 */
async function storeSourceItems(
  source: SourceToFetch,
  items: readonly NewItemRow[],
  context: RunContext,
): Promise<number | Extract<FetchOutcome, { status: 'failed' }>> {
  try {
    return await storeNewItems(context.db, items);
  } catch (error) {
    context.logger.log('error', 'ingestion.source_store_failed', {
      sourceId: source.id,
      userId: source.userId,
      error: error instanceof Error ? error.name : typeof error,
      message: describeError(error),
    });
    return {
      status: 'failed',
      failureReason: 'unexpected',
      failureMessage: `Storing items failed: ${describeError(error)}`,
    };
  }
}

/**
 * Fetches, validates and stores one source, then records the fetch. Problems with the
 * source (unreachable, slow, malformed, or data the database refuses) are recorded and do
 * not stop other sources; a database that cannot record the fetch fails the run.
 */
async function ingestSource(source: SourceToFetch, context: RunContext): Promise<SourceResult> {
  if (context.signal.aborted) return { status: 'skipped' };
  const startedAt = context.now();
  const fetched = await fetchEntries(source, context);

  let outcome: FetchOutcome;
  if (Array.isArray(fetched)) {
    const { items, rejected } = prepareItems(fetched, source, context.now());
    for (const entry of rejected) {
      context.logger.log('warn', 'ingestion.entry_rejected', {
        sourceId: source.id,
        userId: source.userId,
        entryId: entry.entryId,
        reason: entry.reason,
      });
    }
    const stored = await storeSourceItems(source, items, context);
    outcome =
      typeof stored === 'number'
        ? {
            status: 'succeeded',
            itemsSeen: fetched.length,
            itemsStored: stored,
            itemsRejected: rejected.length,
          }
        : stored;
  } else {
    outcome = fetched;
  }

  const finishedAt = context.now();
  await recordFetch(context.db, source, { startedAt, finishedAt }, outcome);
  const durationMs = finishedAt.getTime() - startedAt.getTime();
  if (outcome.status === 'succeeded') {
    context.logger.log('info', 'ingestion.source_fetched', {
      sourceId: source.id,
      userId: source.userId,
      sourceType: source.type,
      itemsSeen: outcome.itemsSeen,
      itemsStored: outcome.itemsStored,
      itemsRejected: outcome.itemsRejected,
      durationMs,
    });
  } else {
    context.logger.log('warn', 'ingestion.source_failed', {
      sourceId: source.id,
      userId: source.userId,
      sourceType: source.type,
      reason: outcome.failureReason,
      message: outcome.failureMessage,
      durationMs,
    });
  }
  return outcome;
}

/**
 * Fetches every active source once and stores what is new. Rerunnable at any time:
 * items already stored are skipped, and each run adds one fetch record per source.
 */
export async function runIngestion(dependencies: IngestionDependencies): Promise<IngestionSummary> {
  const context: RunContext = {
    db: dependencies.db,
    fetchers: dependencies.fetchers,
    logger: dependencies.logger,
    now: dependencies.now ?? (() => new Date()),
    signal: dependencies.signal ?? new AbortController().signal,
    sourceDeadlineMs: dependencies.sourceDeadlineMs ?? SOURCE_DEADLINE_MS,
  };
  const concurrency = dependencies.sourceConcurrency ?? SOURCE_CONCURRENCY;
  const totals = { sourcesSucceeded: 0, sourcesFailed: 0, itemsStored: 0, itemsRejected: 0 };
  let skipped = false;

  let afterId: string | null = null;
  do {
    const page = await listActiveSources(context.db, { afterId });
    const results = await mapWithConcurrency(page.sources, concurrency, (source) =>
      ingestSource(source, context),
    );
    for (const result of results) {
      if (result.status === 'succeeded') {
        totals.sourcesSucceeded += 1;
        totals.itemsStored += result.itemsStored;
        totals.itemsRejected += result.itemsRejected;
      } else if (result.status === 'failed') {
        totals.sourcesFailed += 1;
      } else {
        skipped = true;
      }
    }
    afterId = context.signal.aborted ? null : page.nextAfterId;
  } while (afterId !== null);

  const summary: IngestionSummary = { ...totals, cancelled: skipped || context.signal.aborted };
  context.logger.log(summary.sourcesFailed > 0 ? 'warn' : 'info', 'ingestion.run_finished', {
    ...summary,
  });
  return summary;
}
