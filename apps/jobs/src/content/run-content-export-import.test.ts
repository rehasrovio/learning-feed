import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import { contentDocumentSchema, coverSchema, type ContentType } from '@learning-feed/shared';
import { seasonsCoverFixture } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from '../observability/logger.js';
import {
  ANSWER_FILE_FORMAT,
  FILE_PROMPT_VERSION,
  requestFileName,
  requestFileSchema,
  type RequestFile,
} from './draft-files.js';
import { SOURCE_PROMPT_MAX_CHARS } from './draft-prompt.js';
import { runContentExport } from './run-content-export.js';
import { runContentImport } from './run-content-import.js';
import {
  insertBacklogItem,
  insertDraftSentBack,
  insertPublishedWithoutReaderBlocks,
  QUOTE,
  SOURCE_TEXT,
  validDraft,
} from './testing/backlog-item.js';

const NOW = new Date('2026-12-12T09:00:00Z');
const WRITER = 'claude-code/test-model';

let db: Kysely<Database>;
let directory: string;
let events: { level: string; event: string; fields: Record<string, unknown> }[];
const logger: Logger = {
  log(level, event, fields = {}) {
    events.push({ level, event, fields });
  },
};

beforeEach(async () => {
  db = await createTestDatabase();
  directory = await mkdtemp(path.join(tmpdir(), 'lf-content-work-'));
  events = [];
});

afterEach(async () => {
  await db.destroy();
  await rm(directory, { recursive: true, force: true });
});

const exportDue = (limit = 20) => runContentExport({ db, logger, directory, limit });
const importAnswers = () => runContentImport({ db, logger, directory, now: () => NOW });

async function requestFor(itemId: string): Promise<RequestFile> {
  const text = await readFile(path.join(directory, requestFileName(itemId)), 'utf8');
  return requestFileSchema.parse(JSON.parse(text));
}

/** Writes the answer file a writer would leave beside the item's request. */
async function answer(itemId: string, draft: unknown, inputSha256?: string): Promise<void> {
  const request = await requestFor(itemId);
  const file = {
    format: ANSWER_FILE_FORMAT,
    itemId,
    inputSha256: inputSha256 ?? request.inputSha256,
    writer: WRITER,
    answer: draft,
  };
  await writeFile(path.join(directory, request.answerFile), JSON.stringify(file));
}

function versionsOf(itemId: string) {
  return db
    .selectFrom('content_versions')
    .selectAll()
    .where('content_item_id', '=', itemId)
    .execute();
}

function runsOf(itemId: string) {
  return db
    .selectFrom('generation_runs')
    .selectAll()
    .where('content_item_id', '=', itemId)
    .execute();
}

/** An editor sends the item's draft back with a note, as the Studio does (LF-41). */
describe('runContentExport', () => {
  it('writes one request per due item with the instruction, sources and answer schema', async () => {
    const card = await insertBacklogItem(db, 'card');
    const lesson = await insertBacklogItem(db, 'lesson');
    await insertBacklogItem(db, 'card', { pending: true });

    expect(await exportDue()).toMatchObject({ exported: 2 });

    expect((await readdir(directory)).sort()).toEqual(
      [requestFileName(card), requestFileName(lesson)].sort(),
    );
    const request = await requestFor(card);
    expect(request).toMatchObject({
      itemId: card,
      type: 'card',
      answerFile: `${card}.answer.json`,
    });
    expect(request.instructions).toMatch(/Use only facts stated in the sources/);
    expect(request.input).toContain(SOURCE_TEXT);
    expect(request.answerSchema).toHaveProperty('properties.claims');
  });

  it('writes no more than the limit, oldest first', async () => {
    const first = await insertBacklogItem(db, 'card');
    await insertBacklogItem(db, 'card');

    await exportDue(1);

    expect(await readdir(directory)).toEqual([requestFileName(first)]);
  });

  it('changes nothing in the database', async () => {
    const itemId = await insertBacklogItem(db, 'card');

    await exportDue();

    expect(await runsOf(itemId)).toEqual([]);
  });

  it('caps each source in the input as the Gemini prompt does', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await db
      .updateTable('content_sources')
      .set({ extracted_text: 'x'.repeat(SOURCE_PROMPT_MAX_CHARS + 10) })
      .execute();

    await exportDue();

    expect((await requestFor(itemId)).input).not.toContain('x'.repeat(SOURCE_PROMPT_MAX_CHARS + 1));
  });
});

describe('runContentImport', () => {
  it.each(['card', 'lesson'] as const)(
    'saves a valid %s, recording the writer, and publishes it since every blocking check passes',
    async (type: ContentType) => {
      const itemId = await insertBacklogItem(db, type);
      await exportDue();
      await answer(itemId, validDraft(type));

      expect(await importAnswers()).toMatchObject({ drafted: 1, quarantined: 0, unreadable: 0 });

      const [version] = await versionsOf(itemId);
      expect(version).toMatchObject({ version: 1, review_state: null });
      expect(version?.published_at).toBeInstanceOf(Date);
      expect(contentDocumentSchema.parse(version?.document).type).toBe(type);
      expect(await runsOf(itemId)).toEqual([
        expect.objectContaining({
          status: 'succeeded',
          model: WRITER,
          prompt_version: FILE_PROMPT_VERSION,
          content_version_id: version?.id,
        }),
      ]);
      const checks = await db
        .selectFrom('content_version_checks')
        .select('outcome')
        .where('content_version_id', '=', version?.id ?? '')
        .executeTakeFirstOrThrow();
      expect(checks.outcome).toBe('passed');
    },
  );

  describe('the cover that comes with a draft (LF-64)', () => {
    const coverOf = (itemId: string) =>
      db
        .selectFrom('content_covers')
        .selectAll()
        .where('content_item_id', '=', itemId)
        .executeTakeFirst();

    it('is asked for in the request', async () => {
      const itemId = await insertBacklogItem(db, 'card');
      await exportDue();

      const request = await requestFor(itemId);
      expect(request.instructions).toMatch(/Gold is the one warm accent/);
      expect(request.answerSchema).toHaveProperty('properties.cover');
    });

    it("is stored as the item's cover, credited to the writer", async () => {
      const itemId = await insertBacklogItem(db, 'card');
      await exportDue();
      await answer(itemId, { ...validDraft('card'), cover: seasonsCoverFixture });

      expect(await importAnswers()).toMatchObject({ drafted: 1 });

      const stored = await coverOf(itemId);
      expect(coverSchema.parse(stored?.cover)).toEqual(seasonsCoverFixture);
      expect(stored).toMatchObject({ writer: WRITER, updated_at: NOW });
    });

    it('is dropped with its reason when it breaks the contract, and the draft is still saved', async () => {
      const itemId = await insertBacklogItem(db, 'card');
      await exportDue();
      const flashing = { ...seasonsCoverFixture, background: 'neon' };
      await answer(itemId, { ...validDraft('card'), cover: flashing });

      expect(await importAnswers()).toMatchObject({ drafted: 1, quarantined: 0 });

      expect(await versionsOf(itemId)).toHaveLength(1);
      expect(await coverOf(itemId)).toBeUndefined();
      expect(events).toContainEqual(
        expect.objectContaining({ level: 'warn', event: 'content.cover_dropped' }),
      );
    });

    it("is optional: a draft without one leaves the item to its subject's cover", async () => {
      const itemId = await insertBacklogItem(db, 'card');
      await exportDue();
      await answer(itemId, validDraft('card'));

      expect(await importAnswers()).toMatchObject({ drafted: 1 });

      expect(await coverOf(itemId)).toBeUndefined();
    });
  });

  it('changes nothing when the same answers are imported again', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'));
    await importAnswers();

    expect(await importAnswers()).toMatchObject({ drafted: 0, notDue: 1 });

    expect(await versionsOf(itemId)).toHaveLength(1);
    expect(await runsOf(itemId)).toHaveLength(1);
  });

  it('quarantines a draft that breaks the answer schema, with the reason', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, { title: 'Too thin', body: {}, claims: [] });

    expect(await importAnswers()).toMatchObject({ quarantined: 1, drafted: 0 });

    expect(await versionsOf(itemId)).toEqual([]);
    expect((await runsOf(itemId))[0]).toMatchObject({
      status: 'quarantined',
      failure_reason: expect.stringMatching(/^Schema/) as string,
    });
  });

  it('blocks a draft whose quote is not in its source, never sending it to review', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    const draft = validDraft('card');
    await answer(itemId, {
      ...draft,
      claims: [
        { text: 'Made up.', source: 'S1', quote: 'The Moon is made of green cheese entirely' },
      ],
    });

    expect(await importAnswers()).toMatchObject({ quarantined: 1 });

    expect(await versionsOf(itemId)).toEqual([]);
    expect((await runsOf(itemId))[0]?.failure_reason).toMatch(/^Checks: quotes/);
  });

  it('refuses an answer to an input that changed after the export', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'), 'b'.repeat(64));

    expect(await importAnswers()).toMatchObject({ stale: 1, drafted: 0 });

    expect(await runsOf(itemId)).toEqual([]);
    expect(events).toContainEqual(expect.objectContaining({ event: 'content.answer_stale' }));
  });

  it('reports a file that is not an answer file and imports the rest', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'));
    await writeFile(path.join(directory, 'broken.answer.json'), '{"format":');
    await writeFile(path.join(directory, 'other.answer.json'), JSON.stringify({ format: 'x' }));

    expect(await importAnswers()).toMatchObject({ drafted: 1, unreadable: 2 });

    expect(events.filter((entry) => entry.event === 'content.answer_file_unreadable')).toEqual([
      expect.objectContaining({ fields: { file: 'broken.answer.json', reason: 'Not JSON' } }),
      expect.objectContaining({
        fields: expect.objectContaining({ file: 'other.answer.json' }) as unknown,
      }),
    ]);
  });

  it("replaces a draft sent back by the editor, in place, with the editor's note", async () => {
    const itemId = await insertBacklogItem(db, 'card');
    const draftId = await insertDraftSentBack(db, itemId, 'card', 'Use a summer example.');
    await exportDue();
    expect((await requestFor(itemId)).input).toContain('Use a summer example.');
    await answer(itemId, validDraft('card'));

    expect(await importAnswers()).toMatchObject({ drafted: 1 });

    const versions = await versionsOf(itemId);
    expect(versions).toEqual([
      expect.objectContaining({ id: draftId, version: 1, regeneration_note: null }),
    ]);
    expect(await runsOf(itemId)).toHaveLength(1);
  });

  it('keeps the quote it was given exactly as written', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'));

    await importAnswers();

    const [version] = await versionsOf(itemId);
    expect(version?.claims).toEqual([expect.objectContaining({ quote: QUOTE })]);
  });

  it('starts no work once the run is stopped', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'));
    const stop = new AbortController();
    stop.abort();

    const summary = await runContentImport({ db, logger, directory, signal: stop.signal });

    expect(summary).toMatchObject({ cancelled: true, drafted: 0 });
    expect(await runsOf(itemId)).toEqual([]);
  });
});

describe('redrafting an item published before the reader blocks (LF-81)', () => {
  it('exports it with its current version and claims, and keeps its cover', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await insertPublishedWithoutReaderBlocks(db, itemId, 'card');

    expect(await exportDue()).toMatchObject({ exported: 1 });

    const request = await requestFor(itemId);
    expect(request.input).toContain('Current published version (version 1)');
    expect(request.input).toContain('"source": "S1"');
    expect(request.input).toContain(QUOTE);
    expect(request.instructions).toMatch(/Keep its title, facts and wording/);
    expect(request.instructions).toMatch(/Leave out "cover"/);
  });

  it('is not due once its published version has the reader blocks', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'));
    await importAnswers();
    await rm(directory, { recursive: true, force: true });

    expect(await exportDue()).toMatchObject({ exported: 0 });
  });

  it.each(['card', 'lesson'] as const)(
    'publishes the redrafted %s as version 2, leaving version 1 as it was',
    async (type: ContentType) => {
      const itemId = await insertBacklogItem(db, type);
      const first = await insertPublishedWithoutReaderBlocks(db, itemId, type);
      await exportDue();
      await answer(itemId, validDraft(type));

      expect(await importAnswers()).toMatchObject({ drafted: 1, quarantined: 0 });

      const versions = await versionsOf(itemId);
      expect(versions.map((version) => version.version).sort()).toEqual([1, 2]);
      const second = versions.find((version) => version.version === 2);
      expect(contentDocumentSchema.parse(second?.document).body).toHaveProperty('keyIdea');
      expect(versions.find((version) => version.id === first)?.document).not.toHaveProperty(
        'body.keyIdea',
      );
      const item = await db
        .selectFrom('content_items')
        .select(['status', 'published_version'])
        .where('id', '=', itemId)
        .executeTakeFirstOrThrow();
      expect(item).toEqual({ status: 'published', published_version: 2 });
    },
  );

  it('is not drafted twice: a rerun of the import changes nothing', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await insertPublishedWithoutReaderBlocks(db, itemId, 'card');
    await exportDue();
    await answer(itemId, validDraft('card'));
    await importAnswers();

    expect(await importAnswers()).toMatchObject({ drafted: 0, notDue: 1 });
    expect(await versionsOf(itemId)).toHaveLength(2);
  });

  it('leaves an archived item alone', async () => {
    const itemId = await insertBacklogItem(db, 'card');
    await insertPublishedWithoutReaderBlocks(db, itemId, 'card');
    await db
      .updateTable('content_items')
      .set({ status: 'archived' })
      .where('id', '=', itemId)
      .execute();

    expect(await exportDue()).toMatchObject({ exported: 0 });
  });
});
