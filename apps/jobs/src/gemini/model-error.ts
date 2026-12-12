/**
 * Why the model gave no answer:
 * - `quota_exhausted`: the quota is used up (HTTP 429 that retries did not clear).
 * - `unavailable`: timeouts, network errors or 5xx after every retry.
 * - `misconfigured`: the request itself was refused (bad key, unknown model, bad
 *   request). Carrying on would hide a defect, so the run stops and fails.
 * - `cancelled`: the run was asked to stop.
 */
export const MODEL_FAILURES = [
  'quota_exhausted',
  'unavailable',
  'misconfigured',
  'cancelled',
] as const;
export type ModelFailure = (typeof MODEL_FAILURES)[number];

/** The model could not answer. The message never carries the API key. */
export class ModelError extends Error {
  constructor(
    readonly failure: ModelFailure,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ModelError';
  }
}
