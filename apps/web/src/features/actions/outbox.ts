import {
  interactionInputSchema,
  type InteractionInput,
  type RecordInteractionsRequest,
  type RecordInteractionsResponse,
} from '@learning-feed/shared';
import { z } from 'zod';
import { RejectedRequestError } from '../../data/request-errors.js';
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

/**
 * Actions per request. The contract allows `INTERACTIONS_PER_REQUEST_MAX` (100), but one
 * action is about 200 bytes of JSON and the API refuses bodies over 16 KiB
 * (`REQUEST_BODY_MAX_BYTES` in apps/api), so 50 (about 10 KB) stays well inside both.
 */
export const OUTBOX_REQUEST_SIZE = 50;

/**
 * Where actions the server refused as invalid are kept, with the reason, so one bad
 * request cannot block the queue forever and nothing is silently dropped (AGENTS.md §15).
 */
export const OUTBOX_REJECTED_KEY = 'lf.outbox.rejected.v1';

const queuedSchema = z.array(interactionInputSchema).max(OUTBOX_MAX);

const rejectedSchema = z
  .array(
    z.object({
      action: interactionInputSchema,
      reason: z.string(),
      rejectedAt: z.string(),
    }),
  )
  .max(OUTBOX_MAX);
export type RejectedAction = z.infer<typeof rejectedSchema>[number];

export type NewAction = Pick<InteractionInput, 'itemId' | 'batchId' | 'type'>;

/** Sends one request of actions to the server (`POST /v1/interactions`). */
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
  /** Actions the server refused as invalid, with its reason, oldest first. */
  rejected(): readonly RejectedAction[];
  /**
   * Sends everything pending in requests of at most `OUTBOX_REQUEST_SIZE`, removing each
   * action the server acknowledged (`recorded` or `duplicate`). When the server refuses a
   * request as invalid or too large, the actions it names (or the whole request) move to
   * `rejected()` with its reason and the rest are still sent. Any other failure stops the
   * flush and is rethrown; what was not acknowledged stays queued for the next attempt.
   */
  flush(
    sender: InteractionSender,
    signal: AbortSignal,
  ): Promise<{ acknowledged: number; rejected: number }>;
}

export interface OutboxDependencies {
  store: KeyValueStore;
  clock: Clock;
  newId: () => string;
}

/**
 * Refusals that sending the same actions again cannot fix: the body is invalid or too
 * large. Everything else (a missing route, rate limiting, a lost session, the network)
 * leaves the actions queued for a later attempt.
 */
function isPermanentRefusal(error: unknown): error is RejectedRequestError {
  return (
    error instanceof RejectedRequestError &&
    (error.type === 'validation_failed' || error.type === 'payload_too_large')
  );
}

/** A field path in the shared error response that points at one action, e.g. `interactions.3.occurredAt`. */
const ACTION_FIELD_PATH = /^interactions\.(\d+)(?:\.|$)/;

/**
 * The actions a refusal is about. When the server's field errors name actions by position
 * only those are set aside and the rest are sent again; otherwise the whole request is.
 */
function refusedActions(
  chunk: readonly InteractionInput[],
  error: RejectedRequestError,
): readonly InteractionInput[] {
  const positions = new Set<number>();
  for (const path of Object.keys(error.fieldErrors)) {
    const match = ACTION_FIELD_PATH.exec(path);
    if (match?.[1] !== undefined) positions.add(Number(match[1]));
  }
  const named = chunk.filter((_action, index) => positions.has(index));
  return named.length === 0 ? chunk : named;
}

export function createOutbox({ store, clock, newId }: OutboxDependencies): Outbox {
  const read = (): InteractionInput[] => readJson(store, OUTBOX_KEY, queuedSchema) ?? [];
  const write = (actions: readonly InteractionInput[]): void => {
    writeJson(store, OUTBOX_KEY, actions);
  };
  const readRejected = (): RejectedAction[] =>
    readJson(store, OUTBOX_REJECTED_KEY, rejectedSchema) ?? [];
  const quarantine = (actions: readonly InteractionInput[], reason: string): void => {
    const rejectedAt = toUtcTimestamp(clock.now());
    const entries = actions.map((action) => ({ action, reason, rejectedAt }));
    writeJson(store, OUTBOX_REJECTED_KEY, [...readRejected(), ...entries].slice(-OUTBOX_MAX));
    const ids = new Set(actions.map((action) => action.id));
    write(read().filter((action) => !ids.has(action.id)));
    console.warn(
      `The server refused ${String(actions.length)} queued action(s); kept them under "${OUTBOX_REJECTED_KEY}".`,
      reason,
    );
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
    rejected: () => readRejected(),
    flush: async (sender, signal) => {
      let acknowledged = 0;
      let rejected = 0;
      for (;;) {
        const chunk = read().slice(0, OUTBOX_REQUEST_SIZE);
        if (chunk.length === 0) {
          return { acknowledged, rejected };
        }
        let response: RecordInteractionsResponse;
        try {
          response = await sender.send({ interactions: chunk }, signal);
        } catch (error) {
          if (!isPermanentRefusal(error)) throw error;
          const refused = refusedActions(chunk, error);
          quarantine(refused, error.message);
          rejected += refused.length;
          continue;
        }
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
