import type { ListSourcesResponse, ListTopicsResponse, SourceView } from '@learning-feed/shared';
import {
  fixtureId,
  sourceFixtures,
  sourcesApiFixtures,
  topicFixtures,
} from '@learning-feed/shared/fixtures';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { NetworkError, RejectedRequestError } from '../../data/request-errors.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { renderApp } from '../../test-support.js';

const blogName = sourceFixtures.engineeringBlog.name;
const papersName = sourceFixtures.mutedPapers.name;

function withSources(overrides: Partial<FeedSource>): FeedSource {
  return { ...createFixtureFeedSource(), ...overrides };
}

async function openSources(feedSource: FeedSource = createFixtureFeedSource()) {
  renderApp({ feedSource });
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Sources' }));
  expect(screen.getByRole('heading', { level: 1, name: 'Sources' })).toBeDefined();
}

async function rowOf(name: string): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 2, name });
  const row = heading.closest('li');
  if (row === null) throw new Error(`${name} is not in a list item`);
  return row;
}

function urlField(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Add a source' });
}

function addUrl(url: string) {
  fireEvent.change(urlField(), { target: { value: url } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

function sourceNamed(name: string, n: number): SourceView {
  const [template] = sourcesApiFixtures.listResponse.items;
  if (template === undefined) throw new Error('The list fixture is empty');
  return {
    ...template,
    id: fixtureId('source', n),
    name,
    url: `https://feeds.example.com/${String(n)}`,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Sources: the list', () => {
  it('shows each source with its type, weight, mute switch, numbers and last fetch', async () => {
    await openSources();
    const blog = await rowOf(blogName);

    expect(within(blog).getByText('Feed')).toBeDefined();
    expect(within(blog).getByText('engineering.example.com')).toBeDefined();
    expect(within(blog).getByText('42 items')).toBeDefined();
    expect(within(blog).getByText('Fetched 3 hours ago')).toBeDefined();
    expect(
      within(blog).getByRole<HTMLSelectElement>('combobox', { name: `Weight for ${blogName}` })
        .value,
    ).toBe('4');
    expect(
      within(blog).getByRole<HTMLInputElement>('switch', { name: `Mute ${blogName}` }).checked,
    ).toBe(false);

    const hackerNews = await rowOf(sourceFixtures.hackerNews.name);
    expect(within(hackerNews).getByText('Hacker News')).toBeDefined();
    expect(
      within(hackerNews).getByText('Last fetch failed: Timed out after 10 seconds'),
    ).toBeDefined();

    const papers = await rowOf(papersName);
    expect(within(papers).getByText('Muted')).toBeDefined();
  });

  it('shows how many cards each source had shown, saved and skipped in the last 30 days', async () => {
    const source = sourceNamed('Counted source', 51);
    await openSources(
      withSources({
        listSources: () =>
          Promise.resolve({
            items: [
              {
                ...source,
                stats: {
                  ...source.stats,
                  itemsLast30Days: 1,
                  shownLast30Days: 12,
                  savedLast30Days: 1,
                  skippedLast30Days: 4,
                },
              },
            ],
            nextCursor: null,
          }),
      }),
    );
    const row = await rowOf('Counted source');

    expect(within(row).getByText('Last 30 days')).toBeDefined();
    // Each number sits next to its label in a description list, so it is read with it.
    const pairs = within(row)
      .getAllByRole('term')
      .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent ?? ''}`);
    expect(pairs).toEqual([
      'Fetched: 1 item',
      'Shown: 12 cards',
      'Saved: 1 item',
      'Skipped: 4 items',
    ]);
  });

  it('says plainly when saves are not tracked yet instead of showing zero', async () => {
    const source = sourceNamed('Fresh source', 50);
    await openSources(
      withSources({
        listSources: () =>
          Promise.resolve({
            items: [{ ...source, stats: { ...source.stats, savedLast30Days: null } }],
            nextCursor: null,
          }),
      }),
    );

    expect(within(await rowOf('Fresh source')).getByText('Not tracked yet')).toBeDefined();
  });

  it('shows a loading state until the sources arrive', async () => {
    let resolve: (response: ListSourcesResponse) => void = () => undefined;
    await openSources(
      withSources({
        listSources: () =>
          new Promise((settle) => {
            resolve = settle;
          }),
      }),
    );

    expect(await screen.findByText('Loading your sources…')).toBeDefined();
    act(() => {
      resolve(sourcesApiFixtures.listResponse);
    });
    expect(await rowOf(blogName)).toBeDefined();
  });

  it('shows an error with a retry when the sources cannot load', async () => {
    const listSources = vi
      .fn<FeedSource['listSources']>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(sourcesApiFixtures.listResponse);
    await openSources(withSources({ listSources }));

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load your sources");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await rowOf(blogName)).toBeDefined();
  });

  it('invites the first source when there are none', async () => {
    await openSources(
      withSources({ listSources: () => Promise.resolve({ items: [], nextCursor: null }) }),
    );

    expect(await screen.findByRole('heading', { name: 'No sources yet' })).toBeDefined();
  });

  it('loads the next page on request and stops at the last one', async () => {
    const listSources = vi.fn<FeedSource['listSources']>(({ cursor }) =>
      Promise.resolve(
        cursor === undefined
          ? { items: [sourceNamed('First page source', 60)], nextCursor: 'page-2' }
          : { items: [sourceNamed('Second page source', 61)], nextCursor: null },
      ),
    );
    await openSources(withSources({ listSources }));
    expect(await rowOf('First page source')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Show more sources' }));

    expect(await rowOf('Second page source')).toBeDefined();
    expect(listSources).toHaveBeenLastCalledWith(
      { cursor: 'page-2', limit: 20 },
      expect.any(AbortSignal),
    );
    expect(screen.queryByRole('button', { name: 'Show more sources' })).toBeNull();
  });
});

describe('Sources: a failed next page', () => {
  it('keeps the sources already shown and says the next page did not load', async () => {
    const listSources = vi.fn<FeedSource['listSources']>(({ cursor }) =>
      cursor === undefined
        ? Promise.resolve({ items: [sourceNamed('First page source', 70)], nextCursor: 'page-2' })
        : Promise.reject(new TypeError('Failed to fetch')),
    );
    await openSources(withSources({ listSources }));
    await rowOf('First page source');

    fireEvent.click(screen.getByRole('button', { name: 'Show more sources' }));

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load more sources");
    expect(await rowOf('First page source')).toBeDefined();
  });
});

describe('Sources: weight and mute', () => {
  it('sends a new weight and shows the stored value', async () => {
    const feedSource = createFixtureFeedSource();
    const updateSource = vi.spyOn(feedSource, 'updateSource');
    await openSources(feedSource);
    const blog = await rowOf(blogName);
    const weight = within(blog).getByRole<HTMLSelectElement>('combobox', {
      name: `Weight for ${blogName}`,
    });

    fireEvent.change(weight, { target: { value: '5' } });

    await vi.waitFor(() => {
      expect(updateSource).toHaveBeenCalledWith(sourceFixtures.engineeringBlog.id, { weight: 5 });
    });
    await vi.waitFor(() => {
      expect(weight.disabled).toBe(false);
    });
    expect(weight.value).toBe('5');
  });

  it('mutes a source and marks it muted', async () => {
    await openSources();
    const blog = await rowOf(blogName);

    fireEvent.click(within(blog).getByRole('switch', { name: `Mute ${blogName}` }));

    expect(await within(blog).findByText('Muted')).toBeDefined();
    expect(
      within(blog).getByRole<HTMLInputElement>('switch', { name: `Mute ${blogName}` }).checked,
    ).toBe(true);
  });

  it('announces a failed change and shows the stored value again', async () => {
    await openSources(
      withSources({ updateSource: () => Promise.reject(new TypeError('Failed to fetch')) }),
    );
    const blog = await rowOf(blogName);
    const mute = within(blog).getByRole<HTMLInputElement>('switch', { name: `Mute ${blogName}` });

    fireEvent.click(mute);

    expect((await within(blog).findByRole('alert')).textContent).toContain(
      'Could not save that change',
    );
    expect(mute.checked).toBe(false);
  });
});

describe('Sources: adding by URL', () => {
  it('adds a pasted URL, shows it first and clears the field', async () => {
    const feedSource = createFixtureFeedSource();
    const addSource = vi.spyOn(feedSource, 'addSource');
    await openSources(feedSource);
    await rowOf(blogName);

    addUrl('  https://www.youtube.com/@exampletalks  ');

    await vi.waitFor(() => {
      expect(addSource).toHaveBeenCalledWith({
        url: 'https://www.youtube.com/@exampletalks',
        topicIds: [],
      });
    });
    expect(await screen.findByText('Added www.youtube.com.')).toBeDefined();
    const names = within(screen.getByRole('list', { name: 'Your sources' }))
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
    expect(names[0]).toBe('www.youtube.com');
    expect(urlField().value).toBe('');
  });

  it('checks the address before sending it and shows the problem next to the field', async () => {
    const feedSource = createFixtureFeedSource();
    const addSource = vi.spyOn(feedSource, 'addSource');
    await openSources(feedSource);

    addUrl('example.com');

    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('Enter a full web address, starting with https://');
    expect(urlField().getAttribute('aria-invalid')).toBe('true');
    expect(urlField().getAttribute('aria-describedby')).toContain(error.id);
    expect(addSource).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when no feed is found, next to the field', async () => {
    const reason =
      'This page does not link to an RSS or Atom feed. If the site has one, paste the feed’s own address.';
    await openSources(
      withSources({
        addSource: () => Promise.reject(new RejectedRequestError(reason, { url: [reason] })),
      }),
    );

    addUrl('https://plain.example.com/');

    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(reason);
    expect(urlField().getAttribute('aria-describedby')).toContain(error.id);
    expect(urlField().value).toBe('https://plain.example.com/');
  });

  it('refuses a source already followed', async () => {
    await openSources();

    addUrl(sourceFixtures.engineeringBlog.url);

    expect((await screen.findByRole('alert')).textContent).toBe('You already follow this source.');
  });

  it('says the server could not be reached when the request fails outright', async () => {
    await openSources(
      withSources({ addSource: () => Promise.reject(new TypeError('Failed to fetch')) }),
    );

    addUrl('https://engineering.example.com/');

    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach the server');
  });

  it('clears the error once the address is edited', async () => {
    await openSources();
    addUrl('nope');
    await screen.findByRole('alert');

    fireEvent.change(urlField(), { target: { value: 'https://' } });

    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Sources: filing a new source under topics', () => {
  it('lists the user’s topics and sends the ticked ones with the new source', async () => {
    const feedSource = createFixtureFeedSource();
    const addSource = vi.spyOn(feedSource, 'addSource');
    await openSources(feedSource);
    const picker = await screen.findByRole('group', { name: 'Topics (optional)' });

    fireEvent.click(await within(picker).findByRole('checkbox', { name: 'Systems design' }));
    addUrl('https://blog.example.net/');

    await vi.waitFor(() => {
      expect(addSource).toHaveBeenCalledWith({
        url: 'https://blog.example.net/',
        topicIds: [topicFixtures.systemsDesign.id],
      });
    });
    expect(await screen.findByText('Added blog.example.net.')).toBeDefined();
    expect(
      within(picker).getByRole<HTMLInputElement>('checkbox', { name: 'Systems design' }).checked,
    ).toBe(false);
  });

  it('shows a loading state until the topics arrive', async () => {
    let answer: (page: ListTopicsResponse) => void = () => undefined;
    await openSources(
      withSources({
        listTopics: () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      }),
    );

    expect(await screen.findByText('Loading your topics…')).toBeDefined();
    act(() => {
      answer({ items: [], nextCursor: null });
    });
    expect(await screen.findByText(/No topics yet/)).toBeDefined();
  });

  it('says when the topics cannot load, still allows adding, and retries on request', async () => {
    const working = createFixtureFeedSource();
    const listTopics = vi
      .fn<FeedSource['listTopics']>()
      .mockRejectedValueOnce(new NetworkError('Could not reach the server.'))
      .mockImplementation((query, signal) => working.listTopics(query, signal));
    await openSources({ ...working, listTopics });

    expect(await screen.findByText(/load your topics/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Add' }).hasAttribute('disabled')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('checkbox', { name: 'AI research' })).toBeDefined();
  });
});
