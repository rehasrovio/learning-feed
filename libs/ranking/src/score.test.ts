import { FRESHNESS_HALF_LIFE_HOURS_DEFAULT, SOURCE_WEIGHT_MAX } from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { freshness, scoreCandidate, TOPIC_MATCH_FACTORS } from './score.js';
import {
  halfLifeHoursArb,
  hoursFromNow,
  makeItem,
  makeSource,
  makeTopic,
  NOW,
  publishedOffsetHoursArb,
  weightArb,
} from './test-arbitraries.js';

/** Relative tolerance for comparing floating-point scores. */
const RELATIVE_TOLERANCE = 1e-9;

describe('freshness', () => {
  it('is 1 for an item published right now', () => {
    expect(freshness({ ageHours: 0, halfLifeHours: 48 })).toBe(1);
  });

  it('is one half at exactly one half-life and one quarter at two', () => {
    expect(freshness({ ageHours: 48, halfLifeHours: 48 })).toBe(0.5);
    expect(freshness({ ageHours: 96, halfLifeHours: 48 })).toBe(0.25);
  });

  it('halves every half-life, from any age (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 24 * 30, noNaN: true }),
        halfLifeHoursArb,
        (ageHours, halfLifeHours) => {
          const now = freshness({ ageHours, halfLifeHours });
          const later = freshness({ ageHours: ageHours + halfLifeHours, halfLifeHours });
          if (now === 0) {
            return later === 0;
          }
          return Math.abs(later / now - 0.5) <= RELATIVE_TOLERANCE;
        },
      ),
    );
  });

  it('stays between 0 and 1 and never rises with age (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 24 * 365, noNaN: true }),
        fc.double({ min: 0, max: 24 * 365, noNaN: true }),
        halfLifeHoursArb,
        (a, b, halfLifeHours) => {
          const [younger, older] = a <= b ? [a, b] : [b, a];
          const fresh = freshness({ ageHours: younger, halfLifeHours });
          const stale = freshness({ ageHours: older, halfLifeHours });
          return fresh >= stale && fresh <= 1 && stale >= 0;
        },
      ),
    );
  });

  it('rejects a negative age and a non-positive half-life', () => {
    expect(() => freshness({ ageHours: -1, halfLifeHours: 48 })).toThrow(RangeError);
    expect(() => freshness({ ageHours: 1, halfLifeHours: 0 })).toThrow(RangeError);
  });
});

describe('scoreCandidate', () => {
  const topic = makeTopic(1, { name: 'Systems design', freshnessHalfLifeHours: 24 });

  it('multiplies source weight, topic match and freshness', () => {
    const source = makeSource(1, { weight: 4, topicIds: [topic.id] });
    const item = makeItem(1, source, { publishedAt: hoursFromNow(-24) });

    const scored = scoreCandidate({ item, source, tags: [] }, { topics: [topic], now: NOW });

    expect(scored.factors).toEqual({
      sourceWeight: 4,
      topicMatch: TOPIC_MATCH_FACTORS.source,
      freshness: 0.5,
    });
    expect(scored.score).toBe(4 * TOPIC_MATCH_FACTORS.source * 0.5);
    expect(scored.ageHours).toBe(24);
  });

  it('scores an item whose own tags name a topic above one only filed under it', () => {
    const source = makeSource(1, { topicIds: [topic.id] });
    const item = makeItem(1, source);

    const tagged = scoreCandidate(
      { item, source, tags: ['systems design'] },
      { topics: [topic], now: NOW },
    );
    const filed = scoreCandidate({ item, source, tags: [] }, { topics: [topic], now: NOW });

    expect(tagged.topicMatch).toBe('tag');
    expect(filed.topicMatch).toBe('source');
    expect(tagged.score).toBeGreaterThan(filed.score);
  });

  it('matches a tag to a topic name regardless of case and surrounding spaces', () => {
    const spaced = makeTopic(2, { name: '  Rust ' });
    const source = makeSource(1);
    const scored = scoreCandidate(
      { item: makeItem(1, source), source, tags: ['rust'] },
      { topics: [spaced], now: NOW },
    );
    expect(scored.topicMatch).toBe('tag');
    expect(scored.chipTopic?.id).toBe(spaced.id);
  });

  it('gives an item with no matching topic the lowest topic factor and the default half-life', () => {
    const source = makeSource(1);
    const item = makeItem(1, source, {
      publishedAt: hoursFromNow(-FRESHNESS_HALF_LIFE_HOURS_DEFAULT),
    });

    const scored = scoreCandidate(
      { item, source, tags: ['unrelated'] },
      { topics: [topic], now: NOW },
    );

    expect(scored.topicMatch).toBe('none');
    expect(scored.chipTopic).toBeNull();
    expect(scored.factors.topicMatch).toBe(TOPIC_MATCH_FACTORS.none);
    expect(scored.factors.freshness).toBe(0.5);
  });

  it('ignores a filed topic id that is not among the given topics', () => {
    const source = makeSource(1, { topicIds: [makeTopic(9).id] });
    const scored = scoreCandidate(
      { item: makeItem(1, source), source, tags: [] },
      { topics: [topic], now: NOW },
    );
    expect(scored.topicMatch).toBe('none');
  });

  it('uses the fetch time when the source gave no publication time', () => {
    const source = makeSource(1, { topicIds: [topic.id] });
    const item = makeItem(1, source, { publishedAt: null, fetchedAt: hoursFromNow(-48) });

    const scored = scoreCandidate({ item, source, tags: [] }, { topics: [topic], now: NOW });

    expect(scored.ageHours).toBe(48);
    expect(scored.factors.freshness).toBe(0.25);
  });

  it('treats an item dated in the future as published now, so clock skew earns no bonus', () => {
    const source = makeSource(1);
    const item = makeItem(1, source, { publishedAt: hoursFromNow(2) });

    const scored = scoreCandidate({ item, source, tags: [] }, { topics: [], now: NOW });

    expect(scored.ageHours).toBe(0);
    expect(scored.factors.freshness).toBe(1);
  });

  it('rejects an invalid clock', () => {
    const source = makeSource(1);
    expect(() =>
      scoreCandidate(
        { item: makeItem(1, source), source, tags: [] },
        { topics: [], now: new Date(Number.NaN) },
      ),
    ).toThrow(RangeError);
  });

  describe('chip topic when several topics match', () => {
    const first = makeTopic(1, { name: 'Zeta', freshnessHalfLifeHours: 10 });
    const second = makeTopic(2, { name: 'Alpha', freshnessHalfLifeHours: 500 });

    it('prefers a topic named by the item tags over one the source is only filed under', () => {
      const source = makeSource(1, { topicIds: [first.id] });
      const scored = scoreCandidate(
        { item: makeItem(1, source), source, tags: ['alpha'] },
        { topics: [first, second], now: NOW },
      );
      expect(scored.chipTopic?.id).toBe(second.id);
      expect(scored.halfLifeHours).toBe(500);
    });

    it('among filed topics, takes the one the source lists first', () => {
      const source = makeSource(1, { topicIds: [first.id, second.id] });
      const scored = scoreCandidate(
        { item: makeItem(1, source), source, tags: [] },
        { topics: [second, first], now: NOW },
      );
      expect(scored.chipTopic?.id).toBe(first.id);
      expect(scored.halfLifeHours).toBe(10);
    });

    it('among tag matches, takes the one the source lists first, then by name', () => {
      const third = makeTopic(3, { name: 'Beta' });
      const source = makeSource(1, { topicIds: [first.id] });
      const both = scoreCandidate(
        { item: makeItem(1, source), source, tags: ['beta', 'alpha', 'zeta'] },
        { topics: [third, second, first], now: NOW },
      );
      expect(both.chipTopic?.id).toBe(first.id);

      const unfiled = makeSource(2);
      const byName = scoreCandidate(
        { item: makeItem(2, unfiled), source: unfiled, tags: ['beta', 'alpha'] },
        { topics: [third, second], now: NOW },
      );
      expect(byName.chipTopic?.id).toBe(second.id);
    });
  });

  describe('properties', () => {
    const anyTopic = halfLifeHoursArb.map((freshnessHalfLifeHours) =>
      makeTopic(1, { freshnessHalfLifeHours }),
    );

    it('never lowers the score when the source weight rises', () => {
      fc.assert(
        fc.property(weightArb, weightArb, publishedOffsetHoursArb, anyTopic, (a, b, offset, t) => {
          const [low, high] = a <= b ? [a, b] : [b, a];
          const score = (weight: number): number => {
            const source = makeSource(1, { weight, topicIds: [t.id] });
            const item = makeItem(1, source, { publishedAt: hoursFromNow(offset) });
            return scoreCandidate({ item, source, tags: [] }, { topics: [t], now: NOW }).score;
          };
          const lowScore = score(low);
          const highScore = score(high);
          return low === high || lowScore === 0 ? highScore >= lowScore : highScore > lowScore;
        }),
      );
    });

    it('never ranks an older item above a newer one, all else equal', () => {
      fc.assert(
        fc.property(
          publishedOffsetHoursArb,
          publishedOffsetHoursArb,
          weightArb,
          anyTopic,
          (a, b, weight, t) => {
            const [older, newer] = a <= b ? [a, b] : [b, a];
            const source = makeSource(1, { weight, topicIds: [t.id] });
            const score = (offset: number): number =>
              scoreCandidate(
                {
                  item: makeItem(1, source, { publishedAt: hoursFromNow(offset) }),
                  source,
                  tags: [],
                },
                { topics: [t], now: NOW },
              ).score;
            return score(newer) >= score(older);
          },
        ),
      );
    });

    it('stays within 0 and the best possible score', () => {
      const best = SOURCE_WEIGHT_MAX * TOPIC_MATCH_FACTORS.tag;
      fc.assert(
        fc.property(
          weightArb,
          publishedOffsetHoursArb,
          anyTopic,
          fc.boolean(),
          (weight, offset, t, tagged) => {
            const source = makeSource(1, { weight, topicIds: [t.id] });
            const item = makeItem(1, source, { publishedAt: hoursFromNow(offset) });
            const tags = tagged ? [t.name.toLowerCase()] : [];
            const { score } = scoreCandidate({ item, source, tags }, { topics: [t], now: NOW });
            return score >= 0 && score <= best;
          },
        ),
      );
    });
  });
});
