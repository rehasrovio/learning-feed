import { describe, expect, it } from 'vitest';
import { healthResponseSchema, readinessResponseSchema } from './health.js';

describe('healthResponseSchema', () => {
  it('accepts an ok status', () => {
    expect(healthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it('rejects any other status', () => {
    expect(healthResponseSchema.safeParse({ status: 'down' }).success).toBe(false);
  });

  it('rejects a body without a status', () => {
    expect(healthResponseSchema.safeParse({}).success).toBe(false);
  });
});

describe('readinessResponseSchema', () => {
  it('accepts a ready answer with a passing database check', () => {
    const ready = { status: 'ready', checks: { database: 'ok' } };

    expect(readinessResponseSchema.parse(ready)).toEqual(ready);
  });

  it('accepts a not-ready answer for a database that timed out', () => {
    const notReady = { status: 'not_ready', checks: { database: 'timed_out' } };

    expect(readinessResponseSchema.parse(notReady)).toEqual(notReady);
  });

  it('rejects an unknown database check result', () => {
    const answer = { status: 'ready', checks: { database: 'maybe' } };

    expect(readinessResponseSchema.safeParse(answer).success).toBe(false);
  });
});
