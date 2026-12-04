import { CURSOR_MAX_CHARS } from '@learning-feed/shared';
import type { z } from 'zod';
import { InvalidInputError } from './domain-errors.js';

/**
 * Opaque page cursors for the shared pagination convention (`{ cursor?, limit }` in,
 * `{ items, nextCursor }` out). A cursor is the keyset position of the last record on a
 * page, as base64url JSON. Clients must treat it as opaque; the server validates it
 * against the list's own schema when it comes back, because a client can send anything.
 */

/** Encodes a keyset position. Throws if it would not fit the shared cursor limit. */
export function encodeCursor(position: unknown): string {
  const cursor = Buffer.from(JSON.stringify(position), 'utf8').toString('base64url');
  if (cursor.length > CURSOR_MAX_CHARS) {
    throw new Error(`Cursor of ${String(cursor.length)} characters exceeds the shared limit`);
  }
  return cursor;
}

/**
 * Decodes a cursor this API issued. Throws `InvalidInputError` (answered `400`) when it
 * is not one: not base64url JSON, or not the shape `schema` describes.
 */
export function decodeCursor<Schema extends z.ZodType>(
  cursor: string,
  schema: Schema,
): z.output<Schema> {
  const invalid = () =>
    new InvalidInputError('The cursor is not valid.', {
      cursor: ['Not a cursor this API issued'],
    });

  let position: unknown;
  try {
    position = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  const result = schema.safeParse(position);
  if (!result.success) throw invalid();
  return result.data;
}
