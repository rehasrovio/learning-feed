import { describe, expect, it } from 'vitest';
import { buildPlan, vercelEnvironmentOf, webApiBaseUrlFor } from './build-plan.js';

describe('vercelEnvironmentOf', () => {
  it.each([
    [{ VERCEL_ENV: 'production' }, 'production'],
    [{ VERCEL_ENV: 'preview' }, 'preview'],
    [{ VERCEL_ENV: 'development' }, 'development'],
    [{}, 'development'],
    [{ VERCEL_ENV: 'something-else' }, 'development'],
  ] as const)('reads %o as %s', (environment, expected) => {
    expect(vercelEnvironmentOf(environment)).toBe(expected);
  });
});

describe('webApiBaseUrlFor', () => {
  it('points production at the API on its own origin', () => {
    expect(webApiBaseUrlFor('production')).toBe('/api');
  });

  it('keeps previews and local builds on the example data, away from the one database', () => {
    expect(webApiBaseUrlFor('preview')).toBe('');
    expect(webApiBaseUrlFor('development')).toBe('');
  });
});

describe('buildPlan', () => {
  it('builds the web app with the data source of the deployment, then both functions', () => {
    const [web, api, batch] = buildPlan('production');

    expect(web?.args).toContain('@learning-feed/web:build');
    expect(web?.environment['VITE_API_BASE_URL']).toBe('/api');
    expect(api?.args).toContain('@learning-feed/api:build:vercel');
    expect(batch?.args).toContain('@learning-feed/jobs:build:vercel');
  });

  it('builds a preview on the example data', () => {
    const [web] = buildPlan('preview');

    expect(web?.environment['VITE_API_BASE_URL']).toBe('');
  });

  it('never reuses a cached build, since Nx does not see VITE_API_BASE_URL', () => {
    for (const step of buildPlan('production')) {
      expect(step.args).toContain('--skip-nx-cache');
    }
  });
});
