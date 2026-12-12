import {
  DIFFICULTIES,
  type ContentType,
  type Difficulty,
  type SubjectSlug,
} from '@learning-feed/shared';

/**
 * Choosing library content for a user's daily batch (LF-45). Pure: the batch build loads
 * the candidates and stores the result.
 */

/** At most this many lessons a day: a lesson takes minutes, a card seconds. */
export const LESSONS_PER_BATCH_MAX = 1;

/** Published content in a followed subject that the user has never been served. */
export interface LibraryCandidate {
  readonly contentItemId: string;
  /** The published version to serve. */
  readonly versionId: string;
  readonly type: ContentType;
  readonly subject: SubjectSlug;
  readonly difficulty: Difficulty;
  readonly title: string;
  /** When the current version was published (oldest first within a subject). */
  readonly publishedAt: Date;
  /** Content this one builds on (`content_relationships` of kind `prerequisite`). */
  readonly prerequisiteIds: readonly string[];
}

export interface SelectLibraryInput {
  readonly candidates: readonly LibraryCandidate[];
  /** How many to pick at most. */
  readonly count: number;
}

const DIFFICULTY_RANK = new Map(DIFFICULTIES.map((difficulty, index) => [difficulty, index]));

/** Easier first, then the longest-published, then by id so the order is total. */
function byReadingOrder(a: LibraryCandidate, b: LibraryCandidate): number {
  return (
    (DIFFICULTY_RANK.get(a.difficulty) ?? 0) - (DIFFICULTY_RANK.get(b.difficulty) ?? 0) ||
    a.publishedAt.getTime() - b.publishedAt.getTime() ||
    a.contentItemId.localeCompare(b.contentItemId)
  );
}

/**
 * Picks up to `count` candidates, in the order they should be read:
 *
 * - subjects take turns, so one subject never fills the batch while another waits;
 * - within a subject, easier content first, then the longest-published;
 * - content waits while a prerequisite of it is still unserved (a candidate not picked
 *   earlier in this batch), so prerequisites always come first;
 * - at most `LESSONS_PER_BATCH_MAX` lessons.
 *
 * Deterministic for the same input.
 */
export function selectLibraryCards({ candidates, count }: SelectLibraryInput): LibraryCandidate[] {
  const unserved = new Set(candidates.map((candidate) => candidate.contentItemId));
  const queues = new Map<SubjectSlug, LibraryCandidate[]>();
  for (const candidate of [...candidates].sort(byReadingOrder)) {
    queues.set(candidate.subject, [...(queues.get(candidate.subject) ?? []), candidate]);
  }
  const subjects = [...queues.keys()].sort();

  const picked: LibraryCandidate[] = [];
  let lessons = 0;
  const isReady = (candidate: LibraryCandidate) =>
    candidate.prerequisiteIds.every((id) => !unserved.has(id)) &&
    (candidate.type !== 'lesson' || lessons < LESSONS_PER_BATCH_MAX);

  let progress = true;
  while (picked.length < count && progress) {
    progress = false;
    for (const subject of subjects) {
      if (picked.length >= count) break;
      const queue = queues.get(subject) ?? [];
      const index = queue.findIndex(isReady);
      if (index === -1) continue;
      const [next] = queue.splice(index, 1);
      if (next === undefined) continue;
      picked.push(next);
      unserved.delete(next.contentItemId);
      if (next.type === 'lesson') lessons += 1;
      progress = true;
    }
  }
  return picked;
}
