import { describe, expect, it } from 'vitest';
import { withoutKey } from '../common/test-helpers.js';
import { interactionsApiFixtures } from '../fixtures/api.js';
import { fixtureId, interactionFixtures } from '../fixtures/domain.js';
import { INTERACTION_TYPES, interactionSchema } from './interaction.js';
import {
  INTERACTIONS_PER_REQUEST_MAX,
  type InteractionInput,
  recordInteractionsRequestSchema,
  recordInteractionsResponseSchema,
} from './interactions-api.js';

const valid = interactionFixtures.saveArticle;

describe('interactionSchema', () => {
  it('accepts a valid interaction', () => {
    expect(interactionSchema.parse(valid)).toEqual(valid);
  });

  it.each(INTERACTION_TYPES)('accepts the action %s', (type) => {
    expect(interactionSchema.safeParse({ ...valid, type }).success).toBe(true);
  });

  it.each(['like', 'share', ''])('rejects the unknown action %j', (type) => {
    expect(interactionSchema.safeParse({ ...valid, type }).success).toBe(false);
  });

  it('accepts an action outside any batch', () => {
    expect(interactionSchema.safeParse({ ...valid, batchId: null }).success).toBe(true);
  });

  it('rejects an action without an item or a time', () => {
    expect(interactionSchema.safeParse(withoutKey(valid, 'itemId')).success).toBe(false);
    expect(interactionSchema.safeParse(withoutKey(valid, 'occurredAt')).success).toBe(false);
  });
});

function actions(count: number): InteractionInput[] {
  return Array.from({ length: count }, (_, index) => ({
    id: fixtureId('interaction', 1000 + index),
    itemId: valid.itemId,
    batchId: valid.batchId,
    type: 'open',
    occurredAt: valid.occurredAt,
  }));
}

describe('recordInteractionsRequestSchema', () => {
  it('accepts an offline queue', () => {
    expect(
      recordInteractionsRequestSchema.safeParse(interactionsApiFixtures.syncRequest).success,
    ).toBe(true);
  });

  it('accepts one action and the maximum number of actions', () => {
    expect(recordInteractionsRequestSchema.safeParse({ interactions: actions(1) }).success).toBe(
      true,
    );
    expect(
      recordInteractionsRequestSchema.safeParse({
        interactions: actions(INTERACTIONS_PER_REQUEST_MAX),
      }).success,
    ).toBe(true);
  });

  it('rejects no actions and more than the maximum', () => {
    expect(recordInteractionsRequestSchema.safeParse({ interactions: [] }).success).toBe(false);
    expect(
      recordInteractionsRequestSchema.safeParse({
        interactions: actions(INTERACTIONS_PER_REQUEST_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it('rejects the same action id twice in one request', () => {
    const [first] = actions(1);
    expect(
      recordInteractionsRequestSchema.safeParse({ interactions: [first, first] }).success,
    ).toBe(false);
  });

  it('rejects an action that names its owner, because the owner comes from the session', () => {
    expect(recordInteractionsRequestSchema.safeParse({ interactions: [valid] }).success).toBe(
      false,
    );
  });
});

describe('recordInteractionsResponseSchema', () => {
  it('accepts recorded and duplicate results', () => {
    expect(
      recordInteractionsResponseSchema.safeParse(interactionsApiFixtures.syncResponse).success,
    ).toBe(true);
  });

  it('rejects an unknown result status', () => {
    expect(
      recordInteractionsResponseSchema.safeParse({
        results: [{ id: valid.id, status: 'ignored' }],
      }).success,
    ).toBe(false);
  });
});
