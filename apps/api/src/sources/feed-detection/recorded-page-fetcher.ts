import { readFileSync } from 'node:fs';
import { PageFetchError, type PageFetcher } from './page-fetcher.js';

/**
 * Test-only: a `PageFetcher` that answers from the recorded pages in `./fixtures`, so no
 * test touches the real network. Never imported by production code.
 */

const FIXTURES_DIRECTORY = new URL('./fixtures/', import.meta.url);

/**
 * What the fake web answers for a URL. `finalUrl` plays a redirect: the page is served
 * as if it had answered from there.
 */
export type RecordedRoute =
  | { readonly fixture: string; readonly contentType: string; readonly finalUrl?: string }
  | { readonly fail: PageFetchError };

export function recordedPageFetcher(routes: Readonly<Record<string, RecordedRoute>>) {
  const requests: string[] = [];
  const fetcher: PageFetcher = {
    get(url, signal) {
      signal.throwIfAborted();
      requests.push(url);
      const route = routes[url];
      if (route === undefined) {
        return Promise.reject(
          new PageFetchError('http_status', `${new URL(url).host} answered with HTTP 404.`, 404),
        );
      }
      if ('fail' in route) return Promise.reject(route.fail);
      return Promise.resolve({
        url: route.finalUrl ?? url,
        contentType: route.contentType,
        body: readFileSync(new URL(route.fixture, FIXTURES_DIRECTORY), 'utf8'),
      });
    },
  };
  return { fetcher, requests };
}
