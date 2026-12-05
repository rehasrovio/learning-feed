import type { RecordInteractionsRequest } from '@learning-feed/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureFeedSource } from '../data/fixture-feed-source.js';
import { NetworkError, UnauthenticatedError } from '../data/request-errors.js';
import type { SessionClient, SessionStatus } from '../data/session.js';
import { fixtureInteractionSender } from '../features/actions/outbox-sync.js';
import type { InteractionSender } from '../features/actions/outbox.js';
import { loadOnboarding } from '../features/onboarding/onboarding-store.js';
import { createMemoryStore } from '../platform/storage.js';
import { renderApp, unreachableInteractionSender } from '../test-support.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function sessionAnswering(answer: () => Promise<SessionStatus>): SessionClient {
  return {
    refresh: answer,
    signInUrl: (returnTo) => `https://api.example.com/auth/signin?callbackUrl=${returnTo}`,
  };
}

/** A reachable server that records every request of actions it acknowledges. */
function recordingSender(): InteractionSender & { requests: RecordInteractionsRequest[] } {
  const requests: RecordInteractionsRequest[] = [];
  return {
    requests,
    send: (request, signal) => {
      requests.push(request);
      return fixtureInteractionSender.send(request, signal);
    },
  };
}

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

describe('App: session', () => {
  it('renews the session once on open and stays on Today while signed in', async () => {
    const refresh = vi.fn(() => Promise.resolve<SessionStatus>('signed_in'));
    renderApp({ sessionClient: { ...sessionAnswering(refresh), refresh } });

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('asks the user to sign in again when the server says the session is gone', async () => {
    renderApp({ sessionClient: sessionAnswering(() => Promise.resolve('signed_out')) });

    expect(await screen.findByRole('heading', { name: "You're signed out" })).toBeDefined();
    const signIn = screen.getByRole('link', { name: 'Sign in with Google' });
    expect(signIn.getAttribute('href')).toBe(
      `https://api.example.com/auth/signin?callbackUrl=${window.location.origin}/`,
    );
  });

  it('says the Google account is not the allowed one instead of "signed out" on a 403', async () => {
    renderApp({ sessionClient: sessionAnswering(() => Promise.resolve('not_allowed')) });

    expect(
      await screen.findByRole('heading', { name: "This Google account can't use Learning Feed" }),
    ).toBeDefined();
    expect(screen.queryByRole('heading', { name: "You're signed out" })).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in with another account' })).toBeDefined();
  });

  it('keeps working from the device when the session cannot be renewed offline', async () => {
    renderApp({
      sessionClient: sessionAnswering(() => Promise.reject(new NetworkError('Offline'))),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: "You're signed out" })).toBeNull();
  });

  it('asks to sign in when a data request finds the session gone', async () => {
    const working = createFixtureFeedSource();
    renderApp({
      feedSource: { ...working, getToday: () => Promise.reject(new UnauthenticatedError()) },
    });

    expect(await screen.findByRole('heading', { name: "You're signed out" })).toBeDefined();
  });

  it('asks to sign in when sending queued actions finds the session gone, keeping them', async () => {
    const { services } = renderApp({
      interactionSender: { send: () => Promise.reject(new UnauthenticatedError()) },
    });
    const card = await screen.findByRole('article');
    expect(card).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('heading', { name: "You're signed out" })).toBeDefined();
    expect(services.outbox.pending()).toHaveLength(1);
  });
});

describe('App: syncing actions', () => {
  it('sends an action right away, with its client id, when the server is reachable', async () => {
    const sender = recordingSender();
    const { services } = renderApp({ interactionSender: sender });
    await screen.findByRole('article');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

    await waitFor(() => {
      expect(services.outbox.pending()).toEqual([]);
    });
    const sent = sender.requests.flatMap((request) => request.interactions);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.type).toBe('skip');
    expect(sent[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends what was queued offline once the device is back online', async () => {
    let reachable = false;
    const sender = recordingSender();
    const { services, connectivity } = renderApp({
      interactionSender: {
        send: (request, signal) =>
          reachable
            ? sender.send(request, signal)
            : unreachableInteractionSender.send(request, signal),
      },
    });
    await screen.findByRole('article');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(services.outbox.pending()).toHaveLength(1);
    });
    const queuedId = services.outbox.pending()[0]?.id;

    reachable = true;
    connectivity.dispatchEvent(new Event('online'));

    await waitFor(() => {
      expect(services.outbox.pending()).toEqual([]);
    });
    expect(sender.requests[0]?.interactions[0]?.id).toBe(queuedId);
  });
});
