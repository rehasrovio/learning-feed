import { useEffect, useSyncExternalStore } from 'react';
import { useServices } from '../../app/services.js';
import { NetworkError } from '../../data/request-errors.js';
import type { SessionKnowledge } from '../../data/session.js';

/**
 * Renews the session once when the app opens (so the 90-day cookie slides with use) and
 * returns what the app knows about it. The app does not wait for the answer: it opens on
 * Today from the device at once and switches to the signed-out screen only if the server
 * says so. Offline, the refresh fails quietly and the app keeps working from the device.
 */
export function useSession(): SessionKnowledge {
  const { session, sessionClient } = useServices();

  useEffect(() => {
    const controller = new AbortController();
    sessionClient.refresh(controller.signal).then(
      (status) => {
        session.set(status);
      },
      (error: unknown) => {
        if (controller.signal.aborted || error instanceof NetworkError) return;
        console.warn('Could not renew the session; trying again next time the app opens.', error);
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, sessionClient]);

  return useSyncExternalStore(session.subscribe, session.current);
}
