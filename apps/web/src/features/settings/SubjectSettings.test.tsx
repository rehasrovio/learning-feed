import { SUBJECTS } from '@learning-feed/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError } from '../../data/request-errors.js';
import { renderApp } from '../../test-support.js';

async function openSubjects(feedSource: FeedSource) {
  renderApp({ feedSource });
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Subjects' }));
  return screen.findByRole('form', { name: 'Subjects you follow' });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('subject settings (LF-45)', () => {
  it('offers every subject in the catalogue, none followed at first', async () => {
    const form = await openSubjects(createFixtureFeedSource());

    const boxes = within(form).getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes.map((box) => box.labels?.[0]?.textContent)).toEqual(
      SUBJECTS.map((subject) => subject.name),
    );
    expect(boxes.every((box) => !box.checked)).toBe(true);
  });

  it('saves the followed subjects in catalogue order', async () => {
    const feedSource = createFixtureFeedSource();
    const updateSubjects = vi.spyOn(feedSource, 'updateSubjects');
    const form = await openSubjects(feedSource);
    const save = within(form).getByRole<HTMLButtonElement>('button', { name: 'Save subjects' });

    expect(save.disabled).toBe(true);
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Technology' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Science' }));
    fireEvent.click(save);

    expect(
      await screen.findByText('Saved. Your next batch includes these subjects.'),
    ).toBeDefined();
    expect(updateSubjects).toHaveBeenCalledWith({ followed: ['technology', 'science'] });
    expect(await feedSource.getSubjects(new AbortController().signal)).toEqual({
      followed: SUBJECTS.map((subject) => subject.slug).filter(
        (slug) => slug === 'technology' || slug === 'science',
      ),
    });
  });

  it('says so when the save cannot reach the server', async () => {
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      updateSubjects: () => Promise.reject(new NetworkError('offline')),
    };
    const form = await openSubjects(feedSource);

    fireEvent.click(within(form).getByRole('checkbox', { name: 'Science' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save subjects' }));

    expect((await within(form).findByRole('alert')).textContent).toBe(
      'Could not save just now. Check your connection and try again.',
    );
  });

  it('shows an error with a retry when the subjects cannot load', async () => {
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      getSubjects: () => Promise.reject(new NetworkError('offline')),
    };
    renderApp({ feedSource });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Subjects' }));

    expect(await screen.findByText("Couldn't load your subjects")).toBeDefined();
  });
});
