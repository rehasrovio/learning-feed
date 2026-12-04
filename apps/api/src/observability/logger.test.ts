import { describe, expect, it } from 'vitest';
import { maskEmail } from './logger.js';

describe('maskEmail', () => {
  it('keeps the first character and the domain', () => {
    expect(maskEmail('someone@example.com')).toBe('s***@example.com');
  });

  it('masks a value without a local part completely', () => {
    expect(maskEmail('@example.com')).toBe('***');
  });

  it('masks a value that is not an email completely', () => {
    expect(maskEmail('not-an-email')).toBe('***');
  });
});
