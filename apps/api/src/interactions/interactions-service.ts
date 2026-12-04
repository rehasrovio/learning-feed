import type {
  InteractionType,
  RecordInteractionsRequest,
  RecordInteractionsResponse,
} from '@learning-feed/shared';
import { InvalidInputError, type FieldErrors } from '../common/domain-errors.js';

/**
 * Application logic for the user's actions on cards (save, skip, open, more like this),
 * sent by the PWA's offline outbox. Every action carries a client-made id, so a retried
 * sync records nothing twice. Every operation takes the owner's id and touches only
 * their rows.
 */

/** An action as it is stored. */
export interface NewInteraction {
  readonly id: string;
  readonly itemId: string;
  readonly batchId: string | null;
  readonly type: InteractionType;
  /** When the user acted; never later than `receivedAt`. */
  readonly occurredAt: Date;
  readonly receivedAt: Date;
}

/** A card: one item in one batch. */
export interface BatchCardKey {
  readonly batchId: string;
  readonly itemId: string;
}

/** Data access the interactions logic needs; `createInteractionsStore` implements it. */
export interface InteractionsStore {
  /** Of these item ids, the ones that are the user's items. */
  findOwnItemIds(userId: string, itemIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Of the cards in these batches, the ones in the user's own batches. */
  findOwnCards(userId: string, batchIds: readonly string[]): Promise<readonly BatchCardKey[]>;
  /**
   * Stores the actions in one statement, skipping any whose id the user already sent.
   * Returns the ids stored now; the others were duplicates.
   */
  insertNew(userId: string, interactions: readonly NewInteraction[]): Promise<ReadonlySet<string>>;
}

export interface InteractionsServiceDependencies {
  readonly store: InteractionsStore;
  readonly now: () => Date;
}

function cardKey({ batchId, itemId }: BatchCardKey): string {
  return `${batchId}/${itemId}`;
}

/**
 * Each action must be on one of the user's items and, when it names a batch, on a card
 * of that batch; otherwise the whole request is refused, naming each bad action, and
 * nothing is stored. Another user's item or batch is reported as "no such", like an
 * unknown one, so ids of others cannot be probed.
 */
async function assertOwnTargets(
  store: InteractionsStore,
  userId: string,
  { interactions }: RecordInteractionsRequest,
): Promise<void> {
  const ownItems = await store.findOwnItemIds(userId, [
    ...new Set(interactions.map((action) => action.itemId)),
  ]);
  const batchIds = [
    ...new Set(interactions.flatMap((action) => (action.batchId === null ? [] : [action.batchId]))),
  ];
  const ownCards = new Set(
    batchIds.length === 0 ? [] : (await store.findOwnCards(userId, batchIds)).map(cardKey),
  );

  const fieldErrors: Record<string, string[]> = {};
  interactions.forEach((action, index) => {
    if (!ownItems.has(action.itemId)) {
      fieldErrors[`interactions.${String(index)}.itemId`] = ['No such item'];
    } else if (
      action.batchId !== null &&
      !ownCards.has(cardKey({ batchId: action.batchId, itemId: action.itemId }))
    ) {
      fieldErrors[`interactions.${String(index)}.batchId`] = ['This item is not in that batch'];
    }
  });
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidInputError(
      'Some actions are on items or batches you do not have.',
      fieldErrors satisfies FieldErrors,
    );
  }
}

export function createInteractionsService({ store, now }: InteractionsServiceDependencies) {
  return {
    /**
     * Records the user's actions and answers, in order, whether each was `recorded` now
     * or a `duplicate` of one sent before (the first one sent is kept as it was).
     * An `occurredAt` later than the moment the server receives it (a device clock running
     * ahead) is clamped to that moment, so no action is ever stored in the future.
     */
    async record(
      userId: string,
      request: RecordInteractionsRequest,
    ): Promise<RecordInteractionsResponse> {
      await assertOwnTargets(store, userId, request);

      const receivedAt = now();
      const stored = await store.insertNew(
        userId,
        request.interactions.map((action) => {
          const occurredAt = new Date(action.occurredAt);
          return {
            id: action.id,
            itemId: action.itemId,
            batchId: action.batchId,
            type: action.type,
            occurredAt: occurredAt > receivedAt ? receivedAt : occurredAt,
            receivedAt,
          };
        }),
      );
      return {
        results: request.interactions.map((action) => ({
          id: action.id,
          status: stored.has(action.id) ? 'recorded' : 'duplicate',
        })),
      };
    },
  };
}

export type InteractionsService = ReturnType<typeof createInteractionsService>;
