import { describe, expect, it, vi } from 'vitest';
import { createInstallPrompt } from './install-prompt.js';

/** A stand-in for Chromium's `beforeinstallprompt` event, which jsdom does not have. */
function installEvent(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  const prompt = vi.fn(() => Promise.resolve());
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) });
  return { event, prompt };
}

describe('install prompt', () => {
  it('offers manual steps when the browser has no install event', () => {
    expect(createInstallPrompt(new EventTarget()).state()).toBe('manual');
  });

  it('keeps the browser event for later and reports the prompt as available', () => {
    const target = new EventTarget();
    const installPrompt = createInstallPrompt(target);
    const listener = vi.fn();
    installPrompt.subscribe(listener);
    const { event } = installEvent('accepted');

    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(installPrompt.state()).toBe('available');
    expect(listener).toHaveBeenCalledOnce();
  });

  it('shows the browser dialog once and reports the choice', async () => {
    const target = new EventTarget();
    const installPrompt = createInstallPrompt(target);
    const { event, prompt } = installEvent('accepted');
    target.dispatchEvent(event);

    await expect(installPrompt.install()).resolves.toBe(true);
    expect(prompt).toHaveBeenCalledOnce();
    await expect(installPrompt.install()).resolves.toBe(false);
  });

  it('reports installed once the app is added', () => {
    const target = new EventTarget();
    const installPrompt = createInstallPrompt(target);

    target.dispatchEvent(new Event('appinstalled'));

    expect(installPrompt.state()).toBe('installed');
  });
});
