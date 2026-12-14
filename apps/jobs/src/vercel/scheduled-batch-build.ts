import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { runHourlyBatchJob } from '../batches/hourly-batch-job.js';
import type { BatchBuildSummary } from '../batches/run-batch-build.js';
import { loadConfig } from '../config/config.js';
import type { Logger } from '../observability/logger.js';

/**
 * The batch build as a scheduled Vercel Function (LF-76). Vercel Schedules calls it every
 * 30 minutes (`tools/vercel-output`), because GitHub's cron skipped most hourly runs and
 * left users without a batch.
 *
 * Only Vercel's scheduler can call the function. Its `schedule/v1beta` trigger gives it no
 * public URL (https://vercel.com/docs/schedules/configuration), so it takes no secret. It
 * still accepts only requests that carry a schedule run's CloudEvents headers
 * (https://vercel.com/docs/schedules/handle-runs), so a request that somehow reaches it
 * from elsewhere is refused. Repeating the run is harmless either way: the build is
 * idempotent.
 */

/** The CloudEvents type Vercel Schedules sends with every run. */
export const SCHEDULE_RUN_EVENT_TYPE = 'com.vercel.schedule.v1beta';

/**
 * Headers of a scheduled or manual run. Only the event type and the execution id are
 * required; the schedule's name and planned time are logged when Vercel sends them.
 */
const scheduleRunHeadersSchema = z.object({
  'ce-type': z.literal(SCHEDULE_RUN_EVENT_TYPE),
  'ce-id': z.string().min(1).max(256),
  'ce-vssschedulename': z.string().max(256).optional(),
  'ce-vssscheduledat': z.string().max(64).optional(),
});

export interface ScheduledRunResponse {
  readonly status: 200 | 400 | 500;
  readonly body:
    | { readonly outcome: 'succeeded' | 'failed'; readonly summary: BatchBuildSummary }
    | { readonly outcome: 'refused' | 'error' };
}

export interface ScheduledBatchBuildDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  /** The current time; tests pass a fixed clock. */
  readonly now?: () => Date;
}

/** Node gives a repeated header as an array; a schedule run never repeats these. */
function singleValued(headers: IncomingHttpHeaders): Record<string, string | undefined> {
  const values: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(headers)) {
    values[name] = Array.isArray(value) ? undefined : value;
  }
  return values;
}

/**
 * Runs one scheduled build. Answers 400 to a request that is not a schedule run, 500 when
 * a user's build failed or the run broke, so Vercel's execution history shows the run as
 * failed, and 200 otherwise. Vercel does not retry, and it does not need to: the next run
 * picks up every batch still due.
 */
export async function handleScheduledBatchBuild(
  headers: IncomingHttpHeaders,
  { db, logger, now }: ScheduledBatchBuildDependencies,
): Promise<ScheduledRunResponse> {
  const run = scheduleRunHeadersSchema.safeParse(singleValued(headers));
  if (!run.success) {
    logger.log('warn', 'batch.schedule_run_refused', {
      reason: 'not a Vercel schedule run',
    });
    return { status: 400, body: { outcome: 'refused' } };
  }

  const fields = {
    executionId: run.data['ce-id'],
    schedule: run.data['ce-vssschedulename'],
    scheduledAt: run.data['ce-vssscheduledat'],
  };
  logger.log('info', 'batch.schedule_run_started', fields);
  try {
    const { summary, succeeded } = await runHourlyBatchJob({
      db,
      logger,
      ...(now === undefined ? {} : { now }),
    });
    logger.log(succeeded ? 'info' : 'error', 'batch.schedule_run_finished', {
      ...fields,
      succeeded,
    });
    return {
      status: succeeded ? 200 : 500,
      body: { outcome: succeeded ? 'succeeded' : 'failed', summary },
    };
  } catch (error) {
    logger.log('error', 'batch.schedule_run_failed', {
      ...fields,
      error: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
    });
    return { status: 500, body: { outcome: 'error' } };
  }
}

/** A Node.js request handler `(req, res)`, the signature Vercel's Node.js launcher calls. */
export type NodeRequestListener = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void>;

export interface ScheduledFunctionDependencies {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly openDatabase: (databaseUrl: string) => Kysely<Database>;
  readonly logger: Logger;
}

/**
 * The function Vercel runs. The configuration is read and the database pool opened once,
 * when the function starts, and the pool is reused by later runs on the same instance. An
 * invalid configuration throws `ConfigError` at start, so every run fails visibly instead
 * of running half-configured.
 */
export function createScheduledBatchFunction({
  environment,
  openDatabase,
  logger,
}: ScheduledFunctionDependencies): NodeRequestListener {
  const db = openDatabase(loadConfig(environment).databaseUrl);
  return async (request, response) => {
    const { status, body } = await handleScheduledBatchBuild(request.headers, { db, logger });
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(body));
  };
}
