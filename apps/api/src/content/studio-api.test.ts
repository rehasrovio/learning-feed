import { newId, type Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  apiErrorResponseSchema,
  backlogItemSchema,
  checkDraft,
  studioContentDetailSchema,
  studioQueueResponseSchema,
  type StudioContentDetail,
  type UpdateDraftRequest,
} from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createAuditStore } from '../audit/audit-store.js';
import {
  ALLOWED_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';

/** Integration tests of the Studio review routes (LF-41) on PGlite. */

const SOURCE_TEXT =
  "Earth's axis is tilted about 23.5 degrees relative to its orbit, which is why the seasons change through the year.";
const QUOTE = "Earth's axis is tilted about 23.5 degrees relative to its orbit";

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

async function call(
  method: string,
  path: string,
  { body, ifMatch }: { body?: unknown; ifMatch?: string } = {},
): Promise<Response> {
  const app = createApp({ config: testConfig, logger: createCapturingLogger(), db });
  return app.request(path, {
    method,
    headers: {
      cookie: await sessionCookieFor({ email: ALLOWED_EMAIL }),
      'content-type': 'application/json',
      ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function signInAs(role: 'reader' | 'editor'): Promise<void> {
  await call('GET', '/v1/me');
  await db.updateTable('users').set({ role }).where('email', '=', ALLOWED_EMAIL).execute();
}

/**
 * A backlog card added through the API, then drafted the way `generate-content` does:
 * a collected source, a draft citing it, and the check report.
 */
async function draftedCard(): Promise<{ itemId: string; sourceId: string }> {
  const response = await call('POST', '/v1/studio/backlog', {
    body: {
      subject: 'science',
      concept: 'Seasons',
      type: 'card',
      difficulty: 'advanced',
      referenceUrls: ['https://example.org/seasons'],
    },
  });
  const { itemId } = backlogItemSchema.parse(await response.json());
  const sourceId = newId();
  await db
    .insertInto('content_sources')
    .values({
      id: sourceId,
      url: 'https://example.org/seasons',
      title: 'Seasons',
      publisher: 'example.org',
      retrieved_at: new Date('2026-12-10T10:00:00Z'),
      extracted_text: SOURCE_TEXT,
      text_sha256: 'b'.repeat(64),
    })
    .execute();
  await db
    .updateTable('content_references')
    .set({ status: 'collected', content_source_id: sourceId, attempts: 1 })
    .where('content_item_id', '=', itemId)
    .execute();
  const { document } = contentVersionFixtures.science.card;
  const claims = [{ text: 'The axis is tilted.', sourceId, quote: QUOTE }];
  const versionId = newId();
  await db
    .insertInto('content_versions')
    .values({
      id: versionId,
      content_item_id: itemId,
      document: JSON.stringify(document),
      claims: JSON.stringify(claims),
      read_time_minutes: 1,
    })
    .execute();
  await db
    .insertInto('content_version_sources')
    .values({ content_version_id: versionId, content_source_id: sourceId })
    .execute();
  const report = checkDraft({
    document,
    claims,
    concept: 'Seasons',
    difficulty: 'advanced',
    sources: [{ id: sourceId, text: SOURCE_TEXT }],
    existing: [],
  });
  await db
    .insertInto('content_version_checks')
    .values({
      content_version_id: versionId,
      checks_version: report.version,
      outcome: report.outcome,
      report: JSON.stringify(report),
      checked_at: new Date('2026-12-10T10:05:00Z'),
    })
    .execute();
  return { itemId, sourceId };
}

async function detail(itemId: string): Promise<StudioContentDetail> {
  const response = await call('GET', `/v1/studio/content/${itemId}`);
  expect(response.status).toBe(200);
  return studioContentDetailSchema.parse(await response.json());
}

async function queue(name: string): Promise<string[]> {
  const response = await call('GET', `/v1/studio/queue?queue=${name}`);
  expect(response.status).toBe(200);
  return studioQueueResponseSchema.parse(await response.json()).items.map((item) => item.itemId);
}

function edit(current: StudioContentDetail, changes: Partial<UpdateDraftRequest> = {}) {
  const draft = current.draft;
  if (draft === null) throw new Error('No draft to edit');
  return call('PATCH', `/v1/studio/content/${current.item.id}/draft`, {
    ifMatch: draft.etag,
    body: {
      document: draft.document,
      claims: draft.claims,
      sourceIds: draft.sourceIds,
      ...changes,
    },
  });
}

async function errorType(response: Response): Promise<string> {
  return apiErrorResponseSchema.parse(await response.json()).error.type;
}

describe('the Studio review workflow', () => {
  it('takes a draft from the queue through an edit to a published version readers see', async () => {
    await signInAs('editor');
    const { itemId, sourceId } = await draftedCard();
    expect(await queue('awaiting_review')).toEqual([itemId]);

    const opened = await detail(itemId);
    expect(opened.draft).toMatchObject({ reviewState: 'awaiting_review', sourceIds: [sourceId] });
    expect(opened.draft?.checks?.outcome).toBe('passed');
    expect(opened.sources[0]?.extractedText).toBe(SOURCE_TEXT);
    expect(opened.references).toEqual([
      { url: 'https://example.org/seasons', status: 'collected', failureReason: null },
    ]);

    const { document } = contentVersionFixtures.science.card;
    const edited = await edit(opened, {
      document: { ...document, title: 'Why Earth has seasons' },
    });
    expect(edited.status).toBe(200);
    const afterEdit = studioContentDetailSchema.parse(await edited.json());
    expect(afterEdit.draft?.document.title).toBe('Why Earth has seasons');
    expect(afterEdit.draft?.etag).not.toBe(opened.draft?.etag);
    expect(edited.headers.get('etag')).toBe(afterEdit.draft?.etag);

    const approved = await call('POST', `/v1/studio/content/${itemId}/approve`, {
      ifMatch: afterEdit.draft?.etag ?? '',
    });
    expect(approved.status).toBe(200);
    const published = studioContentDetailSchema.parse(await approved.json());
    expect(published.item).toMatchObject({ status: 'published', publishedVersion: 1 });
    expect(published.draft).toBeNull();
    expect(published.versions).toEqual([
      expect.objectContaining({ version: 1, title: 'Why Earth has seasons' }),
    ]);
    expect(published.reviews).toEqual([expect.objectContaining({ decision: 'approved' })]);

    expect((await call('GET', `/v1/content/${itemId}`)).status).toBe(200);
    expect(await queue('awaiting_review')).toEqual([]);
    expect(await queue('published')).toEqual([itemId]);
    const actions = (await createAuditStore(db).listFor('content_item', itemId)).map(
      (event) => event.action,
    );
    // Actions in one request share a timestamp, so compare without order.
    expect([...actions].sort()).toEqual([
      'content.approved',
      'content.created',
      'content.edited',
      'content.published',
    ]);
  });

  it('refuses to approve while a blocking check fails', async () => {
    await signInAs('editor');
    const { itemId, sourceId } = await draftedCard();

    const edited = await edit(await detail(itemId), {
      claims: [{ text: 'Made up.', sourceId, quote: 'The Moon is made of green cheese entirely' }],
    });
    const blocked = studioContentDetailSchema.parse(await edited.json());
    expect(blocked.draft?.checks?.outcome).toBe('blocked');

    const approve = await call('POST', `/v1/studio/content/${itemId}/approve`);
    expect(approve.status).toBe(409);
    expect(await errorType(approve)).toBe('conflict');
    expect((await detail(itemId)).item.status).toBe('draft');
  });

  it('refuses an edit made from a stale copy, so two tabs cannot overwrite each other', async () => {
    await signInAs('editor');
    const { itemId } = await draftedCard();
    const firstTab = await detail(itemId);
    const secondTab = await detail(itemId);
    const { document } = contentVersionFixtures.science.card;

    expect((await edit(firstTab, { document: { ...document, title: 'First tab' } })).status).toBe(
      200,
    );
    const late = await edit(secondTab, { document: { ...document, title: 'Second tab' } });

    expect(late.status).toBe(409);
    expect((await detail(itemId)).draft?.document.title).toBe('First tab');
    const withoutTag = await call('PATCH', `/v1/studio/content/${itemId}/draft`, {
      body: { document, claims: firstTab.draft?.claims, sourceIds: firstTab.draft?.sourceIds },
    });
    expect(withoutTag.status).toBe(400);
  });

  it('rejects with a reason, then sends the draft back for regeneration with a note', async () => {
    await signInAs('editor');
    const { itemId } = await draftedCard();

    expect(
      (await call('POST', `/v1/studio/content/${itemId}/reject`, { body: { reason: '' } })).status,
    ).toBe(400);
    const rejected = await call('POST', `/v1/studio/content/${itemId}/reject`, {
      body: { reason: 'The example is about the Moon, not seasons.' },
    });
    expect(rejected.status).toBe(200);
    expect(await queue('rejected')).toEqual([itemId]);
    expect((await call('POST', `/v1/studio/content/${itemId}/approve`)).status).toBe(409);

    const regenerate = await call('POST', `/v1/studio/content/${itemId}/regenerate`, {
      body: { note: 'Use an example about summer days.' },
    });
    const requested = studioContentDetailSchema.parse(await regenerate.json());
    expect(requested.draft).toMatchObject({
      reviewState: 'regeneration_requested',
      regenerationNote: 'Use an example about summer days.',
    });
    expect(requested.reviews.map((review) => review.decision)).toEqual(['regenerate', 'rejected']);
    expect(await queue('regeneration_requested')).toEqual([itemId]);
  });

  it('archives an item so readers no longer see it', async () => {
    await signInAs('editor');
    const { itemId } = await draftedCard();
    await call('POST', `/v1/studio/content/${itemId}/approve`);

    expect((await call('POST', `/v1/studio/content/${itemId}/archive`)).status).toBe(200);

    expect((await call('GET', `/v1/content/${itemId}`)).status).toBe(404);
    expect(await queue('archived')).toEqual([itemId]);
    expect((await call('POST', `/v1/studio/content/${itemId}/approve`)).status).toBe(409);
  });

  it('answers 404 for an item that does not exist', async () => {
    await signInAs('editor');

    expect((await call('GET', `/v1/studio/content/${newId()}`)).status).toBe(404);
  });

  it('refuses every review route to a reader', async () => {
    await signInAs('editor');
    const { itemId } = await draftedCard();
    await signInAs('reader');

    for (const [method, path] of [
      ['GET', '/v1/studio/queue'],
      ['GET', `/v1/studio/content/${itemId}`],
      ['POST', `/v1/studio/content/${itemId}/approve`],
      ['POST', `/v1/studio/content/${itemId}/archive`],
    ] as const) {
      expect((await call(method, path)).status).toBe(403);
    }
    expect((await call('GET', `/v1/content/${itemId}`)).status).toBe(404);
  });
});
