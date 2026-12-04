import { describe, expect, it } from 'vitest';
import { apiErrorFixtures } from '../fixtures/api.js';
import { API_ERROR_TYPES, apiErrorResponseSchema } from './api-error.js';

const valid = apiErrorFixtures.unauthenticated;

describe('apiErrorResponseSchema', () => {
  it('accepts an error with field errors', () => {
    expect(apiErrorResponseSchema.parse(apiErrorFixtures.validationFailed)).toEqual(
      apiErrorFixtures.validationFailed,
    );
  });

  it.each(API_ERROR_TYPES)('accepts the error type %s', (type) => {
    expect(apiErrorResponseSchema.safeParse({ error: { ...valid.error, type } }).success).toBe(
      true,
    );
  });

  it('rejects an unknown error type', () => {
    expect(
      apiErrorResponseSchema.safeParse({ error: { ...valid.error, type: 'teapot' } }).success,
    ).toBe(false);
  });

  it('rejects an error without a request id or message', () => {
    expect(
      apiErrorResponseSchema.safeParse({ error: { type: 'internal', message: 'Failed' } }).success,
    ).toBe(false);
    expect(
      apiErrorResponseSchema.safeParse({ error: { type: 'internal', requestId: 'req_1' } }).success,
    ).toBe(false);
  });

  it('rejects an error that is not wrapped in `error`', () => {
    expect(apiErrorResponseSchema.safeParse(valid.error).success).toBe(false);
  });
});
