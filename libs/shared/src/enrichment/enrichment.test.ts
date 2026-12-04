import { describe, expect, it } from 'vitest';
import { enrichmentFixtures } from '../fixtures/domain.js';
import {
  SUMMARY_MAX_CHARS,
  TAG_MAX_CHARS,
  TAGS_MAX,
  enrichmentSchema,
  tagSchema,
} from './enrichment.js';

const ai = enrichmentFixtures.aiSummary;
const extractive = enrichmentFixtures.extractiveFallback;

describe('enrichmentSchema', () => {
  it('accepts an AI summary that names its model', () => {
    expect(enrichmentSchema.parse(ai)).toEqual(ai);
  });

  it('accepts an extractive summary without a model', () => {
    expect(enrichmentSchema.parse(extractive)).toEqual(extractive);
  });

  it('rejects an AI summary without a model', () => {
    expect(enrichmentSchema.safeParse({ ...ai, model: null }).success).toBe(false);
  });

  it('rejects an extractive summary that claims a model', () => {
    expect(enrichmentSchema.safeParse({ ...extractive, model: 'example-model-1' }).success).toBe(
      false,
    );
  });

  it('rejects an unknown method', () => {
    expect(enrichmentSchema.safeParse({ ...ai, method: 'manual' }).success).toBe(false);
  });

  it('accepts a summary at the length limit and rejects a longer or blank one', () => {
    const summary = 's'.repeat(SUMMARY_MAX_CHARS);
    expect(enrichmentSchema.safeParse({ ...ai, summary }).success).toBe(true);
    expect(enrichmentSchema.safeParse({ ...ai, summary: `${summary}s` }).success).toBe(false);
    expect(enrichmentSchema.safeParse({ ...ai, summary: '  ' }).success).toBe(false);
  });

  it('accepts up to the tag limit and rejects more', () => {
    const tags = Array.from({ length: TAGS_MAX + 1 }, (_, index) => `tag${String(index)}`);
    expect(enrichmentSchema.safeParse({ ...ai, tags: tags.slice(0, TAGS_MAX) }).success).toBe(true);
    expect(enrichmentSchema.safeParse({ ...ai, tags }).success).toBe(false);
  });

  it('rejects the same tag twice, even when it differs only by case or spaces', () => {
    expect(enrichmentSchema.safeParse({ ...ai, tags: ['rust', ' Rust'] }).success).toBe(false);
  });
});

describe('tagSchema', () => {
  it('normalises case and surrounding spaces', () => {
    expect(tagSchema.parse('  Distributed Systems ')).toBe('distributed systems');
  });

  it.each(['c++', 'c#', 'node.js', 'event-sourcing', 'élan', 'k8s'])(
    'accepts the tag %s',
    (tag) => {
      expect(tagSchema.safeParse(tag).success).toBe(true);
    },
  );

  it.each(['', '   ', '#rust', '<script>', 'a/b'])('rejects the tag %j', (tag) => {
    expect(tagSchema.safeParse(tag).success).toBe(false);
  });

  it('accepts a tag at the length limit and rejects a longer one', () => {
    expect(tagSchema.safeParse('t'.repeat(TAG_MAX_CHARS)).success).toBe(true);
    expect(tagSchema.safeParse('t'.repeat(TAG_MAX_CHARS + 1)).success).toBe(false);
  });
});
