import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { backoffDelayMs } from './backoff.js';

const policy = { baseDelayMs: 500, maxDelayMs: 8_000 };

describe('backoffDelayMs', () => {
  it('doubles the ceiling with each failed attempt until the cap', () => {
    const justUnderOne = () => 0.999_999;

    expect(backoffDelayMs(1, policy, justUnderOne)).toBe(499);
    expect(backoffDelayMs(2, policy, justUnderOne)).toBe(999);
    expect(backoffDelayMs(3, policy, justUnderOne)).toBe(1_999);
    expect(backoffDelayMs(10, policy, justUnderOne)).toBe(7_999);
  });

  it('can wait not at all, which is what full jitter allows', () => {
    expect(backoffDelayMs(3, policy, () => 0)).toBe(0);
  });

  it('always waits a whole number of milliseconds between zero and the capped ceiling', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 120_000 }),
        (failedAttempts, randomValue, baseDelayMs, maxDelayMs) => {
          const delay = backoffDelayMs(
            failedAttempts,
            { baseDelayMs, maxDelayMs },
            () => randomValue,
          );
          expect(Number.isInteger(delay)).toBe(true);
          expect(delay).toBeGreaterThanOrEqual(0);
          expect(delay).toBeLessThan(
            Math.max(1, Math.min(maxDelayMs, baseDelayMs * 2 ** (failedAttempts - 1))),
          );
        },
      ),
    );
  });
});
