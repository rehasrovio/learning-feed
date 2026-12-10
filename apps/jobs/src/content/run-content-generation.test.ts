import { newId, type Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  CONTENT_CHECKS_VERSION,
  contentCheckReportSchema,
  contentDocumentSchema,
  type ContentType,
} from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SummarizerError } from '../enrichment/summarizer.js';
import type { Logger } from '../observability/logger.js';
import { fakeDraftWriter, type FakeDraftReply } from './testing/fake-draft-writer.js';
import {
  GENERATION_CONCURRENCY,
  MAX_GENERATION_ATTEMPTS,
  runContentGeneration,
} from './run-content-generation.js';

const NOW = new Date('2026-12-10T12:00:00Z');
const SOURCE_TEXT =
  "Earth's axis is tilted about 23.5 degrees relative to its orbit, which is why the seasons change through the year. " +
  'When a hemisphere tilts towards the Sun, sunlight hits it more directly and days are longer.';
const QUOTE = "Earth's axis is tilted about 23.5 degrees relative to its orbit";

let db: Kysely<Database>;
const silent: Logger = { log: () => undefined };

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/** A backlog item of `type` with one collected source and, optionally, a pending one. */
async function backlogItem(type: ContentType, { pending = false } = {}): Promise<string> {
  const conceptId = newId();
  await db
    .insertInto('concepts')
    .values({
      id: conceptId,
      subject: 'science',
      subtopic: 'astronomy',
      name: `Seasons ${conceptId}`,
    })
    .execute();
  const itemId = newId();
  await db
    .insertInto('content_items')
    .values({ id: itemId, type, concept_id: conceptId, difficulty: 'beginner' })
    .execute();
  const sourceId = newId();
  await db
    .insertInto('content_sources')
    .values({
      id: sourceId,
      url: `https://example.org/seasons/${itemId}`,
      title: 'Seasons',
      publisher: 'example.org',
      retrieved_at: NOW,
      extracted_text: SOURCE_TEXT,
      text_sha256: 'a'.repeat(64),
    })
    .execute();
  await db
    .insertInto('content_references')
    .values([
      {
        content_item_id: itemId,
        url: `https://example.org/seasons/${itemId}`,
        position: 1,
        status: 'collected',
        content_source_id: sourceId,
        attempts: 1,
      },
      ...(pending
        ? [{ content_item_id: itemId, url: 'https://example.org/later', position: 2 }]
        : []),
    ])
    .execute();
  return itemId;
}

/** A valid model answer for `type`, built from the shared fixtures. */
function validAnswer(type: ContentType, source = 'S1'): FakeDraftReply {
  const { document } = contentVersionFixtures.science[type];
  return {
    text: JSON.stringify({
      title: document.title,
      body: document.body,
      claims: [{ text: 'The axis is tilted.', source, quote: QUOTE }],
    }),
  };
}

const run = (replies: readonly FakeDraftReply[]) => {
  const writer = fakeDraftWriter(replies);
  return {
    writer,
    result: runContentGeneration({ db, writer, logger: silent, now: () => NOW }),
  };
};

function runsOf(itemId: string) {
  return db
    .selectFrom('generation_runs')
    .selectAll()
    .where('content_item_id', '=', itemId)
    .execute();
}

function versionsOf(itemId: string) {
  return db
    .selectFrom('content_versions')
    .selectAll()
    .where('content_item_id', '=', itemId)
    .execute();
}

describe('runContentGeneration', () => {
  it.each(['card', 'lesson'] as const)(
    'saves a valid %s as an unpublished draft citing its source',
    async (type) => {
      const itemId = await backlogItem(type);

      const { writer, result } = run([validAnswer(type)]);

      expect(await result).toMatchObject({ drafted: 1, quarantined: 0, failed: 0 });
      expect(writer.requests[0]?.sources).toEqual([
        expect.objectContaining({ label: 'S1', text: SOURCE_TEXT }),
      ]);
      const [version] = await versionsOf(itemId);
      expect(version).toMatchObject({ version: null, published_at: null });
      expect(contentDocumentSchema.parse(version?.document).type).toBe(type);
      expect(version?.claims).toEqual([
        expect.objectContaining({ quote: QUOTE, sourceId: expect.any(String) as string }),
      ]);
      expect(await runsOf(itemId)).toEqual([
        expect.objectContaining({
          status: 'succeeded',
          attempts: 1,
          content_version_id: version?.id,
          prompt_version: 'draft-test',
          model: 'gemini-test-flash',
        }),
      ]);
    },
  );

  it('does not ask again once an item has its draft', async () => {
    await backlogItem('card');
    await run([validAnswer('card')]).result;

    const { writer, result } = run([validAnswer('card')]);

    expect(await result).toMatchObject({ drafted: 0 });
    expect(writer.requests).toEqual([]);
  });

  it('waits while a reference is still pending', async () => {
    await backlogItem('card', { pending: true });

    const { writer } = run([validAnswer('card')]);

    expect(writer.requests).toEqual([]);
  });

  it.each([
    ['not JSON', { text: 'Here is your card!' }, /not JSON/],
    ['an answer cut short', { text: '{"title":', finish: 'incomplete' }, /incomplete/],
    [
      'a card that is too short',
      {
        text: JSON.stringify({
          title: 'T',
          body: {
            learningObjective: 'Learn.',
            explanation: 'Short.',
            example: 'Short.',
            takeaway: 'Short.',
          },
          claims: [{ text: 'x', source: 'S1', quote: QUOTE }],
        }),
      },
      /Schema/,
    ],
    ['a claim citing a source it was not given', validAnswer('card', 'S2'), /S2/],
  ])('quarantines %s and keeps the item in the backlog', async (_case, reply, reason) => {
    const itemId = await backlogItem('card');

    expect(await run([reply]).result).toMatchObject({ quarantined: 1, drafted: 0 });

    expect(await versionsOf(itemId)).toEqual([]);
    const [generation] = await runsOf(itemId);
    expect(generation?.status).toBe('quarantined');
    expect(generation?.failure_reason).toMatch(reason);

    expect(await run([validAnswer('card')]).result).toMatchObject({ drafted: 1 });
    expect((await runsOf(itemId))[0]).toMatchObject({ status: 'succeeded', attempts: 2 });
  });

  it('stores the check report with a draft that passes', async () => {
    const itemId = await backlogItem('card');

    await run([validAnswer('card')]).result;

    const [version] = await versionsOf(itemId);
    const checks = await db
      .selectFrom('content_version_checks')
      .selectAll()
      .where('content_version_id', '=', version?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(checks).toMatchObject({ outcome: 'passed', checks_version: CONTENT_CHECKS_VERSION });
    expect(contentCheckReportSchema.parse(checks.report).results).toHaveLength(6);
  });

  it('sends a draft whose quote is not in its source back for regeneration', async () => {
    const itemId = await backlogItem('card');
    const { document } = contentVersionFixtures.science.card;
    const madeUp = {
      text: JSON.stringify({
        title: document.title,
        body: document.body,
        claims: [
          { text: 'Made up.', source: 'S1', quote: 'The Moon is made of green cheese entirely' },
        ],
      }),
    };

    expect(await run([madeUp]).result).toMatchObject({ quarantined: 1, drafted: 0 });

    expect(await versionsOf(itemId)).toEqual([]);
    expect((await runsOf(itemId))[0]?.failure_reason).toMatch(/^Checks: quotes \(Claim 1/);
  });

  it("regenerates a draft sent back by the editor, in place, with the editor's note", async () => {
    const itemId = await backlogItem('card');
    await run([validAnswer('card')]).result;
    const [first] = await versionsOf(itemId);
    await db
      .updateTable('content_versions')
      .set({ review_state: 'regeneration_requested', regeneration_note: 'Use a summer example.' })
      .where('id', '=', first?.id ?? '')
      .execute();
    await db
      .insertInto('content_reviews')
      .values({
        id: newId(),
        content_version_id: first?.id ?? '',
        editor_user_id: null,
        decision: 'regenerate',
        note: 'Use a summer example.',
      })
      .execute();

    const { writer, result } = run([validAnswer('card')]);

    expect(await result).toMatchObject({ drafted: 1 });
    expect(writer.requests[0]?.editorNote).toBe('Use a summer example.');
    const versions = await versionsOf(itemId);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      id: first?.id,
      review_state: 'awaiting_review',
      regeneration_note: null,
    });
    expect(await runsOf(itemId)).toHaveLength(2);
  });

  it(`stops trying an input after ${String(MAX_GENERATION_ATTEMPTS)} invalid answers`, async () => {
    const itemId = await backlogItem('card');
    for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt += 1) {
      await run([{ text: 'nope' }]).result;
    }

    const { writer, result } = run([validAnswer('card')]);

    expect(await result).toMatchObject({ skipped: 1, drafted: 0 });
    expect(writer.requests).toEqual([]);
    expect((await runsOf(itemId))[0]?.attempts).toBe(MAX_GENERATION_ATTEMPTS);
  });

  it('marks runs failed on a timeout and stops asking the model for the rest', async () => {
    const items = [await backlogItem('card'), await backlogItem('card'), await backlogItem('card')];

    const { writer, result } = run([
      new SummarizerError('unavailable', 'No answer within 180000 ms'),
    ]);

    // The first two were asked at once (GENERATION_CONCURRENCY); the third never was.
    expect(await result).toMatchObject({ failed: 2, modelStopped: 'unavailable' });
    expect(writer.requests).toHaveLength(GENERATION_CONCURRENCY);
    const runs = await Promise.all(items.map((itemId) => runsOf(itemId)));
    const statuses = runs.map((itemRuns) => itemRuns[0]?.status ?? 'never asked');
    expect(statuses.sort()).toEqual(['failed', 'failed', 'never asked']);
    for (const itemRuns of runs.filter((list) => list.length > 0)) {
      expect(itemRuns[0]?.failure_reason).toMatch(/^unavailable: /);
    }
  });

  it('fails the run when the request is refused (a bad key)', async () => {
    await backlogItem('card');

    await expect(
      run([new SummarizerError('misconfigured', 'Gemini answered HTTP 400')]).result,
    ).rejects.toThrow(SummarizerError);
  });
});
