import type { LibraryResponse } from '@learning-feed/shared';
import {
  contentDetailFixtures,
  libraryItemFixtures,
  libraryResponseFixtures,
} from '@learning-feed/shared/fixtures';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { earlierLibraryItemFixtureId } from '../../data/fixture-library.js';
import { NetworkError } from '../../data/request-errors.js';
import { onboardedStore, renderApp } from '../../test-support.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const { unread, read, done } = libraryItemFixtures;
/** The card from an earlier batch nobody got to: the one card Unread lists at first. */
const waiting = contentDetailFixtures.psychology.card;
/** The library card of the fixture day's batch: on Today, never under Unread. */
const todays = contentDetailFixtures.science.card;

function libraryAnswering(getLibrary: FeedSource['getLibrary']): FeedSource {
  return { ...createFixtureFeedSource(), getLibrary };
}

async function openLibrary(options: Parameters<typeof renderApp>[0] = {}) {
  const rendered = renderApp(options);
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Library' }));
  return rendered;
}

async function listedTitles(): Promise<string[]> {
  const list = await screen.findByRole('list', { name: 'Library items' });
  return within(list)
    .getAllByRole('button')
    .map((item) => item.querySelector('.library__item-title')?.textContent ?? '');
}

function chooseFilter(label: string) {
  fireEvent.click(screen.getByRole('radio', { name: label }));
}

describe('Library (LF-20, LF-58, LF-68)', () => {
  it("opens on Unread: earlier days' cards not finished, with subject, type and read time", async () => {
    await openLibrary();

    expect(await listedTitles()).toEqual([waiting.title]);
    expect(await listedTitles()).not.toContain(todays.title);
    const item = screen.getByRole('button', { name: new RegExp(waiting.title) });
    expect(within(item).getByText(/Psychology · Card · \d+ min read/)).toBeDefined();
    expect(within(item).getByText('Not opened yet')).toBeDefined();
    expect(screen.getByRole('radio', { name: 'Unread' })).toHaveProperty('checked', true);
  });

  it('offers exactly three places: Unread, Saved and Done', async () => {
    await openLibrary();
    await listedTitles();

    expect(screen.getAllByRole('radio').map((radio) => radio.parentElement?.textContent)).toEqual([
      'Unread',
      'Saved',
      'Done',
    ]);
  });

  it('shows saved items in any stage under Saved, with the saved date', async () => {
    await openLibrary();
    chooseFilter('Saved');

    expect(await listedTitles()).toEqual([unread.title, read.title, done.title]);
    const item = screen.getByRole('button', { name: new RegExp(unread.title) });
    // The day is shown in the device's time zone; the fixture was saved on 3 December UTC.
    expect(within(item).getByText(/^Saved [34] December$/)).toBeDefined();
  });

  it('filters by stage and keeps the choice after a reload', async () => {
    const store = onboardedStore();
    const { unmount } = await openLibrary({ store });

    chooseFilter('Done');
    expect(await listedTitles()).toEqual([done.title]);
    unmount();

    await openLibrary({ store });
    expect(screen.getByRole('radio', { name: 'Done' })).toHaveProperty('checked', true);
  });

  it('opens an unread card, which stays Unread until Done moves it to Done', async () => {
    const { services } = await openLibrary();

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(waiting.title) }));
    await screen.findByRole('heading', { level: 1, name: waiting.title });
    expect(screen.queryByRole('button', { name: 'Remove from Library' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(
      services.outbox.pending().map(({ type, itemId, batchId }) => ({ type, itemId, batchId })),
    ).toEqual([
      { type: 'open', itemId: earlierLibraryItemFixtureId, batchId: null },
      { type: 'done', itemId: earlierLibraryItemFixtureId, batchId: null },
    ]);
    expect(await screen.findByText(/Nothing waiting/)).toBeDefined();
    chooseFilter('Done');
    expect(await listedTitles()).toEqual([waiting.title, done.title]);
  });

  it('removes a saved item from the reader, so it leaves Saved', async () => {
    const { services } = await openLibrary();
    chooseFilter('Saved');

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(read.title) }));
    await screen.findByRole('heading', { level: 1, name: read.title });
    fireEvent.click(screen.getByRole('button', { name: 'Remove from Library' }));

    expect(services.outbox.pending().at(-1)).toMatchObject({
      type: 'unsave',
      itemId: read.itemId,
      batchId: null,
    });
    expect(await listedTitles()).toEqual([unread.title, done.title]);
  });

  it('says what each empty filter is for', async () => {
    await openLibrary({
      feedSource: libraryAnswering(() => Promise.resolve(libraryResponseFixtures.empty)),
    });

    expect(
      await screen.findByText(
        /Nothing waiting\. Cards from earlier days that you haven't finished/,
      ),
    ).toBeDefined();
    chooseFilter('Saved');
    expect(
      await screen.findByText('Nothing saved yet. Save a card from Today to keep it here.'),
    ).toBeDefined();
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
    expect(await listedTitles()).toEqual([waiting.title]);
  });

  it('loads older items only on "Show older", and ends', async () => {
    const pages: Record<string, LibraryResponse> = {
      first: { items: [{ ...unread, saved: false, savedAt: null }], nextCursor: 'older' },
      older: {
        items: [
          {
            ...read,
            itemId: '00000000-0000-4000-8000-000000000099',
            saved: false,
            savedAt: null,
            state: 'unread',
          },
        ],
        nextCursor: null,
      },
    };
    const getLibrary = vi.fn<FeedSource['getLibrary']>(({ cursor }) =>
      Promise.resolve(pages[cursor ?? 'first'] ?? libraryResponseFixtures.empty),
    );
    await openLibrary({ feedSource: libraryAnswering(getLibrary) });

    expect(await listedTitles()).toEqual([unread.title]);
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));

    expect(await screen.findByText(read.title)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });
});
