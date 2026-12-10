import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import type { CardBody, ContentDocument } from '@learning-feed/shared';
import { contentSourceFixtures, contentVersionFixtures } from '@learning-feed/shared/fixtures';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError } from '../common/domain-errors.js';
import { createContentLibraryStore, type ContentLibraryStore } from './content-store.js';

const NOW = new Date('2026-12-10T09:00:00Z');
const LATER = new Date('2026-12-11T09:00:00Z');

const cardFixture = contentVersionFixtures.technology.card;
const lessonDocument = contentVersionFixtures.technology.lesson.document;

function cardDocument(takeaway?: string): ContentDocument {
  if (cardFixture.document.type !== 'card') throw new Error('Expected a card fixture');
  const body: CardBody = { ...cardFixture.document.body, ...(takeaway ? { takeaway } : {}) };
  return { ...cardFixture.document, body };
}

let db: Kysely<Database>;
let store: ContentLibraryStore;

beforeEach(async () => {
  db = await createTestDatabase();
  store = createContentLibraryStore(db);
});

afterEach(async () => {
  await db.destroy();
});

/** A card item with one stored source, ready for drafts. */
async function newCard() {
  const concept = await store.createConcept({
    subject: 'technology',
    subtopic: 'Databases',
    name: 'Database indexes',
  });
  const item = await store.createItem({
    type: 'card',
    conceptId: concept.id,
    difficulty: 'beginner',
  });
  const source = await store.addSource({
    url: contentSourceFixtures.technology.url,
    title: contentSourceFixtures.technology.title,
    publisher: contentSourceFixtures.technology.publisher,
    retrievedAt: NOW,
    extractedText:
      'An index allows the database server to find and retrieve specific rows much faster than it could do without an index.',
  });
  const claims = [
    {
      text: 'An index makes finding rows faster.',
      sourceId: source.id,
      quote: 'find and retrieve specific rows much faster',
    },
  ];
  return { item, source, claims };
}

describe('content library store', () => {
  it('publishes a first and a second version without changing the first', async () => {
    const { item, source, claims } = await newCard();
    const draft1 = await store.saveDraft(item.id, {
      document: cardDocument(),
      claims,
      sourceIds: [source.id],
    });
    const v1 = await store.publish(draft1.id, NOW);

    const draft2 = await store.saveDraft(item.id, {
      document: cardDocument('Index the columns you filter and join on, and nothing more.'),
      claims,
      sourceIds: [source.id],
    });
    const v2 = await store.publish(draft2.id, LATER);

    expect([v1.version, v2.version]).toEqual([1, 2]);
    const reread = await db
      .selectFrom('content_versions')
      .selectAll()
      .where('id', '=', v1.id)
      .executeTakeFirstOrThrow();
    expect(reread.document).toEqual(v1.document);
    expect(reread.published_at).toEqual(NOW);

    const served = await store.getPublished(item.id);
    expect(served?.version.id).toBe(v2.id);
    expect(served?.item.publishedVersion).toBe(2);
  });

  it('treats a retried publish of the same draft as done', async () => {
    const { item, source, claims } = await newCard();
    const draft = await store.saveDraft(item.id, {
      document: cardDocument(),
      claims,
      sourceIds: [source.id],
    });
    const first = await store.publish(draft.id, NOW);
    const retried = await store.publish(draft.id, LATER);

    expect(retried).toEqual(first);
    expect((await store.getPublished(item.id))?.item.publishedVersion).toBe(1);
  });

  it('keeps one draft per item and replaces its text when saved again', async () => {
    const { item, source, claims } = await newCard();
    const input = { claims, sourceIds: [source.id] };
    const first = await store.saveDraft(item.id, { ...input, document: cardDocument() });
    const second = await store.saveDraft(item.id, {
      ...input,
      document: cardDocument('A second, better takeaway for the same card draft.'),
    });

    expect(second.id).toBe(first.id);
    const drafts = await db
      .selectFrom('content_versions')
      .select('id')
      .where('content_item_id', '=', item.id)
      .execute();
    expect(drafts).toHaveLength(1);
  });

  it('serves nothing for an item that has only a draft', async () => {
    const { item, source, claims } = await newCard();
    await store.saveDraft(item.id, { document: cardDocument(), claims, sourceIds: [source.id] });

    expect(await store.getPublished(item.id)).toBeUndefined();
  });

  it('refuses to change or delete a published version in the database', async () => {
    const { item, source, claims } = await newCard();
    const draft = await store.saveDraft(item.id, {
      document: cardDocument(),
      claims,
      sourceIds: [source.id],
    });
    await store.publish(draft.id, NOW);

    await expect(
      sql`UPDATE content_versions SET read_time_minutes = 9 WHERE id = ${draft.id}`.execute(db),
    ).rejects.toThrow(/published and cannot change/);
    await expect(
      sql`DELETE FROM content_versions WHERE id = ${draft.id}`.execute(db),
    ).rejects.toThrow(/published and cannot change/);
  });

  it('refuses a second concept with the same name in a subject, ignoring case', async () => {
    await store.createConcept({ subject: 'science', subtopic: null, name: 'Seasons' });

    await expect(
      store.createConcept({ subject: 'science', subtopic: null, name: 'SEASONS' }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      store.createConcept({ subject: 'psychology', subtopic: null, name: 'Seasons' }),
    ).resolves.toMatchObject({ subject: 'psychology' });
  });

  it('refuses a lesson body on a card item', async () => {
    const { item, source } = await newCard();

    await expect(
      store.saveDraft(item.id, { document: lessonDocument, claims: [], sourceIds: [source.id] }),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });

  it('refuses a draft without sources or with a claim citing an unlisted source', async () => {
    const { item, source, claims } = await newCard();
    const other = await store.addSource({
      url: 'https://example.org/other',
      title: 'Other',
      publisher: null,
      retrievedAt: NOW,
      extractedText: 'Other text.',
    });

    await expect(
      store.saveDraft(item.id, { document: cardDocument(), claims: [], sourceIds: [] }),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      store.saveDraft(item.id, {
        document: cardDocument(),
        claims: claims.map((claim) => ({ ...claim, sourceId: other.id })),
        sourceIds: [source.id],
      }),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });

  it('stores a source once per URL', async () => {
    const { source } = await newCard();
    const again = await store.addSource({
      url: source.url,
      title: 'A different title',
      publisher: null,
      retrievedAt: LATER,
      extractedText: 'Different text.',
    });

    expect(again).toEqual(source);
  });

  it('seeds the four starting subjects', async () => {
    const rows = await db.selectFrom('subjects').select('slug').orderBy('slug').execute();
    expect(rows.map((row) => row.slug)).toEqual([
      'business-economics',
      'psychology',
      'science',
      'technology',
    ]);
  });
});
