import { healthResponseSchema } from '@learning-feed/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';

describe('GET /health', () => {
  it('answers 200 with a body that matches the shared schema', async () => {
    const response = await createApp().request('/health');

    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(await response.json())).toEqual({ status: 'ok' });
  });
});

describe('unknown routes', () => {
  it('answer 404', async () => {
    const response = await createApp().request('/does-not-exist');

    expect(response.status).toBe(404);
  });
});
