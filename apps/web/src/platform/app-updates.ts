/**
 * When the installed app looks for, and switches to, a new version of itself.
 *
 * An installed app is usually resumed from the background rather than launched, and a
 * browser only looks for a new service worker on a launch. So the app looks itself:
 * whenever it comes back to the screen, and every hour while it stays open.
 *
 * Switching to a new version reloads the page, so it happens only when nobody can lose
 * their place: while the app is in the background, or before the reader has touched
 * anything since the app appeared. Otherwise the ready version waits for the next of those.
 *
 * A switch tried while going to the background may never finish: iOS suspends a
 * backgrounded home-screen app almost at once. So a try counts only for that appearance,
 * and every resume switches to a version still waiting before anything else (LF-69).
 */

/** How often an app left open on screen looks for a new version: hourly. */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** The page events the policy needs; `window` and `document` in the browser. */
export interface UpdatePage {
  isHidden(): boolean;
  onVisibilityChange(listener: () => void): void;
  /** Any tap, click or key press. */
  onInteraction(listener: () => void): void;
  every(intervalMs: number, callback: () => void): void;
}

/** The service worker's side: look for a new version, and switch to a ready one. */
export interface UpdateControls {
  check(): void;
  apply(): void;
  /** Whether a new version is downloaded and waiting (`registration.waiting`). */
  isWaiting(): boolean;
}

export interface UpdatePolicy {
  /** Called when a new version has been downloaded and is waiting. */
  updateReady(): void;
}

export function startUpdatePolicy(page: UpdatePage, controls: UpdateControls): UpdatePolicy {
  let ready = false;
  let applied = false;
  let touchedSinceShown = false;

  function applyIfSafe(): void {
    if (!ready || applied) return;
    if (page.isHidden() || !touchedSinceShown) {
      applied = true;
      controls.apply();
    }
  }

  page.onInteraction(() => {
    touchedSinceShown = true;
  });

  page.onVisibilityChange(() => {
    if (page.isHidden()) {
      applyIfSafe();
      return;
    }
    // A fresh appearance: an earlier try may have been cut short in the background.
    touchedSinceShown = false;
    applied = false;
    if (ready || controls.isWaiting()) {
      ready = true;
      applyIfSafe();
      return;
    }
    controls.check();
  });

  page.every(UPDATE_CHECK_INTERVAL_MS, () => {
    if (!page.isHidden()) controls.check();
  });

  return {
    updateReady() {
      ready = true;
      applyIfSafe();
    },
  };
}
