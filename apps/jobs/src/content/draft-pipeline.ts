import { isUniqueViolation, newId, publishDraft, type Database } from '@learning-feed/db';
import {
  checkDraft,
  contentClaimSchema,
  documentReadTimeMinutes,
  type ContentType,
  type Cover,
  type ExistingContent,
} from '@learning-feed/shared';
import { createHash } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { ModelAnswer } from '../gemini/gemini-client.js';
import type { Logger } from '../observability/logger.js';
import { parseDraftAnswer } from './draft-answer.js';
import { sourceLabel, type CurrentVersion, type DraftRequest } from './draft-writer.js';

/**
 * The drafting pipeline shared by every provider (LF-39, LF-49): which backlog items are
 * due, the `generation_runs` row that records each attempt, and what happens to an answer
 * (validation, automated checks, saving the draft). `generate-content` gets its answers
 * from a `DraftWriter`; `content-import` reads them from files written outside the app.
 * A draft that passes every blocking check is published at once (LF-53,
 * docs/decisions/0005-automatic-approval.md); one that fails is quarantined and never
 * reaches readers. Editors can still archive or correct a published item in the Studio.
 */

/** Kept on the review record of every automatic approval. */
export const AUTO_APPROVAL_NOTE = 'automatically, every blocking check passed';

/** Tries for one input before the item is left for an editor to look at. */
export const MAX_GENERATION_ATTEMPTS = 3;

const ONE_RUN_PER_INPUT = 'generation_runs_input_unique';
const FAILURE_REASON_MAX_CHARS = 500;

/** Who wrote an answer, recorded on its run so a bad draft can be traced. */
export interface DraftProducer {
  readonly model: string;
  readonly promptVersion: string;
}

/** A due backlog item, with the request a writer gets and the hash of that input. */
export interface DraftCandidate {
  readonly itemId: string;
  /** The draft being regenerated, replaced in place; `null` for a first draft. */
  readonly draftId: string | null;
  readonly type: ContentType;
  readonly request: DraftRequest;
  readonly sourceIds: readonly string[];
  /** Hash of everything the draft is written from; a new input means a new run. */
  readonly inputSha256: string;
}

/** What saving an answer needs; the clock is injected so tests control time. */
export interface PipelineContext {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  readonly now: () => Date;
}

export type AnswerOutcome = 'drafted' | 'quarantined';

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export interface DueCandidatesOptions {
  /** Most items returned, oldest first. */
  readonly limit: number;
  /** Only these items, when given (an import names its items). */
  readonly itemIds?: readonly string[];
}

/** Backlog items with no version yet, no reference still pending and one collected. */
async function dueItems(db: Kysely<Database>, { limit, itemIds }: DueCandidatesOptions) {
  return db
    .selectFrom('content_items as i')
    .innerJoin('concepts as c', 'c.id', 'i.concept_id')
    .leftJoin('content_versions as d', (join) =>
      join.onRef('d.content_item_id', '=', 'i.id').on('d.version', 'is', null),
    )
    .leftJoin('content_versions as p', (join) =>
      join.onRef('p.content_item_id', '=', 'i.id').onRef('p.version', '=', 'i.published_version'),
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
      'p.version as published_version',
      'p.document as published_document',
      'p.claims as published_claims',
    ])
    .$if(itemIds !== undefined, (query) => query.where('i.id', 'in', itemIds ?? []))
    .where('i.status', '<>', 'archived')
    .where((eb) =>
      eb.or([
        // Never drafted.
        eb.not(
          eb.exists(
            eb
              .selectFrom('content_versions as v')
              .select('v.id')
              .whereRef('v.content_item_id', '=', 'i.id'),
          ),
        ),
        // An editor sent the draft back for regeneration (LF-41).
        eb('d.review_state', '=', 'regeneration_requested'),
        // Published before the reader blocks (LF-60), with no draft waiting (LF-81).
        eb.and([
          eb('d.id', 'is', null),
          eb('i.status', '=', 'published'),
          eb.not(sql<boolean>`p.document->'body' ? 'keyIdea'`),
        ]),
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
    .limit(limit)
    .execute();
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
): Promise<DraftCandidate> {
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
    currentVersion: currentVersionOf(
      item,
      sources.map((source) => source.id),
    ),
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
    // Only on a redraft of a published version, so other inputs keep their hash.
    ...(request.currentVersion === null ? {} : { revisionOf: request.currentVersion.version }),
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

const publishedDocumentSchema = z.object({
  title: z.string(),
  body: z.record(z.string(), z.unknown()),
});

/**
 * The published version a redraft starts from (LF-81), or `null` when the item is not
 * being redrafted from one. A claim whose source is no longer collected is left out.
 */
function currentVersionOf(
  item: Awaited<ReturnType<typeof dueItems>>[number],
  sourceIds: readonly string[],
): CurrentVersion | null {
  if (item.draft_id !== null || item.published_version === null) return null;
  // Read loosely: the writer only needs the text, and a stored version that no longer
  // meets today's contract is exactly what is being replaced.
  const document = publishedDocumentSchema.safeParse(item.published_document);
  if (!document.success) return null;
  const claims = z.array(contentClaimSchema).safeParse(item.published_claims);
  const labelById = new Map(sourceIds.map((id, index) => [id, sourceLabel(index)]));
  return {
    version: item.published_version,
    document: document.data,
    claims: (claims.success ? claims.data : []).flatMap((claim) => {
      const source = labelById.get(claim.sourceId);
      return source === undefined ? [] : [{ text: claim.text, source, quote: claim.quote }];
    }),
  };
}

/** The items due for a draft, oldest first, each with its request and input hash. */
export async function dueCandidates(
  db: Kysely<Database>,
  options: DueCandidatesOptions,
): Promise<DraftCandidate[]> {
  if (options.itemIds?.length === 0) return [];
  const items = await dueItems(db, options);
  return Promise.all(items.map((item) => toCandidate(db, item)));
}

/**
 * Claims the run for this input: inserts it, or restarts a failed or quarantined one
 * with tries left. Returns its id, or `null` when the item is to be passed over.
 */
export async function startRun(
  db: Kysely<Database>,
  producer: DraftProducer,
  candidate: DraftCandidate,
  at: Date,
): Promise<string | null> {
  const existing = await db
    .selectFrom('generation_runs')
    .select(['id', 'status', 'attempts'])
    .where('content_item_id', '=', candidate.itemId)
    .where('prompt_version', '=', producer.promptVersion)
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
          model: producer.model,
          prompt_version: producer.promptVersion,
          input_sha256: candidate.inputSha256,
          status: 'running',
          started_at: at,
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
      model: producer.model,
      attempts: existing.attempts + 1,
      failure_reason: null,
      content_version_id: null,
      started_at: at,
      finished_at: null,
    })
    .where('id', '=', existing.id)
    // Only if nobody restarted it since it was read (optimistic concurrency).
    .where('attempts', '=', existing.attempts)
    .executeTakeFirst();
  return restarted.numUpdatedRows === 1n ? existing.id : null;
}

export async function finishRun(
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

/**
 * Validates an answer for a claimed run, runs the automated checks (LF-40) and saves the
 * draft, its sources and its check report. An invalid answer, or one that fails a
 * blocking check, quarantines the run with the reason and never reaches review.
 */
export async function acceptAnswer(
  context: PipelineContext,
  candidate: DraftCandidate,
  runId: string,
  answer: ModelAnswer,
): Promise<AnswerOutcome> {
  const { db, logger, now } = context;
  const fields = { contentItemId: candidate.itemId, generationRunId: runId };

  const draft = parseDraftAnswer(candidate.type, answer, candidate.sourceIds);
  if (!draft.ok) {
    await finishRun(db, runId, 'quarantined', draft.reason, now());
    logger.log('warn', 'content.draft_quarantined', { ...fields, reason: draft.reason });
    return 'quarantined';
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
    logger.log('warn', 'content.draft_blocked', { ...fields, reason });
    return 'quarantined';
  }

  const version = await db.transaction().execute(async (trx) => {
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
    if (draft.cover !== null) await saveCover(trx, candidate.itemId, runId, draft.cover, now());
    await trx
      .updateTable('generation_runs')
      .set({ status: 'succeeded', content_version_id: versionId, finished_at: now() })
      .where('id', '=', runId)
      .execute();
    return autoApprove(trx, { itemId: candidate.itemId, draftId: versionId, now: now() });
  });
  if (draft.coverProblem !== null) {
    logger.log('warn', 'content.cover_dropped', { ...fields, reason: draft.coverProblem });
  }
  logger.log('info', 'content.drafted', {
    ...fields,
    claims: draft.claims.length,
    cover: draft.cover !== null,
  });
  if (version !== null) logger.log('info', 'content.auto_approved', { ...fields, version });
  return 'drafted';
}

/**
 * Publishes a checked draft as its item's next version, with the review and audit
 * records of an automatic approval. Returns the version, or null when there is nothing to
 * publish: the item is archived or the draft is no longer waiting (a rerun).
 */
async function autoApprove(
  trx: Transaction<Database>,
  {
    itemId,
    draftId,
    now,
  }: { readonly itemId: string; readonly draftId: string; readonly now: Date },
): Promise<number | null> {
  const item = await trx
    .selectFrom('content_items')
    .select(['status', 'published_version'])
    .where('id', '=', itemId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const draft = await trx
    .selectFrom('content_versions as v')
    .innerJoin('content_version_checks as k', 'k.content_version_id', 'v.id')
    .select(['v.review_state', 'k.outcome'])
    .where('v.id', '=', draftId)
    .where('v.version', 'is', null)
    .executeTakeFirst();
  if (
    item.status === 'archived' ||
    draft?.review_state !== 'awaiting_review' ||
    draft.outcome !== 'passed'
  ) {
    return null;
  }
  const version = await publishDraft(trx, {
    itemId,
    draftId,
    publishedVersion: item.published_version,
    editorUserId: null,
    note: AUTO_APPROVAL_NOTE,
    now,
  });
  for (const action of ['content.auto_approved', 'content.published']) {
    await trx
      .insertInto('audit_events')
      .values({
        id: newId(),
        actor_user_id: null,
        action,
        subject_type: 'content_item',
        subject_id: itemId,
        details: JSON.stringify({ version, draftId }),
        occurred_at: now,
      })
      .execute();
  }
  return version;
}

/** What `content-auto-approve` did. */
export interface AutoApproveSummary {
  readonly published: number;
  readonly waiting: number;
}

/**
 * Publishes every draft already waiting for review whose checks passed: the drafts
 * saved before automatic approval existed (LF-53). Safe to rerun: a published draft is no
 * longer waiting, so a second run publishes nothing.
 */
export async function autoApproveWaitingDrafts(
  db: Kysely<Database>,
  logger: Logger,
  now: () => Date,
): Promise<AutoApproveSummary> {
  const waiting = await db
    .selectFrom('content_versions as v')
    .innerJoin('content_version_checks as k', 'k.content_version_id', 'v.id')
    .select(['v.id as draftId', 'v.content_item_id as itemId'])
    .where('v.version', 'is', null)
    .where('v.review_state', '=', 'awaiting_review')
    .where('k.outcome', '=', 'passed')
    .orderBy('v.created_at')
    .execute();
  let published = 0;
  for (const { itemId, draftId } of waiting) {
    const version = await db
      .transaction()
      .execute((trx) => autoApprove(trx, { itemId, draftId, now: now() }));
    if (version === null) continue;
    published += 1;
    logger.log('info', 'content.auto_approved', { contentItemId: itemId, version });
  }
  return { published, waiting: waiting.length };
}

/**
 * Stores the cover that came with a draft as the item's cover (LF-64), replacing an
 * earlier one, credited to the run's writer. Covers are art, so they need no review; the
 * item shows it once it is published.
 */
async function saveCover(
  trx: Transaction<Database>,
  itemId: string,
  runId: string,
  cover: Cover,
  at: Date,
): Promise<void> {
  const run = await trx
    .selectFrom('generation_runs')
    .select('model')
    .where('id', '=', runId)
    .executeTakeFirstOrThrow();
  const values = { cover: JSON.stringify(cover), writer: run.model, updated_at: at };
  await trx
    .insertInto('content_covers')
    .values({ content_item_id: itemId, ...values })
    .onConflict((conflict) => conflict.column('content_item_id').doUpdateSet(values))
    .execute();
}
