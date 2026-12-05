import { useServices } from '../../app/services.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import type { SignInReason } from '../../data/request-errors.js';
import './session.css';

interface SignedOutScreenProps {
  /** `not_allowed`: signed in with a Google account other than the allowed one. */
  reason: SignInReason;
  /** The address to come back to after signing in (the app's own start page). */
  returnTo: string;
}

/**
 * Shown instead of the app when the server says the session is gone. Signing in is a full
 * page visit to the API's sign-in page, which returns to the app afterwards; anything
 * still queued on the device is sent once the app opens again signed in.
 */
export function SignedOutScreen({ reason, returnTo }: SignedOutScreenProps) {
  const { sessionClient } = useServices();
  if (reason === 'not_allowed') {
    return (
      <main className="signed-out">
        <h1 className="visually-hidden">Learning Feed</h1>
        <StatusPanel
          tone="error"
          title="This Google account can't use Learning Feed"
          actions={
            <a className="button button--primary" href={sessionClient.signInUrl(returnTo)}>
              Sign in with another account
            </a>
          }
        >
          Learning Feed is set up for one Google account, and this isn't it. Sign in with the
          account it was set up for. What you saved or skipped on this device is kept.
        </StatusPanel>
      </main>
    );
  }
  return (
    <main className="signed-out">
      <h1 className="visually-hidden">Learning Feed</h1>
      <StatusPanel
        tone="empty"
        title="You're signed out"
        actions={
          <a className="button button--primary" href={sessionClient.signInUrl(returnTo)}>
            Sign in with Google
          </a>
        }
      >
        Sign in again to load your batch. What you saved or skipped on this device is kept and sent
        once you are back.
      </StatusPanel>
    </main>
  );
}
