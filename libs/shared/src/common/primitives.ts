import { z } from 'zod';

/** Longest URL accepted anywhere; the de facto limit browsers and CDNs handle reliably. */
export const URL_MAX_CHARS = 2048;

/**
 * Identifier of any stored record. UUIDs keep public identifiers non-sequential and
 * non-guessable (AGENTS.md §9).
 */
export const idSchema = z.uuid();
export type Id = z.infer<typeof idSchema>;

/**
 * A moment in time as ISO 8601 in UTC with a trailing `Z`, for example
 * `2026-12-04T07:30:00Z`. Offsets other than `Z` are rejected so stored and transmitted
 * timestamps are always UTC; convert to local time only for display.
 */
export const utcTimestampSchema = z.iso.datetime();
export type UtcTimestamp = z.infer<typeof utcTimestampSchema>;

/**
 * A calendar day as `YYYY-MM-DD`, in the user's own time zone. Used for "the batch of
 * this day", which is a local concept, not a UTC instant.
 */
export const localDateSchema = z.iso.date();
export type LocalDate = z.infer<typeof localDateSchema>;

/** An absolute `http` or `https` URL. Other schemes (`javascript:`, `file:`) are rejected. */
export const httpUrlSchema = z.url({ protocol: /^https?$/ }).max(URL_MAX_CHARS);
export type HttpUrl = z.infer<typeof httpUrlSchema>;

/** True when no value appears twice; used by the schemas that hold lists of identifiers. */
export function hasNoDuplicates(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}
