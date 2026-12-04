import type { BatchCard, BatchSize, Id, Topic } from '@learning-feed/shared';
import type { RankingCandidate } from './candidate.js';
import { RankingInputError } from './errors.js';
import { reasonFor } from './reason.js';
import { referenceTimeMs, scoreCandidate, type ScoredCandidate } from './score.js';

/**
 * Smallest per-source cap, as a share of the batch: with many sources each may still fill
 * 30% of it, so a few sources with little to offer cannot leave the batch short.
 */
export const MIN_FAIR_SHARE_FRACTION = 0.3;

export interface FairShareInput {
  readonly size: BatchSize;
  /** Sources that have at least one candidate today (muted ones excluded). */
  readonly sourceCount: number;
}

/**
 * Most cards one source may take in a batch: an even split between the sources that have
 * something today, rounded up, but never less than 30% of the batch. One source alone
 * may fill the batch; with 2 sources a batch of 10 allows 5 each, with 3 allows 4, and
 * with 4 or more allows 3.
 */
export function fairShareCap({ size, sourceCount }: FairShareInput): number {
  const evenSplit = Math.ceil(size / Math.max(1, sourceCount));
  return Math.max(evenSplit, Math.ceil(size * MIN_FAIR_SHARE_FRACTION));
}

export interface SelectBatchInput {
  readonly candidates: readonly RankingCandidate[];
  /** All of the user's topics. */
  readonly topics: readonly Topic[];
  readonly size: BatchSize;
  /** The moment the batch is built for. Passed in so ranking never reads the clock. */
  readonly now: Date;
  /** Overrides the fair share (`fairShareCap`); a positive whole number. */
  readonly perSourceCap?: number;
}

/** A card of the new batch, plus what the build job stores and logs alongside it. */
export interface RankedCard extends BatchCard {
  /** The topic for the card's chip (see `scoreCandidate`), or `null` for none. */
  readonly topicId: Id | null;
  readonly score: number;
}

function assertConsistent(input: SelectBatchInput): void {
  const { candidates, topics, perSourceCap } = input;
  if (perSourceCap !== undefined && !(Number.isInteger(perSourceCap) && perSourceCap >= 1)) {
    throw new RankingInputError(
      `perSourceCap must be a positive whole number, got ${String(perSourceCap)}`,
    );
  }

  const userIds = new Set([
    ...candidates.flatMap(({ item, source }) => [item.userId, source.userId]),
    ...topics.map((topic) => topic.userId),
  ]);
  if (userIds.size > 1) {
    throw new RankingInputError('Candidates and topics must all belong to one user');
  }

  const itemIds = new Set<string>();
  for (const { item, source } of candidates) {
    if (item.sourceId !== source.id) {
      throw new RankingInputError(`Item ${item.id} does not come from source ${source.id}`);
    }
    if (itemIds.has(item.id)) {
      throw new RankingInputError(`Item ${item.id} is a candidate more than once`);
    }
    itemIds.add(item.id);
  }
}

/** Higher score first; equal scores go newest first, then by item id, so order is total. */
function compareScored(a: ScoredCandidate, b: ScoredCandidate): number {
  if (a.score !== b.score) {
    return b.score - a.score;
  }
  const newer = referenceTimeMs(b.candidate) - referenceTimeMs(a.candidate);
  if (newer !== 0) {
    return newer;
  }
  const aId = a.candidate.item.id;
  const bId = b.candidate.item.id;
  return aId === bId ? 0 : aId < bId ? -1 : 1;
}

/**
 * Picks one day's batch from the candidates: drops muted sources, scores the rest
 * (`scoreCandidate`), and takes them best first, skipping any source that already has
 * its fair share, until the batch is full or the candidates run out. The batch may be
 * shorter than `size` but never longer; it is never topped up later.
 *
 * Pure and deterministic: the same candidates, in any order, give the same cards.
 * Throws `RankingInputError` when the input mixes users or contradicts itself.
 */
export function selectBatch(input: SelectBatchInput): readonly RankedCard[] {
  assertConsistent(input);
  const { size, topics, now } = input;

  const eligible = input.candidates.filter(({ source }) => !source.muted);
  const cap =
    input.perSourceCap ??
    fairShareCap({ size, sourceCount: new Set(eligible.map(({ source }) => source.id)).size });

  const ranked = eligible
    .map((candidate) => scoreCandidate(candidate, { topics, now }))
    .sort(compareScored);

  const takenPerSource = new Map<string, number>();
  const chosen: ScoredCandidate[] = [];
  for (const scored of ranked) {
    if (chosen.length === size) {
      break;
    }
    const sourceId = scored.candidate.source.id;
    const taken = takenPerSource.get(sourceId) ?? 0;
    if (taken < cap) {
      takenPerSource.set(sourceId, taken + 1);
      chosen.push(scored);
    }
  }

  return chosen.map((scored, index) => ({
    position: index + 1,
    kind: scored.candidate.item.kind,
    itemId: scored.candidate.item.id,
    reason: reasonFor(scored),
    topicId: scored.chipTopic?.id ?? null,
    score: scored.score,
  }));
}
