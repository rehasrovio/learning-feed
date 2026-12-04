import {
  ITEM_KINDS,
  SUMMARY_MAX_CHARS,
  TAGS_MAX,
  SOURCE_TYPES,
  SOURCE_WEIGHT_MAX,
  SOURCE_WEIGHT_MIN,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId } from './ids.js';
import {
  FETCH_FAILURE_REASONS,
  QUARANTINE_REASONS,
  type Database,
  type NewItemEnrichmentRow,
  type NewItemRow,
} from './schema.js';
import { createTestDatabase, insertTestSource, insertTestUser } from './testing/index.js';

const SHA256_OF_A = 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb';
const SHA256_OF_B = '3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d';

function itemValues(
  owner: { userId: string; sourceId: string },
  overrides: Partial<NewItemRow> = {},
): NewItemRow {
  return {
    id: newId(),
    user_id: owner.userId,
    source_id: owner.sourceId,
    dedupe_key: 'rss:https://blog.example.com/a',
    canonical_url: 'https://blog.example.com/a',
    content_hash: SHA256_OF_A,
    kind: 'article',
    url: 'https://blog.example.com/a?utm_source=rss',
    title: 'A post',
    author: null,
    published_at: null,
    fetched_at: new Date('2026-12-04T06:00:00Z'),
    duration_seconds: null,
    raw_payload_format: 'xml',
    raw_payload_body: '<item><title>A post</title></item>',
    ...overrides,
  };
}

describe('database schema', () => {
  let db: Kysely<Database>;
  let userId: string;
  let sourceId: string;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
    sourceId = (await insertTestSource(db, { userId })).id;
  });

  afterEach(async () => {
    await db.destroy();
  });

  describe('users', () => {
    it('refuses a second user with the same email', async () => {
      await insertTestUser(db, { email: 'owner@example.com' });

      await expect(insertTestUser(db, { email: 'owner@example.com' })).rejects.toThrow(
        /users_email_unique/,
      );
    });

    it('refuses an email that is not lower-cased', async () => {
      await expect(insertTestUser(db, { email: 'Owner@Example.com' })).rejects.toThrow(
        /users_email_lower_case/,
      );
    });
  });

  describe('sources', () => {
    it('accepts every source type and weight the shared contract allows', async () => {
      for (const type of SOURCE_TYPES) {
        for (const weight of [SOURCE_WEIGHT_MIN, SOURCE_WEIGHT_MAX]) {
          await db
            .insertInto('sources')
            .values({
              id: newId(),
              user_id: userId,
              type,
              name: `${type} ${String(weight)}`,
              url: `https://example.com/${type}/${String(weight)}`,
              weight,
            })
            .execute();
        }
      }
    });

    it('refuses an unknown source type and a weight outside 1 to 5', async () => {
      const base = { user_id: userId, name: 'Feed' };

      await expect(
        db
          .insertInto('sources')
          .values({ ...base, id: newId(), type: 'mastodon' as 'rss', url: 'https://a.example' })
          .execute(),
      ).rejects.toThrow(/sources_type_known/);
      await expect(
        db
          .insertInto('sources')
          .values({ ...base, id: newId(), type: 'rss', url: 'https://b.example', weight: 6 })
          .execute(),
      ).rejects.toThrow(/sources_weight_range/);
    });

    it('refuses the same feed URL twice for one user but allows it for another', async () => {
      const url = 'https://same.example.com/feed.xml';
      await insertTestSource(db, { userId, url });
      const otherUser = await insertTestUser(db);

      await expect(insertTestSource(db, { userId, url })).rejects.toThrow(
        /sources_user_url_unique/,
      );
      await expect(insertTestSource(db, { userId: otherUser.id, url })).resolves.toBeDefined();
    });
  });

  describe('items', () => {
    it('accepts every item kind the shared contract allows', async () => {
      for (const [index, kind] of ITEM_KINDS.entries()) {
        const n = String(index);
        await db
          .insertInto('items')
          .values(
            itemValues(
              { userId, sourceId },
              {
                kind,
                dedupe_key: `rss:${n}`,
                canonical_url: `https://example.com/${n}`,
                content_hash: String(index).repeat(64),
              },
            ),
          )
          .execute();
      }
    });

    it.each([
      ['dedupe key', { canonical_url: 'https://other.example/1', content_hash: SHA256_OF_B }],
      ['canonical URL', { dedupe_key: 'rss:other', content_hash: SHA256_OF_B }],
      ['content hash', { dedupe_key: 'rss:other', canonical_url: 'https://other.example/1' }],
    ])('refuses a second item for the same user with the same %s', async (_key, overrides) => {
      await db.insertInto('items').values(itemValues({ userId, sourceId })).execute();

      await expect(
        db.insertInto('items').values(itemValues({ userId, sourceId }, overrides)).execute(),
      ).rejects.toThrow(/items_user_\w+_unique/);
    });

    it('lets two users each keep their own copy of the same item', async () => {
      const otherUser = await insertTestUser(db);
      const otherSource = await insertTestSource(db, { userId: otherUser.id });

      await db.insertInto('items').values(itemValues({ userId, sourceId })).execute();
      await db
        .insertInto('items')
        .values(itemValues({ userId: otherUser.id, sourceId: otherSource.id }))
        .execute();

      const owners = await db.selectFrom('items').select('user_id').execute();
      expect(owners).toHaveLength(2);
    });

    it("refuses an item that points at another user's source", async () => {
      const otherUser = await insertTestUser(db);

      await expect(
        db
          .insertInto('items')
          .values(itemValues({ userId: otherUser.id, sourceId }))
          .execute(),
      ).rejects.toThrow(/items_source_fk/);
    });

    it('refuses a content hash that is not a SHA-256 hex digest', async () => {
      await expect(
        db
          .insertInto('items')
          .values(itemValues({ userId, sourceId }, { content_hash: 'not-a-hash' }))
          .execute(),
      ).rejects.toThrow(/items_content_hash_sha256/);
    });
  });

  describe('topic links', () => {
    it("refuses to file a source under another user's topic", async () => {
      const otherUser = await insertTestUser(db);
      const otherTopic = await db
        .insertInto('topics')
        .values({ id: newId(), user_id: otherUser.id, name: 'Theirs' })
        .returning('id')
        .executeTakeFirstOrThrow();

      await expect(
        db
          .insertInto('source_topics')
          .values({ user_id: userId, source_id: sourceId, topic_id: otherTopic.id })
          .execute(),
      ).rejects.toThrow(/source_topics_topic_fk/);
    });

    it('refuses two topics whose names differ only in case', async () => {
      await db.insertInto('topics').values({ id: newId(), user_id: userId, name: 'AI' }).execute();

      await expect(
        db.insertInto('topics').values({ id: newId(), user_id: userId, name: 'ai' }).execute(),
      ).rejects.toThrow(/topics_user_name_unique/);
    });
  });

  describe('source fetches', () => {
    const times = {
      started_at: new Date('2026-12-04T06:00:00Z'),
      finished_at: new Date('2026-12-04T06:00:02Z'),
    };

    it('accepts every failure reason the jobs can record', async () => {
      for (const reason of FETCH_FAILURE_REASONS) {
        await db
          .insertInto('source_fetches')
          .values({
            ...times,
            id: newId(),
            user_id: userId,
            source_id: sourceId,
            status: 'failed',
            failure_reason: reason,
          })
          .execute();
      }
    });

    it('refuses a failed fetch without a reason and a successful one with a reason', async () => {
      const base = { ...times, user_id: userId, source_id: sourceId };

      await expect(
        db
          .insertInto('source_fetches')
          .values({ ...base, id: newId(), status: 'failed', failure_reason: null })
          .execute(),
      ).rejects.toThrow(/source_fetches_failure_has_reason/);
      await expect(
        db
          .insertInto('source_fetches')
          .values({ ...base, id: newId(), status: 'succeeded', failure_reason: 'timeout' })
          .execute(),
      ).rejects.toThrow(/source_fetches_failure_has_reason/);
    });
  });

  describe('item enrichments', () => {
    let itemId: string;

    beforeEach(async () => {
      itemId = (
        await db
          .insertInto('items')
          .values(itemValues({ userId, sourceId }))
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    });

    function enrichment(overrides: Partial<NewItemEnrichmentRow> = {}): NewItemEnrichmentRow {
      return {
        item_id: itemId,
        user_id: userId,
        summary: 'Backpressure beat bigger queues.',
        tags: ['queues', 'backpressure'],
        method: 'ai',
        model: 'gemini-3.8-flash',
        ...overrides,
      };
    }

    it('stores the tags as a list', async () => {
      await db.insertInto('item_enrichments').values(enrichment()).execute();

      const row = await db.selectFrom('item_enrichments').selectAll().executeTakeFirstOrThrow();
      expect(row.tags).toEqual(['queues', 'backpressure']);
      expect(row.created_at).toBeInstanceOf(Date);
    });

    it('refuses a second enrichment of the same item', async () => {
      await db.insertInto('item_enrichments').values(enrichment()).execute();

      await expect(
        db
          .insertInto('item_enrichments')
          .values(enrichment({ method: 'extractive', model: null }))
          .execute(),
      ).rejects.toThrow(/item_enrichments_pkey/);
    });

    it.each([
      ['an AI summary without a model', { model: null }, /item_enrichments_ai_names_model/],
      [
        'an extractive summary that names a model',
        { method: 'extractive' as const },
        /item_enrichments_ai_names_model/,
      ],
      [
        'a summary longer than the shared limit',
        { summary: 'a'.repeat(SUMMARY_MAX_CHARS + 1) },
        /item_enrichments_summary_length/,
      ],
      [
        'more tags than the shared limit',
        { tags: Array.from({ length: TAGS_MAX + 1 }, (_, index) => `tag${String(index)}`) },
        /item_enrichments_tags_count/,
      ],
    ])('refuses %s', async (_case, overrides, constraint) => {
      await expect(
        db.insertInto('item_enrichments').values(enrichment(overrides)).execute(),
      ).rejects.toThrow(constraint);
    });

    it("refuses an enrichment that points at another user's item", async () => {
      const otherUser = await insertTestUser(db);

      await expect(
        db
          .insertInto('item_enrichments')
          .values(enrichment({ user_id: otherUser.id }))
          .execute(),
      ).rejects.toThrow(/item_enrichments_item_fk/);
    });

    it('accepts every quarantine reason, and both tables go with their user', async () => {
      for (const reason of QUARANTINE_REASONS) {
        await db
          .insertInto('enrichment_quarantine')
          .values({
            id: newId(),
            user_id: userId,
            item_id: itemId,
            model: 'gemini-3.8-flash',
            reason,
            detail: 'why',
            raw_output: '{"summary":',
          })
          .execute();
      }
      await db.insertInto('item_enrichments').values(enrichment()).execute();

      await db.deleteFrom('users').where('id', '=', userId).execute();

      expect(await db.selectFrom('enrichment_quarantine').selectAll().execute()).toEqual([]);
      expect(await db.selectFrom('item_enrichments').selectAll().execute()).toEqual([]);
    });

    it('refuses an unknown quarantine reason', async () => {
      await expect(
        db
          .insertInto('enrichment_quarantine')
          .values({
            id: newId(),
            user_id: userId,
            item_id: itemId,
            model: 'gemini-3.8-flash',
            reason: 'bad_vibes' as 'not_json',
            detail: 'why',
            raw_output: '',
          })
          .execute(),
      ).rejects.toThrow(/enrichment_quarantine_reason_known/);
    });
  });
});
