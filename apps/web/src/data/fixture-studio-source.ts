import {
  backlogItemSchema,
  checkDraft,
  createBacklogItemRequestSchema,
  documentReadTimeMinutes,
  regenerateDraftRequestSchema,
  rejectDraftRequestSchema,
  studioContentDetailSchema,
  studioQueueQuerySchema,
  studioQueueResponseSchema,
  updateDraftRequestSchema,
  type ContentDocument,
  type StudioContentDetail,
  type StudioQueueItem,
} from '@learning-feed/shared';
import { contentVersionFixtures, fixtureId } from '@learning-feed/shared/fixtures';
import type { z } from 'zod';
import { RejectedRequestError } from './request-errors.js';
import type { StudioSource } from './studio-source.js';

/** When fixture items are created and reviewed: the fixture day, so screens are stable. */
const FIXTURE_TIME = '2026-12-04T08:00:00.000Z';
/** Numbered well after the shared fixtures, so ids never collide with them. */
const FIRST_FIXTURE_NUMBER = 200;

function fieldErrorsOf(error: z.ZodError): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length === 0 ? '_form' : issue.path.map(String).join('.');
    (grouped[key] ??= []).push(issue.message);
  }
  return grouped;
}

function parseOrReject<Schema extends z.ZodType>(schema: Schema, value: unknown): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new RejectedRequestError('Check the highlighted fields.', fieldErrorsOf(parsed.error));
  }
  return parsed.data;
}

/** Runs `work` and settles the promise with its result, or rejects with what it threw. */
function settle<T>(work: () => T): Promise<T> {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

function conflict(message: string): RejectedRequestError {
  return new RejectedRequestError(message, {}, 'conflict');
}

/**
 * The Studio on fixtures, for tests, the Playwright journeys and builds without an API.
 * The caller is an editor. Adding a concept stands in for the whole pipeline: its source
 * is "collected" and a draft "generated" at once from the shared fixture card or lesson
 * for the subject, then checked with the real `checkDraft`. Review actions follow the
 * API's rules: ETags on edits and approval, approval refused while a blocking check
 * fails, a reason to reject and a note to regenerate. Nothing leaves the device.
 */
export function createFixtureStudioSource(): StudioSource {
  const items = new Map<string, StudioContentDetail>();
  const createdAt = new Map<string, string>();
  let counter = FIRST_FIXTURE_NUMBER;
  const next = (): number => (counter += 1);

  function stored(itemId: string): StudioContentDetail {
    const item = items.get(itemId);
    if (item === undefined)
      throw new RejectedRequestError('No such content item.', {}, 'not_found');
    return item;
  }

  function save(detail: StudioContentDetail): StudioContentDetail {
    const parsed = studioContentDetailSchema.parse(detail);
    items.set(parsed.item.id, parsed);
    return parsed;
  }

  function existingTitles(exceptItemId: string) {
    return [...items.values()]
      .filter((other) => other.item.id !== exceptItemId && other.item.status !== 'archived')
      .flatMap((other) => [
        ...(other.draft === null ? [] : [other.draft.document.title]),
        ...other.versions.map((version) => version.title),
      ])
      .map((title) => ({ title, concept: '' }));
  }

  function checked(detail: StudioContentDetail, document: ContentDocument, claims: unknown) {
    return checkDraft({
      document,
      claims,
      concept: detail.item.concept,
      difficulty: detail.item.difficulty,
      sources: detail.sources.map((source) => ({ id: source.id, text: source.extractedText })),
      existing: existingTitles(detail.item.id),
    });
  }

  function openDraft(itemId: string, etag: string | undefined) {
    const detail = stored(itemId);
    if (detail.item.status === 'archived') throw conflict('This item is archived.');
    const { draft } = detail;
    if (draft === null) throw new RejectedRequestError('No such draft.', {}, 'not_found');
    if (etag !== undefined && etag !== draft.etag) {
      throw conflict('The draft changed since you opened it. Reload it and try again.');
    }
    return { detail, draft };
  }

  const review = (decision: 'approved' | 'rejected' | 'regenerate', note: string | null) => ({
    decision,
    note,
    createdAt: FIXTURE_TIME,
  });

  return {
    getRole: (signal) => {
      signal.throwIfAborted();
      return Promise.resolve('editor');
    },

    queue: (input, signal) => {
      signal.throwIfAborted();
      const query = parseOrReject(studioQueueQuerySchema, input);
      const matching = [...items.values()].filter((detail) => {
        if (query.subject !== undefined && detail.item.subject !== query.subject) return false;
        switch (query.queue) {
          case 'awaiting_review':
          case 'rejected':
          case 'regeneration_requested':
            return detail.item.status !== 'archived' && detail.draft?.reviewState === query.queue;
          case 'backlog':
            return (
              detail.item.status !== 'archived' &&
              detail.draft === null &&
              detail.versions.length === 0
            );
          case 'published':
          case 'archived':
            return detail.item.status === query.queue;
        }
      });
      const start = query.cursor === undefined ? 0 : Number(query.cursor);
      const page = matching.slice(start, start + query.limit);
      const queueItems: StudioQueueItem[] = page.map((detail) => ({
        itemId: detail.item.id,
        type: detail.item.type,
        subject: detail.item.subject,
        concept: detail.item.concept,
        difficulty: detail.item.difficulty,
        status: detail.item.status,
        title: detail.draft?.document.title ?? detail.versions[0]?.title ?? null,
        checkOutcome: detail.draft?.checks?.outcome ?? null,
        needsAttention:
          detail.draft?.checks?.results.some(
            (result) => result.severity !== 'blocking' && !result.passed,
          ) ?? false,
        createdAt: createdAt.get(detail.item.id) ?? FIXTURE_TIME,
      }));
      const end = start + query.limit;
      return Promise.resolve(
        studioQueueResponseSchema.parse({
          items: queueItems,
          nextCursor: end < matching.length ? String(end) : null,
        }),
      );
    },

    detail: (itemId, signal) => {
      signal.throwIfAborted();
      return settle(() => stored(itemId));
    },

    addToBacklog: (input) =>
      settle(() => {
        const request = parseOrReject(createBacklogItemRequestSchema, input);
        const sameConcept = [...items.values()].find(
          (detail) =>
            detail.item.subject === request.subject &&
            detail.item.concept.toLowerCase() === request.concept.toLowerCase(),
        );
        if (sameConcept?.item.type === request.type) {
          throw new RejectedRequestError(
            `This concept already has a ${request.type}.`,
            { concept: [`Already has a ${request.type}`] },
            'conflict',
          );
        }
        const n = next();
        const itemId = fixtureId('content', n);
        const sourceId = fixtureId('contentSource', n);
        const template = contentVersionFixtures[request.subject][request.type];
        const document: ContentDocument = { ...template.document, title: request.concept };
        const quote = template.claims[0]?.quote ?? template.document.title;
        const claims = [{ text: `A key fact about ${request.concept}.`, sourceId, quote }];
        const [firstUrl = 'https://example.org/'] = request.referenceUrls;
        const base: StudioContentDetail = {
          item: {
            id: itemId,
            type: request.type,
            status: 'draft',
            difficulty: request.difficulty,
            subject: request.subject,
            subtopic: request.subtopic,
            concept: request.concept,
            publishedVersion: null,
          },
          draft: null,
          sources: [
            {
              id: sourceId,
              url: firstUrl,
              title: `About ${request.concept}`,
              publisher: new URL(firstUrl).hostname,
              retrievedAt: FIXTURE_TIME,
              extractedText: `${quote} This collected text stands in for the reference page.`,
            },
          ],
          references: request.referenceUrls.map((url, index) => ({
            url,
            status: index === 0 ? 'collected' : 'failed',
            failureReason: index === 0 ? null : 'too_little_text',
          })),
          versions: [],
          reviews: [],
          generation: {
            status: 'succeeded',
            failureReason: null,
            attempts: 1,
            startedAt: FIXTURE_TIME,
          },
        };
        createdAt.set(itemId, new Date(Date.parse(FIXTURE_TIME) + n * 1000).toISOString());
        save({
          ...base,
          draft: {
            versionId: fixtureId('contentVersion', n),
            reviewState: 'awaiting_review',
            regenerationNote: null,
            document,
            claims,
            sourceIds: [sourceId],
            readTimeMinutes: documentReadTimeMinutes(document),
            etag: `"f-${String(next())}"`,
            checks: checked(base, document, claims),
          },
        });
        return backlogItemSchema.parse({
          itemId,
          conceptId: fixtureId('concept', n),
          subject: request.subject,
          concept: request.concept,
          type: request.type,
          difficulty: request.difficulty,
          references: request.referenceUrls.map((url) => ({ url, status: 'pending' })),
        });
      }),

    updateDraft: (itemId, etag, input) =>
      settle(() => {
        const { detail, draft } = openDraft(itemId, etag);
        if (draft.reviewState === 'regeneration_requested') {
          throw conflict('A new draft is being generated; edit that one instead.');
        }
        const request = parseOrReject(updateDraftRequestSchema, input);
        if (request.document.type !== detail.item.type) {
          throw new RejectedRequestError(`This item is a ${detail.item.type}.`, {
            'document.type': [`Must be ${detail.item.type}`],
          });
        }
        return save({
          ...detail,
          draft: {
            ...draft,
            reviewState: 'awaiting_review',
            regenerationNote: null,
            document: request.document,
            claims: request.claims,
            sourceIds: request.sourceIds,
            readTimeMinutes: documentReadTimeMinutes(request.document),
            etag: `"f-${String(next())}"`,
            checks: checked(detail, request.document, request.claims),
          },
        });
      }),

    approve: (itemId, etag) =>
      settle(() => {
        const { detail, draft } = openDraft(itemId, etag);
        if (draft.reviewState !== 'awaiting_review') {
          throw conflict('Only a draft awaiting review can be approved.');
        }
        if (draft.checks?.outcome !== 'passed') {
          throw conflict('A blocking check fails; fix the draft before approving it.');
        }
        const version = (detail.item.publishedVersion ?? 0) + 1;
        return save({
          ...detail,
          item: { ...detail.item, status: 'published', publishedVersion: version },
          draft: null,
          versions: [
            { version, title: draft.document.title, publishedAt: FIXTURE_TIME },
            ...detail.versions,
          ],
          reviews: [review('approved', null), ...detail.reviews],
        });
      }),

    reject: (itemId, reasonInput) =>
      settle(() => {
        const { reason } = parseOrReject(rejectDraftRequestSchema, { reason: reasonInput });
        const { detail, draft } = openDraft(itemId, undefined);
        if (draft.reviewState !== 'awaiting_review') {
          throw conflict('Only a draft awaiting review can be rejected.');
        }
        return save({
          ...detail,
          draft: { ...draft, reviewState: 'rejected', etag: `"f-${String(next())}"` },
          reviews: [review('rejected', reason), ...detail.reviews],
        });
      }),

    regenerate: (itemId, noteInput) =>
      settle(() => {
        const { note } = parseOrReject(regenerateDraftRequestSchema, { note: noteInput });
        const { detail, draft } = openDraft(itemId, undefined);
        if (draft.reviewState === 'regeneration_requested') {
          throw conflict('A new draft has already been requested.');
        }
        return save({
          ...detail,
          draft: {
            ...draft,
            reviewState: 'regeneration_requested',
            regenerationNote: note,
            etag: `"f-${String(next())}"`,
          },
          reviews: [review('regenerate', note), ...detail.reviews],
        });
      }),

    archive: (itemId) =>
      settle(() => {
        const detail = stored(itemId);
        return save({ ...detail, item: { ...detail.item, status: 'archived' } });
      }),
  };
}
