import { describe, expect, it } from 'vitest';
import { apiErrorResponseSchema } from './api-error.js';

describe('apiErrorResponseSchema', () => {
  it('accepts an error with a known type, a message and a request id', () => {
    const body = {
      error: { type: 'unauthenticated', message: 'Sign in first.', requestId: 'req-1' },
    };

    expect(apiErrorResponseSchema.parse(body)).toEqual(body);
  });

  it('rejects an unknown error type', () => {
    const body = { error: { type: 'teapot', message: 'No.', requestId: 'req-1' } };

    expect(apiErrorResponseSchema.safeParse(body).success).toBe(false);
  });

  it('rejects an error without a request id', () => {
    const body = { error: { type: 'internal', message: 'Broken.' } };

    expect(apiErrorResponseSchema.safeParse(body).success).toBe(false);
  });

  it('rejects an empty message', () => {
    const body = { error: { type: 'internal', message: '', requestId: 'req-1' } };

    expect(apiErrorResponseSchema.safeParse(body).success).toBe(false);
  });
});
