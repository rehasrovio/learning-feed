import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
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

  it('keeps the starter sources the user approves, and needs at least one', async () => {
    const store = createMemoryStore();
    renderApp({ store });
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

    const choices = loadOnboarding(store);
    expect(choices?.sourceIds).toHaveLength(1);
    expect(choices?.batchSize).toBe(10);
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
