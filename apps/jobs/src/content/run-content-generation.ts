import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { mapWithConcurrency } from '../common/map-with-concurrency.js';
import { SummarizerError } from '../enrichment/summarizer.js';
import type { Logger } from '../observability/logger.js';
import {
  acceptAnswer,
  dueCandidates,
  finishRun,
  startRun,
  type DraftCandidate,
  type PipelineContext,
} from './draft-pipeline.js';
import type { DraftWriter } from './draft-writer.js';

/**
 * The generate-content job (LF-39): for each backlog item whose references are all
 * settled and at least one collected, asks the model for a draft and saves it as a draft
 * version, never published. Each attempt is a `generation_runs` row, unique per item,
 * prompt version and input hash (`draft-pipeline.ts`):
 *
 * - a succeeded run for the same input is never repeated;
 * - a draft that fails a blocking automated check (LF-40) is quarantined like an invalid
 *   answer and goes back for regeneration, never to review; one that passes is saved
 *   with its check report;
 * - an invalid answer is quarantined with the reason and the item stays in the backlog;
 * - a timeout or outage marks the run failed; both are tried again on later runs, up to
 *   `MAX_GENERATION_ATTEMPTS` for the same input.
 */

/** Items drafted at once. The client paces requests anyway; two keeps a run short. */
export const GENERATION_CONCURRENCY = 2;
/** Most items drafted in one run, so a run stays well inside the job's time limit. */
export const GENERATION_RUN_LIMIT = 10;

export interface ContentGenerationDependencies {
  readonly db: Kysely<Database>;
  readonly writer: DraftWriter;
  readonly logger: Logger;
  readonly now?: () => Date;
  readonly signal?: AbortSignal;
}

export interface ContentGenerationSummary {
  readonly drafted: number;
  readonly quarantined: number;
  readonly failed: number;
  /** Items passed over: already drafted for this input, or out of attempts. */
  readonly skipped: number;
  /** Why the model stopped being asked, or `null` when it never did. */
  readonly modelStopped: 'quota_exhausted' | 'unavailable' | null;
  readonly cancelled: boolean;
}

interface RunContext extends PipelineContext {
  readonly writer: DraftWriter;
  readonly signal: AbortSignal;
  readonly state: {
    drafted: number;
    quarantined: number;
    failed: number;
    skipped: number;
    modelStopped: ContentGenerationSummary['modelStopped'];
  };
}

async function generate(candidate: DraftCandidate, context: RunContext): Promise<void> {
  const { db, writer, logger, now, signal, state } = context;
  if (signal.aborted || state.modelStopped !== null) return;
  const runId = await startRun(db, writer, candidate, now());
  if (runId === null) {
    state.skipped += 1;
    return;
  }

  let answer;
  try {
    answer = await writer.write(candidate.request, signal);
  } catch (error) {
    if (!(error instanceof SummarizerError)) throw error;
    await finishRun(db, runId, 'failed', `${error.failure}: ${error.message}`, now());
    state.failed += 1;
    logger.log('warn', 'content.generation_failed', {
      contentItemId: candidate.itemId,
      generationRunId: runId,
      failure: error.failure,
    });
    if (error.failure === 'misconfigured') throw error;
    if (error.failure !== 'cancelled') state.modelStopped = error.failure;
    return;
  }

  const outcome = await acceptAnswer(context, candidate, runId, answer);
  state[outcome] += 1;
}

export async function runContentGeneration(
  dependencies: ContentGenerationDependencies,
): Promise<ContentGenerationSummary> {
  const context: RunContext = {
    now: () => new Date(),
    signal: new AbortController().signal,
    ...dependencies,
    state: { drafted: 0, quarantined: 0, failed: 0, skipped: 0, modelStopped: null },
  };
  const { db, logger, signal, state } = context;

  const candidates = await dueCandidates(db, { limit: GENERATION_RUN_LIMIT });
  await mapWithConcurrency(candidates, GENERATION_CONCURRENCY, (candidate) =>
    generate(candidate, context),
  );

  const summary: ContentGenerationSummary = { ...state, cancelled: signal.aborted };
  logger.log('info', 'content.generation_finished', { ...summary, due: candidates.length });
  return summary;
}
