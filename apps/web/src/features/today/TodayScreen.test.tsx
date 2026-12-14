import type { TodayResponse } from '@learning-feed/shared';
import {
  batchFixtures,
  contentDetailFixtures,
  itemFixtures,
  libraryItemFixtures,
  todayResponseFixtures,
} from '@learning-feed/shared/fixtures';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { createTodayCache } from '../../data/today-cache.js';
import { onboardedStore, renderApp } from '../../test-support.js';

const paperTitle = itemFixtures.paper.title;
const discussionTitle = itemFixtures.discussion.title;
const fifthTitle = itemFixtures.savedEarlier.title;
/** The last card is the science card from the library (LF-45). */
const lastTitle = contentDetailFixtures.science.card.title;

function sourceWith(getToday: FeedSource['getToday']): FeedSource {
  return { ...createFixtureFeedSource(), getToday };
}

function answering(response: TodayResponse): FeedSource {
  return sourceWith(() => Promise.resolve(response));
}

async function currentCard(): Promise<HTMLElement> {
  return screen.findByRole('article');
}

function press(key: string) {
  fireEvent.keyDown(document.body, { key });
}

function swipe(element: HTMLElement, deltaX: number, deltaY: number) {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 200, clientY: 400 });
  fireEvent.pointerUp(element, { pointerId: 1, clientX: 200 + deltaX, clientY: 400 + deltaY });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Today: states', () => {
  it('shows a loading state until the batch arrives', async () => {
    let resolve: (response: TodayResponse) => void = () => undefined;
    renderApp({
      feedSource: sourceWith(
        () =>
          new Promise((settle) => {
            resolve = settle;
          }),
      ),
    });

    expect(await screen.findByText("Loading today's batch…")).toBeDefined();
    act(() => {
      resolve(todayResponseFixtures.ready);
    });
    expect(await currentCard()).toBeDefined();
  });

  it('shows an error with a retry when the batch cannot load and none is cached', async () => {
    const getToday = vi
      .fn<FeedSource['getToday']>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(todayResponseFixtures.ready);
    renderApp({ feedSource: sourceWith(getToday) });

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load today's batch");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await currentCard()).toBeDefined();
  });

  it("shows the batch cached on the device at once, even when the source can't be reached", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = onboardedStore();
    createTodayCache(store).write('2026-12-04', todayResponseFixtures.ready);
    renderApp({
      store,
      feedSource: sourceWith(() => Promise.reject(new TypeError('Failed to fetch'))),
    });

    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks the source again on open when a batch is cached, so a newer answer replaces it', async () => {
    const store = onboardedStore();
    createTodayCache(store).write('2026-12-04', todayResponseFixtures.notBuiltYet);
    const getToday = vi.fn<FeedSource['getToday']>().mockResolvedValue(todayResponseFixtures.ready);
    renderApp({ store, feedSource: sourceWith(getToday) });

    expect(
      await screen.findByRole('heading', { name: "Today's batch isn't ready yet" }),
    ).toBeDefined();
    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
    expect(getToday).toHaveBeenCalledTimes(1);
  });

  it.each([
    [todayResponseFixtures.noSources, 'Nothing to build from yet'],
    [todayResponseFixtures.notBuiltYet, "Today's batch isn't ready yet"],
    [{ ...todayResponseFixtures.ready, cards: [] } satisfies TodayResponse, 'Nothing new today'],
  ])('shows an empty state when there is nothing to read (%#)', async (response, title) => {
    renderApp({ feedSource: answering(response) });

    expect(await screen.findByRole('heading', { name: title })).toBeDefined();
    expect(screen.queryByRole('article')).toBeNull();
  });
});

describe('Today: reading', () => {
  it('starts on the first undecided card with the progress, focus topic and full footer', async () => {
    renderApp();
    const card = await currentCard();

    expect(within(card).getByRole('heading', { name: paperTitle })).toBeDefined();
    expect(
      screen.getByRole('progressbar', { name: "Today's batch" }).getAttribute('aria-valuetext'),
    ).toBe('3 of 6');
    expect(screen.getByText('Focus · Systems design')).toBeDefined();
    expect(screen.getByText('Friday 4 December')).toBeDefined();
    const footer = within(card).getByRole('contentinfo');
    expect(within(footer).getByText('Example Papers Digest')).toBeDefined();
    expect(within(footer).getByText('AI research')).toBeDefined();
    expect(within(footer).getByText('4 days ago')).toBeDefined();
    expect(within(card).queryByText(/Why it's here/)).toBeNull();
  });

  it('saves a card: queues the action, says so, and moves to the next card', async () => {
    const { services } = renderApp();
    await currentCard();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(services.outbox.pending()).toMatchObject([
      { itemId: itemFixtures.paper.id, batchId: batchFixtures.today.id, type: 'save' },
    ]);
    expect(screen.getByText('Saved to Library')).toBeDefined();
    expect(
      within(await currentCard()).getByRole('heading', { name: discussionTitle }),
    ).toBeDefined();
  });

  it('undoes a save from the toast: removes it from the Library and shows the card again', async () => {
    const { services } = renderApp();
    await currentCard();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect(services.outbox.pending().map((action) => action.type)).toEqual(['save', 'unsave']);
    expect(services.outbox.pending()[1]?.itemId).toBe(itemFixtures.paper.id);
    expect(screen.getByText('Removed from Library')).toBeDefined();
    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('skips a card and moves on', async () => {
    const { services } = renderApp();
    await currentCard();

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

    expect(services.outbox.pending()[0]?.type).toBe('skip');
    expect(
      within(await currentCard()).getByRole('heading', { name: discussionTitle }),
    ).toBeDefined();
  });

  it('asks for more like this without leaving the card', async () => {
    const { services } = renderApp();
    await currentCard();

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('button', { name: 'More like this' }));

    expect(services.outbox.pending()[0]?.type).toBe('more_like_this');
    expect(screen.getByText('More like this, starting tomorrow.')).toBeDefined();
    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
  });

  it('keeps Skip and More like this behind "More options", which Escape closes (LF-66)', async () => {
    const { services } = renderApp();
    await currentCard();
    const more = screen.getByRole('button', { name: 'More options' });

    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();

    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Skip' })).toBeDefined();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'More like this' })).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(services.outbox.pending()).toEqual([]);
  });

  it('opens the item in a new tab and records the open', async () => {
    const { services } = renderApp();
    await currentCard();
    const open = screen.getByRole('link', { name: 'Open' });

    expect(open.getAttribute('href')).toBe(itemFixtures.paper.url);
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toBe('noopener noreferrer');
    fireEvent.click(open);
    expect(services.outbox.pending()[0]?.type).toBe('open');
  });

  it('keeps the place in the batch across a restart', async () => {
    const store = onboardedStore();
    const first = renderApp({ store });
    await currentCard();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    first.unmount();

    renderApp({ store });

    expect(
      within(await currentCard()).getByRole('heading', { name: discussionTitle }),
    ).toBeDefined();
  });
});

describe('Today: library cards (LF-45)', () => {
  const libraryReady: TodayResponse = {
    ...todayResponseFixtures.ready,
    cards: todayResponseFixtures.ready.cards.map((card, index) =>
      index === 0
        ? {
            ...card,
            kind: 'concept',
            reason: { code: 'key_concept', label: 'New in Science' },
            item: { ...card.item, url: null, title: 'Why the Earth has seasons' },
            source: null,
            content: {
              id: 'd0000000-0000-4000-8000-000000000001',
              type: 'card',
              subject: 'science',
              difficulty: 'beginner',
              readTimeMinutes: 2,
              cover: null,
            },
            topic: null,
            summary: 'Explain why the Earth has seasons.',
            decision: null,
            opened: false,
          }
        : { ...card, decision: 'save' as const },
    ),
  };

  it('shows a library card with its subject and read time, and no link out', async () => {
    renderApp({ feedSource: answering(libraryReady) });
    const card = await currentCard();

    expect(within(card).getByRole('heading', { name: 'Why the Earth has seasons' })).toBeDefined();
    expect(within(card).getByText('Science · 2 min')).toBeDefined();
    // No footer: the subject line at the top says it all (LF-77).
    expect(within(card).queryByRole('contentinfo')).toBeNull();
    expect(within(card).queryByRole('link')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Read this' })).toBeDefined();
  });

  it('keeps a new card free of a reason line: its subject already says it (LF-77)', async () => {
    renderApp({ feedSource: answering(libraryReady) });
    const card = await currentCard();

    expect(within(card).queryByText(/New in Science/)).toBeNull();
    expect(within(card).queryByText('Waiting in your Library')).toBeNull();
  });

  it('labels a card served again from Unread next to its chip (LF-77)', async () => {
    const [first, ...rest] = libraryReady.cards;
    if (first === undefined) throw new Error('The fixture has a first card');
    const waiting: TodayResponse = {
      ...libraryReady,
      cards: [
        { ...first, reason: { code: 'key_concept', label: 'Waiting in your Library' } },
        ...rest,
      ],
    };
    renderApp({ feedSource: answering(waiting) });
    const card = await currentCard();

    const kindLine = within(card).getByText('Not done').closest('p');
    expect(kindLine?.textContent).toContain('Waiting in your Library');
  });

  it('shows the subject’s cover above a library card that has none of its own (LF-62)', async () => {
    renderApp({ feedSource: answering(libraryReady) });
    const card = await currentCard();

    expect(within(card).getByText('Slow orbit')).toBeDefined();
    expect(card.querySelector('.cover-art svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('opens a library card in the reader with Enter, recording the open (LF-46)', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { services } = renderApp({ feedSource: answering(libraryReady) });
    await currentCard();

    press('Enter');

    expect(open).not.toHaveBeenCalled();
    expect(services.outbox.pending().map((action) => action.type)).toEqual(['open']);
    expect(await screen.findByRole('navigation', { name: 'Reader' })).toBeDefined();
  });
});

describe('Today: keyboard and gestures', () => {
  it('moves with j and k, saves with s and skips with x', async () => {
    const { services } = renderApp();
    await currentCard();

    press('j');
    expect(
      within(await currentCard()).getByRole('heading', { name: discussionTitle }),
    ).toBeDefined();
    press('k');
    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
    press('s');
    press('x');

    expect(services.outbox.pending().map((action) => action.type)).toEqual(['save', 'skip']);
    expect(within(await currentCard()).getByRole('heading', { name: fifthTitle })).toBeDefined();
  });

  it('opens the card with Enter', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderApp();
    await currentCard();

    press('Enter');

    expect(open).toHaveBeenCalledWith(itemFixtures.paper.url, '_blank', 'noopener,noreferrer');
  });

  it('reads swipes: up next, down previous, tap open; sideways swipes do nothing', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { services } = renderApp();

    swipe(await currentCard(), 0, -120);
    expect(
      within(await currentCard()).getByRole('heading', { name: discussionTitle }),
    ).toBeDefined();
    swipe(await currentCard(), 0, 120);
    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
    swipe(await currentCard(), 0, 0);
    expect(open).toHaveBeenCalledOnce();
    swipe(await currentCard(), 120, 0);
    swipe(await currentCard(), -120, 0);
    swipe(await currentCard(), 90, -60);

    expect(within(await currentCard()).getByRole('heading', { name: paperTitle })).toBeDefined();
    expect(services.outbox.pending().map((action) => action.type)).toEqual(['open']);
  });
});

describe('Today: the end of the batch', () => {
  it('turns the progress into Finish on the last card, and Finish leads to Done', async () => {
    renderApp();
    await currentCard();
    expect(screen.queryByRole('button', { name: 'Finish' })).toBeNull();
    press('j');
    press('j');
    press('j');

    expect(within(await currentCard()).getByRole('heading', { name: lastTitle })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));

    expect(await screen.findByRole('heading', { name: "You're done for today." })).toBeDefined();
    expect(screen.queryByText(/load more/i)).toBeNull();
  });

  it('moves past the last card to Done with the counts of what was read and saved', async () => {
    renderApp();
    await currentCard();
    press('s');
    press('x');
    press('s');
    press('x');

    const done = await screen.findByRole('region', { name: "You're done for today." });
    const counts = within(done)
      .getAllByRole('definition')
      .map((count) => count.textContent);
    // Six cards read; card 1 saved earlier on the server, cards 3 and 5 saved here.
    expect(counts).toEqual(['6', '3']);
  });

  it('offers three ways out of Done, one of them back to the cards (LF-68)', async () => {
    renderApp();
    await currentCard();
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));

    const done = await screen.findByRole('region', { name: "You're done for today." });
    expect(
      within(done)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(["Back to today's cards", 'Review a saved item', 'Close']);
    fireEvent.click(within(done).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('heading', { name: 'See you tomorrow.' })).toBeDefined();
  });

  it("keeps today's cards after the end: back to the first card from Done or after Close", async () => {
    renderApp();
    await currentCard();
    const position = () =>
      screen.getByRole('progressbar', { name: "Today's batch" }).getAttribute('aria-valuetext');
    function readToTheEnd() {
      while (screen.queryByRole('button', { name: 'Next card' }) !== null) {
        fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
      }
    }

    readToTheEnd();
    fireEvent.click(await screen.findByRole('button', { name: "Back to today's cards" }));
    await currentCard();
    expect(position()).toMatch(/^1 of /);

    readToTheEnd();
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: "Back to today's cards" }));
    await currentCard();
    expect(position()).toMatch(/^1 of /);
  });

  it('shows where each card stands: Not done, Saved; a skipped card is still Not done (LF-70)', async () => {
    renderApp();
    expect(within(await currentCard()).getByText('Not done')).toBeDefined();

    press('s');
    press('k');
    expect(within(await currentCard()).getByText('Saved')).toBeDefined();

    press('j');
    press('x');
    press('k');
    expect(within(await currentCard()).getByText('Not done')).toBeDefined();
  });

  it('keeps the optional reflection on the device', async () => {
    const store = onboardedStore();
    const first = renderApp({ store });
    await currentCard();
    press('j');
    press('j');
    press('j');
    press('j');
    fireEvent.change(await screen.findByLabelText(/one thing that stuck/), {
      target: { value: 'Bound the queue.' },
    });
    first.unmount();

    renderApp({ store });

    expect((await screen.findByLabelText<HTMLInputElement>(/one thing that stuck/)).value).toBe(
      'Bound the queue.',
    );
  });

  it('sends "Review a saved item" to the Library, on Saved whatever was chosen last', async () => {
    const store = onboardedStore();
    store.write('lf.library-filter.v1', JSON.stringify('done'));
    renderApp({ store });
    await currentCard();
    press('j');
    press('j');
    press('j');
    press('j');

    fireEvent.click(await screen.findByRole('button', { name: 'Review a saved item' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Library' })).toBeDefined();
    expect(screen.getByRole('radio', { name: 'Saved' })).toHaveProperty('checked', true);
  });
});

describe('Done: into the Library (LF-21)', () => {
  /** Reaches Done by saving the paper (card 3) and skipping the rest. */
  async function finishBatch() {
    await currentCard();
    press('s');
    press('x');
    press('x');
    press('x');
    return screen.findByRole('region', { name: "You're done for today." });
  }

  const longWaiting = { ...libraryItemFixtures.unread, savedAt: '2026-11-30T08:00:00Z' };

  function withLongestUnread(item: typeof longWaiting | null): FeedSource {
    const fixtures = createFixtureFeedSource();
    return {
      ...fixtures,
      getLibrary: (request, signal) =>
        request.order === 'oldest'
          ? Promise.resolve({ items: item === null ? [] : [item], nextCursor: null })
          : fixtures.getLibrary(request, signal),
    };
  }

  it("lists what was saved today, including the server's earlier saves", async () => {
    renderApp();
    const done = await finishBatch();

    const saved = within(done).getByRole('region', { name: 'Saved today' });
    expect(
      within(saved)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([todayResponseFixtures.ready.cards[0]?.item.title, paperTitle]);
  });

  it('offers one older unread item worth revisiting, and Open reads it', async () => {
    const { services } = renderApp({ feedSource: withLongestUnread(longWaiting) });
    const done = await finishBatch();

    const revisit = await within(done).findByRole('region', { name: 'Worth revisiting' });
    expect(within(revisit).getByText(longWaiting.title)).toBeDefined();
    fireEvent.click(within(revisit).getByRole('button', { name: `Open ${longWaiting.title}` }));

    expect(services.outbox.pending().at(-1)).toMatchObject({
      type: 'open',
      itemId: longWaiting.itemId,
      batchId: null,
    });
    expect(await screen.findByRole('heading', { level: 1, name: longWaiting.title })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Remove from Library' })).toBeDefined();
  });

  it('offers nothing to revisit when the oldest unread item is recent, or there is none', async () => {
    renderApp({
      feedSource: withLongestUnread({ ...longWaiting, savedAt: '2026-12-02T09:00:00Z' }),
    });
    await finishBatch();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('region', { name: 'Worth revisiting' })).toBeNull();
    cleanup();

    renderApp({ feedSource: withLongestUnread(null) });
    await finishBatch();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('region', { name: 'Worth revisiting' })).toBeNull();
  });
});

describe('Today: revisits (LF-73)', () => {
  const library = todayResponseFixtures.ready.cards.at(-1);
  if (library === undefined) throw new Error('The ready fixture has a library card');
  const revisit = {
    ...library,
    position: 1,
    kind: 'resurfaced' as const,
    reason: { code: 'key_concept' as const, label: 'A quick look back' },
    done: true,
    revisit: {
      quickCheck: {
        question: 'When is the Earth closest to the Sun?',
        options: ['In July', 'In early January'],
        answerIndex: 1,
      },
      keyIdea: 'The tilt of the Earth, not its distance from the Sun, makes the seasons.',
    },
  };
  const withRevisit: TodayResponse = { ...todayResponseFixtures.ready, cards: [revisit] };

  it('asks the quick check, then says whether it was right and shows the Key idea', async () => {
    const { services } = renderApp({ feedSource: answering(withRevisit) });
    const card = await currentCard();

    expect(within(card).getByText('Look back')).toBeDefined();
    expect(within(card).getByText('When is the Earth closest to the Sun?')).toBeDefined();
    expect(within(card).queryByText(revisit.revisit.keyIdea)).toBeNull();

    fireEvent.click(within(card).getByRole('button', { name: 'In July' }));

    expect(within(card).getByText('Not quite. The answer is: In early January')).toBeDefined();
    expect(within(card).getByText(revisit.revisit.keyIdea)).toBeDefined();
    fireEvent.click(within(card).getByRole('button', { name: 'In early January' }));
    expect(services.outbox.pending().map((action) => [action.type, action.itemId])).toEqual([
      ['answer', revisit.item.id],
    ]);
  });

  it('shows a card without a revisit as before', async () => {
    renderApp({
      feedSource: answering({ ...withRevisit, cards: [{ ...revisit, revisit: null }] }),
    });
    const card = await currentCard();

    expect(within(card).queryByText('When is the Earth closest to the Sun?')).toBeNull();
    expect(within(card).getByText(library.summary ?? '')).toBeDefined();
  });
});
