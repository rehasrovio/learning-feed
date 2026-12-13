import { describe, expect, it } from 'vitest';
import { startUpdatePolicy, UPDATE_CHECK_INTERVAL_MS, type UpdatePage } from './app-updates.js';

function harness() {
  let hidden = false;
  const visibility: (() => void)[] = [];
  const interaction: (() => void)[] = [];
  const timers: { intervalMs: number; callback: () => void }[] = [];
  const calls = { check: 0, apply: 0 };
  /** Whether the browser holds a downloaded version that has not taken over yet. */
  const worker = { waiting: false };
  const page: UpdatePage = {
    isHidden: () => hidden,
    onVisibilityChange: (listener) => visibility.push(listener),
    onInteraction: (listener) => interaction.push(listener),
    every: (intervalMs, callback) => timers.push({ intervalMs, callback }),
  };
  const policy = startUpdatePolicy(page, {
    check: () => (calls.check += 1),
    apply: () => (calls.apply += 1),
    isWaiting: () => worker.waiting,
  });
  return {
    policy,
    calls,
    worker,
    timers,
    hide() {
      hidden = true;
      visibility.forEach((listener) => {
        listener();
      });
    },
    show() {
      hidden = false;
      visibility.forEach((listener) => {
        listener();
      });
    },
    touch() {
      interaction.forEach((listener) => {
        listener();
      });
    },
  };
}

describe('startUpdatePolicy', () => {
  it('looks for a new version each time the app comes back to the screen', () => {
    const app = harness();
    app.hide();
    app.show();
    app.hide();
    app.show();
    expect(app.calls.check).toBe(2);
  });

  it('looks hourly while the app is on screen, and not while it is in the background', () => {
    const app = harness();
    expect(app.timers).toHaveLength(1);
    const [timer] = app.timers;
    expect(timer?.intervalMs).toBe(UPDATE_CHECK_INTERVAL_MS);
    timer?.callback();
    app.hide();
    timer?.callback();
    expect(app.calls.check).toBe(1);
  });

  it('switches at once when the new version is ready before the reader touched anything', () => {
    const app = harness();
    app.policy.updateReady();
    expect(app.calls.apply).toBe(1);
  });

  it('waits while the reader is using the app, then switches when it goes to the background', () => {
    const app = harness();
    app.touch();
    app.policy.updateReady();
    expect(app.calls.apply).toBe(0);
    app.hide();
    expect(app.calls.apply).toBe(1);
  });

  it('switches right after a resume, before the reader touches anything again', () => {
    const app = harness();
    app.touch();
    app.hide();
    app.show();
    app.policy.updateReady();
    expect(app.calls.apply).toBe(1);
  });

  it('switches only once while the app stays on screen', () => {
    const app = harness();
    app.policy.updateReady();
    app.policy.updateReady();
    app.touch();
    expect(app.calls.apply).toBe(1);
  });

  it('tries again on the next resume when the switch in the background never finished (LF-69)', () => {
    const app = harness();
    app.touch();
    app.policy.updateReady();
    app.hide();
    expect(app.calls.apply).toBe(1);

    // iOS suspended the app before the reload; it comes back on the old version.
    app.show();

    expect(app.calls.apply).toBe(2);
  });

  it('switches on resume to a version the browser downloaded earlier and still holds', () => {
    const app = harness();
    app.worker.waiting = true;
    app.hide();
    app.show();

    expect(app.calls.apply).toBe(1);
    expect(app.calls.check).toBe(0);
  });

  it('does nothing on going to the background when no new version is ready', () => {
    const app = harness();
    app.hide();
    expect(app.calls.apply).toBe(0);
  });
});
