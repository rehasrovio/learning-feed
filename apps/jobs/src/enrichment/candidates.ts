import type { Database } from '@learning-feed/db';
import { scoreCandidate, type RankingCandidate } from '@learning-feed/ranking';
import { itemSchema, sourceSchema, topicSchema, type Topic } from '@learning-feed/shared';
import type { Kysely } from 'kysely';

/**
 * Only items fetched in the last three days are considered. Freshness halves every two
 * days by default (LF-5), so older items rarely make a batch and are not worth a summary.
 */
export const CANDIDATE_WINDOW_HOURS = 72;
/** Most unenriched items read per user per run; lists are always bounded (AGENTS.md §9). */
export const CANDIDATE_POOL_MAX = 500;
/** Most topics read per user. The Onboarding screen asks for 3 to 5. */
export const USER_TOPICS_MAX = 200;

const MS_PER_HOUR = 3_600_000;

/** Why a stored row could not be used as a candidate; logged, never silently dropped. */
export interface UnusableRow {
  readonly itemId: string;
  readonly reason: string;
}

export interface CandidatePool {
  readonly topics: readonly Topic[];
  readonly candidates: readonly RankingCandidate[];
  readonly unusable: readonly UnusableRow[];
}

function describeIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ');
}

async function loadTopics(db: Kysely<Database>, userId: string): Promise<Topic[]> {
  const rows = await db
    .selectFrom('topics')
    .selectAll()
    .where('user_id', '=', userId)
    .orderBy('id')
    .limit(USER_TOPICS_MAX)
    .execute();
  return rows.map((row) =>
    topicSchema.parse({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      freshnessHalfLifeHours: row.freshness_half_life_hours,
      createdAt: row.created_at.toISOString(),
    }),
  );
}

async function loadSourceTopicIds(
  db: Kysely<Database>,
  userId: string,
  sourceIds: readonly string[],
): Promise<Map<string, string[]>> {
  const topicIds = new Map<string, string[]>();
  if (sourceIds.length === 0) return topicIds;
  const rows = await db
    .selectFrom('source_topics')
    .select(['source_id', 'topic_id'])
    .where('user_id', '=', userId)
    .where('source_id', 'in', [...sourceIds])
    .orderBy('source_id')
    .orderBy('topic_id')
    .execute();
  for (const row of rows) {
    topicIds.set(row.source_id, [...(topicIds.get(row.source_id) ?? []), row.topic_id]);
  }
  return topicIds;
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
    .select([
      'i.id',
      'i.user_id',
      'i.source_id',
      'i.dedupe_key',
      'i.kind',
      'i.url',
      'i.title',
      'i.author',
      'i.published_at',
      'i.fetched_at',
      'i.duration_seconds',
      'i.raw_payload_format',
      'i.raw_payload_body',
      's.type as source_type',
      's.name as source_name',
      's.url as source_url',
      's.weight as source_weight',
      's.muted as source_muted',
      's.created_at as source_created_at',
      's.updated_at as source_updated_at',
    ])
    .where('i.user_id', '=', userId)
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

  const candidates: RankingCandidate[] = [];
  const unusable: UnusableRow[] = [];
  for (const row of rows) {
    const item = itemSchema.safeParse({
      id: row.id,
      userId: row.user_id,
      sourceId: row.source_id,
      dedupeKey: row.dedupe_key,
      kind: row.kind,
      url: row.url,
      title: row.title,
      author: row.author,
      publishedAt: row.published_at?.toISOString() ?? null,
      fetchedAt: row.fetched_at.toISOString(),
      durationSeconds: row.duration_seconds,
      rawPayload: { format: row.raw_payload_format, body: row.raw_payload_body },
    });
    const source = sourceSchema.safeParse({
      id: row.source_id,
      userId: row.user_id,
      type: row.source_type,
      name: row.source_name,
      url: row.source_url,
      weight: row.source_weight,
      muted: row.source_muted,
      topicIds: topicIdsBySource.get(row.source_id) ?? [],
      createdAt: row.source_created_at.toISOString(),
      updatedAt: row.source_updated_at.toISOString(),
    });
    if (item.success && source.success) {
      candidates.push({ item: item.data, source: source.data, tags: [] });
    } else {
      const issues = [...(item.error?.issues ?? []), ...(source.error?.issues ?? [])];
      unusable.push({ itemId: row.id, reason: describeIssues(issues) });
    }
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
): RankingCandidate[] {
  return pool.candidates
    .map((candidate) => scoreCandidate(candidate, { topics: pool.topics, now }))
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.ageHours !== b.ageHours) return a.ageHours - b.ageHours;
      const aId = a.candidate.item.id;
      const bId = b.candidate.item.id;
      return aId === bId ? 0 : aId < bId ? -1 : 1;
    })
    .slice(0, Math.max(0, limit))
    .map((scored) => scored.candidate);
}
