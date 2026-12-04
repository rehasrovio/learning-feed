/**
 * Test-only stand-in for the browser's `fetch`: records each call and answers with the
 * given function, so the HTTP data layer is tested without any network.
 */

export interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

export type FakeFetch = typeof fetch & { readonly calls: readonly RecordedCall[] };

export function fakeFetch(
  answer: (url: string, init: RequestInit) => Promise<Response>,
): FakeFetch {
  const calls: RecordedCall[] = [];
  const fake = (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return answer(url, init);
  };
  return Object.assign(fake, { calls });
}

export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    }),
  );
}
