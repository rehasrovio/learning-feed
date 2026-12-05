import type { RecordInteractionsRequest } from '@learning-feed/shared';
import { fixtureId, itemFixtures } from '@learning-feed/shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkError, UnauthenticatedError } from '../../data/request-errors.js';
import { fixedClock } from '../../platform/clock.js';
import { createMemoryStore } from '../../platform/storage.js';
import { createOutboxSync, fixtureInteractionSender, withSyncOnEnqueue } from './outbox-sync.js';
import { createOutbox, type InteractionSender } from './outbox.js';

const batchId = fixtureId('batch', 1);
const action = { itemId: itemFixtures.article.id, batchId, type: 'save' } as const;

function newOutbox() {
  let next = 0;
  return createOutbox({
    store: createMemoryStore(),
    clock: fixedClock('2026-12-04T07:30:00Z'),
    newId: () => {
      next += 1;
      return fixtureId('interaction', next);
    },
  });
}

/** A server that fails while `failWith` is set, and otherwise records what it is sent. */
function controllableSender() {
  const requests: RecordInteractionsRequest[] = [];
  const sender: InteractionSender & { failWith: Error | null; requests: typeof requests } = {
    failWith: null,
    requests,
    send: (request, signal) => {
      if (sender.failWith !== null) return Promise.reject(sender.failWith);
      requests.push(request);
      return fixtureInteractionSender.send(request, signal);
    },
  };
  return sender;
}

function setUp() {
  const outbox = newOutbox();
  const sender = controllableSender();
  const connectivity = new EventTarget();
  const onUnauthenticated = vi.fn();
  const sync = createOutboxSync({ outbox, sender, connectivity, onUnauthenticated });
  return { outbox, sender, connectivity, onUnauthenticated, sync };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('outbox sync', () => {
  it('sends what is queued as soon as it starts', async () => {
    const { outbox, sender, sync } = setUp();
    outbox.enqueue(action);

    const stop = sync.start();
    await sync.idle();
    stop();

    expect(sender.requests).toHaveLength(1);
    expect(outbox.pending()).toEqual([]);
  });

  it('keeps actions on the device while offline and sends them when the device is back online', async () => {
    const { outbox, sender, connectivity, sync } = setUp();
    sender.failWith = new NetworkError('Could not reach the server.');
    outbox.enqueue(action);
    const stop = sync.start();
    await sync.idle();
    expect(outbox.pending()).toHaveLength(1);

    sender.failWith = null;
    connectivity.dispatchEvent(new Event('online'));
    await sync.idle();
    stop();

    expect(outbox.pending()).toEqual([]);
    expect(sender.requests[0]?.interactions[0]?.id).toBe(fixtureId('interaction', 1));
  });

  it('sends each new action right after it is queued', async () => {
    const { outbox, sender, sync } = setUp();
    const syncing = withSyncOnEnqueue(outbox, sync);
    const stop = sync.start();
    await sync.idle();

    syncing.enqueue(action);
    await sync.idle();
    stop();

    expect(sender.requests).toHaveLength(1);
  });

  it('sends once more when an action arrives during a send, so nothing waits for the next trigger', async () => {
    const { outbox, sender, sync } = setUp();
    const syncing = withSyncOnEnqueue(outbox, sync);
    const stop = sync.start();

    syncing.enqueue(action);
    syncing.enqueue({ ...action, type: 'skip' });
    await sync.idle();
    stop();

    expect(outbox.pending()).toEqual([]);
    expect(sender.requests.flatMap((request) => request.interactions)).toHaveLength(2);
  });

  it('reports a lost session and keeps the actions queued', async () => {
    const { outbox, sender, onUnauthenticated, sync } = setUp();
    sender.failWith = new UnauthenticatedError();
    outbox.enqueue(action);

    const stop = sync.start();
    await sync.idle();
    stop();

    expect(onUnauthenticated).toHaveBeenCalledOnce();
    expect(outbox.pending()).toHaveLength(1);
  });

  it('warns about an unexpected failure and keeps the actions queued', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { outbox, sender, sync } = setUp();
    sender.failWith = new Error('Server answered 500');
    outbox.enqueue(action);

    const stop = sync.start();
    await sync.idle();
    stop();

    expect(warn).toHaveBeenCalledOnce();
    expect(outbox.pending()).toHaveLength(1);
  });

  it('stops listening for the connection once stopped', async () => {
    const { outbox, sender, connectivity, sync } = setUp();
    const stop = sync.start();
    await sync.idle();
    stop();

    outbox.enqueue(action);
    connectivity.dispatchEvent(new Event('online'));
    await sync.idle();

    expect(sender.requests).toEqual([]);
  });

  it('still sends after a remount that stops and restarts it during a send, without a false warning', async () => {
    const outbox = newOutbox();
    const requests: RecordInteractionsRequest[] = [];
    let releaseFirst: (() => void) | null = null;
    const sender: InteractionSender = {
      send: (request, signal) => {
        if (releaseFirst === null) {
          // The first send hangs until the remount aborts it, as a slow request would.
          return new Promise((_, reject) => {
            releaseFirst = () => {
              reject(new DOMException('Aborted', 'AbortError'));
            };
            signal.addEventListener('abort', () => releaseFirst?.());
          });
        }
        requests.push(request);
        return fixtureInteractionSender.send(request, signal);
      },
    };
    const sync = createOutboxSync({
      outbox,
      sender,
      connectivity: new EventTarget(),
      onUnauthenticated: vi.fn(),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    outbox.enqueue(action);

    const stopFirst = sync.start();
    stopFirst();
    const stopSecond = sync.start();
    await sync.idle();
    stopSecond();

    expect(requests).toHaveLength(1);
    expect(outbox.pending()).toEqual([]);
    // The aborted send is the remount's doing, not a failure worth a warning.
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps working after the device store throws once', async () => {
    const { outbox, sender, sync } = setUp();
    outbox.enqueue(action);
    const pending = vi.spyOn(outbox, 'pending').mockImplementationOnce(() => {
      throw new DOMException('Storage is blocked', 'SecurityError');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const stop = sync.start();
    await sync.idle();
    sync.request();
    await sync.idle();
    stop();

    expect(pending).toHaveBeenCalled();
    expect(sender.requests).toHaveLength(1);
  });
});
