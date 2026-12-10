import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFixtureStudioSource } from '../../data/fixture-studio-source.js';
import { NetworkError, RejectedRequestError } from '../../data/request-errors.js';
import type { StudioSource } from '../../data/studio-source.js';
import { renderApp } from '../../test-support.js';

afterEach(() => {
  cleanup();
});

async function openStudio(studioSource: StudioSource = createFixtureStudioSource()) {
  renderApp({ studioSource });
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(await within(nav).findByRole('button', { name: 'Studio' }));
  await screen.findByRole('heading', { level: 1, name: 'Studio' });
}

function field(name: string): HTMLInputElement | HTMLTextAreaElement {
  return screen.getByRole<HTMLInputElement | HTMLTextAreaElement>('textbox', { name });
}

async function addConcept(concept: string, urls = 'https://example.org/seasons') {
  fireEvent.change(field('Concept'), { target: { value: concept } });
  fireEvent.change(field('Reference pages'), { target: { value: urls } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to backlog' }));
  await screen.findByText(`Added ${concept}. Its draft appears in the queue once it is written.`);
}

async function openItem(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${title}`) }));
  await screen.findByRole('heading', { level: 2, name: title });
}

describe('the Content Studio', () => {
  it('is offered to editors only', async () => {
    renderApp({
      studioSource: { ...createFixtureStudioSource(), getRole: () => Promise.resolve('reader') },
    });
    const nav = await screen.findByRole('navigation', { name: 'Main' });

    await waitFor(() => {
      expect(within(nav).getAllByRole('button')).toHaveLength(3);
    });
    expect(within(nav).queryByRole('button', { name: 'Studio' })).toBeNull();
  });

  it('shows an empty queue, then the draft of a concept just added', async () => {
    await openStudio();
    expect(await screen.findByText('Nothing in "Awaiting review"')).toBeDefined();

    await addConcept('Seasons');

    const queue = await screen.findByRole('list', { name: 'Awaiting review' });
    expect(within(queue).getByRole('button', { name: /^Seasons/ })).toBeDefined();
  });

  it('shows field errors for a concept without a usable reference page', async () => {
    await openStudio();

    fireEvent.change(field('Concept'), { target: { value: 'Seasons' } });
    fireEvent.change(field('Reference pages'), { target: { value: 'not a url' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to backlog' }));

    expect(field('Reference pages').getAttribute('aria-invalid')).toBe('true');
  });

  it('reviews a draft beside its source, with the quote highlighted, then publishes it', async () => {
    await openStudio();
    await addConcept('Seasons');
    await openItem('Seasons');

    expect(
      screen.getByRole('heading', { level: 2, name: 'Checks: ready for review' }),
    ).toBeDefined();
    const sources = screen.getByRole('region', { name: 'Sources and claims' });
    expect(within(sources).getByText('claim 1')).toBeDefined();

    fireEvent.change(field('Title'), { target: { value: 'Why Earth has seasons' } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await screen.findByRole('heading', { level: 2, name: 'Why Earth has seasons' });

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const publish = screen.getByRole('button', { name: 'Publish version 1' });
    expect(document.activeElement).toBe(publish);
    fireEvent.click(publish);

    expect(await screen.findByText(/Published as version 1/)).toBeDefined();
    expect(screen.getByText('Version 1: Why Earth has seasons')).toBeDefined();
  });

  it('keeps the draft unsaved and says why when a field breaks the rules', async () => {
    await openStudio();
    await addConcept('Seasons');
    await openItem('Seasons');

    fireEvent.change(field('Explanation'), { target: { value: 'Too short.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(field('Explanation').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Check the highlighted fields.');
  });

  it('asks for a reason before rejecting', async () => {
    await openStudio();
    await addConcept('Seasons');
    await openItem('Seasons');

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const reject = screen.getByRole<HTMLButtonElement>('button', { name: 'Reject draft' });
    expect(reject.disabled).toBe(true);
    fireEvent.change(field('Why is it rejected?'), { target: { value: 'Wrong example.' } });
    fireEvent.click(reject);

    expect(await screen.findByText(/Draft rejected/)).toBeDefined();
    expect(screen.getByText('Rejected: Wrong example.')).toBeDefined();
  });

  it('tells the editor to reload when the draft changed elsewhere', async () => {
    const fixture = createFixtureStudioSource();
    await openStudio({
      ...fixture,
      updateDraft: () =>
        Promise.reject(new RejectedRequestError('The draft changed.', {}, 'conflict')),
    });
    await addConcept('Seasons');
    await openItem('Seasons');

    fireEvent.change(field('Title'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByRole('button', { name: 'Reload the draft' })).toBeDefined();
  });

  it('says so when the queue cannot be loaded', async () => {
    await openStudio({
      ...createFixtureStudioSource(),
      queue: () => Promise.reject(new NetworkError('Could not reach the server.')),
    });

    expect(await screen.findByRole('heading', { name: "Couldn't load the queue" })).toBeDefined();
  });
});
