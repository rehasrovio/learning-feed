import type { LibraryResponse } from '@learning-feed/shared';
import { libraryItemFixtures, libraryResponseFixtures } from '@learning-feed/shared/fixtures';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError } from '../../data/request-errors.js';
import { onboardedStore, renderApp } from '../../test-support.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const { unread, read, done } = libraryItemFixtures;

function libraryAnswering(getLibrary: FeedSource['getLibrary']): FeedSource {
  return { ...createFixtureFeedSource(), getLibrary };
}

async function openLibrary(options: Parameters<typeof renderApp>[0] = {}) {
  const rendered = renderApp(options);
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Library' }));
  return rendered;
}

async function savedTitles(): Promise<string[]> {
  const list = await screen.findByRole('list', { name: 'Saved items' });
  return within(list)
    .getAllByRole('button')
    .map((item) => item.querySelector('.library__item-title')?.textContent ?? '');
}

function chooseFilter(label: string) {
  fireEvent.click(screen.getByRole('radio', { name: label }));
}

describe('Library (LF-20)', () => {
  it('shows unread items first, with subject, type, read time and saved date', async () => {
    await openLibrary();

    expect(await savedTitles()).toEqual([unread.title]);
    const item = screen.getByRole('button', { name: new RegExp(unread.title) });
    expect(within(item).getByText(/Technology · Card · \d+ min read/)).toBeDefined();
    // The day is shown in the device's time zone; the fixture was saved on 3 December UTC.
    expect(within(item).getByText(/^Saved [34] December$/)).toBeDefined();
    expect(screen.getByRole('radio', { name: 'Unread' })).toHaveProperty('checked', true);
  });

  it('filters by state and keeps the choice after a reload', async () => {
    const store = onboardedStore();
    const { unmount } = await openLibrary({ store });

    chooseFilter('Done');
    expect(await savedTitles()).toEqual([done.title]);
    chooseFilter('All');
    expect(await savedTitles()).toEqual([unread.title, read.title, done.title]);
    unmount();

    await openLibrary({ store });
    expect(screen.getByRole('radio', { name: 'All' })).toHaveProperty('checked', true);
  });

  it('opens an item in the reader, records the open, and Done moves it to Done', async () => {
    const { services } = await openLibrary();

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(unread.title) }));
    await screen.findByRole('heading', { level: 1, name: unread.title });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(
      services.outbox.pending().map(({ type, itemId, batchId }) => ({ type, itemId, batchId })),
    ).toEqual([
      { type: 'open', itemId: unread.itemId, batchId: null },
      { type: 'done', itemId: unread.itemId, batchId: null },
    ]);
    expect(await screen.findByText(/Nothing unread/)).toBeDefined();
    chooseFilter('Done');
    expect(await savedTitles()).toEqual([unread.title, done.title]);
  });

  it('removes an item from the reader, so it leaves the Library', async () => {
    const { services } = await openLibrary();
    chooseFilter('All');

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(read.title) }));
    await screen.findByRole('heading', { level: 1, name: read.title });
    fireEvent.click(screen.getByRole('button', { name: 'Remove from Library' }));

    expect(services.outbox.pending().at(-1)).toMatchObject({
      type: 'unsave',
      itemId: read.itemId,
      batchId: null,
    });
    expect(await savedTitles()).toEqual([unread.title, done.title]);
  });

  it('says how to fill an empty Library', async () => {
    await openLibrary({
      feedSource: libraryAnswering(() => Promise.resolve(libraryResponseFixtures.empty)),
    });
    chooseFilter('All');

    expect(await screen.findByText('Nothing saved yet — save a card from Today.')).toBeDefined();
  });

  it('shows an error with a retry when the Library cannot be loaded', async () => {
    const working = createFixtureFeedSource();
    const getLibrary = vi
      .fn<FeedSource['getLibrary']>()
      .mockRejectedValueOnce(new NetworkError('offline'))
      .mockImplementation((query, signal) => working.getLibrary(query, signal));
    await openLibrary({ feedSource: libraryAnswering(getLibrary) });

    expect(
      await screen.findByRole('heading', { name: "Couldn't load your Library" }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await savedTitles()).toEqual([unread.title]);
  });

  it('loads older items only on "Show older", and ends', async () => {
    const pages: Record<string, LibraryResponse> = {
      first: { items: [{ ...unread }], nextCursor: 'older' },
      older: {
        items: [{ ...read, itemId: '00000000-0000-4000-8000-000000000099', state: 'unread' }],
        nextCursor: null,
      },
    };
    const getLibrary = vi.fn<FeedSource['getLibrary']>(({ cursor }) =>
      Promise.resolve(pages[cursor ?? 'first'] ?? libraryResponseFixtures.empty),
    );
    await openLibrary({ feedSource: libraryAnswering(getLibrary) });

    expect(await savedTitles()).toEqual([unread.title]);
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));

    expect(await screen.findByText(read.title)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });
});
