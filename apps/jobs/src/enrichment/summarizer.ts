import type { ItemKind } from '@learning-feed/shared';

/**
 * What a summarizer is told about one item. Only public content from the feed goes here:
 * the title, the feed's own text and the user's topic names. Never private notes.
 */
export interface SummaryRequest {
  readonly title: string;
  readonly kind: ItemKind;
  /** The feed's description or content as plain text, cut to a bounded length; or `null`. */
  readonly text: string | null;
  /** The user's topic names, offered as preferred tags so tags line up with topics. */
  readonly preferredTags: readonly string[];
}

/** The model's answer as received: unvalidated text that should hold JSON. */
export interface SummaryAnswer {
  /** Everything the model wrote; empty when it wrote nothing. */
  readonly text: string;
  /**
   * How the provider says the answer ended (Gemini: `completed`, `incomplete`, `failed`),
   * or `unreadable` when the response could not be read. Kept for diagnosis.
   */
  readonly finish: string;
}

/**
 * Turns an item into a short summary and topic tags (LF-4). The inner layer owns this
 * interface; the Gemini adapter implements it and tests use a fake. The answer is
 * untrusted: the caller validates it (`parseModelAnswer`).
 */
export interface Summarizer {
  /** The model's name, stored with every AI summary so bad output can be traced. */
  readonly model: string;
  /**
   * Asks for a summary. Throws `SummarizerError` when no answer can be had; aborting
   * `signal` throws `SummarizerError('cancelled')`.
   */
  summarize(request: SummaryRequest, signal: AbortSignal): Promise<SummaryAnswer>;
}

/**
 * Why a summarizer gave no answer:
 * - `quota_exhausted`: the free-tier quota is used up (HTTP 429 that retries did not
 *   clear). The run switches to the extractive fallback and carries on.
 * - `unavailable`: timeouts, network errors or 5xx after every retry. Same handling.
 * - `misconfigured`: the request itself was refused (bad key, unknown model, bad
 *   request). Falling back would hide a defect, so the run stops and fails.
 * - `cancelled`: the run was asked to stop.
 */
export const SUMMARIZER_FAILURES = [
  'quota_exhausted',
  'unavailable',
  'misconfigured',
  'cancelled',
] as const;
export type SummarizerFailure = (typeof SUMMARIZER_FAILURES)[number];

/** A summarizer could not answer. The message never carries the API key. */
export class SummarizerError extends Error {
  constructor(
    readonly failure: SummarizerFailure,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SummarizerError';
  }
}
