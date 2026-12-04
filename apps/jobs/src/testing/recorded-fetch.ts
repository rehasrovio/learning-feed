import { readFile } from 'node:fs/promises';
import type { ResolveHost } from '../http/http-client.js';
import { HACKER_NEWS_API_URL } from '../ingestion/fetchers/hacker-news-fetcher.js';

/**
 * Test-only: a fake `fetch` that answers from the recorded feeds in
 * `src/ingestion/fetchers/fixtures`, so no test touches the real network.
 */

const FIXTURES_DIRECTORY = new URL('../ingestion/fetchers/fixtures/', import.meta.url);

/** Reads a recorded response body exactly as stored. */
export function readFixture(name: string): Promise<string> {
  return readFile(new URL(name, FIXTURES_DIRECTORY), 'utf8');
}

/**
 * A public address (example.com's) that every host name resolves to, so the HTTP
 * client's address policy lets the recorded hosts through without real DNS.
 */
export const PUBLIC_TEST_ADDRESS = '93.184.215.14';

export const resolveToPublicAddress: ResolveHost = () =>
  Promise.resolve([{ address: PUBLIC_TEST_ADDRESS }]);

/** The URL a `fetch` call asks for, whichever form it was passed in. */
export function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : input.toString();
}

/** What the fake server answers for a URL: a fixture file, or an HTTP status with no body. */
export type Route = { readonly fixture: string } | { readonly status: number };

/** The routes that serve the recorded Hacker News front page. */
export const hackerNewsRoutes: Readonly<Record<string, Route>> = {
  [`${HACKER_NEWS_API_URL}/topstories.json`]: { fixture: 'hn-topstories.json' },
  ...Object.fromEntries(
    [40000001, 40000002, 40000003, 40000004, 40000005].map((id) => [
      `${HACKER_NEWS_API_URL}/item/${String(id)}.json`,
      { fixture: `hn-item-${String(id)}.json` },
    ]),
  ),
};

/**
 * A `fetch` that serves `routes` and answers 404 for anything else. `requests` records
 * every URL asked for, in order.
 */
export function recordedFetch(routes: Readonly<Record<string, Route>>) {
  const requests: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = requestUrl(input);
    requests.push(url);
    const route = routes[url];
    if (route === undefined) return new Response('not found', { status: 404 });
    if ('status' in route) return new Response('', { status: route.status });
    return new Response(await readFixture(route.fixture), { status: 200 });
  };
  return { fetch: fakeFetch, requests };
}
