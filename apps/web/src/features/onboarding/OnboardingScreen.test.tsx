import { cleanup, fireEvent, screen, within } from '@testing-library/react';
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
  await screen.findByRole('heading', { name: 'What do you want to understand better?' });
  for (const name of names) {
    fireEvent.click(screen.getByRole('button', { name }));
  }
}

describe('Onboarding', () => {
  it('needs at least one subject before moving on', async () => {
    renderApp({ store: createMemoryStore() });
    await screen.findByRole('heading', { name: 'What do you want to understand better?' });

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
    expect(loadOnboarding(store)?.paceMinutes).toBe(10);
    expect(await feedSource.getSettings(signal)).toMatchObject({ paceMinutes: 10 });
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

  it('asks for a pace in minutes, with the ideas each brings, and saves the one picked', async () => {
    const feedSource = createFixtureFeedSource();
    renderApp({ store: createMemoryStore(), feedSource });
    await pickSubjects(['Science']);

    const paces = screen.getByRole('group', { name: 'A comfortable daily pace' });
    expect(
      within(paces)
        .getAllByRole('radio')
        .map((radio) => radio.closest('label')?.textContent),
    ).toEqual(['5 min3 ideas', '10 min5 ideas', '15 min8 ideas']);
    expect(within(paces).getByRole<HTMLInputElement>('radio', { name: /10 min/ }).checked).toBe(
      true,
    );
    fireEvent.click(within(paces).getByRole('radio', { name: /^5 min/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(await feedSource.getSettings(signal)).toMatchObject({ paceMinutes: 5, batchSize: 10 });
  });

  async function reachInstallStep(installState: 'manual' | 'available' | 'installed') {
    renderApp({ store: createMemoryStore(), installState });
    await pickSubjects(['Science']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Install the app' })).toBeDefined();
  }

  it('suggests installing the app, with the menu steps when the browser has no dialog (LF-78)', async () => {
    await reachInstallStep('manual');

    expect(screen.getByText(/open your browser's menu and choose/)).toBeDefined();
    expect(screen.queryByText(/LinkedIn/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Start reading' })).toBeDefined();
  });

  it('offers the browser’s install dialog when it has one (LF-78)', async () => {
    await reachInstallStep('available');

    expect(screen.getByRole('button', { name: 'Install Learning Feed' })).toBeDefined();
  });

  it('says so when the app is already installed (LF-78)', async () => {
    await reachInstallStep('installed');

    expect(screen.getByText('Learning Feed is already installed on this device.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Install Learning Feed' })).toBeNull();
  });

  it('still counts as done for a device that onboarded with topics and a batch size', () => {
    const store = createMemoryStore();
    store.write(
      'lf.onboarding.v1',
      JSON.stringify({
        topicIds: ['a0000000-0000-4000-8000-000000000001'],
        batchSize: 10,
        completedAt: '2026-12-01T08:00:00Z',
      }),
    );

    expect(loadOnboarding(store)).toEqual({ completedAt: '2026-12-01T08:00:00Z' });
  });
});
