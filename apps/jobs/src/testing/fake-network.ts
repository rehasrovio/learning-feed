import type { ResolveHost } from '../http/http-client.js';

/**
 * A public address (example.com's) that every host name resolves to, so the HTTP
 * client's address policy lets test hosts through without real DNS.
 */
export const PUBLIC_TEST_ADDRESS = '93.184.215.14';

export const resolveToPublicAddress: ResolveHost = () =>
  Promise.resolve([{ address: PUBLIC_TEST_ADDRESS }]);

/** The URL a `fetch` call asks for, whichever form it was passed in. */
export function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : input.toString();
}
