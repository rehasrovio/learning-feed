import { Hono } from 'hono';
import type { HealthResponse } from '@learning-feed/shared';

/**
 * Builds the API. Kept as a factory so tests and each runtime adapter
 * (Vercel functions, a local Node server) get their own instance.
 */
export function createApp(): Hono {
  const app = new Hono();

  // Liveness only: answers without touching the database, so it stays cheap.
  app.get('/health', (context) => {
    const body: HealthResponse = { status: 'ok' };
    return context.json(body);
  });

  return app;
}
