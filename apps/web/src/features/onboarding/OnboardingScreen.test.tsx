import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError } from '../../data/request-errors.js';
import { createMemoryStore } from '../../platform/storage.js';
import { renderApp } from '../../test-support.js';
import { loadOnboarding } from './onboarding-store.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function pickTopics(names: readonly string[]) {
  await screen.findByRole('heading', { name: 'What do you want to get good at?' });
  for (const name of names) {
    fireEvent.click(screen.getByRole('button', { name }));
  }
}

describe('Onboarding', () => {
  it('needs at least three topics before moving on', async () => {
    renderApp({ store: createMemoryStore() });
    await pickTopics(['Systems design', 'AI research']);

    const next = screen.getByRole('button', { name: 'Continue to sources' });
    expect(next.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('2 of 5 picked, at least 3 needed')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Databases' }));
    expect(next.hasAttribute('disabled')).toBe(false);
  });

  it('stops at five topics', async () => {
    renderApp({ store: createMemoryStore() });
    await pickTopics(['Systems design', 'AI research', 'Databases', 'Security', 'Web performance']);

    expect(screen.getByRole('button', { name: 'Developer tools' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.getByRole('button', { name: 'Security' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('adds only the starter sources the user approves, and needs at least one', async () => {
    const store = createMemoryStore();
    const feedSource = createFixtureFeedSource();
    const addSource = vi.spyOn(feedSource, 'addSource');
    renderApp({ store, feedSource });
    await pickTopics(['Systems design', 'AI research', 'Databases']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to sources' }));

    const sources = screen.getAllByRole('checkbox');
    expect(sources.every((box) => (box as HTMLInputElement).checked)).toBe(true);
    for (const box of sources) {
      fireEvent.click(box);
    }
    expect(screen.getByRole('button', { name: 'Continue' }).hasAttribute('disabled')).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: /Example Talks/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(addSource).toHaveBeenCalledOnce();
    expect(addSource.mock.calls[0]?.[0].url).toContain('youtube.com');
    expect(loadOnboarding(store)?.batchSize).toBe(10);
  });

  it('creates the picked topics on the server and keeps their ids', async () => {
    const store = createMemoryStore();
    const feedSource = createFixtureFeedSource();
    renderApp({ store, feedSource });
    await pickTopics(['Systems design', 'Databases', 'Security']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to sources' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    const topics = await feedSource.listTopics({ limit: 100 }, new AbortController().signal);
    const byName = new Map(topics.items.map((topic) => [topic.name, topic.id]));
    expect(loadOnboarding(store)?.topicIds).toEqual([
      byName.get('Systems design'),
      byName.get('Databases'),
      byName.get('Security'),
    ]);
  });

  it('says why the choices could not be saved and finishes on a second try', async () => {
    const working = createFixtureFeedSource();
    const createTopic = vi
      .fn<typeof working.createTopic>()
      .mockRejectedValueOnce(new NetworkError('Could not reach the server.'))
      .mockImplementation((request) => working.createTopic(request));
    const store = createMemoryStore();
    renderApp({ store, feedSource: { ...working, createTopic } });
    await pickTopics(['Databases', 'Security', 'Developer tools']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to sources' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save your choices. Check your connection and try again.',
    );
    expect(loadOnboarding(store)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(loadOnboarding(store)?.topicIds).toHaveLength(3);
  });

  it('offers to add the app to the home screen', async () => {
    renderApp({ store: createMemoryStore() });
    await pickTopics(['Systems design', 'AI research', 'Databases']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to sources' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Put it where LinkedIn was' })).toBeDefined();
    expect(screen.getByText(/Add to Home Screen/)).toBeDefined();
  });

  it('shows an error with a retry when the choices cannot load', async () => {
    const working = createFixtureFeedSource();
    const getOnboardingOptions = vi
      .fn<typeof working.getOnboardingOptions>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation((signal) => working.getOnboardingOptions(signal));
    renderApp({ store: createMemoryStore(), feedSource: { ...working, getOnboardingOptions } });

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't load the starting choices",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByRole('heading', { name: 'What do you want to get good at?' }),
    ).toBeDefined();
  });
});
