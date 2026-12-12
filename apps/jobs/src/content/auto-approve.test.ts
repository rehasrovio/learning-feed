import { newId, type Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from '../observability/logger.js';
import { AUTO_APPROVAL_NOTE, autoApproveWaitingDrafts } from './draft-pipeline.js';
import { insertBacklogItem } from './testing/backlog-item.js';

const NOW = new Date('2026-12-12T10:00:00Z');
const silent: Logger = { log: () => undefined };

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/** A draft saved before automatic approval existed: waiting for review, checked. */
async function waitingDraft(itemId: string, outcome: 'passed' | 'blocked'): Promise<string> {
  const draftId = newId();
  await db
    .insertInto('content_versions')
    .values({
      id: draftId,
      content_item_id: itemId,
      document: JSON.stringify(contentVersionFixtures.science.card.document),
      claims: JSON.stringify([]),
      read_time_minutes: 2,
      review_state: 'awaiting_review',
    })
    .execute();
  await db
    .insertInto('content_version_checks')
    .values({
      content_version_id: draftId,
      checks_version: 'checks-v1',
      outcome,
      report: JSON.stringify({ version: 'checks-v1', outcome, results: [] }),
      checked_at: NOW,
    })
    .execute();
  return draftId;
}

const approve = () => autoApproveWaitingDrafts(db, silent, () => NOW);

function itemOf(itemId: string) {
  return db
    .selectFrom('content_items')
    .select(['status', 'published_version'])
    .where('id', '=', itemId)
    .executeTakeFirstOrThrow();
}

describe('autoApproveWaitingDrafts', () => {
  it('publishes a waiting draft whose checks passed, with review and audit records', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    const draftId = await waitingDraft(itemId, 'passed');

    expect(await approve()).toEqual({ published: 1, waiting: 1 });

    expect(await itemOf(itemId)).toEqual({ status: 'published', published_version: 1 });
    const version = await db
      .selectFrom('content_versions')
      .select(['version', 'published_at', 'review_state'])
      .where('id', '=', draftId)
      .executeTakeFirstOrThrow();
    expect(version).toEqual({ version: 1, published_at: NOW, review_state: null });
    const reviews = await db
      .selectFrom('content_reviews')
      .select(['decision', 'editor_user_id', 'note'])
      .where('content_version_id', '=', draftId)
      .execute();
    expect(reviews).toEqual([
      { decision: 'approved', editor_user_id: null, note: AUTO_APPROVAL_NOTE },
    ]);
    const audit = await db
      .selectFrom('audit_events')
      .select(['action', 'actor_user_id'])
      .where('subject_id', '=', itemId)
      .orderBy('action')
      .execute();
    expect(audit).toEqual([
      { action: 'content.auto_approved', actor_user_id: null },
      { action: 'content.published', actor_user_id: null },
    ]);
  });

  it('publishes nothing on a second run', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await waitingDraft(itemId, 'passed');
    await approve();

    expect(await approve()).toEqual({ published: 0, waiting: 0 });
    expect(await itemOf(itemId)).toEqual({ status: 'published', published_version: 1 });
  });

  it('leaves a draft whose blocking checks failed waiting', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await waitingDraft(itemId, 'blocked');

    expect(await approve()).toEqual({ published: 0, waiting: 0 });
    expect((await itemOf(itemId)).published_version).toBeNull();
  });

  it('never publishes an archived item', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await waitingDraft(itemId, 'passed');
    await db
      .updateTable('content_items')
      .set({ status: 'archived' })
      .where('id', '=', itemId)
      .execute();

    expect(await approve()).toEqual({ published: 0, waiting: 1 });
    expect(await itemOf(itemId)).toEqual({ status: 'archived', published_version: null });
  });
});
