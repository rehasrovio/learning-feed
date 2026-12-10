import { describe, expect, it } from 'vitest';
import { currentUserResponseSchema, userRoleSchema } from './role.js';

describe('userRoleSchema', () => {
  it.each(['reader', 'editor'])('accepts %s', (role) => {
    expect(userRoleSchema.parse(role)).toBe(role);
  });

  it('rejects an unknown role', () => {
    expect(userRoleSchema.safeParse('admin').success).toBe(false);
  });
});

describe('currentUserResponseSchema', () => {
  it('needs an email and a role', () => {
    expect(
      currentUserResponseSchema.safeParse({ email: 'owner@example.com', role: 'editor' }).success,
    ).toBe(true);
    expect(currentUserResponseSchema.safeParse({ email: 'owner@example.com' }).success).toBe(false);
  });
});
