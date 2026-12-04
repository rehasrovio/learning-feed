/**
 * "Add to home screen". Chromium browsers fire `beforeinstallprompt` once, often before
 * React mounts, so it is caught here at start-up and replayed when onboarding asks.
 * Safari has no such event: the screen shows the manual steps instead.
 */
export type InstallState = 'installed' | 'available' | 'manual';

export interface InstallPrompt {
  state: () => InstallState;
  subscribe: (listener: () => void) => () => void;
  /** Shows the browser's install dialog. Resolves to whether the user accepted. */
  install: () => Promise<boolean>;
}

/** The non-standard Chromium event; not in the DOM type library. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return 'prompt' in event && 'userChoice' in event;
}

/** The window, or anything that dispatches its install events (tests use an EventTarget). */
export type InstallEventTarget = EventTarget & { matchMedia?: Window['matchMedia'] };

function runsInstalled(target: InstallEventTarget): boolean {
  return (
    typeof target.matchMedia === 'function' &&
    target.matchMedia('(display-mode: standalone)').matches
  );
}

export function createInstallPrompt(target: InstallEventTarget): InstallPrompt {
  let deferred: BeforeInstallPromptEvent | null = null;
  let installed = runsInstalled(target);
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  target.addEventListener('beforeinstallprompt', (event) => {
    if (isBeforeInstallPromptEvent(event)) {
      // Keep the browser's mini-infobar away; onboarding offers the prompt at a calm moment.
      event.preventDefault();
      deferred = event;
      notify();
    }
  });
  target.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    notify();
  });

  return {
    state: () => {
      if (installed) {
        return 'installed';
      }
      return deferred === null ? 'manual' : 'available';
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    install: async () => {
      const event = deferred;
      if (event === null) {
        return false;
      }
      // The browser allows one prompt per event.
      deferred = null;
      notify();
      await event.prompt();
      const choice = await event.userChoice;
      return choice.outcome === 'accepted';
    },
  };
}
