import { createServer, type Server, type ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import { publicWebPolicy, type AddressPolicy } from '@learning-feed/shared/network';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGuardedPageFetcher, type ResolveHost } from './guarded-page-fetcher.js';
import { PageFetchError, type PageFetchFailure } from './page-fetcher.js';

/** A local web server; every test case adds the routes it needs. */
type Handler = (response: ServerResponse) => void;
const handlers = new Map<string, Handler>();
let server: Server;
let port: number;

beforeAll(async () => {
  server = createServer((request, response) => {
    const handler = handlers.get(request.url ?? '');
    if (handler === undefined) {
      response.writeHead(404).end();
      return;
    }
    handler(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Server is not on TCP');
  port = address.port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** The test server runs on loopback, which the real policy refuses; this one lets it through. */
const loopbackPolicy: AddressPolicy = {
  isAllowedAddress: (address) => address === '127.0.0.1',
  isAllowedPort: (candidate) => candidate === port,
};

/** Resolves every name in `.test` to the local server, like a hostile DNS record would. */
const resolveToLoopback: ResolveHost = () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]);

function local(path: string): string {
  return `http://feeds.example.test:${String(port)}${path}`;
}

async function failureOf(promise: Promise<unknown>): Promise<PageFetchFailure> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PageFetchError) return error.reason;
    throw error;
  }
  throw new Error('expected the fetch to fail');
}

const signal = () => new AbortController().signal;

describe('createGuardedPageFetcher', () => {
  it('refuses a host that resolves to a private address, before sending anything', async () => {
    let served = false;
    handlers.set('/private', (response) => {
      served = true;
      response.end('secret');
    });
    const fetcher = createGuardedPageFetcher({
      policy: { ...publicWebPolicy, isAllowedPort: () => true },
      resolveHost: resolveToLoopback,
    });

    expect(await failureOf(fetcher.get(local('/private'), signal()))).toBe('blocked_address');
    expect(served).toBe(false);
  });

  it.each([
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/',
    'http://example.com:8080/',
    'ftp://example.com/feed.xml',
  ])('refuses %s without connecting', async (url) => {
    const fetcher = createGuardedPageFetcher({
      resolveHost: () => Promise.reject(new Error('lookup must not run')),
    });

    expect(await failureOf(fetcher.get(url, signal()))).toBe('blocked_address');
  });

  it('checks every redirect target, so a public page cannot bounce the request inward', async () => {
    handlers.set('/bounce', (response) => {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
    });
    const fetcher = createGuardedPageFetcher({
      policy: loopbackPolicy,
      resolveHost: resolveToLoopback,
    });

    expect(await failureOf(fetcher.get(local('/bounce'), signal()))).toBe('blocked_address');
  });

  describe('with the local server allowed', () => {
    const fetcher = () =>
      createGuardedPageFetcher({ policy: loopbackPolicy, resolveHost: resolveToLoopback });

    it('returns the body, the media type and the final URL after redirects', async () => {
      handlers.set('/old', (response) => {
        response.writeHead(301, { location: '/feed.xml' }).end();
      });
      handlers.set('/feed.xml', (response) => {
        response.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' });
        response.end('<rss><channel><title>Café</title></channel></rss>');
      });

      await expect(fetcher().get(local('/old'), signal())).resolves.toEqual({
        url: local('/feed.xml'),
        contentType: 'application/rss+xml',
        body: '<rss><channel><title>Café</title></channel></rss>',
      });
    });

    it('decompresses a gzip body', async () => {
      handlers.set('/gzip', (response) => {
        response.writeHead(200, { 'content-type': 'text/xml', 'content-encoding': 'gzip' });
        response.end(gzipSync('<feed><title>Zipped</title></feed>'));
      });

      expect((await fetcher().get(local('/gzip'), signal())).body).toBe(
        '<feed><title>Zipped</title></feed>',
      );
    });

    it('decodes a Latin-1 feed by the charset its Content-Type names', async () => {
      handlers.set('/latin1', (response) => {
        response.writeHead(200, { 'content-type': 'application/rss+xml; charset=ISO-8859-1' });
        response.end(
          Buffer.from('<rss><channel><title>Caf\u00e9</title></channel></rss>', 'latin1'),
        );
      });

      expect((await fetcher().get(local('/latin1'), signal())).body).toBe(
        '<rss><channel><title>Café</title></channel></rss>',
      );
    });

    it('decodes a feed by its XML declaration when the header names no charset', async () => {
      const feed =
        '<?xml version="1.0" encoding="windows-1252"?><rss><channel><title>Caf\u00e9</title></channel></rss>';
      handlers.set('/declared', (response) => {
        response.writeHead(200, { 'content-type': 'text/xml' });
        response.end(Buffer.from(feed, 'latin1'));
      });

      expect((await fetcher().get(local('/declared'), signal())).body).toBe(feed);
    });

    it('reports an error status', async () => {
      handlers.set('/gone', (response) => {
        response.writeHead(410).end();
      });

      expect(await failureOf(fetcher().get(local('/gone'), signal()))).toBe('http_status');
    });

    it('gives up on a redirect loop', async () => {
      handlers.set('/loop', (response) => {
        response.writeHead(302, { location: '/loop' }).end();
      });

      expect(await failureOf(fetcher().get(local('/loop'), signal()))).toBe('too_many_redirects');
    });

    it('refuses a body over the size limit, declared or streamed', async () => {
      const big = 'x'.repeat(2_000);
      handlers.set('/declared', (response) => {
        response.writeHead(200, { 'content-length': String(big.length) }).end(big);
      });
      handlers.set('/streamed', (response) => {
        response.writeHead(200);
        response.write(big.slice(0, 1_000));
        response.end(big.slice(1_000));
      });
      const small = createGuardedPageFetcher({
        policy: loopbackPolicy,
        resolveHost: resolveToLoopback,
        maxBodyBytes: 1_500,
      });

      expect(await failureOf(small.get(local('/declared'), signal()))).toBe('too_large');
      expect(await failureOf(small.get(local('/streamed'), signal()))).toBe('too_large');
    });

    it('reports a server that never answers before the caller’s deadline as a timeout', async () => {
      handlers.set('/hang', () => {
        // Never responds; the deadline on the caller's signal has to end the request.
      });
      const deadline = AbortSignal.timeout(50);

      expect(await failureOf(fetcher().get(local('/hang'), deadline))).toBe('timeout');
    });

    it('reports cancellation by the caller', async () => {
      handlers.set('/wait', () => {
        // Never responds; the caller aborts.
      });
      const controller = new AbortController();
      const pending = fetcher().get(local('/wait'), controller.signal);
      controller.abort();

      expect(await failureOf(pending)).toBe('cancelled');
    });

    it('reports a host that does not resolve as a network failure', async () => {
      const unresolvable = createGuardedPageFetcher({
        policy: loopbackPolicy,
        resolveHost: () => Promise.reject(new Error('getaddrinfo ENOTFOUND')),
      });

      expect(await failureOf(unresolvable.get(local('/feed.xml'), signal()))).toBe('network');
    });
  });
});
