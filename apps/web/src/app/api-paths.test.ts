import { describe, expect, it } from 'vitest';
import { isApiNavigation } from './api-paths.js';

describe('isApiNavigation', () => {
  it.each([
    '/api',
    '/api/auth/signin',
    '/api/auth/callback/google',
    '/api/v1/today',
    '/api/health',
    '/api/ready',
    '/auth/signin',
    '/v1/today',
    '/health',
    '/ready',
    '/me',
  ])('lets a navigation to %s reach the server', (pathname) => {
    expect(isApiNavigation(pathname)).toBe(true);
  });

  it.each(['/', '/today', '/sources', '/apiary', '/api-docs', '/healthy'])(
    'answers the app route %s with the app shell',
    (pathname) => {
      expect(isApiNavigation(pathname)).toBe(false);
    },
  );
});
