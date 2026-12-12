import type { InteractionInput } from '@learning-feed/shared';
import { libraryItemFixtureId, libraryItemFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { createFixtureLibrary } from './fixture-library.js';

const signal = new AbortController().signal;

function action(
  itemId: string,
  type: InteractionInput['type'],
  occurredAt: string,
): InteractionInput {
  return { id: '00000000-0000-4000-8000-000000000001', itemId, batchId: null, type, occurredAt };
}

describe('the fixture Library', () => {
  it('follows the actions sent, as the server does', async () => {
    const library = createFixtureLibrary();

    library.record([
      action(libraryItemFixtureId, 'save', '2026-12-05T09:00:00Z'),
      action(libraryItemFixtureId, 'open', '2026-12-05T09:01:00Z'),
      action(libraryItemFixtures.unread.itemId, 'unsave', '2026-12-05T09:02:00Z'),
      action('00000000-0000-4000-8000-0000000000aa', 'save', '2026-12-05T09:03:00Z'),
    ]);

    const { items } = await library.getLibrary({ state: 'all' }, signal);
    expect(items.map((item) => [item.itemId, item.state])).toEqual([
      [libraryItemFixtureId, 'read'],
      [libraryItemFixtures.read.itemId, 'read'],
      [libraryItemFixtures.done.itemId, 'done'],
    ]);
  });

  it('pages with a cursor', async () => {
    const library = createFixtureLibrary();

    const first = await library.getLibrary({ state: 'all', limit: 2 }, signal);
    const second = await library.getLibrary(
      { state: 'all', limit: 2, cursor: first.nextCursor ?? '' },
      signal,
    );

    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });
});
