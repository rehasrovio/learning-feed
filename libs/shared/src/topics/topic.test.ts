import { describe, expect, it } from 'vitest';
import { withoutKey } from '../common/test-helpers.js';
import { topicFixtures } from '../fixtures/domain.js';
import {
  FRESHNESS_HALF_LIFE_HOURS_MAX,
  FRESHNESS_HALF_LIFE_HOURS_MIN,
  TOPIC_NAME_MAX_CHARS,
  topicSchema,
} from './topic.js';

const valid = topicFixtures.systemsDesign;

describe('topicSchema', () => {
  it('accepts a valid topic', () => {
    expect(topicSchema.parse(valid)).toEqual(valid);
  });

  it('trims the name', () => {
    expect(topicSchema.parse({ ...valid, name: '  Rust  ' }).name).toBe('Rust');
  });

  it.each([FRESHNESS_HALF_LIFE_HOURS_MIN, FRESHNESS_HALF_LIFE_HOURS_MAX])(
    'accepts the boundary half-life of %i hours',
    (freshnessHalfLifeHours) => {
      expect(topicSchema.safeParse({ ...valid, freshnessHalfLifeHours }).success).toBe(true);
    },
  );

  it.each([0, FRESHNESS_HALF_LIFE_HOURS_MAX + 1, 1.5, -24])(
    'rejects a half-life of %j hours',
    (freshnessHalfLifeHours) => {
      expect(topicSchema.safeParse({ ...valid, freshnessHalfLifeHours }).success).toBe(false);
    },
  );

  it('accepts a name at the length limit and rejects one past it or blank', () => {
    const name = 'n'.repeat(TOPIC_NAME_MAX_CHARS);
    expect(topicSchema.safeParse({ ...valid, name }).success).toBe(true);
    expect(topicSchema.safeParse({ ...valid, name: `${name}n` }).success).toBe(false);
    expect(topicSchema.safeParse({ ...valid, name: '   ' }).success).toBe(false);
  });

  it('rejects a topic without an owner', () => {
    expect(topicSchema.safeParse(withoutKey(valid, 'userId')).success).toBe(false);
  });
});
