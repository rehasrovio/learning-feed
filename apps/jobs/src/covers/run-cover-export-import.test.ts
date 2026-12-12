import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestPublishedContent } from '@learning-feed/db/testing';
import { coverSchema } from '@learning-feed/shared';
import { seasonsCoverFixture } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LogFields, Logger, LogLevel } from '../observability/logger.js';
import {
  COVER_FILE_FORMAT,
  coverFileName,
  coverRequestFileName,
  coverRequestFileSchema,
} from './cover-files.js';
import { runCoverExport } from './run-cover-export.js';
import { runCoverImport } from './run-cover-import.js';

const NOW = new Date('2026-12-13T10:00:00Z');
const WRITER = 'claude-code/claude-opus-5-5';

let db: Kysely<Database>;
let directory: string;
let logged: { level: LogLevel; event: string; fields?: LogFields }[];
const logger: Logger = {
  log: (level, event, fields) => {
    logged.push({ level, event, ...(fields === undefined ? {} : { fields }) });
  },
};

beforeEach(async () => {
  db = await createTestDatabase();
  directory = await mkdtemp(path.join(tmpdir(), 'lf-cover-work-'));
  logged = [];
});

afterEach(async () => {
  await db.destroy();
  await rm(directory, { recursive: true, force: true });
});

const exportCovers = (limit = 20) => runCoverExport({ db, logger, directory, limit });
const importCovers = () => runCoverImport({ db, logger, directory, now: () => NOW });

async function writeCoverFile(itemId: string, cover: unknown = seasonsCoverFixture) {
  await writeFile(
    path.join(directory, coverFileName(itemId)),
    JSON.stringify({ format: COVER_FILE_FORMAT, itemId, writer: WRITER, cover }),
  );
}

async function storedCover(itemId: string) {
  const row = await db
    .selectFrom('content_covers')
    .selectAll()
    .where('content_item_id', '=', itemId)
    .executeTakeFirst();
  return row === undefined ? undefined : { ...row, cover: coverSchema.parse(row.cover) };
}

describe('cover-export', () => {
  it('writes a request for each published item without a cover, and none for the rest', async () => {
    const seasons = await insertTestPublishedContent(db, { subject: 'science', title: 'Seasons' });
    const tides = await insertTestPublishedContent(db, { subject: 'science', title: 'Tides' });
    const archived = await insertTestPublishedContent(db, { subject: 'science', title: 'Old' });
    await db
      .updateTable('content_items')
      .set({ status: 'archived' })
      .where('id', '=', archived.contentItemId)
      .execute();
    await writeCoverFile(tides.contentItemId);
    await importCovers();

    expect(await exportCovers()).toEqual({ exported: 1, directory });

    const request = coverRequestFileSchema.parse(
      JSON.parse(
        await readFile(path.join(directory, coverRequestFileName(seasons.contentItemId)), 'utf8'),
      ),
    );
    expect(request).toMatchObject({
      itemId: seasons.contentItemId,
      type: 'card',
      subject: 'science',
      title: 'Seasons',
      coverFile: coverFileName(seasons.contentItemId),
    });
    expect(request.instructions).toContain('Gold is the one warm accent');
    expect(request.coverSchema).toHaveProperty('properties.shapes');
  });

  it('writes no more requests than the limit', async () => {
    for (const title of ['One', 'Two', 'Three']) {
      await insertTestPublishedContent(db, { subject: 'science', title });
    }

    expect((await exportCovers(2)).exported).toBe(2);
    const files = await readdir(directory);
    expect(files.filter((name) => name.endsWith('.cover-request.json'))).toHaveLength(2);
  });
});

describe('cover-import', () => {
  it('stores a valid cover with its writer', async () => {
    const seasons = await insertTestPublishedContent(db, { subject: 'science', title: 'Seasons' });
    await writeCoverFile(seasons.contentItemId);

    expect(await importCovers()).toEqual({ stored: 1, unknownItem: 0, invalid: 0 });

    expect(await storedCover(seasons.contentItemId)).toMatchObject({
      cover: seasonsCoverFixture,
      writer: WRITER,
      updated_at: NOW,
    });
  });

  it('replaces an earlier cover, and storing the same file twice keeps one', async () => {
    const seasons = await insertTestPublishedContent(db, { subject: 'science', title: 'Seasons' });
    await writeCoverFile(seasons.contentItemId);
    await importCovers();
    const redrawn = { ...seasonsCoverFixture, motif: 'Leaning Earth' };
    await writeCoverFile(seasons.contentItemId, redrawn);

    await importCovers();
    await importCovers();

    expect((await storedCover(seasons.contentItemId))?.cover.motif).toBe('Leaning Earth');
    expect(await db.selectFrom('content_covers').select('content_item_id').execute()).toHaveLength(
      1,
    );
  });

  it('refuses a cover outside the design, storing nothing and saying why', async () => {
    const seasons = await insertTestPublishedContent(db, { subject: 'science', title: 'Seasons' });
    const flashing = {
      ...seasonsCoverFixture,
      shapes: [
        {
          shape: 'circle',
          cx: 140,
          cy: 120,
          r: 40,
          fill: 'gold',
          motion: { type: 'spin', seconds: 1 },
        },
      ],
    };
    await writeCoverFile(seasons.contentItemId, flashing);

    expect(await importCovers()).toEqual({ stored: 0, unknownItem: 0, invalid: 1 });

    expect(await storedCover(seasons.contentItemId)).toBeUndefined();
    expect(logged).toContainEqual(
      expect.objectContaining({ level: 'error', event: 'cover.file_invalid' }),
    );
  });

  it('refuses a file that is not JSON, and skips a cover for an unknown item', async () => {
    await writeFile(path.join(directory, 'broken.cover.json'), '{ not json');
    await writeCoverFile('00000000-0000-4000-8000-000000000001');

    expect(await importCovers()).toEqual({ stored: 0, unknownItem: 1, invalid: 1 });
  });
});
