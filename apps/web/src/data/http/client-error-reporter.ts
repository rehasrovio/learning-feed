import {
  CLIENT_ERROR_REPORTS_MAX,
  type ClientErrorReport,
  type ReportClientErrorsRequest,
} from '@learning-feed/shared';
import type { RequestFailure } from './api-client.js';

/** Where the reports go (LF-65). */
export const CLIENT_ERRORS_PATH = '/v1/client-errors';

/** What the reporter reads about the device when a request fails. */
export interface DeviceState {
  online(): boolean | null;
  visibility(): 'visible' | 'hidden' | null;
}

export interface ClientErrorReporterOptions {
  /** The API address without a trailing slash, as for the API client. */
  readonly baseUrl: string;
  /** The browser's `fetch`; tests pass a fake. */
  readonly fetch: typeof fetch;
  readonly now: () => Date;
  readonly device: DeviceState;
}

/**
 * Sends the API client's failed requests to `POST /v1/client-errors` (LF-65), so a failure
 * on a phone reaches the server's logs. A request usually failed because the server could
 * not be reached, so reports wait in memory (at most `CLIENT_ERROR_REPORTS_MAX`, oldest
 * dropped first) and go out on the next `flush`: when the device is back online or the
 * page is on screen again. Reporting never throws and never retries on its own: a report
 * that cannot be sent waits for the next flush, one the server refuses is dropped.
 */
export interface ClientErrorReporter {
  record(failure: RequestFailure): void;
  flush(): Promise<void>;
}

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;

export function createClientErrorReporter({
  baseUrl,
  fetch: fetchImpl,
  now,
  device,
}: ClientErrorReporterOptions): ClientErrorReporter {
  let waiting: ClientErrorReport[] = [];
  let sending = false;

  return {
    record(failure) {
      waiting = [
        ...waiting,
        {
          occurredAt: now().toISOString(),
          method: failure.method,
          path: failure.path,
          kind: failure.kind,
          status: failure.status,
          attempts: failure.attempts,
          requestId: failure.requestId,
          online: device.online(),
          visibility: device.visibility(),
        },
      ].slice(-CLIENT_ERROR_REPORTS_MAX);
    },

    async flush() {
      if (sending || waiting.length === 0) return;
      sending = true;
      const batch = waiting;
      const body: ReportClientErrorsRequest = { reports: batch };
      try {
        const response = await fetchImpl(`${baseUrl}${CLIENT_ERRORS_PATH}`, {
          method: 'POST',
          credentials: 'include',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        // Kept for another try only when the server was busy or failing; any other answer,
        // a refusal or signed out included, would not change on a resend.
        const keep =
          response.status === HTTP_TOO_MANY_REQUESTS || response.status >= HTTP_SERVER_ERROR_MIN;
        if (!keep) waiting = waiting.filter((report) => !batch.includes(report));
      } catch {
        // Still unreachable: the reports wait for the next flush.
      } finally {
        sending = false;
      }
    },
  };
}

/** The browser's view of the device. */
export function browserDeviceState(): DeviceState {
  return {
    online: () => (typeof navigator === 'undefined' ? null : navigator.onLine),
    visibility: () =>
      typeof document === 'undefined'
        ? null
        : document.visibilityState === 'visible'
          ? 'visible'
          : 'hidden',
  };
}

/** Flushes when the device comes back online or the page is on screen again. */
export function flushWhenBack(reporter: ClientErrorReporter, target: Window): void {
  const flush = () => {
    void reporter.flush();
  };
  target.addEventListener('online', flush);
  target.document.addEventListener('visibilitychange', () => {
    if (target.document.visibilityState === 'visible') flush();
  });
}
