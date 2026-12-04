import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { loadOnboarding } from '../features/onboarding/onboarding-store.js';
import { createMemoryStore } from '../platform/storage.js';
import { renderApp } from '../test-support.js';

afterEach(cleanup);

describe('App', () => {
  it('starts with onboarding on first run and lands on Today when it is finished', async () => {
    const store = createMemoryStore();
    renderApp({ store });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'What do you want to get good at?' }),
    ).toBeDefined();
    for (const topic of ['Systems design', 'AI research', 'Databases']) {
      fireEvent.click(screen.getByRole('button', { name: topic }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue to sources' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('radio', { name: '20 cards' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(loadOnboarding(store)?.batchSize).toBe(20);
  });

  it('opens on Today once onboarding is done', async () => {
    renderApp();

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
  });

  it('has three tabs only, and says plainly which screens come later', async () => {
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Main' });

    expect(
      within(nav)
        .getAllByRole('button')
        .map((tab) => tab.textContent),
    ).toEqual(['Today', 'Library', 'Sources']);
    fireEvent.click(within(nav).getByRole('button', { name: 'Library' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Library' })).toBeDefined();
    expect(screen.getByText('Coming later')).toBeDefined();
    expect(within(nav).getByRole('button', { name: 'Library' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });
});
