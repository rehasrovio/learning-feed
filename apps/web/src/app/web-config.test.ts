import { describe, expect, it } from 'vitest';
import { readWebConfig, WebConfigError } from './web-config.js';

describe('web config', () => {
  it.each([{}, { VITE_API_BASE_URL: '' }, { VITE_API_BASE_URL: '   ' }])(
    'uses the fixtures when no API address is set (%j)',
    (env) => {
      expect(readWebConfig(env)).toEqual({ dataSource: 'fixtures' });
    },
  );

  it.each([
    ['https://api.example.com', 'https://api.example.com'],
    ['https://api.example.com/', 'https://api.example.com'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['/api', '/api'],
    ['/api/', '/api'],
  ])('uses the API at %s', (value, apiBaseUrl) => {
    expect(readWebConfig({ VITE_API_BASE_URL: value })).toEqual({ dataSource: 'api', apiBaseUrl });
  });

  it.each(['api.example.com', 'ftp://api.example.com', 'https://api.example.com/?x=1', 42])(
    'refuses to start with an unusable address (%j)',
    (value) => {
      expect(() => readWebConfig({ VITE_API_BASE_URL: value })).toThrow(WebConfigError);
    },
  );
});
