import type { Database } from '@learning-feed/db';
import { scoreCandidate } from '@learning-feed/ranking';
import type { Topic } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import {
  CANDIDATE_COLUMNS_WITH_PAYLOAD,
  loadSourceTopicIds,
  loadTopics,
  toEnrichmentCandidate,
  type EnrichmentCandidate,
  type SourceItemColumnsWithPayload,
  type UnusableRow,
} from '../candidates/candidate-records.js';

/**
 * Only items fetched in the last three days are considered. Freshness halves every two
 * days by default (LF-5), so older items rarely make a batch and are not worth a summary.
 */
export const CANDIDATE_WINDOW_HOURS = 72;
/** Most unenriched items read per user per run; lists are always bounded (AGENTS.md §9). */
export const CANDIDATE_POOL_MAX = 500;

const MS_PER_HOUR = 3_600_000;

export interface CandidatePool {
  readonly topics: readonly Topic[];
  readonly candidates: readonly EnrichmentCandidate[];
  readonly unusable: readonly UnusableRow[];
}

/**
 * Reads one user's items that could still be enriched: fetched within the window, from a
 * source that is not muted, and without an enrichment yet. Rows are checked against the
 * shared contracts on the way in; one that fails is reported in `unusable`.
 */
export async function loadCandidatePool(
  db: Kysely<Database>,
  userId: string,
  now: Date,
): Promise<CandidatePool> {
  const fetchedSince = new Date(now.getTime() - CANDIDATE_WINDOW_HOURS * MS_PER_HOUR);
  const rows = await db
    .selectFrom('items as i')
    .innerJoin('sources as s', (join) =>
      join.onRef('s.id', '=', 'i.source_id').onRef('s.user_id', '=', 'i.user_id'),
    )
    .leftJoin('item_enrichments as e', 'e.item_id', 'i.id')
    .select(CANDIDATE_COLUMNS_WITH_PAYLOAD)
    .where('i.user_id', '=', userId)
    .where('i.origin', '=', 'source')
    .$narrowType<SourceItemColumnsWithPayload>()
    .where('s.muted', '=', false)
    .where('i.fetched_at', '>=', fetchedSince)
    .where('e.item_id', 'is', null)
    .orderBy('i.fetched_at', 'desc')
    .orderBy('i.id')
    .limit(CANDIDATE_POOL_MAX)
    .execute();

  const topics = await loadTopics(db, userId);
  const topicIdsBySource = await loadSourceTopicIds(db, userId, [
    ...new Set(rows.map((row) => row.source_id)),
  ]);

  const candidates: EnrichmentCandidate[] = [];
  const unusable: UnusableRow[] = [];
  for (const row of rows) {
    const result = toEnrichmentCandidate(row, topicIdsBySource.get(row.source_id) ?? [], []);
    if (result.ok) candidates.push(result.candidate);
    else unusable.push(result.unusable);
  }
  return { topics, candidates, unusable };
}

/**
 * The candidates most likely to make a batch, best first, at most `limit` of them: a
 * cheap pre-rank with the batch's own score (`scoreCandidate` from libs/ranking: source
 * weight × topic match × freshness), before any item has tags. Ties go to the newer item,
 * then the smaller id, so the choice is stable. Pure.
 */
export function preRank(
  pool: Pick<CandidatePool, 'topics' | 'candidates'>,
  now: Date,
  limit: number,
): EnrichmentCandidate[] {
  return pool.candidates
    .map((candidate) => ({
      candidate,
      scored: scoreCandidate(candidate, { topics: pool.topics, now }),
    }))
    .sort((a, b) => {
      if (a.scored.score !== b.scored.score) return b.scored.score - a.scored.score;
      if (a.scored.ageHours !== b.scored.ageHours) return a.scored.ageHours - b.scored.ageHours;
      const aId = a.candidate.item.id;
      const bId = b.candidate.item.id;
      return aId === bId ? 0 : aId < bId ? -1 : 1;
    })
    .slice(0, Math.max(0, limit))
    .map(({ candidate }) => candidate);
}
