import { newId, type Database } from '@learning-feed/db';
import {
  checkDraft,
  contentCheckReportSchema,
  contentDocumentSchema,
  documentReadTimeMinutes,
  studioContentDetailSchema,
  studioQueueItemSchema,
  utcTimestampSchema,
  type ContentCheckReport,
  type Difficulty,
  type StudioContentDetail,
  type StudioQueueItem,
  type StudioQueueQuery,
  type UpdateDraftRequest,
} from '@learning-feed/shared';
import { createHash } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import { ConflictError, InvalidInputError, NotFoundError } from '../common/domain-errors.js';

/**
 * The editor's review workflow (LF-41). A draft is reviewed in place: edited (the
 * automated checks run again), approved (published as the item's next immutable version),
 * rejected with a reason, or sent back for regeneration with a note for the next prompt.
 * Every change to a draft takes the draft's ETag, so two tabs cannot overwrite each other.
 */

export interface StudioQueuePage {
  readonly items: readonly StudioQueueItem[];
  readonly nextCursor: string | null;
}

export interface StudioStore {
  queue(query: StudioQueueQuery): Promise<StudioQueuePage>;
  /** Everything about one item for review; `NotFoundError` if there is no such item. */
  detail(itemId: string): Promise<StudioContentDetail>;
  /** Replaces the draft's text and re-runs the checks. `ConflictError` on a stale ETag. */
  updateDraft(
    itemId: string,
    ifMatch: string,
    request: UpdateDraftRequest,
    now: Date,
  ): Promise<void>;
  /**
   * Publishes the draft as the item's next immutable version. Refused (`ConflictError`)
   * while a blocking check fails, when the draft is not awaiting review, or when
   * `ifMatch` is given and stale.
   */
  approve(
    input: ReviewInput & { readonly ifMatch: string | undefined },
  ): Promise<{ readonly version: number }>;
  reject(input: ReviewInput & { readonly reason: string }): Promise<void>;
  regenerate(input: ReviewInput & { readonly note: string }): Promise<void>;
  /** Takes the item out of the library; readers stop seeing it. Repeating it is harmless. */
  archive(itemId: string, now: Date): Promise<void>;
}

export interface ReviewInput {
  readonly itemId: string;
  readonly editorUserId: string;
  readonly now: Date;
}

/** Keyset position: oldest first, so the review queue is first in, first out. */
const cursorSchema = z.object({ createdAt: utcTimestampSchema, id: z.uuid() });

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

interface DraftRow {
  readonly id: string;
  readonly document: unknown;
  readonly claims: unknown;
  readonly review_state: string | null;
}

/**
 * The draft's ETag: a hash of its text, sources and review state. Any change by anyone
 * changes it; an identical text gives the same tag, which is harmless.
 */
function draftEtag(draft: DraftRow, sourceIds: readonly string[]): string {
  const content = JSON.stringify([
    draft.document,
    draft.claims,
    [...sourceIds].sort(),
    draft.review_state,
  ]);
  return `"d-${sha256(content).slice(0, 32)}"`;
}

function queueQuery(db: Kysely<Database>) {
  return db
    .selectFrom('content_items as i')
    .innerJoin('concepts as c', 'c.id', 'i.concept_id')
    .leftJoin('content_versions as d', (join) =>
      join.onRef('d.content_item_id', '=', 'i.id').on('d.version', 'is', null),
    )
    .leftJoin('content_versions as p', (join) =>
      join.onRef('p.content_item_id', '=', 'i.id').onRef('p.version', '=', 'i.published_version'),
    )
    .leftJoin('content_version_checks as k', 'k.content_version_id', 'd.id')
    .select([
      'i.id',
      'i.type',
      'i.difficulty',
      'i.status',
      'i.created_at',
      'c.subject',
      'c.name as concept',
      sql<string | null>`coalesce(d.document->>'title', p.document->>'title')`.as('title'),
      'k.report',
    ]);
}

function needsAttention(report: unknown): boolean {
  if (report === null) return false;
  return contentCheckReportSchema
    .parse(report)
    .results.some((result) => result.severity !== 'blocking' && !result.passed);
}

async function sourceIdsOf(db: Kysely<Database>, versionId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('content_version_sources')
    .select('content_source_id')
    .where('content_version_id', '=', versionId)
    .orderBy('content_source_id')
    .execute();
  return rows.map((row) => row.content_source_id);
}

/** Locks the item and reads its draft, for a change that must not race another. */
async function lockedDraft(trx: Transaction<Database>, itemId: string) {
  const item = await trx
    .selectFrom('content_items as i')
    .innerJoin('concepts as c', 'c.id', 'i.concept_id')
    .select([
      'i.id',
      'i.type',
      'i.status',
      'i.difficulty',
      'i.published_version',
      'c.name as concept',
    ])
    .where('i.id', '=', itemId)
    .forUpdate('i')
    .executeTakeFirst();
  if (item === undefined) throw new NotFoundError('content item');
  if (item.status === 'archived') throw new ConflictError('This item is archived.');
  const draft = await trx
    .selectFrom('content_versions')
    .select(['id', 'document', 'claims', 'review_state'])
    .where('content_item_id', '=', itemId)
    .where('version', 'is', null)
    .executeTakeFirst();
  if (draft === undefined) throw new NotFoundError('draft');
  return { item, draft, sourceIds: await sourceIdsOf(trx, draft.id) };
}

function requireFresh(
  ifMatch: string | undefined,
  draft: DraftRow,
  sourceIds: readonly string[],
): void {
  if (ifMatch !== undefined && ifMatch !== draftEtag(draft, sourceIds)) {
    throw new ConflictError('The draft changed since you opened it. Reload it and try again.');
  }
}

/** Runs the automated checks on a draft and stores the report (LF-40). */
async function recheck(
  trx: Transaction<Database>,
  input: {
    versionId: string;
    itemId: string;
    concept: string;
    difficulty: Difficulty;
    request: UpdateDraftRequest;
    now: Date;
  },
): Promise<ContentCheckReport> {
  const sources = await trx
    .selectFrom('content_sources')
    .select(['id', 'extracted_text'])
    .where('id', 'in', input.request.sourceIds)
    .execute();
  const existing = await trx
    .selectFrom('content_versions as v')
    .innerJoin('content_items as i', 'i.id', 'v.content_item_id')
    .innerJoin('concepts as c', 'c.id', 'i.concept_id')
    .select([sql<string>`v.document->>'title'`.as('title'), 'c.name as concept'])
    .where('i.id', '<>', input.itemId)
    .where('i.status', '<>', 'archived')
    .execute();
  const report = checkDraft({
    document: input.request.document,
    claims: input.request.claims,
    concept: input.concept,
    difficulty: input.difficulty,
    sources: sources.map((source) => ({ id: source.id, text: source.extracted_text })),
    existing,
  });
  await trx
    .insertInto('content_version_checks')
    .values({
      content_version_id: input.versionId,
      checks_version: report.version,
      outcome: report.outcome,
      report: JSON.stringify(report),
      checked_at: input.now,
    })
    .onConflict((conflict) =>
      conflict.column('content_version_id').doUpdateSet({
        checks_version: report.version,
        outcome: report.outcome,
        report: JSON.stringify(report),
        checked_at: input.now,
      }),
    )
    .execute();
  return report;
}

export function createStudioStore(db: Kysely<Database>): StudioStore {
  async function addReview(
    trx: Transaction<Database>,
    versionId: string,
    input: ReviewInput,
    decision: 'approved' | 'rejected' | 'regenerate',
    note: string | null,
  ): Promise<void> {
    await trx
      .insertInto('content_reviews')
      .values({
        id: newId(),
        content_version_id: versionId,
        editor_user_id: input.editorUserId,
        decision,
        note,
        created_at: input.now,
      })
      .execute();
  }

  return {
    async queue(query) {
      let select = queueQuery(db);
      switch (query.queue) {
        case 'awaiting_review':
        case 'rejected':
        case 'regeneration_requested':
          select = select
            .where('d.review_state', '=', query.queue)
            .where('i.status', '<>', 'archived');
          break;
        case 'backlog':
          select = select
            .where('i.status', '<>', 'archived')
            .where((eb) =>
              eb.not(
                eb.exists(
                  eb
                    .selectFrom('content_versions as any_version')
                    .select('any_version.id')
                    .whereRef('any_version.content_item_id', '=', 'i.id'),
                ),
              ),
            );
          break;
        case 'published':
        case 'archived':
          select = select.where('i.status', '=', query.queue);
          break;
      }
      if (query.subject !== undefined) select = select.where('c.subject', '=', query.subject);
      if (query.cursor !== undefined) {
        const after = decodeCursor(query.cursor, cursorSchema);
        select = select.where((eb) =>
          eb.or([
            eb('i.created_at', '>', new Date(after.createdAt)),
            eb.and([eb('i.created_at', '=', new Date(after.createdAt)), eb('i.id', '>', after.id)]),
          ]),
        );
      }
      const rows = await select
        .orderBy('i.created_at')
        .orderBy('i.id')
        .limit(query.limit + 1)
        .execute();
      const items = rows.slice(0, query.limit).map((row) =>
        studioQueueItemSchema.parse({
          itemId: row.id,
          type: row.type,
          subject: row.subject,
          concept: row.concept,
          difficulty: row.difficulty,
          status: row.status,
          title: row.title,
          checkOutcome:
            row.report === null ? null : contentCheckReportSchema.parse(row.report).outcome,
          needsAttention: needsAttention(row.report),
          createdAt: row.created_at.toISOString(),
        }),
      );
      const last = items.at(-1);
      const nextCursor =
        rows.length > query.limit && last !== undefined
          ? encodeCursor({ createdAt: last.createdAt, id: last.itemId })
          : null;
      return { items, nextCursor };
    },

    async detail(itemId) {
      const item = await db
        .selectFrom('content_items as i')
        .innerJoin('concepts as c', 'c.id', 'i.concept_id')
        .select([
          'i.id',
          'i.type',
          'i.status',
          'i.difficulty',
          'i.published_version',
          'c.subject',
          'c.subtopic',
          'c.name as concept',
        ])
        .where('i.id', '=', itemId)
        .executeTakeFirst();
      if (item === undefined) throw new NotFoundError('content item');

      const draftRow = await db
        .selectFrom('content_versions as v')
        .leftJoin('content_version_checks as k', 'k.content_version_id', 'v.id')
        .select([
          'v.id',
          'v.document',
          'v.claims',
          'v.review_state',
          'v.regeneration_note',
          'v.read_time_minutes',
          'k.report',
        ])
        .where('v.content_item_id', '=', itemId)
        .where('v.version', 'is', null)
        .executeTakeFirst();
      const draftSourceIds = draftRow === undefined ? [] : await sourceIdsOf(db, draftRow.id);

      const sources = await db
        .selectFrom('content_sources as s')
        .select(['s.id', 's.url', 's.title', 's.publisher', 's.retrieved_at', 's.extracted_text'])
        .where((eb) => {
          const referenced = eb.exists(
            eb
              .selectFrom('content_references as r')
              .select('r.url')
              .whereRef('r.content_source_id', '=', 's.id')
              .where('r.content_item_id', '=', itemId),
          );
          // An editor may add a source the item's references did not list.
          return draftSourceIds.length === 0
            ? referenced
            : eb.or([referenced, eb('s.id', 'in', draftSourceIds)]);
        })
        .orderBy('s.url')
        .execute();
      const references = await db
        .selectFrom('content_references')
        .select(['url', 'status', 'failure_reason'])
        .where('content_item_id', '=', itemId)
        .orderBy('position')
        .execute();
      const versions = await db
        .selectFrom('content_versions')
        .select(['version', sql<string>`document->>'title'`.as('title'), 'published_at'])
        .where('content_item_id', '=', itemId)
        .where('version', 'is not', null)
        .orderBy('version', 'desc')
        .execute();
      const reviews = await db
        .selectFrom('content_reviews as r')
        .innerJoin('content_versions as v', 'v.id', 'r.content_version_id')
        .select(['r.decision', 'r.note', 'r.created_at'])
        .where('v.content_item_id', '=', itemId)
        .orderBy('r.created_at', 'desc')
        .execute();
      const generation = await db
        .selectFrom('generation_runs')
        .select(['status', 'failure_reason', 'attempts', 'started_at'])
        .where('content_item_id', '=', itemId)
        .orderBy('started_at', 'desc')
        .executeTakeFirst();

      return studioContentDetailSchema.parse({
        item: {
          id: item.id,
          type: item.type,
          status: item.status,
          difficulty: item.difficulty,
          subject: item.subject,
          subtopic: item.subtopic,
          concept: item.concept,
          publishedVersion: item.published_version,
        },
        draft:
          draftRow === undefined
            ? null
            : {
                versionId: draftRow.id,
                reviewState: draftRow.review_state,
                regenerationNote: draftRow.regeneration_note,
                document: draftRow.document,
                claims: draftRow.claims,
                sourceIds: draftSourceIds,
                readTimeMinutes: draftRow.read_time_minutes,
                etag: draftEtag(draftRow, draftSourceIds),
                checks: draftRow.report,
              },
        sources: sources.map((source) => ({
          id: source.id,
          url: source.url,
          title: source.title,
          publisher: source.publisher,
          retrievedAt: source.retrieved_at.toISOString(),
          extractedText: source.extracted_text,
        })),
        references: references.map((reference) => ({
          url: reference.url,
          status: reference.status,
          failureReason: reference.failure_reason,
        })),
        versions: versions.map((version) => ({
          version: version.version,
          title: version.title,
          publishedAt: version.published_at?.toISOString(),
        })),
        reviews: reviews.map((review) => ({
          decision: review.decision,
          note: review.note,
          createdAt: review.created_at.toISOString(),
        })),
        generation:
          generation === undefined
            ? null
            : {
                status: generation.status,
                failureReason: generation.failure_reason,
                attempts: generation.attempts,
                startedAt: generation.started_at.toISOString(),
              },
      });
    },

    async updateDraft(itemId, ifMatch, request, now) {
      await db.transaction().execute(async (trx) => {
        const { item, draft, sourceIds } = await lockedDraft(trx, itemId);
        if (draft.review_state === 'regeneration_requested') {
          throw new ConflictError('A new draft is being generated; edit that one instead.');
        }
        requireFresh(ifMatch, draft, sourceIds);
        if (request.document.type !== item.type) {
          throw new InvalidInputError(
            `This item is a ${item.type}, not a ${request.document.type}.`,
            {
              'document.type': [`Must be ${item.type}`],
            },
          );
        }
        if (request.claims.some((claim) => !request.sourceIds.includes(claim.sourceId))) {
          throw new InvalidInputError('Every claim cites one of the draft’s sources.', {
            claims: ['Cites a source the draft does not list'],
          });
        }
        const known = await trx
          .selectFrom('content_sources')
          .select('id')
          .where('id', 'in', request.sourceIds)
          .execute();
        if (known.length !== request.sourceIds.length) {
          throw new InvalidInputError('A listed source does not exist.', {
            sourceIds: ['Unknown source'],
          });
        }

        await trx
          .updateTable('content_versions')
          .set({
            document: JSON.stringify(request.document),
            claims: JSON.stringify(request.claims),
            read_time_minutes: documentReadTimeMinutes(request.document),
            review_state: 'awaiting_review',
            regeneration_note: null,
          })
          .where('id', '=', draft.id)
          .execute();
        await trx
          .deleteFrom('content_version_sources')
          .where('content_version_id', '=', draft.id)
          .execute();
        await trx
          .insertInto('content_version_sources')
          .values(
            request.sourceIds.map((id) => ({
              content_version_id: draft.id,
              content_source_id: id,
            })),
          )
          .execute();
        await recheck(trx, {
          versionId: draft.id,
          itemId,
          concept: item.concept,
          difficulty: item.difficulty,
          request,
          now,
        });
      });
    },

    async approve(input) {
      return db.transaction().execute(async (trx) => {
        const { item, draft, sourceIds } = await lockedDraft(trx, input.itemId);
        requireFresh(input.ifMatch, draft, sourceIds);
        if (draft.review_state !== 'awaiting_review') {
          throw new ConflictError('Only a draft awaiting review can be approved.');
        }
        const checks = await trx
          .selectFrom('content_version_checks')
          .select('report')
          .where('content_version_id', '=', draft.id)
          .executeTakeFirst();
        if (checks === undefined) throw new ConflictError('The draft has not been checked yet.');
        const report = contentCheckReportSchema.parse(checks.report);
        if (report.outcome === 'blocked') {
          const failing = report.results
            .filter((result) => result.severity === 'blocking' && !result.passed)
            .map((result) => result.name);
          throw new ConflictError(`A blocking check fails: ${failing.join(', ')}.`, {
            checks: failing,
          });
        }
        // The draft was validated when saved; parse again so a corrupt row never publishes.
        contentDocumentSchema.parse(draft.document);

        const version = (item.published_version ?? 0) + 1;
        await trx
          .updateTable('content_versions')
          .set({ version, published_at: input.now, review_state: null, regeneration_note: null })
          .where('id', '=', draft.id)
          .execute();
        await trx
          .updateTable('content_items')
          .set({ status: 'published', published_version: version, updated_at: input.now })
          .where('id', '=', input.itemId)
          .execute();
        await addReview(trx, draft.id, input, 'approved', null);
        return { version };
      });
    },

    async reject(input) {
      await db.transaction().execute(async (trx) => {
        const { draft } = await lockedDraft(trx, input.itemId);
        if (draft.review_state !== 'awaiting_review') {
          throw new ConflictError('Only a draft awaiting review can be rejected.');
        }
        await trx
          .updateTable('content_versions')
          .set({ review_state: 'rejected' })
          .where('id', '=', draft.id)
          .execute();
        await addReview(trx, draft.id, input, 'rejected', input.reason);
      });
    },

    async regenerate(input) {
      await db.transaction().execute(async (trx) => {
        const { draft } = await lockedDraft(trx, input.itemId);
        if (draft.review_state === 'regeneration_requested') {
          throw new ConflictError('A new draft has already been requested.');
        }
        await trx
          .updateTable('content_versions')
          .set({ review_state: 'regeneration_requested', regeneration_note: input.note })
          .where('id', '=', draft.id)
          .execute();
        await addReview(trx, draft.id, input, 'regenerate', input.note);
      });
    },

    async archive(itemId, now) {
      const result = await db
        .updateTable('content_items')
        .set({ status: 'archived', updated_at: now })
        .where('id', '=', itemId)
        .executeTakeFirst();
      if (result.numUpdatedRows === 0n) throw new NotFoundError('content item');
    },
  };
}
