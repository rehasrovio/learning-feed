import {
  INTERACTIONS_PER_REQUEST_MAX,
  recordInteractionsRequestSchema,
  type RecordInteractionsRequest,
  type RecordInteractionsResponse,
} from '@learning-feed/shared';
import { fixtureId, itemFixtures } from '@learning-feed/shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../platform/clock.js';
import { createMemoryStore, type KeyValueStore } from '../../platform/storage.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import {
  createOutbox,
  OUTBOX_MAX,
  OUTBOX_REJECTED_KEY,
  OUTBOX_REQUEST_SIZE,
  type InteractionSender,
} from './outbox.js';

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
    const total = OUTBOX_REQUEST_SIZE * 2 + 5;
    for (let index = 0; index < total; index += 1) {
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'open' });
    }
    const sender = recordingSender();

    await expect(outbox.flush(sender, signal)).resolves.toEqual({
      acknowledged: total,
      rejected: 0,
    });

    expect(sender.requests.map((request) => request.interactions.length)).toEqual([
      OUTBOX_REQUEST_SIZE,
      OUTBOX_REQUEST_SIZE,
      5,
    ]);
    expect(outbox.pending()).toEqual([]);
  });

  it('sends requests the shared contract accepts and that fit the API body limit', async () => {
    const outbox = outboxOn(createMemoryStore());
    for (let index = 0; index < OUTBOX_REQUEST_SIZE; index += 1) {
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'more_like_this' });
    }
    const sender = recordingSender();

    await outbox.flush(sender, signal);

    const [request] = sender.requests;
    expect(OUTBOX_REQUEST_SIZE).toBeLessThanOrEqual(INTERACTIONS_PER_REQUEST_MAX);
    expect(recordInteractionsRequestSchema.safeParse(request).success).toBe(true);
    // apps/api REQUEST_BODY_MAX_BYTES: 16 KiB.
    expect(new TextEncoder().encode(JSON.stringify(request)).length).toBeLessThan(16 * 1024);
  });

  it('keeps actions the server refuses as invalid aside, with the reason, and sends the rest', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = createMemoryStore();
    const outbox = outboxOn(store);
    for (let index = 0; index < OUTBOX_REQUEST_SIZE + 1; index += 1) {
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'open' });
    }
    const recording = recordingSender();
    let calls = 0;
    const sender: InteractionSender = {
      send: (request, abort) => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new RejectedRequestError('occurredAt is in the future'))
          : recording.send(request, abort);
      },
    };

    await expect(outbox.flush(sender, signal)).resolves.toEqual({
      acknowledged: 1,
      rejected: OUTBOX_REQUEST_SIZE,
    });

    expect(outbox.pending()).toEqual([]);
    expect(outbox.rejected()).toHaveLength(OUTBOX_REQUEST_SIZE);
    expect(outbox.rejected()[0]).toMatchObject({
      reason: 'occurredAt is in the future',
      rejectedAt: '2026-12-04T07:30:00.000Z',
      action: { id: fixtureId('interaction', 1) },
    });
    expect(store.read(OUTBOX_REJECTED_KEY)).not.toBeNull();
  });

  it('sets aside only the actions the server’s field errors name, and sends the others again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const outbox = outboxOn(createMemoryStore());
    for (let index = 0; index < 3; index += 1) {
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'open' });
    }
    const recording = recordingSender();
    let calls = 0;
    const sender: InteractionSender = {
      send: (request, abort) => {
        calls += 1;
        return calls === 1
          ? Promise.reject(
              new RejectedRequestError('The request body is not valid', {
                'interactions.1.occurredAt': ['Must not be in the future'],
              }),
            )
          : recording.send(request, abort);
      },
    };

    await expect(outbox.flush(sender, signal)).resolves.toEqual({ acknowledged: 2, rejected: 1 });

    expect(outbox.rejected().map((entry) => entry.action.id)).toEqual([
      fixtureId('interaction', 2),
    ]);
    expect(recording.requests[0]?.interactions.map((action) => action.id)).toEqual([
      fixtureId('interaction', 1),
      fixtureId('interaction', 3),
    ]);
  });

  it.each(['not_found', 'rate_limited', 'internal'] as const)(
    'keeps every action queued when the refusal is %s, which a later attempt can get past',
    async (type) => {
      const outbox = outboxOn(createMemoryStore());
      outbox.enqueue({ itemId: itemFixtures.article.id, batchId, type: 'save' });
      const sender: InteractionSender = {
        send: () => Promise.reject(new RejectedRequestError('Not now', {}, type)),
      };

      await expect(outbox.flush(sender, signal)).rejects.toThrow('Not now');

      expect(outbox.pending()).toHaveLength(1);
      expect(outbox.rejected()).toEqual([]);
    },
  );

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
