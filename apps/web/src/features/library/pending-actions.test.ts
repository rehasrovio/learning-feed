import type { InteractionInput } from '@learning-feed/shared';
import { libraryItemFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { withPendingActions } from './pending-actions.js';

const { unread, read, done } = libraryItemFixtures;
const items = [unread, read, done];

function action(itemId: string, type: InteractionInput['type'], minute = 0): InteractionInput {
  return {
    id: `00000000-0000-4000-8000-${String(minute).padStart(12, '0')}`,
    itemId,
    batchId: null,
    type,
    occurredAt: new Date(Date.UTC(2026, 11, 5, 9, minute)).toISOString(),
  };
}

describe('the Library with the actions still on the device', () => {
  it('is the server answer when nothing is queued', () => {
    expect(withPendingActions(items, [], 'all')).toEqual(items);
  });

  it('moves an opened item to read and a finished one to done', () => {
    const pending = [action(unread.itemId, 'open', 1), action(read.itemId, 'done', 2)];

    expect(withPendingActions(items, pending, 'unread')).toEqual([]);
    expect(withPendingActions(items, pending, 'read')).toEqual([
      { ...unread, state: 'read', lastOpenedAt: '2026-12-05T09:01:00.000Z' },
    ]);
    expect(withPendingActions(items, pending, 'done').map((item) => item.itemId)).toEqual([
      read.itemId,
      done.itemId,
    ]);
  });

  it('takes an item a queued action moves into this filter from the other pages', () => {
    const pending = [action(unread.itemId, 'done')];

    expect(withPendingActions([done], pending, 'done', [unread, read, done])).toEqual([
      { ...unread, state: 'done' },
      done,
    ]);
    expect(withPendingActions([done], [], 'done', [unread, read])).toEqual([done]);
  });

  it('keeps a done item done when it is opened again', () => {
    const [reopened] = withPendingActions(items, [action(done.itemId, 'open')], 'done');

    expect(reopened?.state).toBe('done');
  });

  it('hides a removed item, and a later save shows it again on top', () => {
    expect(withPendingActions(items, [action(read.itemId, 'unsave')], 'all')).toEqual([
      unread,
      done,
    ]);
    expect(
      withPendingActions(
        items,
        [action(read.itemId, 'unsave', 1), action(read.itemId, 'save', 2)],
        'all',
      ),
    ).toEqual([{ ...read, savedAt: '2026-12-05T09:02:00.000Z' }, unread, done]);
  });
});
