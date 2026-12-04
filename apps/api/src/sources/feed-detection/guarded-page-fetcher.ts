import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { pipeline, type Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { publicWebPolicy, type AddressPolicy } from './address-policy.js';
import { PageFetchError, type PageFetcher } from './page-fetcher.js';

/** A resolved address of a host name. */
export interface ResolvedAddress {
  readonly address: string;
  /** 4 or 6. */
  readonly family: number;
}

/** Resolves a host name to every address it has. */
export type ResolveHost = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export interface GuardedPageFetcherOptions {
  readonly policy?: AddressPolicy;
  /** Replaces the system resolver; tests pass one that answers from a table. */
  readonly resolveHost?: ResolveHost;
  /** Deadline for the whole read, redirects included. */
  readonly timeoutMs?: number;
  /** Largest body read, after decompression. */
  readonly maxBodyBytes?: number;
  readonly maxRedirects?: number;
}

/** The user is waiting on the form: a site that has not answered in this long will not. */
export const DETECTION_TIMEOUT_MS = 8_000;
/**
 * Largest page read. Feeds are usually well under 1 MB, but a YouTube channel page runs to
 * about 1 MB before its feed link, so 3 MB leaves room without holding much in memory.
 */
export const DETECTION_MAX_BODY_BYTES = 3_000_000;
/** Enough for http→https plus a moved feed; more than this is a loop or a tracker chain. */
export const DETECTION_MAX_REDIRECTS = 5;

/** Identifies the request to the sites it reads, without naming anyone. */
const USER_AGENT = 'learning-feed-detect/0.1';
const ACCEPT =
  'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5';
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 };
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;

/** Error code the guarded lookup fails with, so it can be told apart from DNS failures. */
const BLOCKED_ADDRESS_CODE = 'ERR_LEARNING_FEED_BLOCKED_ADDRESS';

class BlockedAddressError extends Error {
  readonly code = BLOCKED_ADDRESS_CODE;
  constructor(hostname: string) {
    super(`${hostname} resolves to an address that is not on the public internet`);
    this.name = 'BlockedAddressError';
  }
}

const systemResolveHost: ResolveHost = (hostname) =>
  dnsLookup(hostname, { all: true, order: 'verbatim' });

/**
 * A `lookup` for Node's socket that refuses the connection when any address of the host
 * is not allowed. Checking at connect time, on the very addresses the socket will use,
 * means a host cannot pass a check and then resolve somewhere private (DNS rebinding).
 */
function guardedLookup(resolveHost: ResolveHost, policy: AddressPolicy): LookupFunction {
  return (hostname, options, callback) => {
    resolveHost(hostname).then(
      (addresses) => {
        const first = addresses[0];
        if (first === undefined) {
          callback(new Error(`${hostname} has no addresses`), '', 0);
        } else if (addresses.some(({ address }) => !policy.isAllowedAddress(address))) {
          callback(new BlockedAddressError(hostname), '', 0);
        } else if (options.all === true) {
          callback(
            null,
            addresses.map(({ address, family }) => ({ address, family })),
          );
        } else {
          callback(null, first.address, first.family);
        }
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)), '', 0);
      },
    );
  };
}

/** Refuses what the policy forbids before any connection: other schemes, ports and IP literals. */
function assertAllowedTarget(url: URL, policy: AddressPolicy): void {
  const defaultPort = DEFAULT_PORTS[url.protocol];
  if (defaultPort === undefined) {
    throw new PageFetchError('blocked_address', 'Only http and https links can be read.');
  }
  const port = url.port === '' ? defaultPort : Number(url.port);
  if (!policy.isAllowedPort(port)) {
    throw new PageFetchError(
      'blocked_address',
      `Port ${String(port)} is not allowed; only standard web ports are.`,
    );
  }
  // Node skips `lookup` for IP literals, so they are checked here. IPv6 hosts come bracketed.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  if (isIP(host) !== 0 && !policy.isAllowedAddress(host)) {
    throw new PageFetchError(
      'blocked_address',
      'That address is on a private network, which cannot be added.',
    );
  }
}

function send(url: URL, lookup: LookupFunction, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const requestFn = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = requestFn(
      url,
      {
        method: 'GET',
        headers: {
          accept: ACCEPT,
          'accept-encoding': 'gzip, deflate, br',
          'user-agent': USER_AGENT,
        },
        lookup,
        signal,
        // A fresh connection per request, so the guarded lookup always runs.
        agent: false,
      },
      resolve,
    );
    request.on('error', reject);
    request.end();
  });
}

function decoded(response: IncomingMessage): Readable {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  const ignoreError = () => undefined; // Errors surface through the returned stream.
  switch (encoding) {
    case 'gzip':
    case 'x-gzip':
      return pipeline(response, createGunzip(), ignoreError);
    case 'deflate':
      return pipeline(response, createInflate(), ignoreError);
    case 'br':
      return pipeline(response, createBrotliDecompress(), ignoreError);
    default:
      return response;
  }
}

async function readBody(response: IncomingMessage, maxBodyBytes: number): Promise<string> {
  const declaredBytes = Number(response.headers['content-length'] ?? '0');
  if (declaredBytes > maxBodyBytes) {
    response.destroy();
    throw tooLarge(maxBodyBytes);
  }
  const chunks: Buffer[] = [];
  let receivedBytes = 0;
  for await (const chunk of decoded(response)) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    receivedBytes += bytes.byteLength;
    if (receivedBytes > maxBodyBytes) {
      response.destroy();
      throw tooLarge(maxBodyBytes);
    }
    chunks.push(bytes);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function tooLarge(maxBodyBytes: number): PageFetchError {
  const BYTES_PER_MB = 1_000_000;
  return new PageFetchError(
    'too_large',
    `The page is larger than ${String(maxBodyBytes / BYTES_PER_MB)} MB, too large to read.`,
  );
}

function mediaType(header: string | undefined): string | null {
  const type = header?.split(';')[0]?.trim().toLowerCase();
  return type === undefined || type === '' ? null : type;
}

interface FailureContext {
  readonly host: string;
  readonly timeout: AbortSignal;
  readonly caller: AbortSignal;
  readonly timeoutMs: number;
}

function toPageFetchError(error: unknown, context: FailureContext): PageFetchError {
  if (error instanceof PageFetchError) return error;
  if (context.timeout.aborted) {
    return new PageFetchError(
      'timeout',
      `${context.host} did not answer within ${String(context.timeoutMs / 1000)} seconds.`,
    );
  }
  if (context.caller.aborted) return new PageFetchError('cancelled', 'The request was cancelled.');
  if (error instanceof BlockedAddressError) {
    return new PageFetchError(
      'blocked_address',
      'That address is on a private network, which cannot be added.',
    );
  }
  return new PageFetchError('network', `Could not connect to ${context.host}.`);
}

/**
 * The production `PageFetcher`: Node's HTTP client with the address policy applied at
 * every hop (each redirect target is checked again), one deadline for the whole read and
 * a cap on the body size (AGENTS.md §15). A GET is not retried: the user is waiting and
 * can paste again.
 */
export function createGuardedPageFetcher(options: GuardedPageFetcherOptions = {}): PageFetcher {
  const policy = options.policy ?? publicWebPolicy;
  const lookup = guardedLookup(options.resolveHost ?? systemResolveHost, policy);
  const timeoutMs = options.timeoutMs ?? DETECTION_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? DETECTION_MAX_BODY_BYTES;
  const maxRedirects = options.maxRedirects ?? DETECTION_MAX_REDIRECTS;

  return {
    async get(url, caller) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = AbortSignal.any([caller, timeout]);
      let current = new URL(url);
      try {
        for (let redirects = 0; ; redirects += 1) {
          assertAllowedTarget(current, policy);
          const response = await send(current, lookup, signal);
          const status = response.statusCode ?? 0;

          if (REDIRECT_STATUSES.has(status)) {
            response.resume();
            const location = response.headers.location;
            if (location === undefined) {
              throw new PageFetchError(
                'http_status',
                `${current.host} redirected nowhere.`,
                status,
              );
            }
            if (redirects >= maxRedirects) {
              throw new PageFetchError(
                'too_many_redirects',
                `${current.host} redirected more than ${String(maxRedirects)} times.`,
              );
            }
            current = new URL(location, current);
            continue;
          }

          if (status < HTTP_OK_MIN || status > HTTP_OK_MAX) {
            response.resume();
            throw new PageFetchError(
              'http_status',
              `${current.host} answered with HTTP ${String(status)}.`,
              status,
            );
          }

          const body = await readBody(response, maxBodyBytes);
          return {
            url: current.href,
            contentType: mediaType(response.headers['content-type']),
            body,
          };
        }
      } catch (error) {
        throw toPageFetchError(error, { host: current.host, timeout, caller, timeoutMs });
      }
    },
  };
}
