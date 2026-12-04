import { describe, expect, it } from 'vitest';
import { meResponseSchema } from './me.js';

describe('meResponseSchema', () => {
  it('accepts an email address', () => {
    expect(meResponseSchema.parse({ email: 'me@example.com' })).toEqual({
      email: 'me@example.com',
    });
  });

  it('rejects a value that is not an email address', () => {
    expect(meResponseSchema.safeParse({ email: 'not-an-email' }).success).toBe(false);
  });

  it('rejects a body without an email', () => {
    expect(meResponseSchema.safeParse({}).success).toBe(false);
  });
});
