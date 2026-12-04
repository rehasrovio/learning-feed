import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { POSTGRES_DATE_TYPE_ID } from './date-type.js';
import { dateAwareTypes } from './postgres.js';

/**
 * The parser the driver uses for a type id. @types/pg declares a parser's argument as a
 * number (`TypeParser<TOid = number>`), but the driver passes the value's text, as the
 * pg-types documentation says; hence the cast.
 */
function textParserFor(typeId: number): (value: string) => unknown {
  return dateAwareTypes().getTypeParser(typeId, 'text') as unknown as (value: string) => unknown;
}

describe('the Neon connection’s type parsers', () => {
  it('keep a date as its YYYY-MM-DD text', () => {
    expect(textParserFor(POSTGRES_DATE_TYPE_ID)('2026-12-31')).toBe('2026-12-31');
  });

  it('leave every other type to the driver', () => {
    expect(textParserFor(pg.types.builtins.TIMESTAMPTZ)('2026-12-04 06:05:00+00')).toEqual(
      new Date('2026-12-04T06:05:00Z'),
    );
  });
});
