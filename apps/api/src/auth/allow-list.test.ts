import { describe, expect, it } from 'vitest';
import { isAllowedEmail } from './allow-list.js';

const allowed = 'owner@example.com';

describe('isAllowedEmail', () => {
  it('accepts the allowed email', () => {
    expect(isAllowedEmail('owner@example.com', allowed)).toBe(true);
  });

  it('accepts the allowed email in another case and with surrounding spaces', () => {
    expect(isAllowedEmail('  Owner@Example.COM ', allowed)).toBe(true);
  });

  it('refuses a different email', () => {
    expect(isAllowedEmail('intruder@example.com', allowed)).toBe(false);
  });

  it('refuses an email that only contains the allowed one', () => {
    expect(isAllowedEmail('owner@example.com.evil.test', allowed)).toBe(false);
  });

  it('refuses a missing or non-string email', () => {
    expect(isAllowedEmail(undefined, allowed)).toBe(false);
    expect(isAllowedEmail(null, allowed)).toBe(false);
    expect(isAllowedEmail(42, allowed)).toBe(false);
    expect(isAllowedEmail('', allowed)).toBe(false);
  });

  it('lets any email through when sign-in is open (LF-61), but never a missing one', () => {
    expect(isAllowedEmail('Someone@Example.org', null)).toBe(true);
    expect(isAllowedEmail('', null)).toBe(false);
    expect(isAllowedEmail(undefined, null)).toBe(false);
  });
});
