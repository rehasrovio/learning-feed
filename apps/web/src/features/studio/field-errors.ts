import type { z } from 'zod';
import { RejectedRequestError } from '../../data/request-errors.js';

/** Field path (such as `document.body.explanation`) to the messages shown next to it. */
export type FieldErrors = Readonly<Record<string, readonly string[]>>;

/** Groups schema issues by field path, as the API does, for messages next to fields. */
export function fieldErrorsOf(error: z.ZodError, prefix = ''): FieldErrors {
  const grouped: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = [prefix, ...issue.path.map(String)].filter((part) => part !== '').join('.');
    (grouped[path === '' ? '_form' : path] ??= []).push(issue.message);
  }
  return grouped;
}

const UNREACHABLE = 'Could not reach the server. Check your connection and try again.';

/** The message for a failed request, and the field errors the server gave, if any. */
export function describeFailure(error: Error | null): {
  message: string | null;
  fields: FieldErrors;
} {
  if (error === null) return { message: null, fields: {} };
  if (error instanceof RejectedRequestError)
    return { message: error.message, fields: error.fieldErrors };
  return { message: UNREACHABLE, fields: {} };
}
