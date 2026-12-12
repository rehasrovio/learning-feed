import {
  batchFixtures,
  contentDetailFixtures,
  libraryItemFixtureId,
} from '@learning-feed/shared/fixtures';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError, RejectedRequestError } from '../../data/request-errors.js';
import { renderApp } from '../../test-support.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const card = contentDetailFixtures.science.card;
const lesson = contentDetailFixtures.science.lesson;

/** Today opens on card 3 of 6; the library card is the last. */
async function openLibraryCard(options: Parameters<typeof renderApp>[0] = {}) {
  const rendered = renderApp(options);
  await screen.findByRole('article');
  for (let step = 0; step < 3; step += 1) {
    fireEvent.keyDown(document.body, { key: 'j' });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Read this' }));
  await screen.findByRole('heading', { level: 1, name: card.document.title });
  return rendered;
}

describe('the reader: a card (LF-46)', () => {
  it('shows the card in its format, with its sources and where to go deeper', async () => {
    await openLibraryCard();
    const article = screen.getByRole('article', { name: card.document.title });

    expect(
      within(article).getByText(`Science · Card · ${String(card.readTimeMinutes)} min read`),
    ).toBeDefined();
    for (const heading of [
      'Key idea',
      'Why it matters',
      'Try it',
      'Remember this',
      'Sources',
      'Go deeper',
    ]) {
      expect(within(article).getByRole('heading', { name: heading })).toBeDefined();
    }
    const [source] = card.sources;
    if (source === undefined) throw new Error('The fixture card cites a source');
    expect(within(article).getByRole('link', { name: source.title }).getAttribute('href')).toBe(
      source.url,
    );
    expect(within(article).getByText(`· ${source.publisher}`)).toBeDefined();
    expect(document.activeElement?.textContent).toBe(card.document.title);
  });

  it('records the open and, on Done, done on the batch card, then returns to Today', async () => {
    const { services } = await openLibraryCard();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(
      services.outbox.pending().map(({ type, itemId, batchId }) => ({ type, itemId, batchId })),
    ).toEqual([
      { type: 'open', itemId: libraryItemFixtureId, batchId: batchFixtures.today.id },
      { type: 'done', itemId: libraryItemFixtureId, batchId: batchFixtures.today.id },
    ]);
    expect(
      await screen.findByRole('heading', { level: 2, name: card.document.title }),
    ).toBeDefined();
  });

  it('closes without recording done', async () => {
    const { services } = await openLibraryCard();
    expect(screen.queryByRole('button', { name: 'Remove from Library' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(services.outbox.pending().map((action) => action.type)).toEqual(['open']);
    expect(screen.queryByRole('navigation', { name: 'Reader' })).toBeNull();
  });
});

describe('the reader: a lesson (LF-46)', () => {
  async function openLesson() {
    const rendered = await openLibraryCard();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(lesson.document.title) }));
    await screen.findByRole('heading', { level: 1, name: lesson.document.title });
    return rendered;
  }

  it('goes section by section to the questions, which reveal their answers on request', async () => {
    await openLesson();
    if (lesson.document.type !== 'lesson') throw new Error('The fixture is a lesson');
    const { sections, questions } = lesson.document.body;
    const [firstSection] = sections;
    if (firstSection === undefined) throw new Error('The fixture lesson has sections');

    expect(screen.getByText(`Section 1 of ${String(sections.length)}`)).toBeDefined();
    expect(screen.getByRole('heading', { name: firstSection.heading })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Read first' })).toBeDefined();
    for (let step = 1; step <= sections.length; step += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }

    expect(screen.getByRole('heading', { name: 'Check your understanding' })).toBeDefined();
    const first = questions[0];
    expect(screen.queryByText(first?.answer ?? '')).toBeNull();
    const [firstReveal] = screen.getAllByRole('button', { name: 'Show answer' });
    if (firstReveal === undefined) throw new Error('The lesson has no questions');
    fireEvent.click(firstReveal);
    expect(screen.getByText(first?.answer ?? '')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Finish lesson' })).toBeDefined();
  });

  it('walks Back to the card it was opened from, and records nothing for the linked lesson', async () => {
    const { services } = await openLesson();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: card.document.title }),
    ).toBeDefined();
    expect(services.outbox.pending().map((action) => action.type)).toEqual(['open']);
  });
});

describe('the reader: when content cannot be read', () => {
  it('says the content was withdrawn when the library no longer has it', async () => {
    const working = createFixtureFeedSource();
    await openLibraryCard({
      feedSource: {
        ...working,
        getContent: (id, signal) =>
          id === lesson.id
            ? Promise.reject(new RejectedRequestError('Not found', {}, 'not_found'))
            : working.getContent(id, signal),
      },
    });

    fireEvent.click(screen.getByRole('button', { name: new RegExp(lesson.document.title) }));

    expect(
      await screen.findByRole('heading', { name: 'This is no longer in the library' }),
    ).toBeDefined();
  });

  it('offers a retry when the content cannot be reached', async () => {
    const working = createFixtureFeedSource();
    const getContent = vi
      .fn<typeof working.getContent>()
      .mockImplementation((id, signal) => working.getContent(id, signal))
      .mockRejectedValueOnce(new NetworkError('offline'));
    renderApp({ feedSource: { ...working, getContent } });
    await screen.findByRole('article');
    for (let step = 0; step < 3; step += 1) fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.click(screen.getByRole('button', { name: 'Read this' }));

    expect(await screen.findByRole('heading', { name: "Couldn't open this" })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: card.document.title }),
    ).toBeDefined();
  });
});
