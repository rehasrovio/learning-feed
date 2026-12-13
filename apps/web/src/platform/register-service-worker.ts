import { registerSW } from 'virtual:pwa-register';
import { startUpdatePolicy } from './app-updates.js';

/**
 * Registers the service worker and keeps the installed app on the latest version
 * (policy in `app-updates.ts`). Browser wiring only; the policy is tested on its own.
 */
export function registerServiceWorker(): void {
  let registration: ServiceWorkerRegistration | undefined;

  const policy = startUpdatePolicy(
    {
      isHidden: () => document.visibilityState === 'hidden',
      onVisibilityChange: (listener) => {
        document.addEventListener('visibilitychange', listener);
      },
      onInteraction: (listener) => {
        window.addEventListener('pointerdown', listener, { capture: true, passive: true });
        window.addEventListener('keydown', listener, { capture: true });
      },
      every: (intervalMs, callback) => window.setInterval(callback, intervalMs),
    },
    {
      check: () => {
        // A failed check (offline, server busy) is retried on the next resume or hour;
        // there is nothing else to do with it.
        registration?.update().catch(() => undefined);
      },
      isWaiting: () => registration?.waiting != null,
      apply: () => {
        updateServiceWorker(true).catch((error: unknown) => {
          console.warn('app_update.apply_failed', error);
        });
      },
    },
  );

  const updateServiceWorker = registerSW({
    immediate: true,
    onNeedRefresh: () => {
      policy.updateReady();
    },
    onRegisteredSW: (_url, found) => {
      registration = found;
    },
    onRegisterError: (error: unknown) => {
      console.warn('app_update.register_failed', error);
    },
  });
}
