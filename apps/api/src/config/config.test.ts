import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

const validEnvironment = {
  AUTH_SECRET: 'a'.repeat(32),
  AUTH_GOOGLE_ID: 'test-client-id',
  AUTH_GOOGLE_SECRET: 'test-client-secret',
  ALLOWED_EMAIL: 'Owner@Example.com',
  DATABASE_URL: 'postgresql://localhost/learning_feed',
};

function errorFrom(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('expected a ConfigError');
}

describe('loadConfig', () => {
  it('reads the phone app id, treats an empty one as unset and refuses a malformed one', () => {
    const idOf = (NATIVE_APP_ID: string) =>
      loadConfig({ ...validEnvironment, NATIVE_APP_ID }).auth.nativeAppId;

    expect(idOf('com.example.app')).toBe('com.example.app');
    expect(idOf('')).toBeNull();
    expect(() => idOf('not an id')).toThrow(ConfigError);
  });

  it('returns the auth and database settings with the allowed email lower-cased', () => {
    expect(loadConfig(validEnvironment)).toEqual({
      auth: {
        secret: 'a'.repeat(32),
        googleClientId: 'test-client-id',
        googleClientSecret: 'test-client-secret',
        allowedEmail: 'owner@example.com',
        nativeAppId: null,
      },
      databaseUrl: 'postgresql://localhost/learning_feed',
    });
  });

  it('refuses an environment with every variable missing and names each one', () => {
    const error = errorFrom(() => loadConfig({}));

    expect(error.issues.map((issue) => issue.split(':')[0])).toEqual([
      'AUTH_SECRET',
      'AUTH_GOOGLE_ID',
      'AUTH_GOOGLE_SECRET',
      'DATABASE_URL',
    ]);
  });

  it('refuses a secret shorter than 32 characters without echoing it', () => {
    const shortSecret = 'short-secret-value';
    const error = errorFrom(() => loadConfig({ ...validEnvironment, AUTH_SECRET: shortSecret }));

    expect(error.message).toContain('AUTH_SECRET');
    expect(error.message).not.toContain(shortSecret);
  });

  it('opens sign-in when ALLOWED_EMAIL is unset or empty (LF-61)', () => {
    const withoutAllowedEmail = { ...validEnvironment, ALLOWED_EMAIL: undefined };

    expect(loadConfig(withoutAllowedEmail).auth.allowedEmail).toBeNull();
    expect(loadConfig({ ...validEnvironment, ALLOWED_EMAIL: '' }).auth.allowedEmail).toBeNull();
  });

  it('refuses an allowed email that is not an email address', () => {
    const error = errorFrom(() => loadConfig({ ...validEnvironment, ALLOWED_EMAIL: 'nobody' }));

    expect(error.message).toContain('ALLOWED_EMAIL');
  });

  it('refuses a database URL that is not a Postgres connection string, without echoing it', () => {
    const notPostgres = 'mysql://user@db.example.com/feed';
    const error = errorFrom(() => loadConfig({ ...validEnvironment, DATABASE_URL: notPostgres }));

    expect(error.message).toContain('DATABASE_URL');
    expect(error.message).not.toContain(notPostgres);
  });

  it('refuses empty Google client credentials', () => {
    const error = errorFrom(() =>
      loadConfig({ ...validEnvironment, AUTH_GOOGLE_ID: '', AUTH_GOOGLE_SECRET: '' }),
    );

    expect(error.issues).toHaveLength(2);
  });
});
