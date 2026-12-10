import { isUniqueViolation, newId, type Database } from '@learning-feed/db';
import {
  checkDraft,
  documentReadTimeMinutes,
  type ContentType,
  type ExistingContent,
} from '@learning-feed/shared';
import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { mapWithConcurrency } from '../common/map-with-concurrency.js';
import { SummarizerError } from '../enrichment/summarizer.js';
import type { Logger } from '../observability/logger.js';
import { parseDraftAnswer } from './draft-answer.js';
import { sourceLabel, type DraftRequest, type DraftWriter } from './draft-writer.js';

/**
 * The generate-content job (LF-39): for each backlog item whose references are all
 * settled and at least one collected, asks the model for a draft and saves it as a draft
 * version, never published. Each attempt is a `generation_runs` row, unique per item,
 * prompt version and input hash:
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
/** Tries for one input before the item is left for an editor to look at. */
export const MAX_GENERATION_ATTEMPTS = 3;

const ONE_RUN_PER_INPUT = 'generation_runs_input_unique';
const FAILURE_REASON_MAX_CHARS = 500;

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

interface Candidate {
  readonly itemId: string;
  /** The draft being regenerated, replaced in place; `null` for a first draft. */
  readonly draftId: string | null;
  readonly type: ContentType;
  readonly request: DraftRequest;
  readonly sourceIds: readonly string[];
  readonly inputSha256: string;
}

interface RunContext extends Required<ContentGenerationDependencies> {
  readonly state: {
    drafted: number;
    quarantined: number;
    failed: number;
    skipped: number;
    modelStopped: ContentGenerationSummary['modelStopped'];
  };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Backlog items with no version yet, no reference still pending and one collected. */
async function dueItems(db: Kysely<Database>) {
  return (
    db
      .selectFrom('content_items as i')
      .innerJoin('concepts as c', 'c.id', 'i.concept_id')
      .leftJoin('content_versions as d', (join) =>
        join.onRef('d.content_item_id', '=', 'i.id').on('d.version', 'is', null),
      )
      .select([
        'i.id',
        'i.type',
        'i.difficulty',
        'c.subject',
        'c.subtopic',
        'c.name',
        'd.id as draft_id',
        'd.regeneration_note',
      ])
      .where('i.status', '<>', 'archived')
      // Never drafted, or an editor sent the draft back for regeneration (LF-41).
      .where((eb) =>
        eb.or([
          eb.not(
            eb.exists(
              eb
                .selectFrom('content_versions as v')
                .select('v.id')
                .whereRef('v.content_item_id', '=', 'i.id'),
            ),
          ),
          eb('d.review_state', '=', 'regeneration_requested'),
        ]),
      )
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('content_references as r')
              .select('r.url')
              .whereRef('r.content_item_id', '=', 'i.id')
              .where('r.status', '=', 'pending'),
          ),
        ),
      )
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('content_references as r')
            .select('r.url')
            .whereRef('r.content_item_id', '=', 'i.id')
            .where('r.status', '=', 'collected'),
        ),
      )
      .orderBy('i.created_at')
      .limit(GENERATION_RUN_LIMIT)
      .execute()
  );
}

/** The id of the latest regeneration request on a draft, or `null`. */
async function latestRegenerationRequest(
  db: Kysely<Database>,
  draftId: string,
): Promise<string | null> {
  const review = await db
    .selectFrom('content_reviews')
    .select('id')
    .where('content_version_id', '=', draftId)
    .where('decision', '=', 'regenerate')
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  return review?.id ?? null;
}

async function toCandidate(
  db: Kysely<Database>,
  item: Awaited<ReturnType<typeof dueItems>>[number],
): Promise<Candidate> {
  const sources = await db
    .selectFrom('content_references as r')
    .innerJoin('content_sources as s', 's.id', 'r.content_source_id')
    .select(['s.id', 's.title', 's.url', 's.extracted_text', 's.text_sha256'])
    .where('r.content_item_id', '=', item.id)
    .where('r.status', '=', 'collected')
    .orderBy('r.position')
    .execute();
  const request: DraftRequest = {
    type: item.type,
    difficulty: item.difficulty,
    subject: item.subject,
    subtopic: item.subtopic,
    concept: item.name,
    editorNote: item.regeneration_note,
    sources: sources.map((source, index) => ({
      label: sourceLabel(index),
      title: source.title,
      url: source.url,
      text: source.extracted_text,
    })),
  };
  const input = {
    type: item.type,
    difficulty: item.difficulty,
    subject: item.subject,
    subtopic: item.subtopic,
    concept: item.name,
    sources: sources.map((source) => source.text_sha256),
    // Each regeneration request is a new input, even with the same note as before.
    regenerationRequest:
      item.draft_id === null ? null : await latestRegenerationRequest(db, item.draft_id),
  };
  return {
    itemId: item.id,
    draftId: item.draft_id,
    type: item.type,
    request,
    sourceIds: sources.map((source) => source.id),
    inputSha256: sha256(JSON.stringify(input)),
  };
}

/**
 * Claims the run for this input: inserts it, or restarts a failed or quarantined one
 * with tries left. Returns its id, or `null` when the item is to be passed over.
 */
async function startRun(candidate: Candidate, context: RunContext): Promise<string | null> {
  const { db, writer, now } = context;
  const existing = await db
    .selectFrom('generation_runs')
    .select(['id', 'status', 'attempts'])
    .where('content_item_id', '=', candidate.itemId)
    .where('prompt_version', '=', writer.promptVersion)
    .where('input_sha256', '=', candidate.inputSha256)
    .executeTakeFirst();
  if (existing === undefined) {
    const id = newId();
    try {
      await db
        .insertInto('generation_runs')
        .values({
          id,
          content_item_id: candidate.itemId,
          model: writer.model,
          prompt_version: writer.promptVersion,
          input_sha256: candidate.inputSha256,
          status: 'running',
          started_at: now(),
        })
        .execute();
    } catch (error) {
      // Another run claimed the same input a moment ago; it does the work.
      if (isUniqueViolation(error, ONE_RUN_PER_INPUT)) return null;
      throw error;
    }
    return id;
  }
  if (existing.status === 'succeeded' || existing.attempts >= MAX_GENERATION_ATTEMPTS) return null;
  const restarted = await db
    .updateTable('generation_runs')
    .set({
      status: 'running',
      model: writer.model,
      attempts: existing.attempts + 1,
      failure_reason: null,
      content_version_id: null,
      started_at: now(),
      finished_at: null,
    })
    .where('id', '=', existing.id)
    // Only if nobody restarted it since it was read (optimistic concurrency).
    .where('attempts', '=', existing.attempts)
    .executeTakeFirst();
  return restarted.numUpdatedRows === 1n ? existing.id : null;
}

/** Titles and concepts of every other item's draft or published version, archived excluded. */
async function existingContent(db: Kysely<Database>, itemId: string): Promise<ExistingContent[]> {
  const rows = await db
    .selectFrom('content_versions as v')
    .innerJoin('content_items as i', 'i.id', 'v.content_item_id')
    .innerJoin('concepts as c', 'c.id', 'i.concept_id')
    // Only the title is read from each document, not whole lessons.
    .select([sql<string>`v.document->>'title'`.as('title'), 'c.name'])
    .where('i.id', '<>', itemId)
    .where('i.status', '<>', 'archived')
    .execute();
  return rows.map((row) => ({ title: row.title, concept: row.name }));
}

async function finishRun(
  db: Kysely<Database>,
  runId: string,
  status: 'failed' | 'quarantined',
  reason: string,
  at: Date,
): Promise<void> {
  await db
    .updateTable('generation_runs')
    .set({ status, failure_reason: reason.slice(0, FAILURE_REASON_MAX_CHARS), finished_at: at })
    .where('id', '=', runId)
    .execute();
}

async function generate(candidate: Candidate, context: RunContext): Promise<void> {
  const { db, writer, logger, now, signal, state } = context;
  if (signal.aborted || state.modelStopped !== null) return;
  const runId = await startRun(candidate, context);
  if (runId === null) {
    state.skipped += 1;
    return;
  }
  const fields = { contentItemId: candidate.itemId, generationRunId: runId };

  let answer;
  try {
    answer = await writer.write(candidate.request, signal);
  } catch (error) {
    if (!(error instanceof SummarizerError)) throw error;
    await finishRun(db, runId, 'failed', `${error.failure}: ${error.message}`, now());
    state.failed += 1;
    logger.log('warn', 'content.generation_failed', { ...fields, failure: error.failure });
    if (error.failure === 'misconfigured') throw error;
    if (error.failure !== 'cancelled') state.modelStopped = error.failure;
    return;
  }

  const draft = parseDraftAnswer(candidate.type, answer, candidate.sourceIds);
  if (!draft.ok) {
    await finishRun(db, runId, 'quarantined', draft.reason, now());
    state.quarantined += 1;
    logger.log('warn', 'content.draft_quarantined', { ...fields, reason: draft.reason });
    return;
  }

  const report = checkDraft({
    document: draft.document,
    claims: draft.claims,
    concept: candidate.request.concept,
    difficulty: candidate.request.difficulty,
    sources: candidate.request.sources.map((source, index) => ({
      id: candidate.sourceIds[index] ?? source.label,
      text: source.text,
    })),
    existing: await existingContent(db, candidate.itemId),
  });
  if (report.outcome === 'blocked') {
    // Back for regeneration on a later run, never to review.
    const reason = `Checks: ${report.results
      .filter((check) => check.severity === 'blocking' && !check.passed)
      .map((check) => `${check.name} (${check.detail})`)
      .join('; ')}`;
    await finishRun(db, runId, 'quarantined', reason, now());
    state.quarantined += 1;
    logger.log('warn', 'content.draft_blocked', { ...fields, reason });
    return;
  }

  await db.transaction().execute(async (trx) => {
    const text = {
      document: JSON.stringify(draft.document),
      claims: JSON.stringify(draft.claims),
      read_time_minutes: documentReadTimeMinutes(draft.document),
    };
    let versionId: string;
    if (candidate.draftId === null) {
      versionId = newId();
      await trx
        .insertInto('content_versions')
        .values({ id: versionId, content_item_id: candidate.itemId, ...text })
        .execute();
    } else {
      // Regeneration replaces the draft's text in place, back in the review queue.
      versionId = candidate.draftId;
      await trx
        .updateTable('content_versions')
        .set({ ...text, review_state: 'awaiting_review', regeneration_note: null })
        .where('id', '=', versionId)
        .where('version', 'is', null)
        .execute();
      await trx
        .deleteFrom('content_version_sources')
        .where('content_version_id', '=', versionId)
        .execute();
    }
    await trx
      .insertInto('content_version_sources')
      .values(
        candidate.sourceIds.map((sourceId) => ({
          content_version_id: versionId,
          content_source_id: sourceId,
        })),
      )
      .execute();
    await trx
      .insertInto('content_version_checks')
      .values({
        content_version_id: versionId,
        checks_version: report.version,
        outcome: report.outcome,
        report: JSON.stringify(report),
        checked_at: now(),
      })
      .onConflict((conflict) =>
        conflict.column('content_version_id').doUpdateSet({
          checks_version: report.version,
          outcome: report.outcome,
          report: JSON.stringify(report),
          checked_at: now(),
        }),
      )
      .execute();
    await trx
      .updateTable('generation_runs')
      .set({ status: 'succeeded', content_version_id: versionId, finished_at: now() })
      .where('id', '=', runId)
      .execute();
  });
  state.drafted += 1;
  logger.log('info', 'content.drafted', { ...fields, claims: draft.claims.length });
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

  const items = await dueItems(db);
  const candidates = await Promise.all(items.map((item) => toCandidate(db, item)));
  await mapWithConcurrency(candidates, GENERATION_CONCURRENCY, (candidate) =>
    generate(candidate, context),
  );

  const summary: ContentGenerationSummary = { ...state, cancelled: signal.aborted };
  logger.log('info', 'content.generation_finished', { ...summary, due: items.length });
  return summary;
}
