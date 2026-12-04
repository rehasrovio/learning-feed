import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import type { SourceToFetch } from '../ingestion/fetchers/fetcher.js';

/** Sources read per query; lists are always paginated (AGENTS.md §9). */
export const ACTIVE_SOURCES_PAGE_SIZE = 100;

export interface ActiveSourcesPage {
  readonly sources: SourceToFetch[];
  /** Pass as `afterId` to read the next page; `null` when this was the last one. */
  readonly nextAfterId: string | null;
}

/**
 * One page of the sources to fetch, across every user: those not muted. A muted source
 * contributes nothing to new batches (LF-10), so fetching it would only cost requests.
 * Ordered by id, and paged by the last id seen, so a page is stable while rows are added.
 */
export async function listActiveSources(
  db: Kysely<Database>,
  { afterId, limit = ACTIVE_SOURCES_PAGE_SIZE }: { afterId: string | null; limit?: number },
): Promise<ActiveSourcesPage> {
  let query = db
    .selectFrom('sources')
    .select(['id', 'user_id', 'type', 'url'])
    .where('muted', '=', false)
    .orderBy('id')
    .limit(limit);
  if (afterId !== null) query = query.where('id', '>', afterId);

  const rows = await query.execute();
  const sources = rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    type: row.type,
    url: row.url,
  }));
  const last = sources.at(-1);
  return { sources, nextAfterId: sources.length === limit && last ? last.id : null };
}
