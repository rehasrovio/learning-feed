import type { CreateBacklogItemRequest } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../schema.js';
import { createTestDatabase } from '../testing/index.js';
import { addBacklogItem } from './backlog.js';

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const request: CreateBacklogItemRequest = {
  subject: 'science',
  subtopic: 'astronomy',
  concept: 'Why seasons happen',
  type: 'card',
  difficulty: 'beginner',
  referenceUrls: ['https://example.org/seasons', 'https://example.org/tilt'],
};

describe('addBacklogItem', () => {
  it('creates the concept, the item and its pending references in order', async () => {
    const result = await addBacklogItem(db, request);

    expect(result).toMatchObject({
      ok: true,
      item: {
        concept: 'Why seasons happen',
        type: 'card',
        references: [
          { url: 'https://example.org/seasons', status: 'pending' },
          { url: 'https://example.org/tilt', status: 'pending' },
        ],
      },
    });
    const references = await db
      .selectFrom('content_references')
      .select(['url', 'position', 'status'])
      .orderBy('position')
      .execute();
    expect(references).toEqual([
      { url: 'https://example.org/seasons', position: 1, status: 'pending' },
      { url: 'https://example.org/tilt', position: 2, status: 'pending' },
    ]);
  });

  it('reuses a concept of the same name in any case for the other type', async () => {
    const card = await addBacklogItem(db, request);
    const lesson = await addBacklogItem(db, {
      ...request,
      concept: 'WHY SEASONS HAPPEN',
      type: 'lesson',
    });

    expect(card.ok && lesson.ok && lesson.item.conceptId).toBe(card.ok && card.item.conceptId);
    expect(await db.selectFrom('concepts').select('id').execute()).toHaveLength(1);
  });

  it('refuses a second item of the same type and writes nothing for it', async () => {
    await addBacklogItem(db, request);

    const again = await addBacklogItem(db, {
      ...request,
      referenceUrls: ['https://example.org/x'],
    });

    expect(again).toEqual({ ok: false, reason: 'duplicate' });
    expect(await db.selectFrom('content_items').select('id').execute()).toHaveLength(1);
    expect(await db.selectFrom('content_references').select('url').execute()).toHaveLength(2);
  });
});
