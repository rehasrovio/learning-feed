import {
  NetworkError,
  UnauthenticatedError,
  type SignInReason,
} from '../../data/request-errors.js';
import type { InteractionSender, NewAction, Outbox } from './outbox.js';

/**
 * Sends the outbox to the server whenever there is a reason to: when the app opens, after
 * each new action, and when the device comes back online. Only one send runs at a time; a
 * request that arrives meanwhile runs once more right after, so nothing waits for the next
 * trigger. A failed send leaves the actions queued for the next trigger.
 */
export interface OutboxSync {
  /** Send what is queued now (or right after the send in progress). */
  request(): void;
  /** Sends once and listens for the device coming back online; returns a stop function. */
  start(): () => void;
  /** Resolves once no send is running or waiting. */
  idle(): Promise<void>;
}

export interface OutboxSyncDependencies {
  outbox: Outbox;
  sender: InteractionSender;
  /** Fires `online` when the device regains a connection (the browser's `window`). */
  connectivity: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** Called when the server refuses the session (and why); the actions stay queued. */
  onUnauthenticated: (reason: SignInReason) => void;
}

export function createOutboxSync({
  outbox,
  sender,
  connectivity,
  onUnauthenticated,
}: OutboxSyncDependencies): OutboxSync {
  let running: Promise<void> | null = null;
  // Counts calls to `request`; a send that started before the latest call runs once more.
  let requested = 0;
  let controller = new AbortController();

  async function sendOnce(signal: AbortSignal): Promise<void> {
    try {
      // Inside the try: the device store can throw (storage blocked or full), and that must
      // not stop later sends.
      if (outbox.pending().length === 0) return;
      await outbox.flush(sender, signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof UnauthenticatedError) {
        onUnauthenticated(error.reason);
        return;
      }
      // Offline is normal for this app: the actions wait for the `online` event.
      if (error instanceof NetworkError) return;
      console.warn('Could not send queued actions; they stay on this device.', error);
    }
  }

  /**
   * Sends until every request so far is handled. Each drain keeps the signal it started
   * with: after a stop and a new start (a remount), the old drain ends on its aborted
   * signal, and a request made meanwhile starts a fresh drain instead of being lost.
   */
  async function drain(): Promise<void> {
    const { signal } = controller;
    let handled = 0;
    try {
      while (handled !== requested && !signal.aborted) {
        handled = requested;
        await sendOnce(signal);
      }
    } finally {
      running = null;
      if (handled !== requested && !controller.signal.aborted) running = drain();
    }
  }

  const request = (): void => {
    requested += 1;
    running ??= drain();
  };

  return {
    request,
    start: () => {
      controller = new AbortController();
      connectivity.addEventListener('online', request);
      request();
      return () => {
        connectivity.removeEventListener('online', request);
        controller.abort();
      };
    },
    idle: async () => {
      while (running !== null) await running;
    },
  };
}

/** The outbox, sending to the server right after each action is queued. */
export function withSyncOnEnqueue(outbox: Outbox, sync: Pick<OutboxSync, 'request'>): Outbox {
  return {
    ...outbox,
    enqueue: (action: NewAction) => {
      const queued = outbox.enqueue(action);
      sync.request();
      return queued;
    },
  };
}

/** The fixture build's server: acknowledges every action as recorded, sending nothing. */
export const fixtureInteractionSender: InteractionSender = {
  send: (request, signal) => {
    signal.throwIfAborted();
    return Promise.resolve({
      results: request.interactions.map((action) => ({ id: action.id, status: 'recorded' })),
    });
  },
};
