import type { InteractionInput } from '@learning-feed/shared';
import { libraryItemFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { withPendingActions } from './pending-actions.js';

const { unread, read, done } = libraryItemFixtures;
const items = [unread, read, done];
/** A card from an earlier day, not saved: what Unread lists (LF-68). */
const waiting = { ...unread, saved: false, savedAt: null };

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

  it('keeps an opened card in Unread, and moves a finished one to Done (LF-68)', () => {
    const opened = [action(waiting.itemId, 'open', 1)];

    expect(withPendingActions([waiting], opened, 'unread')).toEqual([
      { ...waiting, state: 'read', lastOpenedAt: '2026-12-05T09:01:00.000Z' },
    ]);
    expect(withPendingActions([waiting], [action(waiting.itemId, 'done')], 'unread')).toEqual([]);
  });

  it('takes a saved card out of Unread, and an undone save does not bring it back early', () => {
    expect(withPendingActions([waiting], [action(waiting.itemId, 'save')], 'unread')).toEqual([]);
    expect(
      withPendingActions(
        [waiting],
        [action(waiting.itemId, 'save', 1), action(waiting.itemId, 'unsave', 2)],
        'unread',
      ),
    ).toMatchObject([{ itemId: waiting.itemId, saved: false }]);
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

  it('takes a removed item out of Saved, and a later save brings it back', () => {
    expect(withPendingActions(items, [action(read.itemId, 'unsave')], 'saved')).toEqual([
      unread,
      done,
    ]);
    expect(
      withPendingActions(
        items,
        [action(read.itemId, 'unsave', 1), action(read.itemId, 'save', 2)],
        'saved',
      ),
    ).toEqual([unread, { ...read, savedAt: '2026-12-05T09:02:00.000Z' }, done]);
  });

  it('keeps a removed item under its stage: saved is a mark, not a stage', () => {
    const [stillRead] = withPendingActions(items, [action(read.itemId, 'unsave')], 'read');

    expect(stillRead).toMatchObject({ itemId: read.itemId, saved: false, savedAt: null });
  });

  it('keeps a skipped card in Unread, and never moves a card into Unread (LF-70)', () => {
    expect(withPendingActions([waiting], [action(waiting.itemId, 'skip')], 'unread')).toEqual([
      waiting,
    ]);
    expect(withPendingActions([], [action(waiting.itemId, 'unsave')], 'unread', [waiting])).toEqual(
      [],
    );
  });
});
