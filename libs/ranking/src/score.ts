import { FRESHNESS_HALF_LIFE_HOURS_DEFAULT, type Topic } from '@learning-feed/shared';
import type { RankingCandidate } from './candidate.js';

const MS_PER_HOUR = 3_600_000;

/**
 * How well an item fits the user's topics, as a ranking multiplier:
 * - `tag`: the item's own enrichment tags name one of the user's topics, so the content
 *   itself is about it;
 * - `source`: only its source is filed under one of the user's topics;
 * - `none`: neither. Such items still rank, at half weight, because the user chose the
 *   source.
 * Starting values chosen for the MVP, to be tuned from save and skip rates.
 */
export const TOPIC_MATCH_FACTORS = { tag: 1.5, source: 1, none: 0.5 } as const;
export type TopicMatch = keyof typeof TOPIC_MATCH_FACTORS;

export interface FreshnessInput {
  readonly ageHours: number;
  readonly halfLifeHours: number;
}

/**
 * Exponential freshness decay, between 1 (just published) and 0:
 *
 *   freshness = 2 ^ (−ageHours / halfLifeHours)
 *
 * the standard half-life law N(t) = N₀ · 2^(−t / t½)
 * (https://en.wikipedia.org/wiki/Half-life), so an item's freshness halves every
 * `halfLifeHours`, whatever its age.
 */
export function freshness({ ageHours, halfLifeHours }: FreshnessInput): number {
  if (!(ageHours >= 0)) {
    throw new RangeError(`ageHours must be zero or more, got ${String(ageHours)}`);
  }
  if (!(halfLifeHours > 0)) {
    throw new RangeError(`halfLifeHours must be positive, got ${String(halfLifeHours)}`);
  }
  return 2 ** (-ageHours / halfLifeHours);
}

export interface ScoreContext {
  /** The user's topics. Topic ids on a source that are not in this list are ignored. */
  readonly topics: readonly Topic[];
  /** The moment the batch is built for. Passed in so ranking never reads the clock. */
  readonly now: Date;
}

export interface ScoredCandidate {
  readonly candidate: RankingCandidate;
  /** sourceWeight × topicMatch × freshness. Only meaningful relative to other scores. */
  readonly score: number;
  readonly factors: {
    readonly sourceWeight: number;
    readonly topicMatch: number;
    readonly freshness: number;
  };
  readonly topicMatch: TopicMatch;
  /** The topic shown on the card's chip, or `null` when no topic matches. */
  readonly chipTopic: Topic | null;
  /** Half-life used for freshness: the chip topic's, or the default when there is none. */
  readonly halfLifeHours: number;
  /** Hours since publication (or since fetching, when the source gave no date); never negative. */
  readonly ageHours: number;
}

interface TopicMatchResult {
  readonly topic: Topic;
  readonly byTag: boolean;
  /** Where the source lists this topic; `Infinity` when it is only matched by a tag. */
  readonly sourceRank: number;
}

function normaliseTopicName(name: string): string {
  return name.trim().toLowerCase();
}

/** Plain code-unit order, so the result never depends on the machine's locale. */
function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * Which topic a card shows on its chip when several match (and so whose half-life is
 * used), first rule that separates them wins:
 * 1. a topic named by the item's own tags beats one its source is merely filed under;
 * 2. then the topic the source lists first (the order the user filed it in);
 * 3. then topic name, then topic id, so the choice is always the same.
 */
function compareTopicMatches(a: TopicMatchResult, b: TopicMatchResult): number {
  if (a.byTag !== b.byTag) {
    return a.byTag ? -1 : 1;
  }
  if (a.sourceRank !== b.sourceRank) {
    return a.sourceRank < b.sourceRank ? -1 : 1;
  }
  return (
    compareText(normaliseTopicName(a.topic.name), normaliseTopicName(b.topic.name)) ||
    compareText(a.topic.id, b.topic.id)
  );
}

function matchTopics(
  candidate: RankingCandidate,
  topics: readonly Topic[],
): readonly TopicMatchResult[] {
  const tags = new Set(candidate.tags);
  return topics.flatMap((topic): TopicMatchResult[] => {
    const position = candidate.source.topicIds.indexOf(topic.id);
    const byTag = tags.has(normaliseTopicName(topic.name));
    if (!byTag && position === -1) {
      return [];
    }
    return [{ topic, byTag, sourceRank: position === -1 ? Infinity : position }];
  });
}

/** The time an item's age counts from: publication, or fetching when the source gave no date. */
export function referenceTimeMs(candidate: RankingCandidate): number {
  return Date.parse(candidate.item.publishedAt ?? candidate.item.fetchedAt);
}

/**
 * Scores one candidate as source weight × topic match × freshness decay. Pure: the same
 * input always gives the same score. An item dated in the future counts as published
 * now, so a skewed clock at the source earns no bonus.
 */
export function scoreCandidate(
  candidate: RankingCandidate,
  context: ScoreContext,
): ScoredCandidate {
  const nowMs = context.now.getTime();
  if (Number.isNaN(nowMs)) {
    throw new RangeError('now must be a valid date');
  }

  const [best] = [...matchTopics(candidate, context.topics)].sort(compareTopicMatches);
  const topicMatch: TopicMatch = best === undefined ? 'none' : best.byTag ? 'tag' : 'source';
  const halfLifeHours = best?.topic.freshnessHalfLifeHours ?? FRESHNESS_HALF_LIFE_HOURS_DEFAULT;
  const ageHours = Math.max(0, (nowMs - referenceTimeMs(candidate)) / MS_PER_HOUR);

  const factors = {
    sourceWeight: candidate.source.weight,
    topicMatch: TOPIC_MATCH_FACTORS[topicMatch],
    freshness: freshness({ ageHours, halfLifeHours }),
  };

  return {
    candidate,
    score: factors.sourceWeight * factors.topicMatch * factors.freshness,
    factors,
    topicMatch,
    chipTopic: best?.topic ?? null,
    halfLifeHours,
    ageHours,
  };
}
