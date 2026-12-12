import { reportClientErrorsRequestSchema } from '@learning-feed/shared';
import { describe, expect, it } from 'vitest';
import type { RequestFailure } from './api-client.js';
import { createClientErrorReporter } from './client-error-reporter.js';
import { fakeFetch } from './fake-fetch.js';

const baseUrl = 'https://app.example.com/api';
const failure: RequestFailure = {
  method: 'PUT',
  path: '/v1/subjects',
  kind: 'unreachable',
  status: null,
  attempts: 3,
  requestId: null,
};

function reporterAnswering(answer: Parameters<typeof fakeFetch>[0]) {
  const fetch = fakeFetch(answer);
  const reporter = createClientErrorReporter({
    baseUrl,
    fetch,
    now: () => new Date('2026-12-12T14:24:10Z'),
    device: { online: () => true, visibility: () => 'hidden' },
  });
  const sent = () =>
    fetch.calls.map((call) =>
      reportClientErrorsRequestSchema.parse(
        JSON.parse(typeof call.init.body === 'string' ? call.init.body : ''),
      ),
    );
  return { reporter, fetch, sent };
}

const accepted = () => Promise.resolve(new Response(null, { status: 204 }));
const unreachable = () => Promise.reject(new TypeError('Load failed'));

describe('client error reporter (LF-65)', () => {
  it('sends what failed and the state of the device, signed in, to the API', async () => {
    const { reporter, fetch, sent } = reporterAnswering(accepted);

    reporter.record(failure);
    await reporter.flush();

    expect(fetch.calls[0]?.url).toBe(`${baseUrl}/v1/client-errors`);
    expect(fetch.calls[0]?.init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(sent()).toEqual([
      {
        reports: [
          {
            ...failure,
            occurredAt: '2026-12-12T14:24:10.000Z',
            online: true,
            visibility: 'hidden',
          },
        ],
      },
    ]);
  });

  it('keeps reports while the server cannot be reached, and sends them all once it can', async () => {
    let reachable = false;
    const { reporter, sent } = reporterAnswering(() => (reachable ? accepted() : unreachable()));

    reporter.record(failure);
    await reporter.flush();
    reporter.record({ ...failure, method: 'PATCH', path: '/v1/settings' });
    reachable = true;
    await reporter.flush();
    await reporter.flush();

    expect(sent().map((call) => call.reports.length)).toEqual([1, 2]);
  });

  it('keeps reports the server was too busy for, and drops ones it refused', async () => {
    let status = 503;
    const { reporter, sent } = reporterAnswering(() =>
      Promise.resolve(new Response(null, { status })),
    );

    reporter.record(failure);
    await reporter.flush();
    status = 400;
    await reporter.flush();
    await reporter.flush();

    expect(sent()).toHaveLength(2);
  });

  it('keeps only the latest 20 reports while waiting', async () => {
    const { reporter, sent } = reporterAnswering(accepted);

    for (let attempt = 1; attempt <= 25; attempt += 1) {
      reporter.record({ ...failure, path: `/v1/content/${String(attempt)}` });
    }
    await reporter.flush();

    const [call] = sent();
    expect(call?.reports).toHaveLength(20);
    expect(call?.reports[0]?.path).toBe('/v1/content/6');
  });

  it('sends nothing when there is nothing to report, and never throws', async () => {
    const { reporter, fetch } = reporterAnswering(unreachable);

    await reporter.flush();
    reporter.record(failure);
    await expect(reporter.flush()).resolves.toBeUndefined();

    expect(fetch.calls).toHaveLength(1);
  });
});
