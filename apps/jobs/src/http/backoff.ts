export interface BackoffPolicy {
  /** Ceiling of the wait before the first retry. */
  readonly baseDelayMs: number;
  /** No wait is ever longer than this, however many attempts have failed. */
  readonly maxDelayMs: number;
}

/**
 * How long to wait before retrying after `failedAttempts` failures: exponential backoff
 * with "full jitter", a random wait between zero and `baseDelayMs * 2^(failedAttempts-1)`,
 * capped at `maxDelayMs`. Jitter spreads retries out so they do not arrive together.
 * Source: AWS Architecture Blog, "Exponential Backoff And Jitter" (Marc Brooker, 2015).
 *
 * `random` returns a number in [0, 1), like `Math.random`; tests pass a fixed one.
 */
export function backoffDelayMs(
  failedAttempts: number,
  policy: BackoffPolicy,
  random: () => number,
): number {
  const ceilingMs = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (failedAttempts - 1));
  return Math.floor(random() * ceilingMs);
}
