import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useServices } from '../../app/services.js';
import './settings.css';

type Step = 'idle' | 'confirming' | 'deleting' | 'failed';

/**
 * Explore's account section (LF-61): links to the privacy policy and terms, and "Delete
 * my account". Deleting takes a second, explicit confirmation; then the server removes the
 * account and everything in it, this device forgets what it kept, and the app shows the
 * account-deleted screen. Offline, the deletion fails and says so; nothing is queued.
 */
export function AccountSettings() {
  const { sessionClient, session, store } = useServices();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>('idle');
  const ids = useId();

  async function deleteAccount() {
    setStep('deleting');
    try {
      await sessionClient.deleteAccount();
    } catch {
      setStep('failed');
      return;
    }
    store.clear();
    queryClient.clear();
    session.set('deleted');
  }

  return (
    <section className="account-settings" aria-labelledby={`${ids}-title`}>
      <h2 className="batch-settings__title" id={`${ids}-title`}>
        Account
      </h2>
      <p className="account-settings__links">
        <a href="/privacy.html">Privacy policy</a> · <a href="/terms.html">Terms</a>
      </p>
      {step === 'idle' ? (
        <button
          type="button"
          className="button"
          onClick={() => {
            setStep('confirming');
          }}
        >
          Delete my account
        </button>
      ) : (
        <div className="account-settings__confirm" role="group" aria-labelledby={`${ids}-confirm`}>
          <p id={`${ids}-confirm`}>
            This deletes your account, your subjects, everything you saved and your reading history.
            It can&apos;t be undone.
          </p>
          {step === 'failed' ? (
            <p className="field-error" role="alert">
              Couldn&apos;t delete your account. Check your connection and try again.
            </p>
          ) : null}
          <div className="account-settings__actions">
            <button
              type="button"
              className="button button--danger"
              disabled={step === 'deleting'}
              onClick={() => {
                void deleteAccount();
              }}
            >
              {step === 'deleting' ? 'Deleting…' : 'Delete my account for good'}
            </button>
            <button
              type="button"
              className="button"
              disabled={step === 'deleting'}
              onClick={() => {
                setStep('idle');
              }}
            >
              Keep my account
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
