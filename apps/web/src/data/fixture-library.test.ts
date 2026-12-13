import type { InteractionInput } from '@learning-feed/shared';
import { libraryItemFixtureId, libraryItemFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { createFixtureLibrary, earlierLibraryItemFixtureId } from './fixture-library.js';

const signal = new AbortController().signal;

function action(
  itemId: string,
  type: InteractionInput['type'],
  occurredAt: string,
): InteractionInput {
  return { id: '00000000-0000-4000-8000-000000000001', itemId, batchId: null, type, occurredAt };
}

const ids = (items: readonly { itemId: string }[]) => items.map((item) => item.itemId);

describe('the fixture Library', () => {
  it("lists an earlier day's card as unread, opened or not, until it is finished", async () => {
    const library = createFixtureLibrary();
    const unread = async () => ids((await library.getLibrary({ state: 'unread' }, signal)).items);

    expect(await unread()).toEqual([earlierLibraryItemFixtureId]);

    library.record([action(earlierLibraryItemFixtureId, 'open', '2026-12-05T09:01:00Z')]);
    expect(await unread()).toEqual([earlierLibraryItemFixtureId]);

    library.record([action(earlierLibraryItemFixtureId, 'done', '2026-12-05T09:02:00Z')]);
    expect(await unread()).toEqual([]);
  });

  it("never lists today's batch as unread: it is read on Today", async () => {
    const library = createFixtureLibrary();

    expect(ids((await library.getLibrary({ state: 'unread' }, signal)).items)).not.toContain(
      libraryItemFixtureId,
    );
  });

  it('takes a saved card out of unread, but keeps a skipped one (LF-70)', async () => {
    const saving = createFixtureLibrary();
    saving.record([action(earlierLibraryItemFixtureId, 'save', '2026-12-05T09:01:00Z')]);
    const skipping = createFixtureLibrary();
    skipping.record([action(earlierLibraryItemFixtureId, 'skip', '2026-12-05T09:01:00Z')]);

    expect((await saving.getLibrary({ state: 'unread' }, signal)).items).toEqual([]);
    expect(ids((await skipping.getLibrary({ state: 'unread' }, signal)).items)).toEqual([
      earlierLibraryItemFixtureId,
    ]);
  });

  it('follows the actions sent, as the server does', async () => {
    const library = createFixtureLibrary();

    library.record([
      action(libraryItemFixtureId, 'save', '2026-12-05T09:00:00Z'),
      action(libraryItemFixtures.unread.itemId, 'unsave', '2026-12-05T09:02:00Z'),
      action(libraryItemFixtures.read.itemId, 'done', '2026-12-05T09:03:00Z'),
      action('00000000-0000-4000-8000-0000000000aa', 'save', '2026-12-05T09:04:00Z'),
    ]);

    const saved = await library.getLibrary({ state: 'saved' }, signal);
    expect(saved.items.map((item) => [item.itemId, item.state])).toEqual([
      [libraryItemFixtureId, 'unread'],
      [libraryItemFixtures.read.itemId, 'done'],
      [libraryItemFixtures.done.itemId, 'done'],
    ]);
    expect(ids((await library.getLibrary({ state: 'done' }, signal)).items)).toEqual([
      libraryItemFixtures.read.itemId,
      libraryItemFixtures.done.itemId,
    ]);
  });

  it('pages with a cursor', async () => {
    const library = createFixtureLibrary();

    const first = await library.getLibrary({ state: 'saved', limit: 2 }, signal);
    const second = await library.getLibrary(
      { state: 'saved', limit: 2, cursor: first.nextCursor ?? '' },
      signal,
    );

    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });
});
