import { describe, expect, it } from 'vitest';
import { withoutKey } from '../common/test-helpers.js';
import { sourcesApiFixtures } from '../fixtures/api.js';
import { fixtureId } from '../fixtures/domain.js';
import { SOURCE_WEIGHT_DEFAULT, SOURCE_WEIGHT_MAX, SOURCE_WEIGHT_MIN } from './source.js';
import {
  FETCH_ERROR_MAX_CHARS,
  createSourceRequestSchema,
  listSourcesQuerySchema,
  listSourcesResponseSchema,
  sourceViewSchema,
  updateSourceRequestSchema,
} from './sources-api.js';

const view = sourcesApiFixtures.listResponse.items[0];

describe('createSourceRequestSchema', () => {
  it('fills in the default weight and no topics when only a URL is sent', () => {
    expect(createSourceRequestSchema.parse({ url: 'https://blog.example.net/' })).toEqual({
      url: 'https://blog.example.net/',
      weight: SOURCE_WEIGHT_DEFAULT,
      topicIds: [],
    });
  });

  it('keeps every field the client sets', () => {
    expect(createSourceRequestSchema.parse(sourcesApiFixtures.createFull)).toEqual(
      sourcesApiFixtures.createFull,
    );
  });

  it.each([SOURCE_WEIGHT_MIN, SOURCE_WEIGHT_MAX])('accepts the boundary weight %i', (weight) => {
    expect(
      createSourceRequestSchema.safeParse({ url: 'https://example.com/', weight }).success,
    ).toBe(true);
  });

  it.each([SOURCE_WEIGHT_MIN - 1, SOURCE_WEIGHT_MAX + 1])('rejects the weight %i', (weight) => {
    expect(
      createSourceRequestSchema.safeParse({ url: 'https://example.com/', weight }).success,
    ).toBe(false);
  });

  it('rejects a body without a URL, with a bad URL, or with unknown fields', () => {
    expect(createSourceRequestSchema.safeParse({}).success).toBe(false);
    expect(createSourceRequestSchema.safeParse({ url: 'not a url' }).success).toBe(false);
    expect(
      createSourceRequestSchema.safeParse({ url: 'https://example.com/', type: 'rss' }).success,
    ).toBe(false);
  });
});

describe('updateSourceRequestSchema', () => {
  it.each([
    { muted: true },
    { weight: SOURCE_WEIGHT_MAX },
    { name: 'Renamed' },
    { topicIds: [] },
    { topicIds: [fixtureId('topic', 1)], weight: 2, muted: false },
  ])('accepts the change %j', (body) => {
    expect(updateSourceRequestSchema.safeParse(body).success).toBe(true);
  });

  it('rejects an empty change', () => {
    expect(updateSourceRequestSchema.safeParse({}).success).toBe(false);
  });

  it('rejects an out-of-range weight and fields that cannot be edited', () => {
    expect(updateSourceRequestSchema.safeParse({ weight: SOURCE_WEIGHT_MAX + 1 }).success).toBe(
      false,
    );
    expect(updateSourceRequestSchema.safeParse({ type: 'hn' }).success).toBe(false);
    expect(updateSourceRequestSchema.safeParse({ url: 'https://example.com/' }).success).toBe(
      false,
    );
  });
});

describe('sourceViewSchema', () => {
  it('accepts a source view with stats', () => {
    expect(sourceViewSchema.safeParse(view).success).toBe(true);
  });

  it.each(['itemsLast30Days', 'shownLast30Days', 'savedLast30Days', 'skippedLast30Days'])(
    'rejects a negative or fractional %s',
    (field) => {
      for (const count of [-1, 1.5]) {
        expect(
          sourceViewSchema.safeParse({ ...view, stats: { ...view?.stats, [field]: count } })
            .success,
        ).toBe(false);
      }
    },
  );

  it('requires the shown and skipped counts', () => {
    for (const field of ['shownLast30Days', 'skippedLast30Days']) {
      const stats = withoutKey(view?.stats ?? {}, field);
      expect(sourceViewSchema.safeParse({ ...view, stats }).success).toBe(false);
    }
  });

  it('still accepts a null saved count, meaning not tracked, as before', () => {
    expect(
      sourceViewSchema.safeParse({ ...view, stats: { ...view?.stats, savedLast30Days: null } })
        .success,
    ).toBe(true);
    expect(
      sourceViewSchema.safeParse({ ...view, stats: { ...view?.stats, savedLast30Days: -1 } })
        .success,
    ).toBe(false);
  });

  it('accepts a fetch error at the length limit and rejects a longer one', () => {
    const lastFetchError = 'e'.repeat(FETCH_ERROR_MAX_CHARS);
    expect(
      sourceViewSchema.safeParse({ ...view, stats: { ...view?.stats, lastFetchError } }).success,
    ).toBe(true);
    expect(
      sourceViewSchema.safeParse({
        ...view,
        stats: { ...view?.stats, lastFetchError: `${lastFetchError}e` },
      }).success,
    ).toBe(false);
  });

  it('leaves out the owner', () => {
    const parsed = sourceViewSchema.parse({ ...view, userId: fixtureId('user', 1) });
    expect(parsed).not.toHaveProperty('userId');
  });

  it('rejects a view without stats', () => {
    expect(sourceViewSchema.safeParse(withoutKey(view ?? {}, 'stats')).success).toBe(false);
  });
});

describe('listSourcesQuerySchema and listSourcesResponseSchema', () => {
  it('follows the shared pagination convention', () => {
    expect(listSourcesQuerySchema.parse({ limit: '5' })).toEqual({ limit: 5 });
    expect(listSourcesResponseSchema.safeParse(sourcesApiFixtures.listResponse).success).toBe(true);
    expect(
      listSourcesResponseSchema.safeParse({ items: sourcesApiFixtures.listResponse.items }).success,
    ).toBe(false);
  });
});
