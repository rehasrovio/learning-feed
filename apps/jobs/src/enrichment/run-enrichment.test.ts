import { newId, type Database } from '@learning-feed/db';
import { createTestDatabase, insertTestSource, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LogFields, Logger, LogLevel } from '../observability/logger.js';
import { runEnrichment, type EnrichmentDependencies } from './run-enrichment.js';
import { SummarizerError } from './summarizer.js';
import { answer, fakeSummarizer, type FakeReply } from './testing/fake-summarizer.js';

const RUN_AT = new Date('2026-12-04T09:00:00Z');
const HOUR_MS = 3_600_000;

function capturingLogger() {
  const entries: { level: LogLevel; event: string; fields: LogFields }[] = [];
  const logger: Logger = {
    log(level, event, fields = {}) {
      entries.push({ level, event, fields });
    },
  };
  return { logger, entries };
}

let itemCounter = 0;

interface TestItem {
  readonly userId: string;
  readonly sourceId: string;
  readonly title: string;
  /** The RSS `<description>`; omitted for an entry with only a title. */
  readonly description?: string;
  readonly categories?: readonly string[];
  readonly fetchedHoursAgo?: number;
}

/** Inserts an item as ingestion would, with an RSS `<item>` as its raw payload. */
async function insertItem(db: Kysely<Database>, values: TestItem): Promise<string> {
  itemCounter += 1;
  const n = String(itemCounter);
  const categories = (values.categories ?? []).map((name) => `<category>${name}</category>`);
  const description =
    values.description === undefined ? '' : `<description>${values.description}</description>`;
  const fetchedAt = new Date(RUN_AT.getTime() - (values.fetchedHoursAgo ?? 1) * HOUR_MS);
  const row = await db
    .insertInto('items')
    .values({
      id: newId(),
      user_id: values.userId,
      source_id: values.sourceId,
      dedupe_key: `${values.sourceId}:${n}`,
      canonical_url: `https://blog.example.com/${n}`,
      content_hash: n.padStart(64, '0'),
      kind: 'article',
      url: `https://blog.example.com/${n}`,
      title: values.title,
      author: null,
      published_at: fetchedAt,
      fetched_at: fetchedAt,
      duration_seconds: null,
      raw_payload_format: 'xml',
      raw_payload_body: `<item><title>${values.title}</title>${categories.join('')}${description}</item>`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

describe('enrichment run', () => {
  let db: Kysely<Database>;
  let userId: string;
  let favouriteSourceId: string;
  let otherSourceId: string;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
    const topic = await db
      .insertInto('topics')
      .values({ id: newId(), user_id: userId, name: 'Distributed Systems' })
      .returning('id')
      .executeTakeFirstOrThrow();
    favouriteSourceId = (await insertTestSource(db, { userId })).id;
    otherSourceId = (await insertTestSource(db, { userId })).id;
    await db
      .updateTable('sources')
      .set({ weight: 5 })
      .where('id', '=', favouriteSourceId)
      .execute();
    await db.updateTable('sources').set({ weight: 1 }).where('id', '=', otherSourceId).execute();
    await db
      .insertInto('source_topics')
      .values({ user_id: userId, source_id: favouriteSourceId, topic_id: topic.id })
      .execute();
  });

  afterEach(async () => {
    await db.destroy();
  });

  async function enrich(
    replies: readonly FakeReply[],
    overrides: Partial<EnrichmentDependencies> = {},
  ) {
    const summarizer = fakeSummarizer(replies);
    const { logger, entries } = capturingLogger();
    const summary = await runEnrichment({
      db,
      summarizer,
      logger,
      now: () => RUN_AT,
      ...overrides,
    });
    return { summary, requests: summarizer.requests, logs: entries };
  }

  async function enrichments() {
    return db
      .selectFrom('item_enrichments')
      .select(['item_id', 'user_id', 'summary', 'tags', 'method', 'model'])
      .orderBy('item_id')
      .execute();
  }

  it('stores a validated summary and tags per item, and enriches each item only once', async () => {
    const itemId = await insertItem(db, {
      userId,
      sourceId: favouriteSourceId,
      title: 'What we learned running queues at scale',
      description: 'Backpressure beat bigger queues. Here is how we bounded ours.',
    });

    const first = await enrich([
      answer('Bounding the queue beat a bigger one.', ['Queues', 'distributed systems']),
    ]);

    expect(first.summary).toMatchObject({
      enrichedByModel: 1,
      enrichedExtractively: 0,
      modelStopped: null,
    });
    expect(await enrichments()).toEqual([
      {
        item_id: itemId,
        user_id: userId,
        summary: 'Bounding the queue beat a bigger one.',
        tags: ['queues', 'distributed systems'],
        method: 'ai',
        model: 'gemini-test-flash',
      },
    ]);

    const second = await enrich([answer('Something else.')]);
    expect(second.requests).toEqual([]);
    expect(second.summary.enrichedByModel).toBe(0);
    expect(await enrichments()).toHaveLength(1);
  });

  it("sends the item's title and feed text, and the user's topics as preferred tags", async () => {
    await insertItem(db, {
      userId,
      sourceId: favouriteSourceId,
      title: 'Queues',
      description: '<![CDATA[<p>Backpressure &amp; bounds.</p>]]>',
    });

    const { requests } = await enrich([answer('Short.')]);

    expect(requests).toEqual([
      {
        title: 'Queues',
        kind: 'article',
        text: 'Backpressure & bounds.',
        preferredTags: ['distributed systems'],
      },
    ]);
  });

  it('quarantines an invalid answer with its reason and gives the item the extractive summary', async () => {
    const itemId = await insertItem(db, {
      userId,
      sourceId: favouriteSourceId,
      title: 'Queues',
      description: 'Backpressure beat bigger queues. Here is how. And then some more detail.',
      categories: ['Distributed Systems', 'Not a valid tag!'],
    });

    const { summary, logs } = await enrich([{ text: 'Sure! Here is a summary of the post.' }]);

    expect(summary).toMatchObject({ quarantined: 1, enrichedExtractively: 1, enrichedByModel: 0 });
    const quarantined = await db.selectFrom('enrichment_quarantine').selectAll().execute();
    expect(quarantined).toEqual([
      expect.objectContaining({
        item_id: itemId,
        user_id: userId,
        model: 'gemini-test-flash',
        reason: 'not_json',
        raw_output: 'Sure! Here is a summary of the post.',
      }),
    ]);
    expect(await enrichments()).toEqual([
      expect.objectContaining({
        summary: 'Backpressure beat bigger queues. Here is how.',
        tags: ['distributed systems'],
        method: 'extractive',
        model: null,
      }),
    ]);
    expect(logs).toContainEqual(
      expect.objectContaining({ level: 'warn', event: 'enrichment.answer_quarantined' }),
    );
  });

  it('records the finish status when the model returns no text', async () => {
    await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'Queues' });

    await enrich([{ text: '', finish: 'incomplete' }]);

    const [quarantined] = await db.selectFrom('enrichment_quarantine').selectAll().execute();
    expect(quarantined).toMatchObject({ reason: 'empty_answer' });
    expect(quarantined?.detail).toContain('incomplete');
    expect(await enrichments()).toEqual([
      expect.objectContaining({ summary: 'Queues', method: 'extractive' }),
    ]);
  });

  it('switches to the fallback when the quota runs out, without failing the run', async () => {
    for (const hoursAgo of [1, 2, 3]) {
      await insertItem(db, {
        userId,
        sourceId: favouriteSourceId,
        title: `Post ${String(hoursAgo)}`,
        description: `Opening sentence ${String(hoursAgo)}.`,
        fetchedHoursAgo: hoursAgo,
      });
    }

    const { summary, requests, logs } = await enrich([
      answer('From the model.'),
      new SummarizerError('quota_exhausted', 'Gemini answered HTTP 429'),
    ]);

    expect(summary).toMatchObject({
      enrichedByModel: 1,
      enrichedExtractively: 2,
      modelStopped: 'quota_exhausted',
      cancelled: false,
    });
    expect(requests).toHaveLength(2); // Not asked again once the quota is gone.
    expect((await enrichments()).map((row) => row.method).sort()).toEqual([
      'ai',
      'extractive',
      'extractive',
    ]);
    expect(logs).toContainEqual(
      expect.objectContaining({ level: 'warn', event: 'enrichment.model_quota_exhausted' }),
    );
  });

  it('leaves items for the next run when the model is unavailable', async () => {
    await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'First' });
    await insertItem(db, {
      userId,
      sourceId: favouriteSourceId,
      title: 'Second',
      fetchedHoursAgo: 2,
    });

    const outage = await enrich([new SummarizerError('unavailable', 'HTTP 503')]);

    expect(outage.summary).toMatchObject({ modelStopped: 'unavailable', enrichedByModel: 0 });
    expect(outage.requests).toHaveLength(1);
    expect(await enrichments()).toEqual([]);

    const recovered = await enrich([answer('Back again.')]);
    expect(recovered.summary.enrichedByModel).toBe(2);
  });

  it('fails the run, storing nothing, when the model refuses the request', async () => {
    await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'First' });

    await expect(
      enrich([new SummarizerError('misconfigured', 'Gemini answered HTTP 400: API key not valid')]),
    ).rejects.toThrow(/API key not valid/);
    expect(await enrichments()).toEqual([]);
  });

  it('picks the most promising items first, within the run and daily limits', async () => {
    const favourite = await insertItem(db, {
      userId,
      sourceId: favouriteSourceId,
      title: 'From the weighted source',
      fetchedHoursAgo: 10,
    });
    await insertItem(db, { userId, sourceId: otherSourceId, title: 'Newer but low weight' });

    const { requests } = await enrich([answer('Short.')], { runLimit: 1 });

    expect(requests.map((request) => request.title)).toEqual(['From the weighted source']);
    expect((await enrichments()).map((row) => row.item_id)).toEqual([favourite]);
  });

  it('enriches nothing more once the daily limit is used', async () => {
    await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'One' });
    await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'Two', fetchedHoursAgo: 2 });
    await enrich([answer('Short.')], { dailyLimit: 1 });

    const later = await enrich([answer('Short.')], { dailyLimit: 1 });

    expect(later.requests).toEqual([]);
    expect(later.logs).toContainEqual(
      expect.objectContaining({ event: 'enrichment.daily_limit_reached' }),
    );
    expect(await enrichments()).toHaveLength(1);
  });

  it('skips muted sources and items older than the window', async () => {
    const muted = await insertTestSource(db, { userId, muted: true });
    await insertItem(db, { userId, sourceId: muted.id, title: 'From a muted source' });
    await insertItem(db, {
      userId,
      sourceId: favouriteSourceId,
      title: 'Four days old',
      fetchedHoursAgo: 96,
    });

    const { requests } = await enrich([answer('Short.')]);

    expect(requests).toEqual([]);
  });

  it("keeps each user's items and topics to that user", async () => {
    const otherUser = await insertTestUser(db);
    const theirSource = await insertTestSource(db, { userId: otherUser.id });
    await db
      .insertInto('topics')
      .values({ id: newId(), user_id: otherUser.id, name: 'Gardening' })
      .execute();
    const theirItem = await insertItem(db, {
      userId: otherUser.id,
      sourceId: theirSource.id,
      title: 'Their post',
    });
    const myItem = await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'My post' });

    const { requests } = await enrich([answer('Short.')]);

    const preferred = new Map(requests.map((request) => [request.title, request.preferredTags]));
    expect(preferred.get('My post')).toEqual(['distributed systems']);
    expect(preferred.get('Their post')).toEqual(['gardening']);
    const owners = new Map((await enrichments()).map((row) => [row.item_id, row.user_id]));
    expect(owners.get(myItem)).toBe(userId);
    expect(owners.get(theirItem)).toBe(otherUser.id);
  });

  it('logs and skips a stored item that breaks the shared contract', async () => {
    const broken = await insertItem(db, { userId, sourceId: favouriteSourceId, title: '   ' });

    const { summary, requests, logs } = await enrich([answer('Short.')]);

    expect(requests).toEqual([]);
    expect(summary.unusableRows).toBe(1);
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        event: 'enrichment.candidate_unusable',
        fields: expect.objectContaining({ itemId: broken }) as unknown,
      }),
    );
  });

  it('starts nothing once the run is asked to stop', async () => {
    await insertItem(db, { userId, sourceId: favouriteSourceId, title: 'First' });
    const controller = new AbortController();
    controller.abort();

    const { summary, requests } = await enrich([answer('Short.')], { signal: controller.signal });

    expect(summary.cancelled).toBe(true);
    expect(requests).toEqual([]);
    expect(await enrichments()).toEqual([]);
  });
});
