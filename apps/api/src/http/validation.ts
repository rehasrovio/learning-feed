import type { Context } from 'hono';
import type { z } from 'zod';
import type { FieldErrors } from '../common/domain-errors.js';
import { ApiError } from './errors.js';

/** What part of the request a schema checks, named in the error message. */
export type RequestPart = 'request body' | 'query' | 'path';

/**
 * Field path to messages, for the `fieldErrors` of the shared error shape. Unknown keys
 * are reported against each key, so a typo shows next to the field that caused it.
 * Messages come from zod and never echo the submitted value.
 */
function fieldErrorsOf(error: z.ZodError): FieldErrors {
  const fieldErrors: Record<string, string[]> = {};
  const add = (field: string, message: string) => {
    (fieldErrors[field] ??= []).push(message);
  };

  for (const issue of error.issues) {
    const prefix = issue.path.map(String).join('.');
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) add(prefix === '' ? key : `${prefix}.${key}`, 'Unknown field');
    } else if (prefix !== '') {
      add(prefix, issue.message);
    }
  }
  return fieldErrors;
}

/**
 * Validates a value that entered through the request against its shared schema and
 * returns the parsed result (trimmed, defaults filled in). Throws `400
 * validation_failed`, with the reasons per field, when it does not match.
 */
export function parseRequestPart<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  part: RequestPart,
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError(
      'validation_failed',
      `The ${part} is not valid.`,
      fieldErrorsOf(result.error),
    );
  }
  return result.data;
}

/** Reads the request body as JSON and validates it; malformed JSON is a 400 too. */
export async function parseJsonBody<Schema extends z.ZodType>(
  context: Context,
  schema: Schema,
): Promise<z.output<Schema>> {
  let body: unknown;
  try {
    body = await context.req.json();
  } catch {
    throw new ApiError('validation_failed', 'The request body is not valid JSON.');
  }
  return parseRequestPart(schema, body, 'request body');
}
