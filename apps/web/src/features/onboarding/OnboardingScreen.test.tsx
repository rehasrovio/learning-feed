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

const signal = new AbortController().signal;

async function pickSubjects(names: readonly string[]) {
  await screen.findByRole('heading', { name: 'What do you want to get good at?' });
  for (const name of names) {
    fireEvent.click(screen.getByRole('button', { name }));
  }
}

describe('Onboarding', () => {
  it('needs at least one subject before moving on', async () => {
    renderApp({ store: createMemoryStore() });
    await screen.findByRole('heading', { name: 'What do you want to get good at?' });

    const next = screen.getByRole('button', { name: 'Continue' });
    expect(next.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Pick at least one.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Science' }));
    expect(next.hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: 'Science' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('follows the picked subjects on the server and opens Today', async () => {
    const store = createMemoryStore();
    const feedSource = createFixtureFeedSource();
    renderApp({ store, feedSource });
    await pickSubjects(['Science', 'Psychology']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect((await feedSource.getSubjects(signal)).followed.toSorted()).toEqual([
      'psychology',
      'science',
    ]);
    expect(loadOnboarding(store)?.batchSize).toBe(10);
  });

  it('says why the choices could not be saved and finishes on a second try', async () => {
    const working = createFixtureFeedSource();
    const updateSubjects = vi
      .fn<typeof working.updateSubjects>()
      .mockRejectedValueOnce(new NetworkError('Could not reach the server.'))
      .mockImplementation((followed) => working.updateSubjects(followed));
    const store = createMemoryStore();
    renderApp({ store, feedSource: { ...working, updateSubjects } });
    await pickSubjects(['Technology']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save your choices. Check your connection and try again.',
    );
    expect(loadOnboarding(store)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(loadOnboarding(store)).not.toBeNull();
  });

  it('offers to add the app to the home screen', async () => {
    renderApp({ store: createMemoryStore() });
    await pickSubjects(['Science']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Put it where LinkedIn was' })).toBeDefined();
    expect(screen.getByText(/Add to Home Screen/)).toBeDefined();
  });

  it('still counts as done for a device that onboarded with topics before LF-54', () => {
    const store = createMemoryStore();
    store.write(
      'lf.onboarding.v1',
      JSON.stringify({
        topicIds: ['a0000000-0000-4000-8000-000000000001'],
        batchSize: 10,
        completedAt: '2026-12-01T08:00:00Z',
      }),
    );

    expect(loadOnboarding(store)).toEqual({ batchSize: 10, completedAt: '2026-12-01T08:00:00Z' });
  });
});
