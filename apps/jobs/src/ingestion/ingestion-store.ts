import {
  FETCH_FAILURE_MESSAGE_MAX_CHARS,
  newId,
  type Database,
  type FetchFailureReason,
  type NewItemRow,
} from '@learning-feed/db';
import type { Kysely } from 'kysely';
import type { SourceToFetch } from './fetchers/fetcher.js';

/** Rows per INSERT: batches writes (AGENTS.md §15) while keeping each statement small. */
const INSERT_BATCH_SIZE = 100;

/**
 * Stores the items that are new and returns how many were. An item whose dedupe key,
 * canonical URL or content hash the user already has is skipped by the database
 * (`ON CONFLICT DO NOTHING` covers every unique constraint), so rerunning a fetch, or two
 * runs overlapping, never stores anything twice.
 */
export async function storeNewItems(
  db: Kysely<Database>,
  items: readonly NewItemRow[],
): Promise<number> {
  let storedCount = 0;
  for (let start = 0; start < items.length; start += INSERT_BATCH_SIZE) {
    const batch = items.slice(start, start + INSERT_BATCH_SIZE);
    const stored = await db
      .insertInto('items')
      .values(batch)
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .execute();
    storedCount += stored.length;
  }
  return storedCount;
}

export type FetchOutcome =
  | {
      readonly status: 'succeeded';
      readonly itemsSeen: number;
      readonly itemsStored: number;
      readonly itemsRejected: number;
    }
  | {
      readonly status: 'failed';
      readonly failureReason: FetchFailureReason;
      readonly failureMessage: string;
    };

/** Records one fetch of one source, whether it worked or why it did not. */
export async function recordFetch(
  db: Kysely<Database>,
  source: SourceToFetch,
  times: { readonly startedAt: Date; readonly finishedAt: Date },
  outcome: FetchOutcome,
): Promise<void> {
  const counts =
    outcome.status === 'succeeded'
      ? {
          items_seen: outcome.itemsSeen,
          items_stored: outcome.itemsStored,
          items_rejected: outcome.itemsRejected,
        }
      : {};
  await db
    .insertInto('source_fetches')
    .values({
      id: newId(),
      user_id: source.userId,
      source_id: source.id,
      started_at: times.startedAt,
      finished_at: times.finishedAt,
      status: outcome.status,
      ...counts,
      failure_reason: outcome.status === 'failed' ? outcome.failureReason : null,
      failure_message:
        outcome.status === 'failed'
          ? outcome.failureMessage.slice(0, FETCH_FAILURE_MESSAGE_MAX_CHARS)
          : null,
    })
    .execute();
}
