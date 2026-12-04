import { CURSOR_MAX_CHARS } from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from './cursor.js';
import { InvalidInputError } from './domain-errors.js';

const positionSchema = z.strictObject({ after: z.string() });

describe('encodeCursor and decodeCursor', () => {
  it('round-trip any position, including non-ASCII text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60, unit: 'grapheme' }), (after) => {
        expect(decodeCursor(encodeCursor({ after }), positionSchema)).toEqual({ after });
      }),
    );
  });

  it('produce a URL-safe cursor', () => {
    expect(encodeCursor({ after: 'systems design?/+' })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('refuse to encode a position past the shared cursor limit', () => {
    expect(() => encodeCursor({ after: 'x'.repeat(CURSOR_MAX_CHARS) })).toThrow(/exceeds/);
  });

  it.each([
    ['not base64url JSON', 'not-a-cursor'],
    ['JSON of another shape', Buffer.from('{"offset":20}').toString('base64url')],
    ['JSON that is not an object', Buffer.from('42').toString('base64url')],
  ])('reject a cursor that is %s', (_case, cursor) => {
    expect(() => decodeCursor(cursor, positionSchema)).toThrow(InvalidInputError);
  });
});
