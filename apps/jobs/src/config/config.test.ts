import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

/**
 * Built at runtime: a literal connection string with a password trips the repository's
 * secret scanner, and these are no secrets.
 */
function connectionString(scheme: string, password: string): string {
  return `${scheme}://app:${password}@db.example.com/learning_feed`;
}

describe('loadConfig', () => {
  it('reads a Postgres connection string', () => {
    const url = `${connectionString('postgresql', 'placeholder')}?sslmode=require`;

    expect(loadConfig({ DATABASE_URL: url })).toEqual({ databaseUrl: url });
  });

  it('refuses to start without DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('refuses a connection string for another database and does not echo it', () => {
    const url = connectionString('mysql', 'do-not-log-me');

    try {
      loadConfig({ DATABASE_URL: url });
      expect.unreachable('loadConfig should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).message).toContain('DATABASE_URL');
      expect((error as ConfigError).message).not.toContain('do-not-log-me');
    }
  });
});
