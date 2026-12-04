import {
  BATCH_SIZES,
  FRESHNESS_HALF_LIFE_HOURS_MAX,
  FRESHNESS_HALF_LIFE_HOURS_MIN,
  SOURCE_WEIGHT_MAX,
  SOURCE_WEIGHT_MIN,
  type BatchSize,
  type Item,
  type Source,
  type Topic,
} from '@learning-feed/shared';
import { fixtureId, fixtureNow, fixtureUserId } from '@learning-feed/shared/fixtures';
import fc from 'fast-check';
import type { RankingCandidate } from './candidate.js';

/**
 * fast-check generators for the property tests. Test-only: nothing in `index.ts` exports
 * them. Ids come from the index so they are unique without retries.
 */

export const NOW = new Date(fixtureNow);

const HOUR_MS = 3_600_000;

/** Publication times from 60 days before `NOW` to 2 hours after it (clock skew). */
const PUBLISHED_OFFSET_HOURS_MIN = -24 * 60;
const PUBLISHED_OFFSET_HOURS_MAX = 2;

export function hoursFromNow(hours: number): string {
  return new Date(NOW.getTime() + hours * HOUR_MS).toISOString();
}

export function makeTopic(n: number, overrides: Partial<Topic> = {}): Topic {
  return {
    id: fixtureId('topic', n),
    userId: fixtureUserId,
    name: `Topic ${String(n)}`,
    freshnessHalfLifeHours: 48,
    createdAt: '2026-11-01T09:00:00Z',
    ...overrides,
  };
}

export function makeSource(n: number, overrides: Partial<Source> = {}): Source {
  return {
    id: fixtureId('source', n),
    userId: fixtureUserId,
    type: 'rss',
    name: `Source ${String(n)}`,
    url: `https://example.com/${String(n)}/feed.xml`,
    weight: 3,
    muted: false,
    topicIds: [],
    createdAt: '2026-11-01T09:00:00Z',
    updatedAt: '2026-11-01T09:00:00Z',
    ...overrides,
  };
}

export function makeItem(n: number, source: Source, overrides: Partial<Item> = {}): Item {
  return {
    id: fixtureId('item', n),
    userId: source.userId,
    sourceId: source.id,
    dedupeKey: `rss:https://example.com/items/${String(n)}`,
    kind: 'article',
    url: `https://example.com/items/${String(n)}`,
    title: `Item ${String(n)}`,
    author: null,
    publishedAt: hoursFromNow(-1),
    fetchedAt: hoursFromNow(-1),
    durationSeconds: null,
    rawPayload: { format: 'xml', body: '<item/>' },
    ...overrides,
  };
}

export const weightArb = fc.integer({ min: SOURCE_WEIGHT_MIN, max: SOURCE_WEIGHT_MAX });

export const halfLifeHoursArb = fc.integer({
  min: FRESHNESS_HALF_LIFE_HOURS_MIN,
  max: FRESHNESS_HALF_LIFE_HOURS_MAX,
});

export const batchSizeArb: fc.Arbitrary<BatchSize> = fc.constantFrom(...BATCH_SIZES);

/** Hours relative to `NOW`; negative is the past. Whole minutes keep timestamps exact. */
export const publishedOffsetHoursArb = fc
  .integer({ min: PUBLISHED_OFFSET_HOURS_MIN * 60, max: PUBLISHED_OFFSET_HOURS_MAX * 60 })
  .map((minutes) => minutes / 60);

/** `true` about `percent` times in a hundred. */
function chance(percent: number): fc.Arbitrary<boolean> {
  return fc.integer({ min: 0, max: 99 }).map((roll) => roll < percent);
}

/** Everything `selectBatch` needs: one user's topics and a pool of candidates. */
export interface RankingWorld {
  topics: Topic[];
  candidates: RankingCandidate[];
}

const TOPICS_MAX = 4;
const SOURCES_MAX = 8;
const ITEMS_MAX = 80;

export const worldArb: fc.Arbitrary<RankingWorld> = fc
  .record({
    topicHalfLives: fc.array(halfLifeHoursArb, { maxLength: TOPICS_MAX }),
    sourceSpecs: fc.array(
      fc.record({
        weight: weightArb,
        muted: chance(15),
        topicPicks: fc.array(fc.nat({ max: TOPICS_MAX - 1 }), { maxLength: TOPICS_MAX }),
      }),
      { minLength: 1, maxLength: SOURCES_MAX },
    ),
    itemSpecs: fc.array(
      fc.record({
        sourcePick: fc.nat({ max: SOURCES_MAX - 1 }),
        offsetHours: publishedOffsetHoursArb,
        hasPublishedAt: chance(90),
        tagPicks: fc.array(fc.nat({ max: TOPICS_MAX - 1 }), { maxLength: 2 }),
      }),
      { maxLength: ITEMS_MAX },
    ),
  })
  .map(({ topicHalfLives, sourceSpecs, itemSpecs }) => {
    const topics = topicHalfLives.map((freshnessHalfLifeHours, index) =>
      makeTopic(index + 1, { freshnessHalfLifeHours }),
    );
    const sources = sourceSpecs.map((spec, index) =>
      makeSource(index + 1, {
        weight: spec.weight,
        muted: spec.muted,
        topicIds: [...new Set(spec.topicPicks.flatMap((pick) => topics[pick]?.id ?? []))],
      }),
    );
    const candidates = itemSpecs.flatMap((spec, index): RankingCandidate[] => {
      const source = sources[spec.sourcePick % sources.length];
      if (source === undefined) {
        return [];
      }
      const time = hoursFromNow(spec.offsetHours);
      const item = makeItem(index + 1, source, {
        publishedAt: spec.hasPublishedAt ? time : null,
        fetchedAt: spec.hasPublishedAt ? hoursFromNow(-1) : time,
      });
      const tags = [
        ...new Set(spec.tagPicks.flatMap((pick) => topics[pick]?.name.toLowerCase() ?? [])),
      ];
      return [{ item, source, tags }];
    });
    return { topics, candidates };
  });
