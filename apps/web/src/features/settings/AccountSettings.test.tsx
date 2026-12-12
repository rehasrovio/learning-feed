import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../../data/request-errors.js';
import { fixtureSessionClient, type SessionClient } from '../../data/session.js';
import { onboardedStore, renderApp } from '../../test-support.js';
import { ONBOARDING_KEY } from '../onboarding/onboarding-store.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function deletingWith(deleteAccount: SessionClient['deleteAccount']): SessionClient {
  return { ...fixtureSessionClient, deleteAccount };
}

async function openAccount(sessionClient: SessionClient) {
  const store = onboardedStore();
  const rendered = renderApp({ sessionClient, store });
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Explore' }));
  await screen.findByRole('heading', { name: 'Account' });
  return { ...rendered, store };
}

describe('Delete my account (LF-61)', () => {
  it('asks once more, then deletes, forgets the device data and says the account is gone', async () => {
    const deleteAccount = vi.fn(() => Promise.resolve());
    const { store } = await openAccount(deletingWith(deleteAccount));

    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(screen.getByText(/It can't be undone/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account for good' }));

    expect(await screen.findByRole('heading', { name: 'Your account is deleted' })).toBeDefined();
    expect(deleteAccount).toHaveBeenCalledOnce();
    expect(store.read(ONBOARDING_KEY)).toBeNull();
  });

  it('keeps the account when the user changes their mind', async () => {
    const deleteAccount = vi.fn(() => Promise.resolve());
    await openAccount(deletingWith(deleteAccount));

    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));

    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDefined();
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it('says so and keeps everything when the deletion fails', async () => {
    const { store } = await openAccount(
      deletingWith(() => Promise.reject(new NetworkError('offline'))),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account for good' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/Couldn't delete your account/);
    expect(store.read(ONBOARDING_KEY)).not.toBeNull();
  });

  it('links the privacy policy and terms', async () => {
    await openAccount(fixtureSessionClient);

    expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy.html',
    );
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/terms.html');
  });
});
