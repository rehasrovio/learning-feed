import { newId, type Database, type ReferenceFailureReason } from '@learning-feed/db';
import { createHash } from 'node:crypto';
import type { Kysely } from 'kysely';
import { mapWithConcurrency } from '../common/map-with-concurrency.js';
import type { HttpClient } from '../http/http-client.js';
import { SourceFetchError } from '../http/source-fetch-error.js';
import type { Logger } from '../observability/logger.js';
import { readableText } from './readable-text.js';

/**
 * The collect-sources job (LF-38): reads each reference URL an editor gave for a backlog
 * item and stores the page's readable text as a `content_sources` row, so drafts and the
 * automated checks are grounded in what the source actually says.
 *
 * - A URL already stored (by any item) is linked without fetching it again.
 * - A failure is recorded on the reference with its reason and never stops the run.
 *   Failed references are tried again on later runs, up to `MAX_ATTEMPTS` in all.
 */

/** References fetched at once: polite to the sites, quick enough for a backlog. */
export const COLLECTION_CONCURRENCY = 4;
/** Most references handled in one run, so one run stays short. */
export const COLLECTION_RUN_LIMIT = 100;
/** Tries per reference before it is left failed for the editor to replace. */
export const MAX_ATTEMPTS = 3;
/** Wait before a failed reference is tried again. */
export const RETRY_AFTER_MS = 60 * 60 * 1000;

export interface SourceCollectionDependencies {
  readonly db: Kysely<Database>;
  readonly http: HttpClient;
  readonly logger: Logger;
  readonly now?: () => Date;
  readonly signal?: AbortSignal;
}

export interface SourceCollectionSummary {
  readonly collected: number;
  readonly reused: number;
  readonly failed: number;
  readonly cancelled: boolean;
}

interface Reference {
  readonly contentItemId: string;
  readonly url: string;
  readonly attempts: number;
}

type Outcome =
  | { readonly kind: 'collected' | 'reused'; readonly sourceId: string }
  | { readonly kind: 'failed'; readonly reason: ReferenceFailureReason };

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

async function dueReferences(db: Kysely<Database>, now: Date): Promise<Reference[]> {
  const retryBefore = new Date(now.getTime() - RETRY_AFTER_MS);
  const rows = await db
    .selectFrom('content_references')
    .select(['content_item_id', 'url', 'attempts'])
    .where((where) =>
      where.or([
        where('status', '=', 'pending'),
        where.and([
          where('status', '=', 'failed'),
          where('attempts', '<', MAX_ATTEMPTS),
          where('last_attempt_at', '<', retryBefore),
          where('failure_reason', '<>', 'not_html'),
        ]),
      ]),
    )
    .orderBy('created_at')
    .orderBy('position')
    .limit(COLLECTION_RUN_LIMIT)
    .execute();
  return rows.map((row) => ({
    contentItemId: row.content_item_id,
    url: row.url,
    attempts: row.attempts,
  }));
}

function failureReason(error: unknown): ReferenceFailureReason {
  if (!(error instanceof SourceFetchError)) return 'unexpected';
  return error.reason === 'invalid_feed' ? 'unexpected' : error.reason;
}

async function collect(
  reference: Reference,
  context: Required<SourceCollectionDependencies>,
): Promise<Outcome> {
  const { db, http, now, signal } = context;
  const existing = await db
    .selectFrom('content_sources')
    .select('id')
    .where('url', '=', reference.url)
    .executeTakeFirst();
  if (existing !== undefined) return { kind: 'reused', sourceId: existing.id };

  let body: string;
  try {
    body = await http.getText(reference.url, signal);
  } catch (error) {
    return { kind: 'failed', reason: failureReason(error) };
  }
  const readable = readableText(body);
  if (!readable.ok) return { kind: 'failed', reason: readable.reason };

  await db
    .insertInto('content_sources')
    .values({
      id: newId(),
      url: reference.url,
      title: readable.title ?? new URL(reference.url).hostname,
      publisher: new URL(reference.url).hostname,
      retrieved_at: now(),
      extracted_text: readable.text,
      text_sha256: sha256(readable.text),
    })
    .onConflict((conflict) => conflict.column('url').doNothing())
    .execute();
  const stored = await db
    .selectFrom('content_sources')
    .select('id')
    .where('url', '=', reference.url)
    .executeTakeFirstOrThrow();
  return { kind: 'collected', sourceId: stored.id };
}

async function record(
  db: Kysely<Database>,
  reference: Reference,
  outcome: Outcome,
  at: Date,
): Promise<void> {
  await db
    .updateTable('content_references')
    .set(
      outcome.kind === 'failed'
        ? {
            status: 'failed',
            failure_reason: outcome.reason,
            content_source_id: null,
            attempts: reference.attempts + 1,
            last_attempt_at: at,
          }
        : {
            status: 'collected',
            failure_reason: null,
            content_source_id: outcome.sourceId,
            attempts: reference.attempts + 1,
            last_attempt_at: at,
          },
    )
    .where('content_item_id', '=', reference.contentItemId)
    .where('url', '=', reference.url)
    .execute();
}

export async function runSourceCollection(
  dependencies: SourceCollectionDependencies,
): Promise<SourceCollectionSummary> {
  const context: Required<SourceCollectionDependencies> = {
    now: () => new Date(),
    signal: new AbortController().signal,
    ...dependencies,
  };
  const { db, logger, now, signal } = context;
  const counts = { collected: 0, reused: 0, failed: 0 };

  const references = await dueReferences(db, now());
  await mapWithConcurrency(references, COLLECTION_CONCURRENCY, async (reference) => {
    if (signal.aborted) return;
    const outcome = await collect(reference, context);
    // Shutdown cut the fetch short: not the reference's fault, so it stays as it was.
    if (outcome.kind === 'failed' && outcome.reason === 'cancelled') return;
    await record(db, reference, outcome, now());
    counts[outcome.kind] += 1;
    logger.log(outcome.kind === 'failed' ? 'warn' : 'info', `content.source_${outcome.kind}`, {
      contentItemId: reference.contentItemId,
      host: new URL(reference.url).hostname,
      ...(outcome.kind === 'failed' ? { reason: outcome.reason } : {}),
    });
  });

  const summary = { ...counts, cancelled: signal.aborted };
  logger.log('info', 'content.sources_finished', { ...summary, due: references.length });
  return summary;
}
