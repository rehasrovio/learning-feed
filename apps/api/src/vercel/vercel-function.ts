import { getRequestListener } from '@hono/node-server';
import { VERCEL_BASE_PATH, createAppFromEnvironment } from '../app.js';

/** A Node.js request handler `(req, res)`, the signature Vercel's Node.js launcher calls. */
export type NodeRequestListener = ReturnType<typeof getRequestListener>;

/** A Web-standard handler, such as a Hono app's `fetch`. */
export type FetchHandler = (request: Request) => Response | Promise<Response>;

/**
 * The request as the browser sent it: over HTTPS. Vercel only serves HTTPS and hands the
 * function a plain HTTP connection, so the Node adapter would otherwise see `http://`.
 * Auth.js builds Google's `redirect_uri` from the request URL, and Google accepts only
 * the registered `https://` one. The host is kept: Vercel sets `Host` to the domain the
 * browser asked for.
 */
export function withHttpsScheme(request: Request): Request {
  const url = new URL(request.url);
  if (url.protocol === 'https:') return request;
  url.protocol = 'https:';
  const init: StreamingRequestInit = {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    duplex: 'half',
  };
  return new Request(url, init);
}

/**
 * Node's `Request` requires `duplex: 'half'` whenever the body is a stream, as it is for
 * every incoming request; the type definitions do not list the option yet.
 */
type StreamingRequestInit = RequestInit & { readonly duplex: 'half' };

/** Adapts a fetch handler to Node's `(req, res)`, with the public `https://` URL. */
export function toNodeListener(handler: FetchHandler): NodeRequestListener {
  return getRequestListener((request) => handler(withHttpsScheme(request)));
}

/**
 * The API as one Vercel Function. Vercel routes every `/api/*` request to it
 * (`tools/vercel-output`), and the app is mounted under `/api` to match, so the web app
 * and the API share one origin: the session cookie stays first-party and no CORS is needed.
 *
 * The configuration is read once, when the function starts; an invalid one throws
 * `ConfigError`, so the function refuses every request instead of running half-configured.
 */
export function createVercelHandler(
  environment: Readonly<Record<string, string | undefined>>,
): NodeRequestListener {
  const app = createAppFromEnvironment(environment, { basePath: VERCEL_BASE_PATH });
  return toNodeListener((request) => app.fetch(request));
}
