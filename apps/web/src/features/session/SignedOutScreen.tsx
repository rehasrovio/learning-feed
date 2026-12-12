import { useServices } from '../../app/services.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import type { SignInReason } from '../../data/request-errors.js';
import './session.css';

interface SignedOutScreenProps {
  /**
   * `signed_out`: no session. `not_allowed`: the server refuses this Google account (a
   * blocked account, or one other than the single allowed one). `deleted`: the user just
   * deleted their account on this device (LF-61).
   */
  reason: SignInReason | 'deleted';
  /** The address to come back to after signing in (the app's own start page). */
  returnTo: string;
}

/** The policies anyone can read before signing in (LF-61). */
function PolicyLinks() {
  return (
    <p className="signed-out__links">
      <a href="/privacy.html">Privacy policy</a> · <a href="/terms.html">Terms</a>
    </p>
  );
}

/**
 * Shown instead of the app when there is no usable session. Signing in is a full page
 * visit to the API's sign-in page, which returns to the app afterwards; anything still
 * queued on the device is sent once the app opens again signed in.
 */
export function SignedOutScreen({ reason, returnTo }: SignedOutScreenProps) {
  const { sessionClient } = useServices();
  const signIn = sessionClient.signInUrl(returnTo);
  if (reason === 'deleted') {
    return (
      <main className="signed-out">
        <h1 className="visually-hidden">Learning Feed</h1>
        <StatusPanel
          tone="empty"
          title="Your account is deleted"
          actions={
            <a className="button" href={signIn}>
              Start again with Google
            </a>
          }
        >
          Your account, subjects, saves and reading history are gone, from the server and from this
          device. Signing in again starts a new, empty account.
        </StatusPanel>
        <PolicyLinks />
      </main>
    );
  }
  if (reason === 'not_allowed') {
    return (
      <main className="signed-out">
        <h1 className="visually-hidden">Learning Feed</h1>
        <StatusPanel
          tone="error"
          title="This Google account can't use Learning Feed"
          actions={
            <a className="button button--primary" href={signIn}>
              Sign in with another account
            </a>
          }
        >
          Learning Feed doesn&apos;t accept this account. Sign in with another Google account. What
          you saved or skipped on this device is kept.
        </StatusPanel>
        <PolicyLinks />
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
          <a className="button button--primary" href={signIn}>
            Sign in with Google
          </a>
        }
      >
        Sign in to load your batch. What you saved or skipped on this device is kept and sent once
        you are back.
      </StatusPanel>
      <PolicyLinks />
    </main>
  );
}
