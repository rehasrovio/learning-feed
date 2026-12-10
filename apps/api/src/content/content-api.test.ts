import type { Database } from '@learning-feed/db';
import { newId } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  contentDetailSchema,
  listContentResponseSchema,
  type ContentDocument,
  type SubjectSlug,
} from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import {
  ALLOWED_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';
import { createContentLibraryStore, type ContentLibraryStore } from './content-store.js';

/** Integration tests of the reader content API, `/v1/content`, on PGlite. */

const SOURCE_TEXT =
  'Earth has seasons because its axis is tilted. Earth rotates on its axis as it travels around the Sun.';

let db: Kysely<Database>;
let library: ContentLibraryStore;
let clock: Date;

beforeEach(async () => {
  db = await createTestDatabase();
  library = createContentLibraryStore(db);
  clock = new Date('2026-12-10T09:00:00Z');
});

afterEach(async () => {
  await db.destroy();
});

async function get(path: string, headers: Record<string, string> = {}): Promise<Response> {
  const app = createApp({ config: testConfig, logger: createCapturingLogger(), db });
  return app.request(path, {
    headers: { cookie: await sessionCookieFor({ email: ALLOWED_EMAIL }), ...headers },
  });
}

/** A card document from the fixtures, optionally retitled. */
function card(subject: SubjectSlug, title?: string): ContentDocument {
  const document = contentVersionFixtures[subject].card.document;
  return title === undefined ? document : { ...document, title };
}

/** Creates a card item with a draft, and publishes it unless `publish` is false. */
async function addCard(subject: SubjectSlug, options: { publish?: boolean; name?: string } = {}) {
  const concept = await library.createConcept({
    subject,
    subtopic: null,
    name: options.name ?? `Concept ${newId()}`,
  });
  const item = await library.createItem({
    type: 'card',
    conceptId: concept.id,
    difficulty: 'beginner',
  });
  const source = await library.addSource({
    url: `https://example.org/${newId()}`,
    title: 'Seasons explained',
    publisher: 'Example',
    retrievedAt: clock,
    extractedText: SOURCE_TEXT,
  });
  const draft = await library.saveDraft(item.id, {
    document: card(subject),
    claims: [
      {
        text: 'Seasons come from the tilt.',
        sourceId: source.id,
        quote: 'its axis is tilted. Earth rotates',
      },
    ],
    sourceIds: [source.id],
  });
  if (options.publish !== false) {
    clock = new Date(clock.getTime() + 60_000);
    await library.publish(draft.id, clock);
  }
  return { item, source, draft };
}

describe('GET /v1/content/:id', () => {
  it('returns the published version with its sources', async () => {
    const { item, source } = await addCard('science');

    const response = await get(`/v1/content/${item.id}`);

    expect(response.status).toBe(200);
    const detail = contentDetailSchema.parse(await response.json());
    expect(detail).toMatchObject({ id: item.id, subject: 'science', type: 'card', version: 1 });
    expect(detail.sources.map((s) => s.id)).toEqual([source.id]);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
  });

  it('answers 404 for an item that only has a draft', async () => {
    const { item } = await addCard('science', { publish: false });

    expect((await get(`/v1/content/${item.id}`)).status).toBe(404);
  });

  it('answers 404 for an archived item, as for an unknown id', async () => {
    const { item } = await addCard('science');
    await db
      .updateTable('content_items')
      .set({ status: 'archived' })
      .where('id', '=', item.id)
      .execute();

    expect((await get(`/v1/content/${item.id}`)).status).toBe(404);
    expect((await get(`/v1/content/${newId()}`)).status).toBe(404);
  });

  it('serves the new version after it is published, with a new ETag', async () => {
    const { item, source } = await addCard('science');
    const first = await get(`/v1/content/${item.id}`);
    const firstTag = first.headers.get('etag') ?? '';

    const draft = await library.saveDraft(item.id, {
      document: card('science', 'Seasons: it is the tilt'),
      claims: [],
      sourceIds: [source.id],
    });
    await library.publish(draft.id, new Date('2026-12-11T09:00:00Z'));

    const second = await get(`/v1/content/${item.id}`, { 'if-none-match': firstTag });
    expect(second.status).toBe(200);
    expect(second.headers.get('etag')).not.toBe(firstTag);
    expect(contentDetailSchema.parse(await second.json())).toMatchObject({
      version: 2,
      title: 'Seasons: it is the tilt',
    });
  });

  it('answers 304 when the client already has the current version', async () => {
    const { item } = await addCard('science');
    const first = await get(`/v1/content/${item.id}`);

    const again = await get(`/v1/content/${item.id}`, {
      'if-none-match': first.headers.get('etag') ?? '',
    });

    expect(again.status).toBe(304);
  });

  it('lists published related items and prerequisites, never drafts', async () => {
    const main = await addCard('technology');
    const related = await addCard('technology');
    const before = await addCard('technology');
    const draftOnly = await addCard('technology', { publish: false });
    await db
      .insertInto('content_relationships')
      .values([
        { from_id: related.item.id, to_id: main.item.id, kind: 'related' },
        { from_id: main.item.id, to_id: before.item.id, kind: 'prerequisite' },
        { from_id: main.item.id, to_id: draftOnly.item.id, kind: 'related' },
      ])
      .execute();

    const detail = contentDetailSchema.parse(
      await (await get(`/v1/content/${main.item.id}`)).json(),
    );

    expect(detail.related.map((r) => r.id)).toEqual([related.item.id]);
    expect(detail.prerequisites.map((p) => p.id)).toEqual([before.item.id]);
  });
});

describe('GET /v1/content', () => {
  it('pages through published items newest first and never lists drafts', async () => {
    const oldest = await addCard('science');
    const middle = await addCard('psychology');
    await addCard('science', { publish: false });
    const newest = await addCard('technology');

    const first = listContentResponseSchema.parse(await (await get('/v1/content?limit=2')).json());
    expect(first.items.map((i) => i.id)).toEqual([newest.item.id, middle.item.id]);
    expect(first.nextCursor).not.toBeNull();

    const second = listContentResponseSchema.parse(
      await (await get(`/v1/content?limit=2&cursor=${first.nextCursor ?? ''}`)).json(),
    );
    expect(second.items.map((i) => i.id)).toEqual([oldest.item.id]);
    expect(second.nextCursor).toBeNull();
  });

  it('filters by subject', async () => {
    await addCard('science');
    const psychology = await addCard('psychology');

    const page = listContentResponseSchema.parse(
      await (await get('/v1/content?subject=psychology')).json(),
    );

    expect(page.items.map((i) => i.id)).toEqual([psychology.item.id]);
  });

  it('refuses an unknown subject and a forged cursor with 400', async () => {
    expect((await get('/v1/content?subject=astrology')).status).toBe(400);
    expect((await get('/v1/content?cursor=not-a-cursor')).status).toBe(400);
  });
});
