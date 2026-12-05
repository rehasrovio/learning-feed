import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { POSTGRES_DATE_TYPE_ID } from './date-type.js';
import { dateAwareTypes, isPooledConnection, poolConfigFor } from './postgres.js';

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

// Placeholder hosts in Neon's two shapes; no real address or password.
const DIRECT_URL =
  'postgresql://app:secret@ep-quiet-sky-123456.ap-south-1.aws.neon.tech/feed?sslmode=require';
const POOLED_URL =
  'postgresql://app:secret@ep-quiet-sky-123456-pooler.ap-south-1.aws.neon.tech/feed?sslmode=require';

describe('the Neon connection settings', () => {
  it('tell a pooled endpoint from a direct one by its host name', () => {
    expect(isPooledConnection(POOLED_URL)).toBe(true);
    expect(isPooledConnection(DIRECT_URL)).toBe(false);
    expect(isPooledConnection('postgresql://app@localhost:5432/feed')).toBe(false);
  });

  it('send no statement_timeout startup parameter through the pooler, which would refuse it', () => {
    const config = poolConfigFor(POOLED_URL);

    expect(config).not.toHaveProperty('statement_timeout');
    expect(config.query_timeout).toBeGreaterThan(0);
  });

  it('let the server cancel long statements on a direct connection', () => {
    const config = poolConfigFor(DIRECT_URL);

    expect(config.statement_timeout).toBe(config.query_timeout);
  });
});
