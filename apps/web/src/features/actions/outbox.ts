import {
  INTERACTIONS_PER_REQUEST_MAX,
  interactionInputSchema,
  type InteractionInput,
  type RecordInteractionsRequest,
  type RecordInteractionsResponse,
} from '@learning-feed/shared';
import { z } from 'zod';
import { toUtcTimestamp, type Clock } from '../../platform/clock.js';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/**
 * Save, skip, open and "more like this" actions waiting to reach the server. Every action
 * is queued on the device first, so the Today screen works the same online and offline.
 * Each action gets its id when it happens; the id is the idempotency key, so sending an
 * action twice after a dropped connection records it once.
 */
export const OUTBOX_KEY = 'lf.outbox.v1';

/**
 * Most actions kept while waiting. A day is at most 30 cards with a few actions each, so
 * this holds about two weeks offline; past it the oldest actions are dropped with a
 * warning rather than letting device storage fill up.
 */
export const OUTBOX_MAX = 1000;

const queuedSchema = z.array(interactionInputSchema).max(OUTBOX_MAX);

export type NewAction = Pick<InteractionInput, 'itemId' | 'batchId' | 'type'>;

/** Sends one request of actions to the server (`POST /interactions`, wired in LF-5). */
export interface InteractionSender {
  send(
    request: RecordInteractionsRequest,
    signal: AbortSignal,
  ): Promise<RecordInteractionsResponse>;
}

export interface Outbox {
  /** Queues an action as happening now and returns it. */
  enqueue(action: NewAction): InteractionInput;
  /** Actions not yet acknowledged by the server, oldest first. */
  pending(): readonly InteractionInput[];
  /**
   * Sends everything pending in requests of at most `INTERACTIONS_PER_REQUEST_MAX`,
   * removing each action the server acknowledged (`recorded` or `duplicate`). Stops at the
   * first failed request and rethrows; what was not acknowledged stays queued.
   */
  flush(sender: InteractionSender, signal: AbortSignal): Promise<{ acknowledged: number }>;
}

export interface OutboxDependencies {
  store: KeyValueStore;
  clock: Clock;
  newId: () => string;
}

export function createOutbox({ store, clock, newId }: OutboxDependencies): Outbox {
  const read = (): InteractionInput[] => readJson(store, OUTBOX_KEY, queuedSchema) ?? [];
  const write = (actions: readonly InteractionInput[]): void => {
    writeJson(store, OUTBOX_KEY, actions);
  };

  return {
    enqueue: (action) => {
      const queued: InteractionInput = {
        id: newId(),
        itemId: action.itemId,
        batchId: action.batchId,
        type: action.type,
        occurredAt: toUtcTimestamp(clock.now()),
      };
      const actions = [...read(), queued];
      const overflow = actions.length - OUTBOX_MAX;
      if (overflow > 0) {
        console.warn(
          `Action queue is full; dropped the ${String(overflow)} oldest unsent action(s).`,
        );
      }
      write(actions.slice(Math.max(0, overflow)));
      return queued;
    },
    pending: () => read(),
    flush: async (sender, signal) => {
      let acknowledged = 0;
      for (;;) {
        const chunk = read().slice(0, INTERACTIONS_PER_REQUEST_MAX);
        if (chunk.length === 0) {
          return { acknowledged };
        }
        const response = await sender.send({ interactions: chunk }, signal);
        const acknowledgedIds = new Set(response.results.map((result) => result.id));
        const remaining = read().filter((action) => !acknowledgedIds.has(action.id));
        const removed = chunk.filter((action) => acknowledgedIds.has(action.id)).length;
        if (removed === 0) {
          throw new Error('The server acknowledged none of the queued actions it was sent');
        }
        write(remaining);
        acknowledged += removed;
      }
    },
  };
}
