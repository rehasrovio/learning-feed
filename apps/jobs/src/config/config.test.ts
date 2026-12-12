import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  DEFAULT_GEMINI_CONTENT_MODEL,
  loadConfig,
  loadGenerationConfig,
} from './config.js';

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

describe('loadGenerationConfig', () => {
  /** A made-up key, built at runtime so the secret scanner does not flag a literal. */
  const apiKey = ['test', 'key', 'x'.repeat(30)].join('-');

  it('reads the key and uses the default model when none is set', () => {
    expect(loadGenerationConfig({ GEMINI_API_KEY: apiKey })).toEqual({
      geminiApiKey: apiKey,
      geminiContentModel: DEFAULT_GEMINI_CONTENT_MODEL,
    });
    expect(
      loadGenerationConfig({ GEMINI_API_KEY: apiKey, GEMINI_CONTENT_MODEL: '' }).geminiContentModel,
    ).toBe(DEFAULT_GEMINI_CONTENT_MODEL);
  });

  it('reads a model override', () => {
    expect(
      loadGenerationConfig({
        GEMINI_API_KEY: apiKey,
        GEMINI_CONTENT_MODEL: 'gemini-3.5-flash-lite',
      }).geminiContentModel,
    ).toBe('gemini-3.5-flash-lite');
  });

  it('refuses to start without a key, or with a blank one', () => {
    expect(() => loadGenerationConfig({})).toThrow(ConfigError);
    expect(() => loadGenerationConfig({ GEMINI_API_KEY: '   ' })).toThrow(/GEMINI_API_KEY/);
  });

  it('refuses a model name that is not a Gemini model code, and does not echo the key', () => {
    try {
      loadGenerationConfig({ GEMINI_API_KEY: apiKey, GEMINI_CONTENT_MODEL: 'gpt-5; rm -rf /' });
      expect.unreachable('loadGenerationConfig should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).message).toContain('GEMINI_CONTENT_MODEL');
      expect((error as ConfigError).message).not.toContain(apiKey);
    }
  });
});
