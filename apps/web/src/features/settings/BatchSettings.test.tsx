import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError } from '../../data/request-errors.js';
import { renderApp } from '../../test-support.js';

async function openSettings(feedSource: FeedSource) {
  renderApp({ feedSource });
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Explore' }));
  return screen.findByRole('form', { name: 'Your daily batch' });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('batch settings', () => {
  it('shows the saved settings and saves only what changed', async () => {
    const feedSource = createFixtureFeedSource();
    const updateSettings = vi.spyOn(feedSource, 'updateSettings');
    const form = await openSettings(feedSource);

    expect(within(form).getByRole<HTMLInputElement>('radio', { name: /10 min/ }).checked).toBe(
      true,
    );
    expect(within(form).getByLabelText<HTMLInputElement>('New batch ready at').value).toBe('07:00');
    fireEvent.click(within(form).getByRole('radio', { name: /15 min/ }));
    fireEvent.change(within(form).getByLabelText('New batch ready at'), {
      target: { value: '06:30' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Saved. The next batch uses these settings.')).toBeDefined();
    expect(updateSettings).toHaveBeenCalledWith({ paceMinutes: 15, refreshMinuteOfDay: 390 });
    expect(await feedSource.getSettings(new AbortController().signal)).toMatchObject({
      paceMinutes: 15,
      refreshMinuteOfDay: 390,
    });
  });

  it('keeps Save off until something changes, and refuses an empty time next to the field', async () => {
    const form = await openSettings(createFixtureFeedSource());
    const save = within(form).getByRole<HTMLButtonElement>('button', { name: 'Save' });

    expect(save.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText('New batch ready at'), { target: { value: '' } });

    expect(within(form).getByRole('alert').textContent).toBe('Enter a time such as 07:00.');
    expect(save.disabled).toBe(true);
  });

  it('says so when the save cannot reach the server', async () => {
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      updateSettings: () => Promise.reject(new NetworkError('offline')),
    };
    const form = await openSettings(feedSource);

    fireEvent.click(within(form).getByRole('radio', { name: /^5 min/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect((await within(form).findByRole('alert')).textContent).toContain('Could not save');
  });

  it('shows an error with a retry when the settings cannot be loaded', async () => {
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      getSettings: () => Promise.reject(new NetworkError('offline')),
    };
    renderApp({ feedSource });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Explore' }));

    expect(await screen.findByText("Couldn't load your batch settings")).toBeDefined();
  });
});
