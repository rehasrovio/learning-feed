import {
  INTERACTIONS_PER_REQUEST_MAX,
  type RecordInteractionsRequest,
  type RecordInteractionsResponse,
} from '@learning-feed/shared';
import { fixtureId, itemFixtures } from '@learning-feed/shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../platform/clock.js';
import { createMemoryStore, type KeyValueStore } from '../../platform/storage.js';
import { createOutbox, OUTBOX_MAX, type InteractionSender } from './outbox.js';

const batchId = fixtureId('batch', 1);
const clock = fixedClock('2026-12-04T07:30:00Z');
const signal = new AbortController().signal;

function sequentialIds(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return fixtureId('interaction', next);
  };
}

function outboxOn(store: KeyValueStore) {
  return createOutbox({ store, clock, newId: sequentialIds() });
}

/** A server that records everything it is sent and remembers each request. */
function recordingSender(): InteractionSender & { requests: RecordInteractionsRequest[] } {
  const requests: RecordInteractionsRequest[] = [];
  return {
    requests,
    send: (request) => {
      requests.push(request);
      const response: RecordInteractionsResponse = {
        results: request.interactions.map((action) => ({ id: action.id, status: 'recorded' })),
      };
      return Promise.resolve(response);
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('outbox', () => {
  it('queues an action with its own id and the time it happened', () => {
    const outbox = outboxOn(createMemoryStore());

    const queued = outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'save' });

    expect(queued).toEqual({
      id: fixtureId('interaction', 1),
      itemId: itemFixtures.article.id,
      batchId,
      type: 'save',
      occurredAt: '2026-12-04T07:30:00.000Z',
    });
    expect(outbox.pending()).toEqual([queued]);
  });

  it('keeps queued actions across app restarts', () => {
    const store = createMemoryStore();
    outboxOn(store).enqueue({ itemId: itemFixtures.article.id, batchId, type: 'skip' });

    expect(outboxOn(store).pending()).toHaveLength(1);
  });

  it('drops the oldest actions with a warning once the queue is full', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const outbox = outboxOn(createMemoryStore());

    for (let index = 0; index <= OUTBOX_MAX; index += 1) {
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'open' });
    }

    const pending = outbox.pending();
    expect(pending).toHaveLength(OUTBOX_MAX);
    expect(pending[0]?.id).toBe(fixtureId('interaction', 2));
    expect(warn).toHaveBeenCalledOnce();
  });

  it('sends pending actions in bounded requests and empties the queue', async () => {
    const outbox = outboxOn(createMemoryStore());
    const total = INTERACTIONS_PER_REQUEST_MAX * 2 + 5;
    for (let index = 0; index < total; index += 1) {
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'open' });
    }
    const sender = recordingSender();

    await expect(outbox.flush(sender, signal)).resolves.toEqual({ acknowledged: total });

    expect(sender.requests.map((request) => request.interactions.length)).toEqual([
      INTERACTIONS_PER_REQUEST_MAX,
      INTERACTIONS_PER_REQUEST_MAX,
      5,
    ]);
    expect(outbox.pending()).toEqual([]);
  });

  it('treats an action the server already had as delivered', async () => {
    const outbox = outboxOn(createMemoryStore());
    const queued = outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'save' });
    const sender: InteractionSender = {
      send: () => Promise.resolve({ results: [{ id: queued.id, status: 'duplicate' }] }),
    };

    await outbox.flush(sender, signal);

    expect(outbox.pending()).toEqual([]);
  });

  it('keeps every action queued when the request fails', async () => {
    const outbox = outboxOn(createMemoryStore());
    outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'save' });
    const sender: InteractionSender = {
      send: () => Promise.reject(new TypeError('Failed to fetch')),
    };

    await expect(outbox.flush(sender, signal)).rejects.toThrow('Failed to fetch');
    expect(outbox.pending()).toHaveLength(1);
  });

  it('stops instead of looping when the server acknowledges nothing', async () => {
    const outbox = outboxOn(createMemoryStore());
    outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'save' });
    const sender: InteractionSender = { send: () => Promise.resolve({ results: [] }) };

    await expect(outbox.flush(sender, signal)).rejects.toThrow('acknowledged none');
    expect(outbox.pending()).toHaveLength(1);
  });
});
