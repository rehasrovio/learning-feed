import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { apiErrorResponseSchema } from '../api/api-error.js';
import { batchSchema } from '../batches/batch.js';
import { todayResponseSchema } from '../batches/today-api.js';
import { enrichmentSchema } from '../enrichment/enrichment.js';
import { interactionSchema } from '../interactions/interaction.js';
import {
  recordInteractionsRequestSchema,
  recordInteractionsResponseSchema,
} from '../interactions/interactions-api.js';
import { itemSchema } from '../items/item.js';
import { sourceSchema } from '../sources/source.js';
import {
  createSourceRequestSchema,
  listSourcesResponseSchema,
  updateSourceRequestSchema,
} from '../sources/sources-api.js';
import { topicSchema } from '../topics/topic.js';
import {
  createTopicRequestSchema,
  listTopicsResponseSchema,
  updateTopicRequestSchema,
} from '../topics/topics-api.js';
import * as fixtures from './index.js';

/** Each named fixture group and the schema every member must satisfy. */
const groups: [string, Record<string, unknown>, z.ZodType][] = [
  ['topicFixtures', fixtures.topicFixtures, topicSchema],
  ['sourceFixtures', fixtures.sourceFixtures, sourceSchema],
  ['itemFixtures', fixtures.itemFixtures, itemSchema],
  ['enrichmentFixtures', fixtures.enrichmentFixtures, enrichmentSchema],
  ['batchFixtures', fixtures.batchFixtures, batchSchema],
  ['interactionFixtures', fixtures.interactionFixtures, interactionSchema],
  ['todayResponseFixtures', fixtures.todayResponseFixtures, todayResponseSchema],
  ['apiErrorFixtures', fixtures.apiErrorFixtures, apiErrorResponseSchema],
];

const singles: [string, unknown, z.ZodType][] = [
  [
    'sourcesApiFixtures.listResponse',
    fixtures.sourcesApiFixtures.listResponse,
    listSourcesResponseSchema,
  ],
  [
    'sourcesApiFixtures.createMinimal',
    fixtures.sourcesApiFixtures.createMinimal,
    createSourceRequestSchema,
  ],
  [
    'sourcesApiFixtures.createFull',
    fixtures.sourcesApiFixtures.createFull,
    createSourceRequestSchema,
  ],
  [
    'sourcesApiFixtures.muteRequest',
    fixtures.sourcesApiFixtures.muteRequest,
    updateSourceRequestSchema,
  ],
  [
    'sourcesApiFixtures.reweightRequest',
    fixtures.sourcesApiFixtures.reweightRequest,
    updateSourceRequestSchema,
  ],
  [
    'topicsApiFixtures.listResponse',
    fixtures.topicsApiFixtures.listResponse,
    listTopicsResponseSchema,
  ],
  [
    'topicsApiFixtures.createMinimal',
    fixtures.topicsApiFixtures.createMinimal,
    createTopicRequestSchema,
  ],
  ['topicsApiFixtures.createFull', fixtures.topicsApiFixtures.createFull, createTopicRequestSchema],
  [
    'topicsApiFixtures.renameRequest',
    fixtures.topicsApiFixtures.renameRequest,
    updateTopicRequestSchema,
  ],
  [
    'interactionsApiFixtures.syncRequest',
    fixtures.interactionsApiFixtures.syncRequest,
    recordInteractionsRequestSchema,
  ],
  [
    'interactionsApiFixtures.syncResponse',
    fixtures.interactionsApiFixtures.syncResponse,
    recordInteractionsResponseSchema,
  ],
];

const cases = [
  ...groups.flatMap(([groupName, group, schema]) =>
    Object.entries(group).map(([name, value]): [string, unknown, z.ZodType] => [
      `${groupName}.${name}`,
      value,
      schema,
    ]),
  ),
  ...singles,
];

describe('fixtures', () => {
  it.each(cases)('%s parses against its schema unchanged', (_name, value, schema) => {
    const result = schema.safeParse(value);
    expect(result.error).toBeUndefined();
    // Request fixtures may rely on defaults; everything else must already be in final form.
    const fillsDefaults =
      schema === createSourceRequestSchema || schema === createTopicRequestSchema;
    if (!fillsDefaults) {
      expect(result.data).toEqual(value);
    }
  });

  it('covers every card kind in the full batch', () => {
    const kinds = new Set(fixtures.batchFixtures.fullTen.cards.map((card) => card.kind));
    expect([...kinds].sort()).toEqual(
      ['article', 'concept', 'discussion', 'paper', 'resurfaced', 'video'].sort(),
    );
  });

  it('builds the Today response from the Today batch, card for card', () => {
    const { ready } = fixtures.todayResponseFixtures;
    const { today } = fixtures.batchFixtures;
    expect(ready.cards.map((card) => [card.position, card.kind, card.item.id])).toEqual(
      today.cards.map((card) => [card.position, card.kind, card.itemId]),
    );
  });

  it('gives each fixture id the readable form its helper promises', () => {
    expect(fixtures.fixtureId('item', 7)).toBe('30000000-0000-4000-8000-000000000007');
  });
});
