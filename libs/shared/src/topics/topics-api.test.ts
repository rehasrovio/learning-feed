import { describe, expect, it } from 'vitest';
import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX } from '../common/pagination.js';
import { topicsApiFixtures } from '../fixtures/api.js';
import {
  FRESHNESS_HALF_LIFE_HOURS_DEFAULT,
  FRESHNESS_HALF_LIFE_HOURS_MAX,
  FRESHNESS_HALF_LIFE_HOURS_MIN,
  TOPIC_NAME_MAX_CHARS,
} from './topic.js';
import {
  createTopicRequestSchema,
  listTopicsQuerySchema,
  listTopicsResponseSchema,
  topicViewSchema,
  updateTopicRequestSchema,
} from './topics-api.js';

const view = topicViewFixture();

function topicViewFixture() {
  const [first] = topicsApiFixtures.listResponse.items;
  if (first === undefined) throw new Error('The topics list fixture is empty');
  return first;
}

describe('topicViewSchema', () => {
  it('accepts a topic as the API returns it', () => {
    expect(topicViewSchema.parse(view)).toEqual(view);
  });

  it('accepts a creation time with milliseconds, as the database returns it', () => {
    expect(
      topicViewSchema.safeParse({ ...view, createdAt: '2026-12-04T07:30:00.123Z' }).success,
    ).toBe(true);
  });

  it('leaves the owner out: the session implies it', () => {
    expect(Object.keys(topicViewSchema.shape)).not.toContain('userId');
  });
});

describe('listTopicsQuerySchema', () => {
  it('follows the shared pagination convention', () => {
    expect(listTopicsQuerySchema.parse({})).toEqual({ limit: PAGE_LIMIT_DEFAULT });
    expect(listTopicsQuerySchema.safeParse({ limit: String(PAGE_LIMIT_MAX + 1) }).success).toBe(
      false,
    );
  });
});

describe('listTopicsResponseSchema', () => {
  it('accepts a last page and a page with a next cursor', () => {
    expect(listTopicsResponseSchema.safeParse(topicsApiFixtures.listResponse).success).toBe(true);
    expect(
      listTopicsResponseSchema.safeParse({ ...topicsApiFixtures.listResponse, nextCursor: 'abc' })
        .success,
    ).toBe(true);
  });
});

describe('createTopicRequestSchema', () => {
  it('fills in the default half-life when only a name is sent, and trims the name', () => {
    expect(createTopicRequestSchema.parse({ name: '  Rust  ' })).toEqual({
      name: 'Rust',
      freshnessHalfLifeHours: FRESHNESS_HALF_LIFE_HOURS_DEFAULT,
    });
  });

  it('keeps a half-life the client sets', () => {
    expect(createTopicRequestSchema.parse(topicsApiFixtures.createFull)).toEqual(
      topicsApiFixtures.createFull,
    );
  });

  it.each([FRESHNESS_HALF_LIFE_HOURS_MIN, FRESHNESS_HALF_LIFE_HOURS_MAX])(
    'accepts the boundary half-life of %i hours',
    (freshnessHalfLifeHours) => {
      expect(
        createTopicRequestSchema.safeParse({ name: 'Rust', freshnessHalfLifeHours }).success,
      ).toBe(true);
    },
  );

  it.each([0, FRESHNESS_HALF_LIFE_HOURS_MAX + 1, 1.5, '48'])(
    'rejects a half-life of %j',
    (freshnessHalfLifeHours) => {
      expect(
        createTopicRequestSchema.safeParse({ name: 'Rust', freshnessHalfLifeHours }).success,
      ).toBe(false);
    },
  );

  it('rejects a missing, blank or too long name', () => {
    expect(createTopicRequestSchema.safeParse({}).success).toBe(false);
    expect(createTopicRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(
      createTopicRequestSchema.safeParse({ name: 'n'.repeat(TOPIC_NAME_MAX_CHARS + 1) }).success,
    ).toBe(false);
  });

  it('rejects unknown fields, including an owner', () => {
    expect(createTopicRequestSchema.safeParse({ name: 'Rust', userId: view.id }).success).toBe(
      false,
    );
  });
});

describe('updateTopicRequestSchema', () => {
  it('accepts a new name, trimmed', () => {
    expect(updateTopicRequestSchema.parse({ name: ' Distributed systems ' })).toEqual({
      name: 'Distributed systems',
    });
  });

  it('rejects an empty body, a blank name and unknown fields', () => {
    expect(updateTopicRequestSchema.safeParse({}).success).toBe(false);
    expect(updateTopicRequestSchema.safeParse({ name: '' }).success).toBe(false);
    expect(updateTopicRequestSchema.safeParse({ name: 'Rust', id: view.id }).success).toBe(false);
  });
});
