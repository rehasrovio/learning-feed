import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { healthResponseSchema } from '@learning-feed/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError } from '../config/config.js';
import { ALLOWED_EMAIL, testConfig } from '../test-support.js';
import {
  createVercelHandler,
  toNodeListener,
  withHttpsScheme,
  type NodeRequestListener,
} from './vercel-function.js';

/**
 * The function as Vercel runs it: a Node `(req, res)` handler behind a plain HTTP
 * connection. Each test serves it on a local port and calls it over real HTTP.
 */

const PUBLIC_HOST = 'learning-feed.example.app';

/** Never connected to: `/health` and Auth.js' provider list do not touch the database. */
const environment = {
  AUTH_SECRET: testConfig.auth.secret,
  AUTH_GOOGLE_ID: testConfig.auth.googleClientId,
  AUTH_GOOGLE_SECRET: testConfig.auth.googleClientSecret,
  ALLOWED_EMAIL,
  DATABASE_URL: testConfig.databaseUrl,
};

let server: Server | undefined;

afterEach(async () => {
  const running = server;
  server = undefined;
  if (running !== undefined) {
    await new Promise<void>((resolve, reject) => {
      running.close((error) => {
        if (error === undefined) resolve();
        else reject(error);
      });
    });
  }
});

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

/**
 * Serves `listener` on a free local port and returns a caller for paths on it. Requests go
 * through `node:http` because `fetch` does not let a caller set `Host`, which Vercel sets
 * to the domain the browser asked for.
 */
async function serve(listener: NodeRequestListener) {
  const started = createServer((request, response) => void listener(request, response));
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
  const { port } = started.address() as AddressInfo;
  return (path: string, { method = 'GET', body }: { method?: string; body?: string } = {}) =>
    new Promise<Answer>((resolve, reject) => {
      const outgoing = httpRequest(
        { host: '127.0.0.1', port, path, method, headers: { host: PUBLIC_HOST } },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () => {
            resolve({
              status: incoming.statusCode ?? 0,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
            });
          });
          incoming.on('error', reject);
        },
      );
      outgoing.on('error', reject);
      outgoing.end(body);
    });
}

describe('withHttpsScheme', () => {
  it('gives an http request its https address and keeps method, headers and body', async () => {
    const request = new Request('http://example.app/api/v1/subjects?limit=5', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"name":"Rust"}',
    });

    const result = withHttpsScheme(request);

    expect(result.url).toBe('https://example.app/api/v1/subjects?limit=5');
    expect(result.method).toBe('POST');
    expect(result.headers.get('content-type')).toBe('application/json');
    expect(await result.text()).toBe('{"name":"Rust"}');
  });

  it('returns an https request unchanged', () => {
    const request = new Request('https://example.app/api/health');

    expect(withHttpsScheme(request)).toBe(request);
  });
});

describe('toNodeListener', () => {
  it('hands the handler the public https URL and the streamed request body', async () => {
    const call = await serve(
      toNodeListener(async (request) =>
        Response.json({ url: request.url, body: await request.text() }),
      ),
    );

    const response = await call('/api/echo', { method: 'POST', body: 'x'.repeat(100_000) });

    expect(response.body).toEqual({
      url: `https://${PUBLIC_HOST}/api/echo`,
      body: 'x'.repeat(100_000),
    });
  });
});

describe('createVercelHandler', () => {
  it('serves the API under /api', async () => {
    const call = await serve(createVercelHandler(environment));

    const response = await call('/api/health');

    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(response.body)).toEqual({ status: 'ok' });
  });

  it('tells Google to return to the https callback on the public host', async () => {
    const call = await serve(createVercelHandler(environment));

    const response = await call('/api/auth/providers');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      google: { callbackUrl: `https://${PUBLIC_HOST}/api/auth/callback/google` },
    });
  });

  it('refuses to start without its configuration', () => {
    expect(() => createVercelHandler({})).toThrow(ConfigError);
  });
});
