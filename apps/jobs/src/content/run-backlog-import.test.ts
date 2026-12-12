import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from '../observability/logger.js';
import {
  BACKLOG_FILE_FORMAT,
  BACKLOG_FILE_MAX_ITEMS,
  BacklogFileError,
  runBacklogImport,
} from './run-backlog-import.js';

let db: Kysely<Database>;
let directory: string;
let file: string;
let events: { event: string; fields: Record<string, unknown> }[];
const logger: Logger = {
  log(_level, event, fields = {}) {
    events.push({ event, fields });
  },
};

beforeEach(async () => {
  db = await createTestDatabase();
  directory = await mkdtemp(path.join(tmpdir(), 'lf-backlog-'));
  file = path.join(directory, 'backlog.json');
  events = [];
});

afterEach(async () => {
  await db.destroy();
  await rm(directory, { recursive: true, force: true });
});

const item = (concept: string, type: 'card' | 'lesson' = 'card') => ({
  subject: 'science',
  subtopic: 'astronomy',
  concept,
  type,
  difficulty: 'beginner',
  referenceUrls: [`https://example.org/${encodeURIComponent(concept)}`],
});

async function writeBacklog(items: unknown[]): Promise<void> {
  await writeFile(file, JSON.stringify({ format: BACKLOG_FILE_FORMAT, items }));
}

const importFile = () => runBacklogImport({ db, logger, file });

const itemCount = async () => (await db.selectFrom('content_items').select('id').execute()).length;

describe('runBacklogImport', () => {
  it('adds every item as a backlog item with pending references', async () => {
    await writeBacklog([item('Seasons'), item('Seasons', 'lesson'), item('Tides')]);

    expect(await importFile()).toEqual({ added: 3, duplicates: 0, invalid: 0 });

    expect(await itemCount()).toBe(3);
    const pending = await db
      .selectFrom('content_references')
      .select('status')
      .where('status', '=', 'pending')
      .execute();
    expect(pending).toHaveLength(3);
  });

  it('skips concepts that already have that type, so a rerun adds nothing', async () => {
    await writeBacklog([item('Seasons'), item('Tides')]);
    await importFile();

    expect(await importFile()).toEqual({ added: 0, duplicates: 2, invalid: 0 });

    expect(await itemCount()).toBe(2);
  });

  it('reports an invalid item by position and still adds the rest', async () => {
    await writeBacklog([item('Seasons'), { ...item('Tides'), referenceUrls: [] }, item('Orbits')]);

    expect(await importFile()).toEqual({ added: 2, duplicates: 0, invalid: 1 });

    expect(events).toContainEqual(
      expect.objectContaining({
        event: 'content.backlog_item_invalid',
        fields: expect.objectContaining({ item: 2 }) as unknown,
      }),
    );
  });

  it.each([
    ['not JSON', '{"format":'],
    ['the wrong format', JSON.stringify({ format: 'other', items: [item('Seasons')] })],
    ['no items', JSON.stringify({ format: BACKLOG_FILE_FORMAT, items: [] })],
    [
      'too many items',
      JSON.stringify({
        format: BACKLOG_FILE_FORMAT,
        items: Array.from({ length: BACKLOG_FILE_MAX_ITEMS + 1 }, (_, index) =>
          item(`Concept ${String(index)}`),
        ),
      }),
    ],
  ])('refuses a file with %s and adds nothing', async (_case, text) => {
    await writeFile(file, text);

    await expect(importFile()).rejects.toThrow(BacklogFileError);

    expect(await itemCount()).toBe(0);
  });

  it('refuses a file that does not exist', async () => {
    await expect(
      runBacklogImport({ db, logger, file: path.join(directory, 'missing.json') }),
    ).rejects.toThrow(BacklogFileError);
  });
});
