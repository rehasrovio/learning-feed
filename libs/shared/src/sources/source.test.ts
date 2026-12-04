import { describe, expect, it } from 'vitest';
import { withoutKey } from '../common/test-helpers.js';
import { fixtureId, sourceFixtures } from '../fixtures/domain.js';
import {
  SOURCE_NAME_MAX_CHARS,
  SOURCE_TOPICS_MAX,
  SOURCE_TYPES,
  SOURCE_WEIGHT_MAX,
  SOURCE_WEIGHT_MIN,
  sourceSchema,
} from './source.js';

const valid = sourceFixtures.engineeringBlog;

describe('sourceSchema', () => {
  it('accepts a valid source', () => {
    expect(sourceSchema.parse(valid)).toEqual(valid);
  });

  it.each(SOURCE_TYPES)('accepts the source type %s', (type) => {
    expect(sourceSchema.safeParse({ ...valid, type }).success).toBe(true);
  });

  it.each(['atom', 'linkedin', ''])('rejects the unknown source type %j', (type) => {
    expect(sourceSchema.safeParse({ ...valid, type }).success).toBe(false);
  });

  it.each([SOURCE_WEIGHT_MIN, 3, SOURCE_WEIGHT_MAX])('accepts the weight %i', (weight) => {
    expect(sourceSchema.safeParse({ ...valid, weight }).success).toBe(true);
  });

  it.each([SOURCE_WEIGHT_MIN - 1, SOURCE_WEIGHT_MAX + 1, 2.5, '3'])(
    'rejects the weight %j',
    (weight) => {
      expect(sourceSchema.safeParse({ ...valid, weight }).success).toBe(false);
    },
  );

  it('accepts a muted source and rejects a non-boolean muted flag', () => {
    expect(sourceSchema.safeParse({ ...valid, muted: true }).success).toBe(true);
    expect(sourceSchema.safeParse({ ...valid, muted: 'yes' }).success).toBe(false);
  });

  it('accepts up to the topic limit and rejects more', () => {
    const topicIds = Array.from({ length: SOURCE_TOPICS_MAX + 1 }, (_, index) =>
      fixtureId('topic', index + 1),
    );
    expect(
      sourceSchema.safeParse({ ...valid, topicIds: topicIds.slice(0, SOURCE_TOPICS_MAX) }).success,
    ).toBe(true);
    expect(sourceSchema.safeParse({ ...valid, topicIds }).success).toBe(false);
  });

  it('rejects a topic listed twice', () => {
    const topicId = fixtureId('topic', 1);
    expect(sourceSchema.safeParse({ ...valid, topicIds: [topicId, topicId] }).success).toBe(false);
  });

  it('rejects a name past the length limit and a blank one', () => {
    const name = 'n'.repeat(SOURCE_NAME_MAX_CHARS);
    expect(sourceSchema.safeParse({ ...valid, name }).success).toBe(true);
    expect(sourceSchema.safeParse({ ...valid, name: `${name}n` }).success).toBe(false);
    expect(sourceSchema.safeParse({ ...valid, name: ' ' }).success).toBe(false);
  });

  it('rejects a feed URL that is not http(s)', () => {
    expect(sourceSchema.safeParse({ ...valid, url: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('rejects a source without an owner', () => {
    expect(sourceSchema.safeParse(withoutKey(valid, 'userId')).success).toBe(false);
  });
});
